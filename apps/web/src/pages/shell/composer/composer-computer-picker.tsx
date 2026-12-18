import { buildChatComputerState, HOSTED_COMPUTER_VALUE } from "@anviq/core";
import { FieldLabel, OptionSelect, toast } from "@anviq/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { useId } from "react";
import { listUserDevices } from "../../../lib/auth/user-devices";
import { useSave } from "../../../lib/query/query";
import { errorText } from "../../../lib/query/user-error";

/**
 * Lets the bot owner pick which computer runs this conversation: the hosted computer by default,
 * or one of their connected paired devices. Hidden when the user has no paired devices.
 */
export function ComposerComputerPicker({
  botId,
  computerDeviceId,
  disabled,
  onSaved,
}: {
  botId: string;
  computerDeviceId: string | null;
  disabled?: boolean;
  onSaved: (computerDeviceId: string | null) => void;
}) {
  const { t } = useLingui();
  const selectId = useId();
  const devices =
    useQuery({
      queryKey: ["user-devices"],
      queryFn: listUserDevices,
      staleTime: 30_000,
    }).data?.devices ?? [];
  const save = useSave({
    save: (deviceId: string | null, client) => client.threads.setComputer({ botId, deviceId }),
    onSaved: (saved) => onSaved(saved.computerDeviceId),
    onFailed: (error) => toast.error(errorText(error, t`Could not change computer`)),
  });

  const activeDeviceId = save.pending ? (save.input ?? null) : computerDeviceId;
  const state = buildChatComputerState({
    devices,
    selectedDeviceId: activeDeviceId,
    labels: {
      hosted: t`Hosted computer`,
      offline: (name) => t`${name} (Offline)`,
      removed: t`Removed computer`,
    },
  });

  if (!state.visible) return null;

  return (
    <div className="flex items-center gap-1.5" data-testid="composer-computer-picker">
      <FieldLabel htmlFor={selectId} className="shrink-0 text-body-xs text-muted-foreground">
        <Trans>Run on</Trans>
      </FieldLabel>
      <OptionSelect
        id={selectId}
        size="sm"
        value={state.value}
        options={state.options}
        disabled={disabled || save.pending}
        className="w-auto max-w-[11rem]"
        data-testid="composer-computer-select"
        onValueChange={(next) => {
          const deviceId = next === HOSTED_COMPUTER_VALUE ? null : next;
          if (deviceId !== activeDeviceId) save.run(deviceId);
        }}
      />
    </div>
  );
}
