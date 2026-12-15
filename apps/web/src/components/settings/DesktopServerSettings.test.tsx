// @vitest-environment jsdom

import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import type { ComponentProps, ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DesktopServerSettings } from "./DesktopServerSettings";

vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => children,
}));

vi.mock("@anviq/ui-web", () => ({
  Button: ({
    variant: _variant,
    size: _size,
    ...props
  }: ComponentProps<"button"> & { variant?: string; size?: string }) => <button {...props} />,
}));

beforeAll(() => {
  i18n.load("en", {});
  i18n.activate("en");
});

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  host.remove();
  delete (window as { anviqDesktop?: unknown }).anviqDesktop;
  vi.restoreAllMocks();
});

async function renderSettings(origin = "https://app.example.com") {
  await act(async () => {
    root.render(
      <I18nProvider i18n={i18n}>
        <DesktopServerSettings origin={origin} />
      </I18nProvider>,
    );
  });
}

describe("DesktopServerSettings", () => {
  it("renders nothing outside the desktop app", async () => {
    await renderSettings();
    expect(host.firstChild).toBeNull();
  });

  it("shows the current server origin and invokes server.change in the desktop app", async () => {
    const change = vi.fn(async () => undefined);
    Object.defineProperty(window, "anviqDesktop", {
      value: { server: { change } },
      configurable: true,
    });

    await renderSettings("https://team.example.com");

    expect(host.querySelector('[data-testid="desktop-server-origin"]')?.textContent).toBe(
      "https://team.example.com",
    );
    const button = host.querySelector('[data-testid="desktop-server-change"]') as HTMLButtonElement;
    await act(async () => {
      button.click();
    });
    expect(change).toHaveBeenCalledTimes(1);
  });
});
