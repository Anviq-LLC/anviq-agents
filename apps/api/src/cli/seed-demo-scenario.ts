import { contentKeyProviderFromEnv, unwrapEnvFromKeyManager } from "@anviq/adapters";
import { createDb, createThreadMessage, runAsSystem } from "@anviq/db";
import { loadScenario } from "./demo-scenario.js";

interface BotRow {
  id: string;
  name: string;
  threadId: string;
}
interface NamedRow {
  id: string;
  name: string;
}
interface ArtifactRow extends NamedRow {
  size: number;
}

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
}

const scenarioId = required("DEMO_SCENARIO").trim();
const scenario = await loadScenario(scenarioId);

// Only a demo instance sets a demo sign-in, and it is the one account this fills.
const ownerEmail = required("OWNER_EMAIL");
if (process.env.DEMO_ACCOUNT_EMAIL !== ownerEmail) {
  throw new Error("Refusing to load a demo scenario into an account that is not the demo account");
}

const apiUrl = process.env.API_URL ?? "http://127.0.0.1:3100";
const headers = await signIn(ownerEmail, required("OWNER_PASSWORD"));
const me = await rpc<{ userId: string; spaceId: string }>("me");

const botRows = await rpc<BotRow[]>("bots/list");
const bots = new Map<string, BotRow>();
for (const bot of scenario.bots) {
  const existing = botRows.find((row) => row.name === bot.name);
  bots.set(
    bot.key,
    existing ??
      (await rpc<BotRow>("bots/create", {
        name: bot.name,
        title: bot.title,
        description: bot.description,
        instructions: bot.instructions,
        notifyOnFinish: true,
      })),
  );
}
const botFor = (key: string) => {
  const bot = bots.get(key);
  if (!bot) throw new Error(`Scenario ${scenarioId} names an unknown bot: ${key}`);
  return bot;
};

const groups = await rpc<NamedRow[]>("groups/list");
for (const group of scenario.groups) {
  if (groups.some((row) => row.name === group.name)) continue;
  await rpc("groups/create", { name: group.name, botIds: group.bots.map((key) => botFor(key).id) });
}

for (const routine of scenario.routines) {
  const bot = botFor(routine.bot);
  const existing = await rpc<NamedRow[]>("routines/list", { botId: bot.id });
  if (existing.some((row) => row.name === routine.name)) continue;
  // Routines stay off: the scripted runtime would answer a scheduled run with canned text.
  await rpc("routines/create", {
    botId: bot.id,
    name: routine.name,
    prompt: routine.prompt,
    crons: routine.crons,
    timezone: routine.timezone,
    active: false,
    notify: true,
  });
}

const files = new Map<string, ArtifactRow & { mimeType: string }>();
for (const bot of scenario.bots) {
  const stored = await rpc<ArtifactRow[]>("artifacts/list", { botId: botFor(bot.key).id });
  for (const file of scenario.files.filter((item) => item.bot === bot.key)) {
    const row =
      stored.find((item) => item.name === file.name) ??
      (await rpc<ArtifactRow>("artifacts/create", {
        botId: botFor(bot.key).id,
        name: file.name,
        mimeType: file.mimeType,
        contentBase64: Buffer.from(file.text, "utf8").toString("base64"),
      }));
    files.set(`${bot.key}/${file.name}`, { ...row, mimeType: file.mimeType });
  }
}

await unwrapEnvFromKeyManager();
const { prisma, pool } = createDb(required("DATABASE_URL"), {
  keyProvider: contentKeyProviderFromEnv(),
});
try {
  await runAsSystem("demo scenario content", writeContent);
} finally {
  await prisma.$disconnect();
  await pool.end();
}
process.stdout.write(`Demo scenario ${scenario.id} ready\n`);

async function writeContent() {
  for (const note of scenario.memory) {
    const botId = note.scope === "bot" ? botFor(note.bot ?? "").id : null;
    const where = { spaceId: me.spaceId, scope: note.scope, botId, path: note.path };
    if (await prisma.memoryDocument.findFirst({ where, select: { id: true } })) continue;
    await prisma.memoryDocument.create({
      data: { ...where, userId: me.userId, content: note.content },
    });
  }
  for (const conversation of scenario.conversations) {
    const bot = botFor(conversation.bot);
    const first = conversation.messages[0];
    if (!first) continue;
    // A thread that already holds the opening line was seeded by an earlier run.
    const marker = JSON.stringify(first.text).slice(1, -1);
    const history = await prisma.message.findMany({
      where: { threadId: bot.threadId },
      select: { blocks: true },
    });
    if (history.some((message) => JSON.stringify(message.blocks).includes(marker))) continue;
    for (const message of conversation.messages) {
      const attachments = (message.files ?? []).map((name) => {
        const file = files.get(`${conversation.bot}/${name}`);
        if (!file) throw new Error(`Scenario ${scenarioId} names an unknown file: ${name}`);
        return {
          kind: "file" as const,
          artifactId: file.id,
          mimeType: file.mimeType,
          name,
          size: file.size,
        };
      });
      await createThreadMessage(prisma, {
        threadId: bot.threadId,
        role: message.role,
        botId: message.role === "bot" ? bot.id : undefined,
        blocks: [{ kind: "text", text: message.text }, ...attachments],
      });
    }
  }
}

async function signIn(email: string, password: string) {
  const response = await fetch(`${apiUrl}/api/auth/sign-in/email`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: "anviq://" },
    body: JSON.stringify({ email, password }),
  });
  const token = response.headers.get("set-auth-token");
  if (!response.ok || !token)
    throw new Error(`Could not sign in the demo account (${response.status})`);
  return {
    authorization: `Bearer ${token}`,
    cookie: response.headers
      .getSetCookie()
      .map((cookie) => cookie.split(";")[0])
      .join("; "),
    origin: "anviq://",
  };
}

async function rpc<T>(procedure: string, body: unknown = {}): Promise<T> {
  const response = await fetch(`${apiUrl}/rpc/${procedure}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify({ json: body }),
  });
  const text = await response.text();
  const parsed = JSON.parse(text) as { json?: T; error?: { message?: string } };
  if (!response.ok || parsed.error) {
    throw new Error(
      `${procedure} failed (${response.status}): ${parsed.error?.message ?? text.slice(0, 180)}`,
    );
  }
  return parsed.json as T;
}
