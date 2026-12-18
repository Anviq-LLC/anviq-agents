import { createHash } from "node:crypto";
import type { DurableMemoryScope, SecretStore, SemanticMemoryProvider } from "@anviq/adapter-kit";
import type { MemoryProviderDescriptor } from "@anviq/contracts";
import { settingsFieldProblem, visibleSettingsFields } from "@anviq/core";
import type { PrismaClient } from "@anviq/db";
import { contentEncryptionOf, isOwnerRole, runAsSystem } from "@anviq/db";
import { getLogger } from "@anviq/logging";
import type { MemoryEngine, MirrorMode, MirrorResult } from "@anviq/memory-engine";
import { createMemoryEngine } from "@anviq/memory-engine";
import { Client } from "pg";
import {
  isUnreadableAccountMemoryProvider,
  loadAccountMemoryProvider,
} from "./account-memory-provider.js";
import { ANVIQ_MEMORY_PROVIDER_ID, AnviqMemoryProvider } from "./anviq-memory-provider.js";
import type { MemoryProviderDefinition } from "./memory-provider-descriptor.js";
import { knownMemoryProvider, memoryProviders } from "./memory-providers.js";
import { createMemorySealer } from "./memory-sealer.js";

export { MemoryProviderPrivateEndpointRequiredError } from "../providers/memory/serenity/serenity-memory-provider.js";

export interface MemoryProviderConnectionInput {
  provider: string;
  settings: Record<string, string>;
  credentials: Record<string, string>;
  /** When false, providers must not probe endpoints that classify as private. */
  allowPrivateEndpoint?: boolean;
}

export interface PreparedMemoryProviderConnection {
  provider: string;
  settings: Record<string, string>;
  credentials: Record<string, string>;
}

export interface ConfiguredMemoryProvider {
  provider: SemanticMemoryProvider;
  defaultScope: DurableMemoryScope;
}

export interface MemoryProviderResolver {
  resolve(spaceId: string): Promise<ConfiguredMemoryProvider | null>;
  /** Remove built-in memories when their owner is deleted. */
  purgeBot?(botId: string): Promise<void>;
  purgeSpace?(spaceId: string): Promise<void>;
}

function memoryProviderAdapter(provider: string): MemoryProviderDefinition {
  const adapter = knownMemoryProvider(provider);
  if (!adapter) throw new Error(`Unknown memory provider "${provider}".`);
  return adapter;
}

/** Every provider's settings form, in the order a Space picks from; the first is offered first. */
export function memoryProviderDescriptors(): MemoryProviderDescriptor[] {
  return Object.entries(memoryProviders).map(
    ([
      id,
      {
        settings: { displayName, fields },
      },
    ]) => ({
      id,
      displayName,
      fields,
    }),
  );
}

/** One line naming a saved connection, or nothing for a provider this build does not have. */
export function memoryProviderConnectionLabel(
  provider: string,
  settings: Record<string, string>,
): string | undefined {
  return knownMemoryProvider(provider)?.settings.connectionLabel(settings);
}

/**
 * Refuses settings the provider's form would not send. Settings no field names are left to the
 * provider, and so are secrets: only it knows whether a key is needed where it connects.
 */
export function assertMemoryProviderSettings(
  provider: string,
  settings: Record<string, string>,
): void {
  const { fields } = memoryProviderAdapter(provider).settings;
  for (const field of visibleSettingsFields(fields, settings)) {
    if (field.kind === "secret") continue;
    const problem = settingsFieldProblem(field, settings);
    if (!problem) continue;
    if (problem.message) throw new Error(problem.message);
    if (problem.rule === "required") throw new Error(`${field.key} is required`);
    if (problem.rule === "length") throw new Error(`${field.key} is the wrong length`);
    throw new Error(`${field.key} is not one of its choices`);
  }
}

/** The stored settings an edit carries over because no field of the form holds them. */
export function keptMemoryProviderSettings(
  provider: string,
  stored: Record<string, string>,
): Record<string, string> {
  const kept = memoryProviderAdapter(provider).settings.keptSettings ?? [];
  return Object.fromEntries(
    kept.flatMap((key) => (stored[key] === undefined ? [] : [[key, stored[key]]])),
  );
}

/** Adapters classify their settings; callers enforce the deployment trust boundary. */
export function memoryProviderRequiresPrivateEndpoint(
  provider: string,
  settings: Record<string, string>,
): boolean {
  return memoryProviderAdapter(provider).requiresPrivateEndpoint(settings);
}

/** Where a provider's stored credentials would be sent and what they could read there. */
export function memoryProviderCredentialTarget(
  provider: string,
  settings: Record<string, string>,
): string {
  return memoryProviderAdapter(provider).credentialTarget(settings);
}

/**
 * Run provider-specific trust classification (DNS, etc.) without credentialed probes.
 * Callers must authorize private endpoints through operator configuration before prepare/probe.
 */
export async function classifyMemoryProviderSettings(
  provider: string,
  settings: Record<string, string>,
): Promise<Record<string, string>> {
  const adapter = memoryProviderAdapter(provider);
  return adapter.classifySettings ? adapter.classifySettings(settings) : settings;
}

export async function prepareMemoryProviderConnection(
  input: MemoryProviderConnectionInput,
): Promise<PreparedMemoryProviderConnection> {
  const prepared = await memoryProviderAdapter(input.provider).prepare(
    input.settings,
    input.credentials,
    { allowPrivateEndpoint: input.allowPrivateEndpoint },
  );
  return { provider: input.provider, ...prepared };
}

export function createMemoryProvider(
  provider: string,
  settings: Record<string, string>,
  credentials: Record<string, string>,
  connectionVersion?: string,
): SemanticMemoryProvider {
  return memoryProviderAdapter(provider).create(settings, credentials, connectionVersion);
}

export function toStringRecord(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  );
}

function decodeCredentials(provider: string, plaintext: string): Record<string, string> {
  try {
    const credentials = toStringRecord(JSON.parse(plaintext));
    if (Object.keys(credentials).length > 0) return credentials;
  } catch {
    // Configurations created before the generic provider boundary stored the API key directly.
  }
  const legacyCredentials = memoryProviderAdapter(provider).decodeLegacyCredentials?.(plaintext);
  if (legacyCredentials) return legacyCredentials;
  throw new Error(`Stored credentials for memory provider "${provider}" are invalid.`);
}

/** The built-in memory engine, sealed with the space keys when the client encrypts content. */
function builtInMemoryEngine(prisma: Pick<PrismaClient, "$queryRawUnsafe">): MemoryEngine {
  const ring = contentEncryptionOf(prisma)?.ring;
  return createMemoryEngine(
    async (sql, params = []) => ({ rows: await prisma.$queryRawUnsafe(sql, ...params) }),
    ring ? { sealer: createMemorySealer(ring) } : {},
  );
}

/**
 * Creates or upgrades the built-in memory schema. It runs with the migration (owner) role so the
 * runtime login never needs the right to create schemas.
 */
export async function migrateBuiltInMemory(connectionString: string): Promise<void> {
  const client = new Client({ connectionString });
  await client.connect();
  try {
    await createMemoryEngine(async (sql, params = []) => ({
      rows: (await client.query(sql, params)).rows,
    })).ensureSchema();
  } finally {
    await client.end();
  }
}

/**
 * Seals existing built-in memories, or writes them back as plaintext for a rollback. Skips a
 * deployment that never used built-in memory, so it never creates the schema.
 */
export async function rewriteBuiltInMemory(
  prisma: Pick<PrismaClient, "$queryRawUnsafe">,
  mode: "seal" | "unseal",
): Promise<{ scanned: number; updated: number } | undefined> {
  const rows = await prisma.$queryRawUnsafe<Array<{ found: string | null }>>(
    "SELECT to_regclass('anviq_memory.memories')::text AS found",
  );
  if (!rows[0]?.found) return undefined;
  return builtInMemoryEngine(prisma).rewrite({ mode });
}

/** Decrypts a Space's stored provider credentials. */
export async function loadMemoryProviderCredentials(
  secrets: Pick<SecretStore, "load">,
  provider: string,
  secret: { id: string; ciphertext: string },
): Promise<Record<string, string>> {
  return decodeCredentials(provider, await secrets.load(secret.ciphertext, secret.id));
}

/** How a Space's own connection reads, from its row. */
export function spaceMemoryConnection(
  config: {
    provider: string;
    settings: unknown;
    defaultMemoryScope: string;
    secret: { id: string; ciphertext: string };
  },
  secrets: Pick<SecretStore, "load">,
) {
  return {
    provider: config.provider,
    settings: toStringRecord(config.settings),
    defaultMemoryScope: (config.defaultMemoryScope === "shared" ? "shared" : "isolated") as
      | "isolated"
      | "shared",
    loadCredentials: () => loadMemoryProviderCredentials(secrets, config.provider, config.secret),
  };
}

type EffectiveMemoryClient = Pick<PrismaClient, "spaceMemoryConfig" | "spaceMember" | "secret">;

export interface EffectiveMemoryProvider {
  provider: string;
  settings: Record<string, string>;
  defaultMemoryScope: "isolated" | "shared";
  /** Changes when the stored connection does, so work bound to the old one stops. */
  connectionVersion: string;
  loadCredentials(): Promise<Record<string, string>>;
}

/**
 * The connection a Space's memory goes through: its own when it has one, else its owner's account
 * one. A shared Space keeps one provider for every member, the one its owner chose, as a Space's
 * own provider has always been the owner's to set.
 */
export async function findEffectiveMemoryProvider(
  prisma: EffectiveMemoryClient,
  secrets: Pick<SecretStore, "load">,
  spaceId: string,
): Promise<EffectiveMemoryProvider | null> {
  return (await lookupEffectiveMemoryProvider(prisma, secrets, spaceId)).provider;
}

/** The same lookup, saying when the owner has a connection that can no longer be read. */
async function lookupEffectiveMemoryProvider(
  prisma: EffectiveMemoryClient,
  secrets: Pick<SecretStore, "load">,
  spaceId: string,
): Promise<{ provider: EffectiveMemoryProvider | null; unreadable: boolean }> {
  const own = await prisma.spaceMemoryConfig.findUnique({
    where: { spaceId },
    include: { secret: true },
  });
  if (own) {
    return {
      provider: {
        ...spaceMemoryConnection(own, secrets),
        // Memory connection saves create a new secret ID when credentials change.
        connectionVersion: JSON.stringify([own.id, own.secretId, own.provider]),
      },
      unreadable: false,
    };
  }
  const owners = await prisma.spaceMember.findMany({
    where: { spaceId, role: { contains: "owner" } },
    orderBy: { createdAt: "asc" },
    select: { userId: true, role: true },
  });
  const ownerId = owners.find((member) => isOwnerRole(member.role))?.userId;
  if (!ownerId) return { provider: null, unreadable: false };
  let unreadable = false;
  // A member's run reads the owner's record, which belongs to another user.
  const account = await runAsSystem("a Space's memory provider from its owner's account", () =>
    loadAccountMemoryProvider(prisma, secrets, ownerId),
  ).catch((error: unknown) => {
    // A record that opens but no longer reads as a connection counts as none, as Settings shows
    // it, so the owner can connect again. Any other failure is one to retry.
    if (!isUnreadableAccountMemoryProvider(error)) throw error;
    unreadable = true;
    getLogger().warn("Account memory provider could not be read", {
      "error.message": error instanceof Error ? error.message : String(error),
    });
    return null;
  });
  if (!account) return { provider: null, unreadable };
  const credentials = Object.entries(account.credentials).sort(([a], [b]) => a.localeCompare(b));
  return {
    provider: {
      provider: account.provider,
      settings: account.settings,
      defaultMemoryScope: account.defaultMemoryScope,
      // Every save seals a new record, so the version follows the credentials, not the record.
      connectionVersion: JSON.stringify([
        "account",
        ownerId,
        account.provider,
        createHash("sha256").update(JSON.stringify(credentials)).digest("hex"),
      ]),
      loadCredentials: async () => account.credentials,
    },
    unreadable: false,
  };
}

export class SpaceMemoryProviderResolver implements MemoryProviderResolver {
  private readonly engine: MemoryEngine;

  constructor(
    private readonly prisma: EffectiveMemoryClient &
      Pick<PrismaClient, "deploymentSettings" | "bot" | "$queryRawUnsafe">,
    private readonly secrets: SecretStore,
  ) {
    this.engine = builtInMemoryEngine(prisma);
  }

  // Nothing to purge before the built-in store has ever been used, and creating its schema
  // on a delete path would need privileges the database role may not have.
  private async hasBuiltInStore(): Promise<boolean> {
    const rows = await this.prisma.$queryRawUnsafe<Array<{ found: string | null }>>(
      "SELECT to_regclass('anviq_memory.memories')::text AS found",
    );
    return Boolean(rows[0]?.found);
  }

  async purgeBot(botId: string): Promise<void> {
    if (await this.hasBuiltInStore()) await this.engine.purgeBot(botId);
  }

  async purgeSpace(spaceId: string): Promise<void> {
    if (await this.hasBuiltInStore()) await this.engine.purgeSpace(spaceId);
  }

  syncMirror(options: { dir: string; mode: MirrorMode }): Promise<MirrorResult> {
    return this.engine.syncFolder({
      ...options,
      resolveSpaceId: async (botId) =>
        (await this.prisma.bot.findUnique({ where: { id: botId }, select: { spaceId: true } }))
          ?.spaceId,
    });
  }

  async resolve(spaceId: string): Promise<ConfiguredMemoryProvider | null> {
    const { provider: config, unreadable } = await lookupEffectiveMemoryProvider(
      this.prisma,
      this.secrets,
      spaceId,
    );
    // A connection that can no longer be read turns memory off rather than moving it to another store.
    if (!config && unreadable) return null;
    // Without a connection, memory stays on the built-in store.
    if (!config || config.provider === ANVIQ_MEMORY_PROVIDER_ID) {
      return {
        provider: new AnviqMemoryProvider(this.engine),
        defaultScope: config?.defaultMemoryScope ?? "isolated",
      };
    }
    const { settings } = config;
    if (memoryProviderRequiresPrivateEndpoint(config.provider, settings)) {
      // Saved configurations cannot bypass an operator's current network policy.
      if (process.env.MCP_ALLOW_PRIVATE_ENDPOINT !== "true") return null;
    }
    const adapter = memoryProviderAdapter(config.provider);
    try {
      await adapter.revalidate?.(settings);
    } catch {
      getLogger().warn("Semantic memory disabled: endpoint revalidation failed");
      return null;
    }
    return {
      provider: createMemoryProvider(
        config.provider,
        settings,
        await config.loadCredentials(),
        config.connectionVersion,
      ),
      defaultScope: config.defaultMemoryScope,
    };
  }
}
