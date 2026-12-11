import { noteTitle } from "./memory-path.js";

export type WikiLink = {
  /** The text between the brackets before any `|` or `#`. */
  target: string;
  heading?: string;
  alias?: string;
  start: number;
  end: number;
};

const FENCE = /(```|~~~)[\s\S]*?(?:\1|$)|`[^`\n]*`/g;
const WIKILINK = /(?<!!)\[\[([^[\]\n|#]+?)(?:#([^[\]\n|]+?))?(?:\|([^[\]\n]+?))?\]\]/g;

/** Every `[[target]]`, `[[target|alias]]` and `[[target#heading]]` outside code. */
export function parseWikilinks(content: string): WikiLink[] {
  const masked = content.replace(FENCE, (code) => " ".repeat(code.length));
  const links: WikiLink[] = [];
  for (const match of masked.matchAll(WIKILINK)) {
    const target = match[1]?.trim();
    if (!target) continue;
    links.push({
      target,
      heading: match[2]?.trim(),
      alias: match[3]?.trim(),
      start: match.index ?? 0,
      end: (match.index ?? 0) + match[0].length,
    });
  }
  return links;
}

const key = (value: string) => value.replace(/\.md$/i, "").toLowerCase();

type Named = { id: string; path: string };

/**
 * Resolves a link the way a vault does: a name with a folder matches the whole path, a bare name
 * matches any note with that name, and the shallowest one wins when several do.
 */
export function resolveWikilink<T extends Named>(
  target: string,
  docs: readonly T[],
): T | undefined {
  const wanted = key(target.replaceAll("\\", "/"));
  const matches = docs.filter((doc) => {
    const path = key(doc.path);
    return wanted.includes("/") ? path === wanted : (path.split("/").at(-1) ?? path) === wanted;
  });
  return matches.sort((a, b) => a.path.split("/").length - b.path.split("/").length)[0];
}

export type MemoryGraph = {
  nodes: { id: string; path: string; title: string; degree: number }[];
  edges: { from: string; to: string }[];
  backlinks: ReadonlyMap<string, string[]>;
  unresolved: ReadonlyMap<string, string[]>;
};

/** The link structure of a set of notes: who links to whom, and which links lead nowhere. */
export function buildMemoryGraph(docs: readonly (Named & { content: string })[]): MemoryGraph {
  const edges = new Map<string, { from: string; to: string }>();
  const backlinks = new Map<string, string[]>();
  const unresolved = new Map<string, string[]>();
  for (const doc of docs) {
    for (const link of parseWikilinks(doc.content)) {
      const found = resolveWikilink(link.target, docs);
      if (!found) {
        const missing = unresolved.get(doc.id) ?? [];
        if (!missing.includes(link.target)) missing.push(link.target);
        unresolved.set(doc.id, missing);
        continue;
      }
      if (found.id === doc.id) continue;
      edges.set(`${doc.id}>${found.id}`, { from: doc.id, to: found.id });
      const from = backlinks.get(found.id) ?? [];
      if (!from.includes(doc.id)) from.push(doc.id);
      backlinks.set(found.id, from);
    }
  }
  const degree = new Map<string, number>();
  for (const { from, to } of edges.values()) {
    degree.set(from, (degree.get(from) ?? 0) + 1);
    degree.set(to, (degree.get(to) ?? 0) + 1);
  }
  return {
    nodes: docs.map((doc) => ({
      id: doc.id,
      path: doc.path,
      title: noteTitle(doc.path),
      degree: degree.get(doc.id) ?? 0,
    })),
    edges: [...edges.values()],
    backlinks,
    unresolved,
  };
}

/**
 * The note with every link that led to the renamed note pointed at its new path. A bare name stays
 * bare unless the new name would now lead to another note; alias and heading are kept.
 */
export function rewriteRenamedLinks(
  content: string,
  docs: readonly Named[],
  renamedId: string,
  newPath: string,
): string {
  const after = docs.map((doc) => (doc.id === renamedId ? { ...doc, path: newPath } : doc));
  const full = newPath.replace(/.md$/i, "");
  const base = full.split("/").at(-1) ?? full;
  let result = content;
  for (const link of parseWikilinks(content).reverse()) {
    if (resolveWikilink(link.target, docs)?.id !== renamedId) continue;
    const bare = !/[/]/.test(link.target);
    const target = bare && resolveWikilink(base, after)?.id === renamedId ? base : full;
    const text = `[[${target}${link.heading ? `#${link.heading}` : ""}${link.alias ? `|${link.alias}` : ""}]]`;
    result = result.slice(0, link.start) + text + result.slice(link.end);
  }
  return result;
}

/** Hides a leading `---` YAML block, which a vault uses for properties, from the reading view. */
export function splitFrontmatter(content: string): { frontmatter: string; body: string } {
  const match = /^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/.exec(content);
  return match
    ? { frontmatter: match[0], body: content.slice(match[0].length) }
    : { frontmatter: "", body: content };
}

/**
 * The note as markdown with each `[[link]]` that leads to a note turned into a `page:<id>` link
 * the renderer can open; one that leads nowhere keeps only its label.
 */
export function linkWikilinks(content: string, docs: readonly Named[]): string {
  let out = content;
  for (const link of parseWikilinks(content).reverse()) {
    const found = resolveWikilink(link.target, docs);
    const label = (link.alias ?? link.target).replace(/[[\]]/g, "");
    out = `${out.slice(0, link.start)}${found ? `[${label}](page:${found.id})` : label}${out.slice(link.end)}`;
  }
  return out;
}
