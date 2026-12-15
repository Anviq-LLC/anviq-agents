import { describe, expect, it } from "vitest";
import { buildChatComputerState, HOSTED_COMPUTER_VALUE } from "./composer-computer.js";

const labels = {
  hosted: "Hosted computer",
  offline: (name: string) => `${name} (Offline)`,
  removed: "Removed computer",
};

describe("buildChatComputerState", () => {
  it("stays hidden when the user has no paired devices and no saved choice", () => {
    const state = buildChatComputerState({ devices: [], selectedDeviceId: null, labels });
    expect(state.visible).toBe(false);
    expect(state.value).toBe(HOSTED_COMPUTER_VALUE);
    expect(state.selectedLabel).toBe("Hosted computer");
    expect(state.options).toEqual([
      { value: HOSTED_COMPUTER_VALUE, label: "Hosted computer", available: true },
    ]);
  });

  it("lists the hosted default followed by connected devices only", () => {
    const state = buildChatComputerState({
      devices: [
        { deviceId: "dev-1", name: "Work MacBook", connected: true },
        { deviceId: "dev-2", name: "Home Desktop", connected: false },
        { deviceId: "dev-3", name: "Studio Linux", connected: true },
      ],
      selectedDeviceId: null,
      labels,
    });
    expect(state.visible).toBe(true);
    expect(state.value).toBe(HOSTED_COMPUTER_VALUE);
    expect(state.options).toEqual([
      { value: HOSTED_COMPUTER_VALUE, label: "Hosted computer", available: true },
      { value: "dev-1", label: "Work MacBook", available: true },
      { value: "dev-3", label: "Studio Linux", available: true },
    ]);
  });

  it("shows a friendly offline label instead of a raw id when the chosen device is offline", () => {
    const state = buildChatComputerState({
      devices: [
        { deviceId: "dev-1", name: "Work MacBook", connected: true },
        { deviceId: "dev-2", name: "Home Desktop", connected: false },
      ],
      selectedDeviceId: "dev-2",
      labels,
    });
    expect(state.visible).toBe(true);
    expect(state.value).toBe("dev-2");
    expect(state.selectedLabel).toBe("Home Desktop (Offline)");
    expect(state.options.at(-1)).toEqual({
      value: "dev-2",
      label: "Home Desktop (Offline)",
      available: false,
      disabled: true,
    });
  });

  it("stays visible with a non-raw label when a chosen device was removed so the user can reset", () => {
    const state = buildChatComputerState({
      devices: [],
      selectedDeviceId: "revoked-id-123",
      labels,
    });
    expect(state.visible).toBe(true);
    expect(state.value).toBe("revoked-id-123");
    expect(state.selectedLabel).toBe("Removed computer");
    expect(state.options).toEqual([
      { value: HOSTED_COMPUTER_VALUE, label: "Hosted computer", available: true },
      {
        value: "revoked-id-123",
        label: "Removed computer",
        available: false,
        disabled: true,
      },
    ]);
  });
});
