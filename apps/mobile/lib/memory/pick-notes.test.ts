import * as DocumentPicker from "expo-document-picker";
import { zipSync } from "fflate";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { pickNoteFiles } from "./pick-notes";

const files = vi.hoisted(() => ({
  bytes: new Map<string, Uint8Array>(),
  deleted: [] as string[],
}));
vi.mock("expo-document-picker", () => ({ getDocumentAsync: vi.fn() }));
vi.mock("expo-file-system", () => ({
  File: class {
    constructor(private readonly uri: string) {}
    get size() {
      return files.bytes.get(this.uri)?.length ?? 0;
    }
    async text() {
      return new TextDecoder().decode(files.bytes.get(this.uri));
    }
    async arrayBuffer() {
      const bytes = files.bytes.get(this.uri) ?? new Uint8Array();
      return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    }
    delete() {
      files.deleted.push(this.uri);
    }
  },
}));

const encode = (text: string) => new TextEncoder().encode(text);

function pick(assets: { uri: string; name: string }[]) {
  vi.mocked(DocumentPicker.getDocumentAsync).mockResolvedValue({
    canceled: false,
    assets: assets.map((asset) => ({ ...asset, lastModified: 0 })),
  } as DocumentPicker.DocumentPickerResult);
}

beforeEach(() => {
  files.bytes.clear();
  files.deleted.length = 0;
});

describe("pickNoteFiles", () => {
  it("reads picked markdown, leaves attachments unread, and deletes its copies", async () => {
    files.bytes.set("file:///a.md", encode("Hello"));
    files.bytes.set("file:///pic.png", encode("x"));
    pick([
      { uri: "file:///a.md", name: "a.md" },
      { uri: "file:///pic.png", name: "pic.png" },
    ]);
    expect(await pickNoteFiles()).toEqual([
      { path: "a.md", content: "Hello" },
      { path: "pic.png", content: "", unread: true },
    ]);
    expect(files.deleted).toEqual(["file:///a.md", "file:///pic.png"]);
  });

  it("opens only the notes of a vault zip", async () => {
    files.bytes.set(
      "file:///vault.zip",
      zipSync({
        "Vault/People/Ana.md": encode("About Ana"),
        "Vault/.config/app.json": encode("{}"),
        "Vault/pic.png": encode("x"),
      }),
    );
    pick([{ uri: "file:///vault.zip", name: "vault.zip" }]);
    const picked = await pickNoteFiles();
    expect(picked).toContainEqual({ path: "Vault/People/Ana.md", content: "About Ana" });
    expect(picked).toContainEqual({ path: "Vault/pic.png", content: "", unread: true });
    expect(picked?.filter((file) => file.content)).toHaveLength(1);
  });

  it("returns null when the person cancels", async () => {
    vi.mocked(DocumentPicker.getDocumentAsync).mockResolvedValue({ canceled: true, assets: null });
    expect(await pickNoteFiles()).toBeNull();
  });
});
