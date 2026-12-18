import type { ThreadMessage, ThreadSnapshot } from "@anviq/contracts";
import { callRunStatus, isRunWorking } from "@anviq/core";

/** A reply is only whole once its own run stopped; a streaming one would be clipped if spoken. */
export function isReplyFinished(thread: ThreadSnapshot | null, message: ThreadMessage) {
  const run = thread?.activeRuns?.find((run) => run.id === message.runId) ?? thread?.run;
  if (!run) return true;
  if (message.runId && message.runId !== run.id) return true;
  return !isRunWorking(run.status);
}

export function isRunActive(snapshot: ThreadSnapshot | null) {
  return isRunWorking(snapshot?.run?.status);
}

export function isRunWriting(
  thread: ThreadSnapshot | null,
  finishedRunIds: ReadonlySet<string>,
  runId: string,
) {
  return !finishedRunIds.has(runId) && isRunWorking(callRunStatus(thread, runId));
}

/** One sentence after another, with a full stop only where the first has no ending of its own. */
export function thenSay(first: string, next: string): string {
  return /[.!?…]["'”’)\]]*\s*$/.test(first) ? `${first.trimEnd()} ${next}` : `${first}. ${next}`;
}
