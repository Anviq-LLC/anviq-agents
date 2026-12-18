// Verifies the single-origin HTTPS reachability contract documented in
// docs/anviq/self-host-reachability.md stays aligned with client validators and proxies.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const read = (file) => readFileSync(path.join(root, file), "utf8");

test("desktop and mobile both reject plain http:// on public hosts", () => {
  // Desktop setup validates through the shared normalizer.
  const desktop = read("packages/contracts/src/clients/network-host.ts");
  assert.match(
    desktop,
    /url\.protocol === "http:" && !isPrivateNetworkHost\(url\.hostname\)/,
    "the shared server address check must reject plain http:// for non-private hosts",
  );
  const mobile = read("apps/mobile/lib/api/endpoint.ts");
  assert.match(
    mobile,
    /parsed\.protocol === "http:" && !isPrivateNetworkHost\(parsed\.hostname\)/,
    "mobile endpoint must reject plain http:// for non-private hosts",
  );
  const deviceClient = read("packages/adapters/src/devices/transport/user-device-client.ts");
  assert.match(
    deviceClient,
    /secureHttpOrigin\(options\.serverUrl\) === null/,
    "user-device-client must require HTTPS or loopback",
  );
});

test("web proxy and production Caddy route device socket upgrades on the same origin", () => {
  const apiProxy = read("apps/web/server/api-proxy.ts");
  assert.match(
    apiProxy,
    /\[DEVICE_SOCKET\]:\s*true/,
    "apps/web/server/api-proxy.ts must forward WebSocket upgrades for USER_DEVICE_CONNECT_PATH",
  );
  const caddy = read("infra/compose/Caddyfile.prod");
  assert.match(
    caddy,
    /@api path \/health \/api\/\* \/rpc\/\*/,
    "infra/compose/Caddyfile.prod must route /api/* and /rpc/* to the API",
  );
});

test("self-host reachability guide is indexed and states required origin settings", () => {
  const readme = read("docs/anviq/README.md");
  assert.match(readme, /\.\/self-host-reachability\.md/);
  const guide = read("docs/anviq/self-host-reachability.md");
  for (const required of [
    "https://",
    "WEB_ORIGIN",
    "BETTER_AUTH_URL",
    "API_URL",
    "TRUSTED_PROXIES",
    "/api/devices/connect",
  ]) {
    assert.ok(
      guide.includes(required),
      `docs/anviq/self-host-reachability.md must document ${required}`,
    );
  }
});
