import { MemoryRevisionConflictError } from "@anviq/adapter-kit";
import type { Actor, MemoryImportResult, MemoryRevisionEntry } from "@anviq/contracts";
import {
  MEMORY_HISTORY_LIMIT,
  MEMORY_INDEX_PATH,
  normalizeMemoryPath,
  rewriteRenamedLinks,
} from "@anviq/contracts";
import { ClientError } from "@anviq/core";
import { IsolationError } from "@anviq/db";
import type { RouterContext } from "./context.js";

type Deps = RouterContext["deps"];
type Scope = "bot" | "user";

export class MemoryPathError extends ClientError {
  constructor(problem: string) {
    super("BAD_REQUEST", `That is not a usable note path (${problem}).`, "MEMORY_PATH_INVALID");
  }
}

export class MemoryNoteExistsError extends ClientError {
  constructor(path: string) {
    super("CONFLICT", `${path} already exists.`, "MEMORY_NOTE_EXISTS");
  }
}

const adapterContext = (actor: Actor) => ({
  operationId: "mem",
  traceId: "mem",
  spaceId: actor.spaceId,
  userId: actor.userId,
  signal: new AbortController().signal,
});

function checkedPath(input: string): string {
  const result = normalizeMemoryPath(input);
  if (!result.ok) throw new MemoryPathError(result.problem);
  return result.path;
}

/** Links match names without regard to case, so two paths that differ only in case clash. */
async function pathTaken(
  deps: Deps,
  actor: Actor,
  scope: string,
  botId: string | null | undefined,
  path: string,
  exceptId?: string,
): Promise<boolean> {
  const found = await deps.prisma.memoryDocument.findFirst({
    where: {
      spaceId: actor.spaceId,
      scope,
      botId: botId ?? null,
      path: { equals: path, mode: "insensitive" },
      ...(exceptId ? { id: { not: exceptId } } : {}),
    },
    select: { id: true },
  });
  return found !== null;
}

/** A new note, refused when its path already holds one. */
export async function createNote(
  deps: Deps,
  actor: Actor,
  input: { scope: Scope; botId?: string; path: string; content: string },
  assertBot: (botId: string) => Promise<unknown>,
) {
  const path = checkedPath(input.path);
  if (input.scope === "bot") {
    if (!input.botId) throw new MemoryPathError("a bot note needs its bot");
    await assertBot(input.botId);
  }
  const botId = input.scope === "bot" ? input.botId : undefined;
  if (await pathTaken(deps, actor, input.scope, botId, path)) throw new MemoryNoteExistsError(path);
  try {
    const saved = await deps.memory.commit(
      {
        scope: input.scope,
        botId,
        path,
        content: input.content,
        expectedRevision: 0,
        authorUserId: actor.userId,
      },
      adapterContext(actor),
    );
    return { saved, path, botId };
  } catch (error) {
    if (error instanceof MemoryRevisionConflictError) throw new MemoryNoteExistsError(path);
    throw error;
  }
}

/** Moves a note to a new path and points the links in the other notes at it. */
export async function renameNote(deps: Deps, actor: Actor, documentId: string, nextPath: string) {
  const path = checkedPath(nextPath);
  const doc = await deps.prisma.memoryDocument.findFirst({
    where: { id: documentId, spaceId: actor.spaceId },
  });
  if (!doc) throw new IsolationError();
  if (doc.path === MEMORY_INDEX_PATH) throw new MemoryPathError("the index cannot be renamed");
  if (doc.path === path) return doc;
  if (await pathTaken(deps, actor, doc.scope, doc.botId, path, doc.id)) {
    throw new MemoryNoteExistsError(path);
  }
  const siblings = await deps.prisma.memoryDocument.findMany({
    where: { spaceId: actor.spaceId, scope: doc.scope, botId: doc.botId },
    select: { id: true, path: true, content: true, revision: true },
  });
  const renamed = await deps.prisma.memoryDocument.update({
    where: { id: doc.id },
    data: { path },
  });
  for (const other of siblings) {
    const content = rewriteRenamedLinks(other.content, siblings, doc.id, path);
    if (content === other.content) continue;
    try {
      await deps.memory.commit(
        {
          scope: doc.scope as Scope,
          botId: doc.botId ?? undefined,
          path: other.id === doc.id ? path : other.path,
          content,
          expectedRevision: other.revision,
          authorUserId: actor.userId,
        },
        adapterContext(actor),
      );
    } catch (error) {
      // A note edited meanwhile keeps its old link; the next rename or edit can fix it.
      if (!(error instanceof MemoryRevisionConflictError)) throw error;
    }
  }
  return renamed;
}

/** Adds each note whose path is free; existing notes are never overwritten. */
export async function importNotes(
  deps: Deps,
  actor: Actor,
  input: { scope: Scope; botId?: string; notes: { path: string; content: string }[] },
  assertBot: (botId: string) => Promise<unknown>,
): Promise<MemoryImportResult> {
  if (input.scope === "bot") {
    if (!input.botId) throw new MemoryPathError("a bot note needs its bot");
    await assertBot(input.botId);
  }
  const botId = input.scope === "bot" ? input.botId : undefined;
  const result: MemoryImportResult = { created: 0, skipped: [] };
  for (const note of input.notes) {
    const checked = normalizeMemoryPath(note.path);
    if (!checked.ok) {
      result.skipped.push({ path: note.path, reason: "invalid" });
      continue;
    }
    if (await pathTaken(deps, actor, input.scope, botId, checked.path)) {
      result.skipped.push({ path: checked.path, reason: "exists" });
      continue;
    }
    try {
      await deps.memory.commit(
        {
          scope: input.scope,
          botId,
          path: checked.path,
          content: note.content,
          expectedRevision: 0,
          authorUserId: actor.userId,
        },
        adapterContext(actor),
      );
      result.created += 1;
    } catch (error) {
      if (!(error instanceof MemoryRevisionConflictError)) throw error;
      result.skipped.push({ path: checked.path, reason: "exists" });
    }
  }
  return result;
}

/** What a document looked like each time it was saved, and who saved it. */
export async function noteHistory(
  deps: Deps,
  actor: Actor,
  documentId: string,
): Promise<MemoryRevisionEntry[]> {
  const doc = await deps.prisma.memoryDocument.findFirst({
    where: { id: documentId, spaceId: actor.spaceId },
    select: { id: true },
  });
  if (!doc) throw new IsolationError();
  const revisions = await deps.prisma.memoryRevision.findMany({
    where: { documentId: doc.id },
    orderBy: { revision: "desc" },
    take: MEMORY_HISTORY_LIMIT,
  });
  const runIds = revisions.flatMap((entry) => (entry.sourceRunId ? [entry.sourceRunId] : []));
  const runs = runIds.length
    ? await deps.prisma.run.findMany({
        where: { id: { in: runIds }, spaceId: actor.spaceId },
        select: { id: true, bot: { select: { name: true } } },
      })
    : [];
  const botByRun = new Map(runs.map((run) => [run.id, run.bot.name]));
  const peers = [
    ...new Set(revisions.flatMap((entry) => (entry.authorUserId ? [entry.authorUserId] : []))),
  ].filter((id) => id !== actor.userId);
  const members = peers.length
    ? await deps.prisma.spaceMember.findMany({
        where: { spaceId: actor.spaceId, userId: { in: peers } },
        select: { userId: true, member: { select: { user: { select: { name: true } } } } },
      })
    : [];
  const nameByUser = new Map(members.map((row) => [row.userId, row.member.user.name]));
  return revisions.map((entry) => ({
    revision: entry.revision,
    content: entry.content,
    createdAt: entry.createdAt.toISOString(),
    author: entry.sourceRunId
      ? { kind: "bot", name: botByRun.get(entry.sourceRunId) ?? "" }
      : entry.authorUserId
        ? entry.authorUserId === actor.userId
          ? { kind: "you" }
          : { kind: "teammate", name: nameByUser.get(entry.authorUserId) ?? "" }
        : { kind: "unknown" },
  }));
}
