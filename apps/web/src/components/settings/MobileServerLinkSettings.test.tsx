// @vitest-environment jsdom

import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import type { ComponentProps, ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MobileServerLinkSettings } from "./MobileServerLinkSettings";

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    t: (strings: TemplateStringsArray, ...values: unknown[]) =>
      strings.reduce((text, part, index) => text + part + (values[index] ?? ""), ""),
  }),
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
  vi.restoreAllMocks();
});

async function renderSettings(origin: string) {
  await act(async () => {
    root.render(
      <I18nProvider i18n={i18n}>
        <MobileServerLinkSettings origin={origin} />
      </I18nProvider>,
    );
  });
}

describe("MobileServerLinkSettings", () => {
  it("reveals QR code and copies an origin-only deep link for https servers", async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    await renderSettings("https://app.example.com");
    expect(host.querySelector('[data-testid="mobile-server-link-panel"]')).toBeNull();

    const toggle = host.querySelector(
      '[data-testid="mobile-server-link-toggle"]',
    ) as HTMLButtonElement;
    await act(async () => {
      toggle.click();
    });

    expect(host.querySelector('[data-testid="mobile-server-link-origin"]')?.textContent).toBe(
      "https://app.example.com",
    );
    expect(host.querySelector('svg[role="img"]')?.getAttribute("aria-label")).toContain(
      "https://app.example.com",
    );

    const copy = host.querySelector('[data-testid="mobile-server-link-copy"]') as HTMLButtonElement;
    await act(async () => {
      copy.click();
    });
    await vi.waitFor(() =>
      expect(writeText).toHaveBeenCalledWith(
        "anviq://add-server?url=https%3A%2F%2Fapp.example.com",
      ),
    );
  });

  it("hides itself on insecure public http origins", async () => {
    await renderSettings("http://app.example.com");
    expect(host.firstChild).toBeNull();
  });
});
