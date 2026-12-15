import { HOSTED_COMPUTER_VALUE } from "@anviq/core";
import { describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => ({ Alert: { alert: vi.fn() } }));
vi.mock("../account/user-devices", () => ({ listUserDevices: vi.fn() }));
vi.mock("../api/api", () => ({ currentApiBase: () => "https://example.test" }));
vi.mock("../api/session", () => ({ currentSessionGeneration: () => 1 }));
vi.mock("../query/query", () => ({ useSave: vi.fn() }));
vi.mock("../query/screen-query", () => ({ useScreenQuery: vi.fn() }));

import { computerMenuActionId, parseComputerMenuActionId } from "./composer-computer";

describe("composer computer menu action ids", () => {
  it("round-trips the hosted default and paired device ids without collision", () => {
    const hostedId = computerMenuActionId(HOSTED_COMPUTER_VALUE);
    expect(hostedId).toBe("hosted");
    expect(parseComputerMenuActionId(hostedId)).toBe(HOSTED_COMPUTER_VALUE);

    const deviceId = computerMenuActionId("hosted");
    expect(deviceId).toBe("device:hosted");
    expect(parseComputerMenuActionId(deviceId)).toBe("hosted");
  });

  it("ignores unknown menu action ids", () => {
    expect(parseComputerMenuActionId("other")).toBeNull();
  });
});
