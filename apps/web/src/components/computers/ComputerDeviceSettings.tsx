import type {
  AnviqDesktop,
  DeviceAccessPermissions,
  DevicePermissionPatch,
  UserDeviceSummary,
} from "@anviq/contracts";
import { secureHttpOrigin } from "@anviq/contracts/network-host";
import { Button, Label, Switch } from "@anviq/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { Trash2 } from "lucide-react";
import { useCallback, useEffect, useId, useState } from "react";
import { listUserDevices, removeUserDevice } from "../../lib/auth/user-devices";
import { desktopBridge } from "../../lib/platform/desktop";
import { useSave } from "../../lib/query/query";
import { rpc } from "../../lib/query/rpc";
import { SettingsGroup, SettingsRow } from "../settings/SettingsRows";

type ThisComputer = {
  allowed: boolean;
  setAllowed: (allowed: boolean) => Promise<unknown>;
  permissions?: DeviceAccessPermissions;
  setPermissions?: (patch: DevicePermissionPatch) => Promise<unknown>;
  pickFolder?: () => Promise<unknown>;
};

/** A remote server pairs this computer; the app-managed local stack runs bots on it directly. */
async function thisComputerAccess(desktop: AnviqDesktop | undefined): Promise<ThisComputer | null> {
  const device = desktop?.device;
  const paired = await device?.state().catch(() => null);
  if (device && paired) {
    return {
      allowed: paired.allowed,
      setAllowed: device.setAllowed,
      permissions: paired.permissions,
      setPermissions: device.setPermissions,
      pickFolder: device.pickFolder,
    };
  }
  const computer = desktop?.computer;
  if (!computer?.managesHostChoice) return null;
  const me = await rpc.me();
  if (!me.canChooseHostComputer) return null;
  return {
    allowed: me.computerHost === "this-mac",
    setAllowed: (allowed) => (allowed ? computer.requestAccess() : computer.revokeAccess()),
  };
}

/**
 * A private-LAN HTTP page never becomes the paired computer. `select` drops that origin, so a
 * switch here would call `setAllowed` and do nothing.
 */
function plainHttpDesktop(desktop: AnviqDesktop | undefined): boolean {
  if (!desktop?.device || typeof window === "undefined") return false;
  return secureHttpOrigin(window.location.origin) === null;
}

export function ComputerDeviceSettings() {
  const { t } = useLingui();
  const desktop = desktopBridge();
  const plainHttp = plainHttpDesktop(desktop);
  const [devices, setDevices] = useState<UserDeviceSummary[]>([]);
  const [thisComputer, setThisComputer] = useState<ThisComputer | null>(null);
  const switchId = useId();
  const shellSwitchId = useId();
  const screenSwitchId = useId();
  const controlSwitchId = useId();

  const load = useCallback(async () => {
    const [listed, local] = await Promise.all([
      listUserDevices().catch(() => null),
      // A failed profile read keeps the last known switch rather than hiding it.
      thisComputerAccess(desktop).catch(() => undefined),
    ]);
    if (listed) setDevices(listed);
    if (local !== undefined) setThisComputer(local);
  }, [desktop]);

  useEffect(() => {
    void load();
  }, [load]);

  // Neither change goes through the API: one is the desktop app's, the other a device route.
  const change = useSave({
    save: async ({ action }: { action: () => Promise<unknown>; failure: string }) => {
      try {
        await action();
      } finally {
        await load();
      }
    },
  });
  const pending = change.pending;

  if (devices.length === 0 && !thisComputer && !plainHttp) return null;

  return (
    <SettingsGroup title={<Trans>Computers</Trans>} data-testid="computer-devices">
      {plainHttp ? (
        <p className="px-4 py-3 text-body-sm text-muted-foreground">
          <Trans>Plain HTTP does not pair this computer. Use HTTPS, or a loopback server.</Trans>
        </p>
      ) : thisComputer ? (
        <>
          <SettingsRow
            label={
              <Label htmlFor={switchId} className="text-body font-normal text-foreground">
                <Trans>Let bots use this computer</Trans>
              </Label>
            }
            control={
              <Switch
                id={switchId}
                data-testid="this-computer-toggle"
                checked={thisComputer.allowed}
                disabled={pending}
                onCheckedChange={(allowed) =>
                  change.run({
                    action: () => thisComputer.setAllowed(allowed),
                    failure: t`Could not change`,
                  })
                }
              />
            }
          />
          {thisComputer.allowed && thisComputer.permissions && thisComputer.setPermissions ? (
            <>
              <SettingsRow
                label={
                  <Label htmlFor={shellSwitchId} className="text-body font-normal text-foreground">
                    <Trans>Terminal & files</Trans>
                  </Label>
                }
                control={
                  <Switch
                    id={shellSwitchId}
                    data-testid="this-computer-shell-toggle"
                    checked={thisComputer.permissions.shell}
                    disabled={pending}
                    onCheckedChange={(shell) =>
                      change.run({
                        action: () => thisComputer.setPermissions!({ shell }),
                        failure: t`Could not change`,
                      })
                    }
                  />
                }
              />
              {thisComputer.permissions.shell && thisComputer.pickFolder ? (
                <SettingsRow
                  label={
                    <div className="min-w-0">
                      <p className="text-body font-normal text-foreground">
                        <Trans>Allowed folder</Trans>
                      </p>
                      <p
                        className="mt-0.5 truncate font-mono text-body-sm text-muted-foreground"
                        data-testid="this-computer-allowed-folder"
                      >
                        {thisComputer.permissions.allowedFolder ?? <Trans>Home folder</Trans>}
                      </p>
                    </div>
                  }
                  control={
                    <div className="flex items-center gap-2">
                      {thisComputer.permissions.allowedFolder ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          data-testid="this-computer-reset-folder"
                          disabled={pending}
                          onClick={() =>
                            change.run({
                              action: () => thisComputer.setPermissions!({ resetFolder: true }),
                              failure: t`Could not change`,
                            })
                          }
                        >
                          <Trans>Reset</Trans>
                        </Button>
                      ) : null}
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        data-testid="this-computer-pick-folder"
                        disabled={pending}
                        onClick={() =>
                          change.run({
                            action: () => thisComputer.pickFolder!(),
                            failure: t`Could not change`,
                          })
                        }
                      >
                        <Trans>Choose</Trans>
                      </Button>
                    </div>
                  }
                />
              ) : null}
              <SettingsRow
                label={
                  <Label htmlFor={screenSwitchId} className="text-body font-normal text-foreground">
                    <Trans>See screen</Trans>
                  </Label>
                }
                control={
                  <Switch
                    id={screenSwitchId}
                    data-testid="this-computer-screen-toggle"
                    checked={thisComputer.permissions.screen}
                    disabled={pending}
                    onCheckedChange={(screen) =>
                      change.run({
                        action: () => thisComputer.setPermissions!({ screen }),
                        failure: t`Could not change`,
                      })
                    }
                  />
                }
              />
              <SettingsRow
                label={
                  <Label
                    htmlFor={controlSwitchId}
                    className="text-body font-normal text-foreground"
                  >
                    <Trans>Control mouse & keyboard</Trans>
                  </Label>
                }
                control={
                  <Switch
                    id={controlSwitchId}
                    data-testid="this-computer-control-toggle"
                    checked={thisComputer.permissions.control}
                    disabled={pending}
                    onCheckedChange={(control) =>
                      change.run({
                        action: () => thisComputer.setPermissions!({ control }),
                        failure: t`Could not change`,
                      })
                    }
                  />
                }
              />
            </>
          ) : null}
        </>
      ) : null}
      {devices.map((device) => (
        <SettingsRow
          key={device.deviceId}
          label={
            <p className="flex min-w-0 items-baseline gap-2">
              <span className="truncate">{device.name}</span>
              <span className="shrink-0 text-body-sm text-muted-foreground">
                {device.connected ? (
                  device.bound ? (
                    <Trans>Bound to bots</Trans>
                  ) : (
                    <Trans>Connected</Trans>
                  )
                ) : (
                  <Trans>Offline</Trans>
                )}
              </span>
            </p>
          }
          control={
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t`Remove ${device.name}`}
              disabled={pending}
              className="text-destructive hover:text-destructive"
              onClick={() =>
                change.run({
                  action: () => removeUserDevice(device.deviceId),
                  failure: t`Could not remove`,
                })
              }
            >
              <Trash2 />
            </Button>
          }
        />
      ))}
      {change.error ? (
        <p role="alert" className="px-4 py-3 text-body-sm text-destructive">
          {change.input?.failure}
        </p>
      ) : null}
    </SettingsGroup>
  );
}
