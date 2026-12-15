# Connecting the mobile app with a server link

Signed-in users on the web app can open **Settings → General → Mobile app → Show QR** to display a QR code and copy an `anviq://add-server?url=<origin>` link.

- The link carries only the server's canonical origin (`https://...`, or `http://` on a private/loopback host). It never contains tokens, credentials, or extra parameters.
- Opening the link or scanning the QR code with the phone's camera opens a confirmation sheet in the mobile app (`apps/mobile/app/add-server.tsx`) showing the exact server address.
- The app never adds or switches servers silently: after explicit confirmation it probes `/rpc/health`, saves the server to `saved-servers` (deduplicated), and goes to sign-in on that server.
