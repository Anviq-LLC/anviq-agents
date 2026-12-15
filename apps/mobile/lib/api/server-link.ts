import { MOBILE_SERVER_LINK_ACTION, parseMobileServerLink } from "@anviq/contracts";
import { t } from "@lingui/core/macro";
import { currentApiBase } from "./api";
import { saveApiBase } from "./api-server";
import type { EndpointResult } from "./endpoint";
import { normalizeApiBase, probeApiBase } from "./endpoint";
import type { SavedServer } from "./saved-servers";
import { savedServers } from "./saved-servers";

export type MobileServerLinkStatus = "new" | "saved" | "current";

export type InspectedServerLink =
  | { ok: true; origin: string; status: MobileServerLinkStatus }
  | { ok: false; error: string };

/** Rewrites an incoming `anviq://add-server?...` deep link into the confirmation route. */
export function mobileServerLinkRoute(path: string): string {
  return `/add-server?link=${encodeURIComponent(path)}`;
}

/** Whether a link screen name targets the mobile add-server confirmation flow. */
export function isMobileServerLinkScreen(screen: string): boolean {
  return screen.toLowerCase() === MOBILE_SERVER_LINK_ACTION;
}

/**
 * Validates an incoming add-server link with the exact rules of `endpoint.ts` and checks
 * whether the server is already active or saved. Never mutates storage.
 */
export function inspectMobileServerLink(
  raw: string | undefined,
  currentBase: string = currentApiBase(),
  saved: readonly SavedServer[] = savedServers(),
): InspectedServerLink {
  if (!raw) return { ok: false, error: t`That link is missing a server address` };
  const parsed = parseMobileServerLink(raw);
  if (!parsed.ok) {
    if (parsed.reason === "insecure_public_http") {
      return { ok: false, error: "Public servers need https://" };
    }
    return { ok: false, error: t`That link is not a valid server address` };
  }
  const normalized = normalizeApiBase(parsed.origin);
  if (!normalized.ok) return { ok: false, error: normalized.error };

  const status: MobileServerLinkStatus =
    normalized.url === currentBase
      ? "current"
      : saved.some((entry) => entry.apiBase === normalized.url)
        ? "saved"
        : "new";
  return { ok: true, origin: normalized.url, status };
}

/**
 * Probes and saves a user-confirmed server origin, preserving existing custom headers if
 * the server was already saved. Caller must require explicit user confirmation first.
 */
export async function confirmMobileServerLink(
  origin: string,
  deps: {
    currentBase?: () => string;
    saved?: () => readonly SavedServer[];
    probe?: (url: string, headers: Record<string, string>) => Promise<EndpointResult>;
    confirmUnsentLoss?: () => Promise<boolean>;
    save?: (url: string, headers: Record<string, string>) => Promise<EndpointResult>;
  } = {},
): Promise<
  | { ok: true; origin: string; cancelled?: false }
  | { ok: false; error?: string; cancelled?: boolean }
> {
  const current = (deps.currentBase ?? currentApiBase)();
  const existing = (deps.saved ?? savedServers)().find((entry) => entry.apiBase === origin);
  const headers = existing?.headers ?? {};
  const probed = await (deps.probe ?? ((url, h) => probeApiBase(url, fetch, h)))(origin, headers);
  if (!probed.ok) return { ok: false, error: probed.error };

  if (probed.url !== current && deps.confirmUnsentLoss && !(await deps.confirmUnsentLoss())) {
    return { ok: false, cancelled: true };
  }
  const saved = await (deps.save ?? saveApiBase)(probed.url, headers);
  if (!saved.ok) return { ok: false, error: saved.error };
  return { ok: true, origin: probed.url };
}
