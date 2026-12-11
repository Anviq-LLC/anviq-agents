import { MEMORY_INDEX_PATH } from "../bots/bot-memory.js";

export const MEMORY_NOTE_MAX_BYTES = 256 * 1024;
export const MEMORY_PATH_MAX_LENGTH = 200;

export type MemoryPathProblem = "empty" | "too-long" | "not-markdown" | "unsafe" | "reserved";

/** A note path is relative, uses forward slashes and ends in .md, so a vault maps onto it as is. */
export function normalizeMemoryPath(
  input: string,
): { ok: true; path: string } | { ok: false; problem: MemoryPathProblem } {
  const path = input
    .trim()
    .replaceAll("\\", "/")
    .replace(/^\.?\/+/, "");
  if (!path) return { ok: false, problem: "empty" };
  if (path.length > MEMORY_PATH_MAX_LENGTH) return { ok: false, problem: "too-long" };
  if (!/\.md$/i.test(path)) return { ok: false, problem: "not-markdown" };
  const parts = path.split("/");
  const unsafe = parts.some(
    (part) =>
      part === "" ||
      part === "." ||
      part === ".." ||
      /^\.md$/i.test(part) ||
      [...part].some((char) => (char.codePointAt(0) ?? 0) < 32),
  );
  if (unsafe) return { ok: false, problem: "unsafe" };
  if (path.toLowerCase() === MEMORY_INDEX_PATH.toLowerCase())
    return { ok: false, problem: "reserved" };
  return { ok: true, path };
}

export function noteTitle(path: string): string {
  const name = path.split("/").at(-1) ?? path;
  return name.replace(/\.md$/i, "");
}
