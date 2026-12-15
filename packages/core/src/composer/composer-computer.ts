import type { UserDeviceSummary } from "@anviq/contracts";

/** Option value representing the bot's default hosted computer. */
export const HOSTED_COMPUTER_VALUE = "";

export type ChatComputerOption = {
  readonly value: string;
  readonly label: string;
  readonly available: boolean;
  readonly disabled?: boolean;
};

export type ChatComputerLabels = {
  readonly hosted: string;
  readonly offline: (name: string) => string;
  readonly removed: string;
};

export type ChatComputerState = {
  /** Shown only when the user has at least one paired device, or a saved choice to clear. */
  readonly visible: boolean;
  readonly value: string;
  readonly selectedLabel: string;
  readonly options: readonly ChatComputerOption[];
};

/**
 * Builds the "Run on" picker options for a private bot conversation. The hosted computer is
 * always first and is the default; connected paired devices follow. If a saved device is
 * currently offline or has been removed, it appears with a human-readable label (never a raw id)
 * so the person can see why runs will fail and switch back.
 */
export function buildChatComputerState({
  devices,
  selectedDeviceId,
  labels,
}: {
  devices: readonly UserDeviceSummary[];
  selectedDeviceId: string | null | undefined;
  labels: ChatComputerLabels;
}): ChatComputerState {
  const selected = selectedDeviceId ?? HOSTED_COMPUTER_VALUE;
  const visible = devices.length > 0 || selected !== HOSTED_COMPUTER_VALUE;
  const options: ChatComputerOption[] = [
    { value: HOSTED_COMPUTER_VALUE, label: labels.hosted, available: true },
  ];

  for (const device of devices) {
    if (!device.connected) continue;
    options.push({
      value: device.deviceId,
      label: device.name,
      available: true,
    });
  }

  if (selected !== HOSTED_COMPUTER_VALUE && !options.some((entry) => entry.value === selected)) {
    const matched = devices.find((device) => device.deviceId === selected);
    options.push({
      value: selected,
      label: matched ? labels.offline(matched.name) : labels.removed,
      available: false,
      disabled: true,
    });
  }

  const current = options.find((entry) => entry.value === selected) ?? options[0]!;
  return {
    visible,
    value: current.value,
    selectedLabel: current.label,
    options,
  };
}
