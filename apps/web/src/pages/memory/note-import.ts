import type { NoteImportFile } from "@anviq/contracts";
import { MEMORY_NOTE_MAX_BYTES } from "@anviq/contracts";

const MAX_ZIP_BYTES = 200 * 1024 * 1024;
const decoder = new TextDecoder();

/** Files picked from a vault folder, loose notes or a zip of a vault, as paths and text. */
export async function readNoteFiles(files: readonly File[]): Promise<NoteImportFile[]> {
  const notes: NoteImportFile[] = [];
  for (const file of files) {
    if (/\.zip$/i.test(file.name)) {
      const { unzipSync } = await import("fflate");
      let total = 0;
      const entries = unzipSync(new Uint8Array(await file.arrayBuffer()), {
        // Only notes of a sane size are opened, and the whole archive may unpack to this much.
        // The rest are listed unread, so the import counts them as left out.
        filter: (entry) => {
          if (entry.name.endsWith("/")) return false;
          const open =
            /\.md$/i.test(entry.name) &&
            entry.originalSize <= MEMORY_NOTE_MAX_BYTES &&
            total + entry.originalSize <= MAX_ZIP_BYTES;
          if (open) total += entry.originalSize;
          else notes.push({ path: entry.name, content: "", unread: true });
          return open;
        },
      });
      for (const [path, bytes] of Object.entries(entries)) {
        notes.push({ path, content: decoder.decode(bytes) });
      }
      continue;
    }
    const path = file.webkitRelativePath || file.name;
    // Attachments are never read; the import reports them as left out.
    const isNote = /\.md$/i.test(path) && file.size <= MEMORY_NOTE_MAX_BYTES;
    notes.push(isNote ? { path, content: await file.text() } : { path, content: "", unread: true });
  }
  return notes;
}
