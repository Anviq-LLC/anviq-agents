import type { Actor } from "@anviq/contracts";
import { ClientError } from "@anviq/core";
import type { PrismaClient } from "@anviq/db";

export async function requireSpaceMembership(prisma: PrismaClient, actor: Actor) {
  const member = await prisma.spaceMember.findUnique({
    where: { spaceId_userId: { spaceId: actor.spaceId, userId: actor.userId } },
    select: { userId: true },
  });
  if (!member) throw new ClientError("FORBIDDEN", "Not a member of this Space");
}
