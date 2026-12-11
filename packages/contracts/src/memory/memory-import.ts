import { MEMORY_NOTE_MAX_BYTES, normalizeMemoryPath } from "./memory-path.js";

export const MEMORY_IMPORT_MAX_FILES = 2000;
/** One request carries at most this many notes; larger vaults are sent in several. */
export const MEMORY_IMPORT_BATCH = 100;
/** One request carries at most this many bytes of notes. */
export const MEMORY_IMPORT_BATCH_BYTES = 4 * 1024 * 1024;
/** One import takes at most this many bytes of notes in all. */
export const MEMORY_IMPORT_MAX_BYTES = 40 * 1024 * 1024;

/** `unread` marks a file the picker skipped (too big, or past the archive limit): it has no text. */
export type NoteImportFile = { path: string; content: string; unread?: boolean };
export type NoteImportRejection = {
  path: string;
  reason: "not-note" | "too-large" | "unsafe-path" | "reserved" | "too-many" | "duplicate";
};

/** Folders a notes app keeps its own files in start with a dot, so no list of apps is needed. */
const skippedFolder = (part: string) => part.startsWith(".") || part === "node_modules";

const byteLength = (text: string) => new TextEncoder().encode(text).length;

/** The folder every file shares, which an exported vault zip adds around its contents. */
function commonRoot(paths: readonly string[]): string {
  const first = paths[0]?.split("/");
  if (!first || first.length < 2) return "";
  const root = first[0] as string;
  return paths.every((path) => path.startsWith(`${root}/`)) ? `${root}/` : "";
}

/**
 * Turns the files of an Obsidian vault into notes: only markdown outside the app's own folders,
 * paths relative to the vault, a shared top folder dropped. Attachments and settings are left out
 * and reported, nothing is rewritten.
 */
export function prepareNoteImport(files: readonly NoteImportFile[]): {
  notes: NoteImportFile[];
  rejected: NoteImportRejection[];
} {
  const rejected: NoteImportRejection[] = [];
  const cleaned = files.map((file) => ({
    ...file,
    path: file.path.replaceAll("\\", "/").replace(/^\.?\/+/, ""),
  }));
  const root = commonRoot(cleaned.map((file) => file.path));
  const notes: NoteImportFile[] = [];
  const seen = new Set<string>();
  let total = 0;
  for (const file of cleaned) {
    const path = file.path.slice(root.length);
    if (path.split("/").some(skippedFolder)) continue;
    if (!/\.md$/i.test(path)) {
      rejected.push({ path, reason: "not-note" });
      continue;
    }
    const normalized = normalizeMemoryPath(path);
    if (!normalized.ok) {
      rejected.push({
        path,
        reason: normalized.problem === "reserved" ? "reserved" : "unsafe-path",
      });
      continue;
    }
    const size = byteLength(file.content);
    if (file.unread || size > MEMORY_NOTE_MAX_BYTES) {
      rejected.push({ path, reason: "too-large" });
      continue;
    }
    if (seen.has(normalized.path.toLowerCase())) {
      rejected.push({ path, reason: "duplicate" });
      continue;
    }
    if (notes.length >= MEMORY_IMPORT_MAX_FILES || total + size > MEMORY_IMPORT_MAX_BYTES) {
      rejected.push({ path, reason: "too-many" });
      continue;
    }
    total += size;
    seen.add(normalized.path.toLowerCase());
    notes.push({ path: normalized.path, content: file.content });
  }
  return { notes, rejected };
}

/** Splits notes into requests that stay under both the count and the byte limit. */
export function batchNotes(notes: readonly NoteImportFile[]): NoteImportFile[][] {
  const batches: NoteImportFile[][] = [];
  let current: NoteImportFile[] = [];
  let bytes = 0;
  for (const note of notes) {
    const size = byteLength(note.content);
    if (
      current.length > 0 &&
      (current.length >= MEMORY_IMPORT_BATCH || bytes + size > MEMORY_IMPORT_BATCH_BYTES)
    ) {
      batches.push(current);
      current = [];
      bytes = 0;
    }
    current.push(note);
    bytes += size;
  }
  if (current.length > 0) batches.push(current);
  return batches;
}
