import type { Actor } from "@anviq/contracts";
import { ClientError } from "@anviq/core";
import type { PrismaClient } from "@anviq/db";
import { describe, expect, it, vi } from "vitest";

const resolveThreadTarget = vi.fn();
vi.mock("@anviq/db", () => ({
  runAsSystem: <T>(_reason: string, work: () => T) => work(),
}));
vi.mock("./thread-target.js", () => ({
  resolveThreadTarget: (...args: unknown[]) => resolveThreadTarget(...args),
}));

import { setThreadComputer } from "./thread-computer.js";

const actor = { spaceId: "space-1", userId: "user-1" } as Actor;

describe("setThreadComputer", () => {
  function setup(botUserId = "user-1", device: { id: string } | null = { id: "device-1" }) {
    resolveThreadTarget.mockResolvedValue({
      kind: "bot",
      botId: "bot-1",
      threadId: "thread-1",
      bot: { id: "bot-1", userId: botUserId, name: "Helper", spaceId: "space-1" },
    });
    const deviceFindFirst = vi.fn().mockResolvedValue(device);
    const threadUpdate = vi.fn().mockResolvedValue({ id: "thread-1" });
    const prisma = {
      userDevice: { findFirst: deviceFindFirst },
      thread: { update: threadUpdate },
    } as unknown as PrismaClient;
    return { deps: { prisma }, deviceFindFirst, threadUpdate };
  }

  it("saves the selected paired device on the bot owner's thread", async () => {
    const { deps, deviceFindFirst, threadUpdate } = setup();
    await expect(
      setThreadComputer(deps, actor, { botId: "bot-1", deviceId: "device-1" }),
    ).resolves.toEqual({ ok: true, computerDeviceId: "device-1" });
    expect(deviceFindFirst).toHaveBeenCalledWith({
      where: { id: "device-1", userId: "user-1", revokedAt: null },
      select: { id: true },
    });
    expect(threadUpdate).toHaveBeenCalledWith({
      where: { id: "thread-1" },
      data: { computerDeviceId: "device-1" },
    });
  });

  it("clears the choice back to Hosted computer without looking up a device", async () => {
    const { deps, deviceFindFirst, threadUpdate } = setup();
    await expect(
      setThreadComputer(deps, actor, { botId: "bot-1", deviceId: null }),
    ).resolves.toEqual({ ok: true, computerDeviceId: null });
    expect(deviceFindFirst).not.toHaveBeenCalled();
    expect(threadUpdate).toHaveBeenCalledWith({
      where: { id: "thread-1" },
      data: { computerDeviceId: null },
    });
  });

  it("rejects non-owners with FORBIDDEN", async () => {
    const { deps, threadUpdate } = setup("other-user");
    await expect(
      setThreadComputer(deps, actor, { botId: "bot-1", deviceId: "device-1" }),
    ).rejects.toMatchObject({ kind: "FORBIDDEN" });
    expect(threadUpdate).not.toHaveBeenCalled();
  });

  it("rejects unknown or revoked devices with NOT_FOUND", async () => {
    const { deps, threadUpdate } = setup("user-1", null);
    await expect(
      setThreadComputer(deps, actor, { botId: "bot-1", deviceId: "revoked-1" }),
    ).rejects.toThrow(ClientError);
    await expect(
      setThreadComputer(deps, actor, { botId: "bot-1", deviceId: "revoked-1" }),
    ).rejects.toMatchObject({ kind: "NOT_FOUND" });
    expect(threadUpdate).not.toHaveBeenCalled();
  });

  it("falls back to the userDevices gateway for non-DB devices like local host", async () => {
    const { deps, deviceFindFirst, threadUpdate } = setup("user-1", null);
    const list = vi
      .fn()
      .mockResolvedValue([{ deviceId: "this-computer", name: "This computer", connected: true }]);
    await expect(
      setThreadComputer({ ...deps, userDevices: { list } }, actor, {
        botId: "bot-1",
        deviceId: "this-computer",
      }),
    ).resolves.toEqual({ ok: true, computerDeviceId: "this-computer" });
    expect(deviceFindFirst).toHaveBeenCalledOnce();
    expect(list).toHaveBeenCalledWith("user-1");
    expect(threadUpdate).toHaveBeenCalledWith({
      where: { id: "thread-1" },
      data: { computerDeviceId: "this-computer" },
    });

    await expect(
      setThreadComputer({ ...deps, userDevices: { list } }, actor, {
        botId: "bot-1",
        deviceId: "missing-device",
      }),
    ).rejects.toMatchObject({ kind: "NOT_FOUND" });
  });
});
