import type { UserDeviceGateway } from "@anviq/adapters";
import type { Actor } from "@anviq/contracts";
import { ClientError } from "@anviq/core";
import type { PrismaClient } from "@anviq/db";
import { runAsSystem } from "@anviq/db";
import { resolveThreadTarget } from "./thread-target.js";

/** Sets or clears the paired user computer chosen for a private bot conversation. */
export async function setThreadComputer(
  deps: {
    prisma: PrismaClient;
    userDevices?: Pick<UserDeviceGateway, "list">;
    resolveTarget?: typeof resolveThreadTarget;
  },
  actor: Actor,
  input: { botId: string; deviceId: string | null },
) {
  const target = await (deps.resolveTarget ?? resolveThreadTarget)(deps.prisma, actor, {
    botId: input.botId,
  });
  if (target.kind !== "bot" || target.bot.userId !== actor.userId) {
    throw new ClientError("FORBIDDEN", "Only the bot owner can choose a computer");
  }
  if (input.deviceId !== null) {
    const stored = await runAsSystem("verify selected user device", () =>
      deps.prisma.userDevice.findFirst({
        where: { id: input.deviceId!, userId: actor.userId, revokedAt: null },
        select: { id: true },
      }),
    );
    const found =
      Boolean(stored) ||
      Boolean(
        deps.userDevices &&
          (await deps.userDevices.list(actor.userId)).some(
            (entry) => entry.deviceId === input.deviceId,
          ),
      );
    if (!found) {
      throw new ClientError("NOT_FOUND", "Computer not found");
    }
  }
  await deps.prisma.thread.update({
    where: { id: target.threadId },
    data: { computerDeviceId: input.deviceId },
  });
  return { ok: true as const, computerDeviceId: input.deviceId };
}
