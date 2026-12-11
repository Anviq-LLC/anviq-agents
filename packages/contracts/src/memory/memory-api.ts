import * as z from "zod";
import { Id, MemoryScope } from "../ids.js";
import { MEMORY_IMPORT_BATCH, MEMORY_IMPORT_BATCH_BYTES } from "./memory-import.js";
import { MEMORY_NOTE_MAX_BYTES } from "./memory-path.js";

export const MEMORY_HISTORY_LIMIT = 50;

/** A note's text, at most MEMORY_NOTE_MAX_BYTES once encoded. */
export const NoteContent = z
  .string()
  .max(MEMORY_NOTE_MAX_BYTES)
  .refine((text) => new TextEncoder().encode(text).length <= MEMORY_NOTE_MAX_BYTES);

/** Who saved a revision: the reader, a teammate, a bot during a run, or nobody known (an import). */
export const MemoryRevisionAuthorSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("you") }),
  z.object({ kind: z.literal("teammate"), name: z.string() }),
  z.object({ kind: z.literal("bot"), name: z.string() }),
  z.object({ kind: z.literal("unknown") }),
]);
export type MemoryRevisionAuthor = z.infer<typeof MemoryRevisionAuthorSchema>;

export const MemoryRevisionEntrySchema = z.object({
  revision: z.number().int(),
  content: z.string(),
  createdAt: z.string(),
  author: MemoryRevisionAuthorSchema,
});
export type MemoryRevisionEntry = z.infer<typeof MemoryRevisionEntrySchema>;

export const MemoryCreateInput = z.object({
  scope: MemoryScope,
  botId: Id.optional(),
  path: z.string(),
  content: NoteContent.default(""),
});

export const MemoryRenameInput = z.object({ documentId: Id, path: z.string() });

export const MemoryImportInput = z.object({
  scope: MemoryScope,
  botId: Id.optional(),
  notes: z
    .array(z.object({ path: z.string(), content: NoteContent }))
    .min(1)
    .max(MEMORY_IMPORT_BATCH)
    .refine(
      (notes) =>
        notes.reduce((sum, note) => sum + new TextEncoder().encode(note.content).length, 0) <=
        MEMORY_IMPORT_BATCH_BYTES,
      "Too much text in one request",
    ),
});

export const MemoryImportResultSchema = z.object({
  created: z.number().int(),
  /** Notes left out: a path that already holds a note, or one that is not a valid note path. */
  skipped: z.array(z.object({ path: z.string(), reason: z.enum(["exists", "invalid"]) })),
});
export type MemoryImportResult = z.infer<typeof MemoryImportResultSchema>;
