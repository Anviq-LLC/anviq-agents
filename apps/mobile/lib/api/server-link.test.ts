import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("expo-secure-store", () => ({
  getItemAsync: vi.fn(),
  setItemAsync: vi.fn(),
  deleteItemAsync: vi.fn(),
}));
vi.mock("./api", () => ({
  currentApiBase: vi.fn(() => "https://current.example.com"),
}));
vi.mock("./api-server", () => ({
  saveApiBase: vi.fn(async (url: string) => ({ ok: true as const, url })),
}));
vi.mock("./saved-servers", () => ({
  savedServers: vi.fn(() => []),
}));

import {
  confirmMobileServerLink,
  inspectMobileServerLink,
  isMobileServerLinkScreen,
  mobileServerLinkRoute,
} from "./server-link.js";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("inspectMobileServerLink", () => {
  const current = "https://current.example.com";
  const saved = [{ apiBase: "https://saved.example.com", headers: { "x-gate": "1" } }];

  it("accepts valid https and private-network http links and classifies duplicates", () => {
    expect(
      inspectMobileServerLink(
        "anviq://add-server?url=https%3A%2F%2Fnew.example.com",
        current,
        saved,
      ),
    ).toEqual({ ok: true, origin: "https://new.example.com", status: "new" });

    expect(
      inspectMobileServerLink(
        "anviq://add-server?url=https%3A%2F%2Fsaved.example.com",
        current,
        saved,
      ),
    ).toEqual({ ok: true, origin: "https://saved.example.com", status: "saved" });

    expect(
      inspectMobileServerLink(
        "anviq://add-server?url=https%3A%2F%2Fcurrent.example.com",
        current,
        saved,
      ),
    ).toEqual({ ok: true, origin: "https://current.example.com", status: "current" });

    expect(
      inspectMobileServerLink(
        "anviq://add-server?url=http%3A%2F%2F192.168.1.20%3A5173",
        current,
        saved,
      ),
    ).toEqual({ ok: true, origin: "http://192.168.1.20:5173", status: "new" });
  });

  it("rejects http on public hosts, malformed links, credentials, and extra parameters", () => {
    expect(
      inspectMobileServerLink(
        "anviq://add-server?url=http%3A%2F%2Fapp.example.com",
        current,
        saved,
      ),
    ).toEqual({ ok: false, error: "Public servers need https://" });

    expect(inspectMobileServerLink("", current, saved)).toMatchObject({ ok: false });
    expect(inspectMobileServerLink("anviq://add-server", current, saved)).toMatchObject({
      ok: false,
    });
    expect(
      inspectMobileServerLink(
        "anviq://add-server?url=https%3A%2F%2Fapp.example.com&token=leak",
        current,
        saved,
      ),
    ).toMatchObject({ ok: false });
    expect(
      inspectMobileServerLink(
        "anviq://add-server?url=https%3A%2F%2Fuser%3Apass%40app.example.com",
        current,
        saved,
      ),
    ).toMatchObject({ ok: false });
  });

  it("routes add-server links with the raw link preserved", () => {
    expect(isMobileServerLinkScreen("add-server")).toBe(true);
    expect(isMobileServerLinkScreen("server")).toBe(false);
    expect(mobileServerLinkRoute("anviq://add-server?url=https%3A%2F%2Fapp.example.com")).toBe(
      "/add-server?link=anviq%3A%2F%2Fadd-server%3Furl%3Dhttps%253A%252F%252Fapp.example.com",
    );
  });
});

describe("confirmMobileServerLink", () => {
  it("probes, saves, and preserves headers when switching to a duplicate saved server", async () => {
    const probe = vi.fn(async (url: string) => ({ ok: true as const, url }));
    const save = vi.fn(async (url: string) => ({ ok: true as const, url }));
    const confirmUnsentLoss = vi.fn(async () => true);

    const result = await confirmMobileServerLink("https://saved.example.com", {
      currentBase: () => "https://current.example.com",
      saved: () => [{ apiBase: "https://saved.example.com", headers: { "x-gate": "1" } }],
      probe,
      confirmUnsentLoss,
      save,
    });

    expect(result).toEqual({ ok: true, origin: "https://saved.example.com" });
    expect(probe).toHaveBeenCalledWith("https://saved.example.com", { "x-gate": "1" });
    expect(confirmUnsentLoss).toHaveBeenCalledOnce();
    expect(save).toHaveBeenCalledWith("https://saved.example.com", { "x-gate": "1" });
  });

  it("does not save when the probe fails or unsent-send warning is cancelled", async () => {
    const save = vi.fn(async (url: string) => ({ ok: true as const, url }));

    expect(
      await confirmMobileServerLink("https://bad.example.com", {
        currentBase: () => "https://current.example.com",
        saved: () => [],
        probe: async () => ({ ok: false, error: "Could not reach that server" }),
        save,
      }),
    ).toEqual({ ok: false, error: "Could not reach that server" });
    expect(save).not.toHaveBeenCalled();

    expect(
      await confirmMobileServerLink("https://new.example.com", {
        currentBase: () => "https://current.example.com",
        saved: () => [],
        probe: async (url) => ({ ok: true, url }),
        confirmUnsentLoss: async () => false,
        save,
      }),
    ).toEqual({ ok: false, cancelled: true });
    expect(save).not.toHaveBeenCalled();
  });
});
