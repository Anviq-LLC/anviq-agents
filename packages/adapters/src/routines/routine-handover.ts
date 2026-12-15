import type { JobPublisher } from "@anviq/adapter-kit";
import type { PrismaClient } from "@anviq/db";
import { getLogger } from "@anviq/logging";
import { clearRoutineBackoff } from "./routine-backoff.js";

/**
 * After a routine changes hands: occurrences queued but not yet started run with the new owner's
 * accounts, and backoff earned on the previous owner's does not hold them back. A run already
 * under way finishes as the person who started it. The edit is already saved, so a failure here
 * is logged, not reported: an occurrence left behind runs as the member who queued it.
 */
export async function finishRoutineHandover(
  deps: { prisma: PrismaClient; jobs: JobPublisher },
  routine: { id: string; previousUserId: string; userId: string },
): Promise<void> {
  try {
    await moveQueuedRuns(deps.prisma, routine);
  } catch (error) {
    getLogger().error("routine.handover", error);
  }
  // Only while the routine is still theirs, like the move above.
  await clearRoutineBackoff(deps, { routineId: routine.id, userId: routine.userId });
}

async function moveQueuedRuns(
  prisma: PrismaClient,
  routine: { id: string; previousUserId: string; userId: string },
): Promise<void> {
  const moved = await prisma.run.updateManyAndReturn({
    // Only while the routine is still theirs: a later edit's handover wins over a late one.
    where: {
      routineId: routine.id,
      userId: routine.previousUserId,
      status: "queued",
      routine: { userId: routine.userId },
    },
    data: { userId: routine.userId },
    select: { taskId: true },
  });
  if (moved.length > 0) {
    // A task's prompt is sealed under its owner, so it is written again for the new one.
    const tasks = await prisma.task.findMany({
      where: { id: { in: moved.map((run) => run.taskId) } },
      select: { id: true, prompt: true },
    });
    for (const { id, prompt } of tasks) {
      await prisma.task.update({ where: { id }, data: { userId: routine.userId, prompt } });
    }
  }
}
