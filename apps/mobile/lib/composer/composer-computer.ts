import type { UserDeviceSummary } from "@anviq/contracts";
import type { ChatComputerOption } from "@anviq/core";
import { buildChatComputerState, HOSTED_COMPUTER_VALUE } from "@anviq/core";
import { t } from "@lingui/core/macro";
import { Alert } from "react-native";
import { listUserDevices } from "../account/user-devices";
import { currentApiBase } from "../api/api";
import { currentSessionGeneration } from "../api/session";
import { taggedQueryKey, useSave } from "../query/query";
import { useScreenQuery } from "../query/screen-query";

export type ComposerComputer = {
  label: string;
  value: string;
  options: readonly ChatComputerOption[];
  disabled: boolean;
  onSelect: (value: string) => void;
};

function userDevicesQuery() {
  const queryKey = taggedQueryKey<UserDeviceSummary[]>([
    `server:${currentApiBase()}`,
    `session:${currentSessionGeneration()}`,
    "user-devices",
  ]);
  return {
    queryKey,
    queryFn: () => listUserDevices(),
  };
}

/**
 * The "Run on" computer picker for a private bot chat on mobile. Hidden when the signed-in user
 * has no paired devices (unless a saved choice is still set on the thread).
 */
export function useComposerComputer({
  botId,
  enabled,
  computerDeviceId,
  onSaved,
}: {
  botId: string | undefined;
  enabled: boolean;
  computerDeviceId: string | null;
  onSaved: (computerDeviceId: string | null) => void;
}): ComposerComputer | undefined {
  const active = enabled && Boolean(botId);
  const devices = useScreenQuery(userDevicesQuery(), { enabled: active }).data ?? [];
  const save = useSave({
    save: (deviceId: string | null, send) =>
      send("threads/setComputer", { botId: botId ?? "", deviceId }),
    onSaved: (saved) => onSaved(saved.computerDeviceId),
    onFailed: () => Alert.alert(t`Could not change computer`),
  });

  if (!active || !botId) return undefined;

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

  if (!state.visible) return undefined;

  return {
    label: state.selectedLabel,
    value: state.value,
    options: state.options,
    disabled: save.pending,
    onSelect: (next) => {
      const deviceId = next === HOSTED_COMPUTER_VALUE ? null : next;
      if (deviceId !== activeDeviceId) save.run(deviceId);
    },
  };
}
