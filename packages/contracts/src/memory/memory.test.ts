import { describe, expect, it } from "vitest";
import { diffLines } from "./memory-diff.js";
import { layoutGraph } from "./memory-graph-layout.js";
import { batchNotes, prepareNoteImport } from "./memory-import.js";
import {
  buildMemoryGraph,
  linkWikilinks,
  parseWikilinks,
  resolveWikilink,
  rewriteRenamedLinks,
  splitFrontmatter,
} from "./memory-links.js";
import { normalizeMemoryPath } from "./memory-path.js";
import { buildNoteTree } from "./memory-tree.js";

describe("normalizeMemoryPath", () => {
  it("accepts vault style paths and rejects escapes", () => {
    expect(normalizeMemoryPath(String.raw`People\Ana.md`)).toEqual({
      ok: true,
      path: "People/Ana.md",
    });
    expect(normalizeMemoryPath("../x.md")).toEqual({ ok: false, problem: "unsafe" });
    expect(normalizeMemoryPath("a//b.md")).toEqual({ ok: false, problem: "unsafe" });
    expect(normalizeMemoryPath("notes.txt")).toEqual({ ok: false, problem: "not-markdown" });
    expect(normalizeMemoryPath("MEMORY.md")).toEqual({ ok: false, problem: "reserved" });
  });
});

describe("wikilinks", () => {
  it("parses aliases and headings and skips code and embeds", () => {
    const links = parseWikilinks(
      "See [[Ana|her]] and [[Plan#Goals]]. `[[code]]` ![[image.png]]\n```\n[[fenced]]\n```",
    );
    expect(links.map((link) => [link.target, link.alias, link.heading])).toEqual([
      ["Ana", "her", undefined],
      ["Plan", undefined, "Goals"],
    ]);
  });

  it("resolves by name, case and folder, shallowest first", () => {
    const docs = [
      { id: "1", path: "deep/er/Ana.md" },
      { id: "2", path: "People/Ana.md" },
      { id: "3", path: "Ana.md" },
    ];
    expect(resolveWikilink("ana", docs)?.id).toBe("3");
    expect(resolveWikilink("People/ana", docs)?.id).toBe("2");
    expect(resolveWikilink("nobody", docs)).toBeUndefined();
  });

  it("builds edges, backlinks and unresolved links", () => {
    const graph = buildMemoryGraph([
      { id: "a", path: "A.md", content: "[[B]] [[Missing]] [[A]]" },
      { id: "b", path: "B.md", content: "[[A]]" },
    ]);
    expect(graph.edges).toEqual([
      { from: "a", to: "b" },
      { from: "b", to: "a" },
    ]);
    expect(graph.backlinks.get("b")).toEqual(["a"]);
    expect(graph.unresolved.get("a")).toEqual(["Missing"]);
    expect(graph.nodes.find((node) => node.id === "a")?.degree).toBe(2);
  });

  it("splits frontmatter", () => {
    expect(splitFrontmatter("---\ntags: x\n---\nBody")).toEqual({
      frontmatter: "---\ntags: x\n---\n",
      body: "Body",
    });
    expect(splitFrontmatter("Body").frontmatter).toBe("");
  });
});

describe("diffLines", () => {
  it("marks added and removed lines", () => {
    const diff = diffLines("a\nb\nc", "a\nx\nc\nd");
    expect(diff).toEqual([
      { kind: "same", text: "a" },
      { kind: "remove", text: "b" },
      { kind: "add", text: "x" },
      { kind: "same", text: "c" },
      { kind: "add", text: "d" },
    ]);
  });

  it("handles empty sides and huge inputs", () => {
    expect(diffLines("", "a")).toEqual([{ kind: "add", text: "a" }]);
    const big = Array.from({ length: 2500 }, (_, i) => `a${i}`).join("\n");
    const other = Array.from({ length: 2500 }, (_, i) => `b${i}`).join("\n");
    expect(diffLines(big, other)).toHaveLength(5000);
  });
});

describe("batchNotes", () => {
  it("keeps each request under the count and byte limits", () => {
    const small = Array.from({ length: 250 }, (_, i) => ({ path: `n${i}.md`, content: "x" }));
    expect(batchNotes(small).map((batch) => batch.length)).toEqual([100, 100, 50]);
    const large = Array.from({ length: 3 }, (_, i) => ({
      path: `b${i}.md`,
      content: "y".repeat(2 * 1024 * 1024),
    }));
    expect(batchNotes(large).map((batch) => batch.length)).toEqual([2, 1]);
  });
});

describe("prepareNoteImport", () => {
  it("drops app folders, attachments and the shared root, and reports the rest", () => {
    const { notes, rejected } = prepareNoteImport([
      { path: "Vault/.config/app.json", content: "{}" },
      { path: "Vault/Daily/2026-01-01.md", content: "hi" },
      { path: "Vault/pic.png", content: "" },
      { path: "Vault/MEMORY.md", content: "x" },
      { path: "Vault/Daily/2026-01-01.MD", content: "dup" },
    ]);
    expect(notes).toEqual([{ path: "Daily/2026-01-01.md", content: "hi" }]);
    expect(rejected.map((entry) => entry.reason).sort()).toEqual([
      "duplicate",
      "not-note",
      "reserved",
    ]);
  });
});

describe("linkWikilinks", () => {
  it("links resolved notes and leaves the label of missing ones", () => {
    expect(
      linkWikilinks("Ask [[Ana|Ana V]] about [[Nobody]]. `[[Ana]]`", [
        { id: "x1", path: "Ana.md" },
      ]),
    ).toBe("Ask [Ana V](page:x1) about Nobody. `[[Ana]]`");
  });
});

describe("layoutGraph", () => {
  it("is deterministic, stays inside the box and pulls linked notes closer", () => {
    const ids = ["a", "b", "c", "d"];
    const edges = [{ from: "a", to: "b" }];
    const first = layoutGraph(ids, edges, 400, 300);
    expect(layoutGraph(ids, edges, 400, 300)).toEqual(first);
    for (const node of first) {
      expect(node.x).toBeGreaterThanOrEqual(12);
      expect(node.x).toBeLessThanOrEqual(388);
    }
    const at = (id: string) => first.find((node) => node.id === id) as { x: number; y: number };
    const gap = (p: string, q: string) => Math.hypot(at(p).x - at(q).x, at(p).y - at(q).y);
    expect(gap("a", "b")).toBeLessThan(gap("a", "c"));
  });
});

describe("rewriteRenamedLinks", () => {
  const docs = [
    { id: "a", path: "People/Ana.md" },
    { id: "b", path: "Daily/one.md" },
  ];
  it("points bare, folder, alias and heading links at the new name", () => {
    const text = "[[Ana]] [[People/Ana|her]] [[ana#Notes]] [[Other]] `[[Ana]]`";
    expect(rewriteRenamedLinks(text, docs, "a", "People/Ana Voss.md")).toBe(
      "[[Ana Voss]] [[People/Ana Voss|her]] [[Ana Voss#Notes]] [[Other]] `[[Ana]]`",
    );
  });
  it("uses the full path when the bare name would now lead elsewhere", () => {
    const withClash = [...docs, { id: "c", path: "Ana Voss.md" }];
    expect(rewriteRenamedLinks("[[Ana]]", withClash, "a", "People/Ana Voss.md")).toBe(
      "[[People/Ana Voss]]",
    );
  });
});

describe("note limits and names", () => {
  it("refuses a name that is only an extension and an index that differs in case", () => {
    expect(normalizeMemoryPath("folder/.md")).toEqual({ ok: false, problem: "unsafe" });
    expect(normalizeMemoryPath("memory.md")).toEqual({ ok: false, problem: "reserved" });
  });

  it("leaves out a file the picker did not read, even though it has no text", () => {
    const { notes, rejected } = prepareNoteImport([
      { path: "big.md", content: "", unread: true },
      { path: "ok.md", content: "Hi" },
    ]);
    expect(notes.map((note) => note.path)).toEqual(["ok.md"]);
    expect(rejected).toEqual([{ path: "big.md", reason: "too-large" }]);
  });

  it("keeps labels away from the edge of the picture", () => {
    const placed = layoutGraph(["a", "b", "c"], [], 300, 200);
    for (const node of placed) {
      expect(node.x).toBeGreaterThanOrEqual(36);
      expect(node.x).toBeLessThanOrEqual(264);
      expect(node.y).toBeGreaterThanOrEqual(24);
    }
  });
});

describe("buildNoteTree", () => {
  it("puts a folder row before the notes inside it and nests deeper folders", () => {
    const rows = buildNoteTree([
      { path: "b.md" },
      { path: "People/Ana.md" },
      { path: "People/Team/Lead.md" },
      { path: "a.md" },
    ]);
    expect(rows.map((row) => [row.kind, row.name, row.depth])).toEqual([
      ["note", "a.md", 0],
      ["note", "b.md", 0],
      ["folder", "People", 0],
      ["note", "Ana.md", 1],
      ["folder", "Team", 1],
      ["note", "Lead.md", 2],
    ]);
  });
});
