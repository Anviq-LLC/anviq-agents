# Desktop server-only setup

On first launch (without a saved `setup.json` or `ANVIQ_WEB_URL`), the desktop app opens directly to the server address setup window instead of connecting to a hosted cloud URL.

## Behavior

- **Direct server address prompt:** Setup asks for the server's `https://` address (plus optional custom headers behind the `Headers` disclosure for access proxies), with `Check connection` and `Continue`.
- **No cloud or local Docker wizard:** The upstream `Anviq Agents Cloud` and `This computer` Docker stack choices are removed from the setup UI; pairing this computer with bots is handled directly inside the connected app.
- **Change server and recovery:** Reopening setup from the application menu or after an unreachable saved server prefills the saved server address and headers so the user can edit or reconnect.
