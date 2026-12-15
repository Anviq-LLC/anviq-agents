import { isPrivateNetworkHost } from "./network-host.js";

export const MOBILE_SERVER_LINK_SCHEME = "anviq";
export const MOBILE_SERVER_LINK_ACTION = "add-server";

export type ServerOriginFailureReason =
  | "empty"
  | "invalid"
  | "protocol"
  | "credentials"
  | "insecure_public_http";

export type ServerOriginResult =
  | { ok: true; origin: string }
  | { ok: false; reason: ServerOriginFailureReason };

export type MobileServerLinkFailureReason =
  | "malformed"
  | "insecure_public_http"
  | "credentials"
  | "invalid";

export type MobileServerLinkResult =
  | { ok: true; origin: string }
  | { ok: false; reason: MobileServerLinkFailureReason };

const SCHEME_RE = /^[a-z][a-z0-9+.-]*:\/\//i;

/**
 * Validates a server origin with the same rules mobile's `endpoint.ts` uses:
 * HTTPS anywhere, or plain HTTP only on loopback / private-network / `.local` hosts.
 * When `strict` is true, rejects embedded credentials, paths beyond `/`, queries, and hashes
 * so pairing links can carry nothing but the canonical server address.
 */
export function validateServerOrigin(
  input: string,
  options: { strict?: boolean } = {},
): ServerOriginResult {
  const trimmed = input.trim();
  if (!trimmed) return { ok: false, reason: "empty" };
  if (options.strict && !SCHEME_RE.test(trimmed)) return { ok: false, reason: "invalid" };
  const candidate = SCHEME_RE.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return { ok: false, reason: "invalid" };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, reason: "protocol" };
  }
  if (!parsed.hostname) return { ok: false, reason: "invalid" };
  if (options.strict) {
    if (parsed.username !== "" || parsed.password !== "") {
      return { ok: false, reason: "credentials" };
    }
    if ((parsed.pathname !== "" && parsed.pathname !== "/") || parsed.search || parsed.hash) {
      return { ok: false, reason: "invalid" };
    }
  }
  if (parsed.protocol === "http:" && !isPrivateNetworkHost(parsed.hostname)) {
    return { ok: false, reason: "insecure_public_http" };
  }
  return { ok: true, origin: `${parsed.protocol}//${parsed.host}` };
}

/**
 * Builds a mobile deep link (`anviq://add-server?url=...`) that carries only the server's
 * canonical origin — never tokens, credentials, or extra parameters.
 */
export function buildMobileServerLink(origin: string): string | null {
  const valid = validateServerOrigin(origin, { strict: true });
  if (!valid.ok) return null;
  return `${MOBILE_SERVER_LINK_SCHEME}://${MOBILE_SERVER_LINK_ACTION}?url=${encodeURIComponent(valid.origin)}`;
}

/**
 * Parses and strictly validates an incoming `anviq://add-server?url=...` link (or its
 * Expo Router path equivalent `/add-server?url=...`). Rejects extra query parameters,
 * fragments, embedded credentials, and plain `http://` on public hosts.
 */
export function parseMobileServerLink(raw: string): MobileServerLinkResult {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, reason: "malformed" };

  let parsed: URL;
  try {
    if (SCHEME_RE.test(trimmed)) {
      parsed = new URL(trimmed);
      if (parsed.protocol.toLowerCase() !== `${MOBILE_SERVER_LINK_SCHEME}:`) {
        return { ok: false, reason: "malformed" };
      }
      const host = parsed.hostname.toLowerCase();
      const path = parsed.pathname.replace(/^\/+|\/+$/g, "");
      if (host === MOBILE_SERVER_LINK_ACTION) {
        if (path !== "") return { ok: false, reason: "malformed" };
      } else if (host === "" && path.toLowerCase() === MOBILE_SERVER_LINK_ACTION) {
        // `anviq:///add-server?url=...`
      } else {
        return { ok: false, reason: "malformed" };
      }
    } else {
      const normalizedPath = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
      parsed = new URL(normalizedPath, `${MOBILE_SERVER_LINK_SCHEME}://local`);
      const path = parsed.pathname.replace(/^\/+|\/+$/g, "").toLowerCase();
      if (path !== MOBILE_SERVER_LINK_ACTION) return { ok: false, reason: "malformed" };
    }
  } catch {
    return { ok: false, reason: "malformed" };
  }

  if (parsed.username !== "" || parsed.password !== "" || parsed.hash !== "") {
    return { ok: false, reason: "malformed" };
  }

  const entries = [...parsed.searchParams.entries()];
  if (entries.length !== 1 || entries[0]?.[0] !== "url") {
    return { ok: false, reason: "malformed" };
  }
  const target = entries[0][1];
  const valid = validateServerOrigin(target, { strict: true });
  if (!valid.ok) {
    if (valid.reason === "insecure_public_http")
      return { ok: false, reason: "insecure_public_http" };
    if (valid.reason === "credentials") return { ok: false, reason: "credentials" };
    return { ok: false, reason: "invalid" };
  }
  return { ok: true, origin: valid.origin };
}
