import { HOSTED_COMPUTER_VALUE } from "@anviq/core";
import { describe, expect, it } from "vitest";

import { computerMenuActionId, parseComputerMenuActionId } from "./computer-menu-action";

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
