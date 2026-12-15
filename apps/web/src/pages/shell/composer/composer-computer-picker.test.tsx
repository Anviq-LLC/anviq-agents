// @vitest-environment jsdom

import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import type { ReactNode } from "react";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listUserDevices } from "../../../lib/auth/user-devices";
import { createQueryRoot as createRoot } from "../../../lib/query/query-root.test-support";
import { ComposerComputerPicker } from "./composer-computer-picker";

const setComputer = vi.fn();
const toastError = vi.fn();

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    t: (strings: TemplateStringsArray, ...values: unknown[]) =>
      strings.reduce((text, part, index) => text + part + (values[index] ?? ""), ""),
  }),
  Trans: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@anviq/ui-web", () => ({
  OptionSelect: ({
    id,
    value,
    options,
    disabled,
    onValueChange,
    "data-testid": testId,
  }: {
    id?: string;
    value: string | null;
    options: readonly { value: string; label: string; disabled?: boolean }[];
    disabled?: boolean;
    onValueChange: (value: string) => void;
    "data-testid"?: string;
  }) => (
    <div id={id} data-testid={testId} data-value={value ?? ""} data-disabled={String(disabled)}>
      {options.map((option) => (
        <button
          key={option.value || "hosted"}
          type="button"
          disabled={disabled || option.disabled}
          data-option-value={option.value}
          onClick={() => onValueChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  ),
  toast: { error: (...args: unknown[]) => toastError(...args) },
}));
vi.mock("../../../lib/auth/user-devices", () => ({
  listUserDevices: vi.fn(),
}));
vi.mock("../../../lib/query/rpc", () => {
  const rpc = { threads: { setComputer: (...args: unknown[]) => setComputer(...args) } };
  return { rpc, rpcForSpace: () => rpc, createSpaceRpc: () => rpc, selectedSpaceId: () => null };
});

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  i18n.load("en", {});
  i18n.activate("en");
  vi.clearAllMocks();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

function renderPicker(computerDeviceId: string | null, onSaved = vi.fn()) {
  return act(async () =>
    root.render(
      <I18nProvider i18n={i18n}>
        <ComposerComputerPicker
          botId="bot-1"
          computerDeviceId={computerDeviceId}
          onSaved={onSaved}
        />
      </I18nProvider>,
    ),
  );
}

describe("ComposerComputerPicker", () => {
  it("stays hidden when the user has no paired devices", async () => {
    vi.mocked(listUserDevices).mockResolvedValue([]);
    await renderPicker(null);
    expect(host.innerHTML).toBe("");
  });

  it("labels the picker Run on, lists connected devices without raw ids, and saves selection", async () => {
    vi.mocked(listUserDevices).mockResolvedValue([
      { deviceId: "dev-raw-1", name: "Work Laptop", connected: true },
      { deviceId: "dev-raw-2", name: "Offline PC", connected: false },
    ]);
    setComputer.mockResolvedValue({ ok: true, computerDeviceId: "dev-raw-1" });
    const onSaved = vi.fn();

    await renderPicker(null, onSaved);
    await act(async () => {
      await vi.waitFor(() =>
        expect(host.querySelector('[data-testid="composer-computer-picker"]')).not.toBeNull(),
      );
    });

    expect(host.textContent).toContain("Run on");
    expect(host.textContent).toContain("Hosted computer");
    expect(host.textContent).toContain("Work Laptop");
    expect(host.textContent).not.toContain("Offline PC");
    expect(host.textContent).not.toContain("dev-raw-1");

    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-option-value="dev-raw-1"]')?.click();
    });
    expect(setComputer).toHaveBeenCalledWith({ botId: "bot-1", deviceId: "dev-raw-1" });
    expect(onSaved).toHaveBeenCalledWith("dev-raw-1");
  });

  it("shows a removed computer label without raw id and allows switching back to Hosted", async () => {
    vi.mocked(listUserDevices).mockResolvedValue([]);
    setComputer.mockResolvedValue({ ok: true, computerDeviceId: null });
    const onSaved = vi.fn();

    await renderPicker("revoked-raw-id", onSaved);
    await vi.waitFor(() =>
      expect(host.querySelector('[data-testid="composer-computer-picker"]')).not.toBeNull(),
    );

    expect(host.textContent).toContain("Removed computer");
    expect(host.textContent).not.toContain("revoked-raw-id");

    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-option-value=""]')?.click();
    });
    expect(setComputer).toHaveBeenCalledWith({ botId: "bot-1", deviceId: null });
    expect(onSaved).toHaveBeenCalledWith(null);
  });
});
