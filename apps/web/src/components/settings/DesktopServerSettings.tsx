import { Button } from "@anviq/ui-web";
import { Trans } from "@lingui/react/macro";
import { desktopBridge } from "../../lib/platform/desktop";
import { SettingsGroup, SettingsRow } from "./SettingsRows";

/**
 * Lets desktop app users see the current server and switch servers directly from Settings,
 * without relying on the hidden Windows menu bar.
 */
export function DesktopServerSettings({
  origin = typeof window !== "undefined" ? window.location.origin : "",
}: {
  origin?: string;
}) {
  const server = desktopBridge()?.server;
  if (!server) return null;

  return (
    <SettingsGroup title={<Trans>Server</Trans>} data-testid="desktop-server-settings">
      <SettingsRow
        label={
          <p
            className="truncate font-mono text-body-sm text-muted-foreground"
            data-testid="desktop-server-origin"
          >
            {origin}
          </p>
        }
        control={
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-testid="desktop-server-change"
            onClick={() => void server.change()}
          >
            <Trans>Change server</Trans>
          </Button>
        }
      />
    </SettingsGroup>
  );
}
