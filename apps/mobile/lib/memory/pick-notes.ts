import type { NoteImportFile } from "@anviq/contracts";
import { MEMORY_NOTE_MAX_BYTES } from "@anviq/contracts";
import * as DocumentPicker from "expo-document-picker";
import { File } from "expo-file-system";
import { unzipSync } from "fflate";

const MAX_ZIP_BYTES = 100 * 1024 * 1024;

/**
 * Markdown files or a zip of a vault, picked and read on this device; null when the person
 * cancels. The copies the picker makes are deleted once read.
 */
export async function pickNoteFiles(): Promise<NoteImportFile[] | null> {
  const picked = await DocumentPicker.getDocumentAsync({
    type: [
      "text/markdown",
      "text/plain",
      "application/zip",
      "application/x-zip-compressed",
      "application/octet-stream",
    ],
    multiple: true,
    copyToCacheDirectory: true,
  });
  if (picked.canceled || !picked.assets?.length) return null;
  const notes: NoteImportFile[] = [];
  for (const asset of picked.assets) {
    const file = new File(asset.uri);
    try {
      if (/\.zip$/i.test(asset.name)) {
        if (file.size > MAX_ZIP_BYTES) continue;
        let total = 0;
        const entries = unzipSync(new Uint8Array(await file.arrayBuffer()), {
          // Only notes of a sane size are opened, and the archive may unpack to this much.
          filter: (entry) => {
            if (!/\.md$/i.test(entry.name) || entry.originalSize > MEMORY_NOTE_MAX_BYTES)
              return false;
            total += entry.originalSize;
            return total <= MAX_ZIP_BYTES;
          },
        });
        for (const [path, bytes] of Object.entries(entries)) {
          notes.push({ path, content: new TextDecoder().decode(bytes) });
        }
      } else {
        const isNote = /\.md$/i.test(asset.name) && file.size <= MEMORY_NOTE_MAX_BYTES;
        notes.push({ path: asset.name, content: isNote ? await file.text() : "" });
      }
    } finally {
      try {
        file.delete();
      } catch {
        // Already gone; the cache is the system's to clear.
      }
    }
  }
  return notes;
}
