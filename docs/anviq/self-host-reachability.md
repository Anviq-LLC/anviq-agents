# One server, every device

Run one Anviq Agents server and reach it from the web app, the desktop app, and the iOS and Android apps without splitting your data across machines.

This guide extends [Self-hosting Anviq Agents](../self-host.md), [Production deployment](../self-host-production.md), and [Apps and clients](../self-host-clients.md) with the reachability setup every client depends on.

## The one rule clients rely on

**Your server must be reachable at a single `https://` origin for the phone app and for any public host.**

Every client — browser, desktop app, and mobile app — talks to that same origin (for example `https://app.example.com`). Sign-in cookies, CORS, OAuth callbacks, live updates, and the desktop app's outbound device socket (`/api/devices/connect`) all expect the same public origin.

- Plain `http://` is accepted only on loopback (`localhost`, `127.0.0.1`) and private LAN addresses (`10.x`, `192.168.x`, `.local`), and desktop device pairing (`Let bots use this computer`) rejects plain `http://` on non-loopback hosts.
- Never publish the API port (`:3100`) directly. Terminate TLS at your reverse proxy or tunnel and forward traffic to the web/proxy entrypoint so `/api/*`, `/rpc/*`, and `/api/devices/connect` WebSocket upgrades stay on one origin.

## Option 1: VPS with a domain and reverse proxy

Use this when you want reliable access from anywhere with automatic HTTPS certificates.

1. Point an `A`/`AAAA` DNS record (for example `app.example.com`) at the VPS and open inbound TCP `80` and `443` (plus UDP `443` for HTTP/3 if desired).
2. Run either:
   - the **production Compose stack** (`infra/compose/docker-compose.prod.yml` with `infra/compose/Caddyfile.prod`), which includes Caddy for automatic TLS and routes `/health`, `/api/*`, and `/rpc/*` directly to `api:3100` (including WebSocket upgrades) and everything else to `web:5173`; or
   - the **published-images Compose stack** (`infra/compose/docker-compose.images.yml`), which binds `web` to `127.0.0.1:5173` (and proxies `/api`, `/rpc`, and `/api/devices/connect` upgrades to `api:3100`), behind a host reverse proxy such as Caddy or nginx.
3. Set all four origin and host settings in `.env` to match that single HTTPS origin:

```env
ANVIQ_HOST=app.example.com
WEB_ORIGIN=https://app.example.com
BETTER_AUTH_URL=https://app.example.com
API_URL=https://app.example.com
```

4. Configure `TRUSTED_PROXIES` so the API trusts `X-Forwarded-For` from your reverse proxy and rate limits per client rather than per proxy:
   - With `docker-compose.prod.yml`, `TRUSTED_PROXIES` defaults to `caddy`.
   - With a host reverse proxy in front of `docker-compose.images.yml`, leave `TRUSTED_PROXIES` unset to trust the Compose network gateway, or list your proxy's IP/CIDR/hostname explicitly.
   - If you also add a CDN or extra proxy hop in front of Caddy, list it in `TRUSTED_PROXIES` (and in your reverse proxy's trusted-proxy config; see [Client addresses](../self-host-production.md#client-addresses)).
5. If you run nginx instead of Caddy in front of `127.0.0.1:5173`, forward WebSocket upgrade headers (`Upgrade` and `Connection`) and `X-Forwarded-For` so `/api/devices/connect` and live notifications stay connected.

Minimal host Caddy example in front of `docker-compose.images.yml`:

```Caddyfile
app.example.com {
	reverse_proxy 127.0.0.1:5173
}
```

Verify from outside the VPS before pairing clients:

```bash
curl --fail https://app.example.com/health
```

## Option 2: Home machine over a tunnel or private network

Use this when the server runs on a desktop, mini-PC, or home NAS behind NAT with no open inbound firewall ports.

### Tunnel (public HTTPS hostname, no open ports)

Run a reverse tunnel daemon (such as Cloudflare Tunnel or a self-hosted tunnel to a small relay) that terminates TLS for `https://app.example.com` and forwards to `http://127.0.0.1:5173` on the home machine:

1. Start the Compose stack bound to loopback (`ANVIQ_WEB_BIND=127.0.0.1`).
2. Point the tunnel ingress for `app.example.com` at `http://127.0.0.1:5173` with WebSocket support enabled.
3. Set the same four values in `.env`:

```env
ANVIQ_HOST=app.example.com
WEB_ORIGIN=https://app.example.com
BETTER_AUTH_URL=https://app.example.com
API_URL=https://app.example.com
```

4. If the tunnel adds a login gate that requires service-token headers, configure those headers in the desktop app's server setup and the mobile app's **Server → Headers** screen (see [Apps and clients](../self-host-clients.md#connect-mobile-clients)).

### Private network (Tailscale / WireGuard)

Use this when only your own devices should be able to reach the server at all:

1. Give the home server a real hostname with a publicly trusted TLS certificate (for example, a Let's Encrypt certificate issued via DNS-01 challenge, or Tailscale HTTPS certificates) and terminate TLS with a reverse proxy forwarding to `127.0.0.1:5173`.
2. Set `ANVIQ_HOST`, `WEB_ORIGIN`, `BETTER_AUTH_URL`, and `API_URL` to that `https://` origin.
3. If you also reach the web UI by a second hostname (such as a LAN or tailnet alias), add it to `ANVIQ_ALLOWED_HOSTS` so Vite preview accepts its `Host` header, while keeping clients pointed at the canonical `https://` origin.

> Self-signed certificates are rejected by iOS, Android, and Electron. Use a certificate from a CA your phone and laptop already trust.

## Connecting every client

- **Browser:** Open `https://app.example.com` and sign in.
- **Desktop app:** Choose **Existing instance**, enter `https://app.example.com`, sign in, and enable **Let bots use this computer** in Settings if you want bots on the server to use that machine. The desktop connects outbound over `wss://app.example.com/api/devices/connect`; no inbound port is needed on the laptop.
- **Mobile app:** Open **Server** on the sign-in screen (or use a server link), enter `https://app.example.com`, and sign in.
