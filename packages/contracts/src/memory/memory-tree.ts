export type NoteTreeRow<T> =
  | { kind: "folder"; key: string; name: string; depth: number }
  | { kind: "note"; doc: T; name: string; depth: number };

/** Notes in path order, with a folder row wherever the path enters a folder not yet shown. */
export function buildNoteTree<T extends { path: string }>(docs: readonly T[]): NoteTreeRow<T>[] {
  const sorted = [...docs].sort((a, b) => a.path.toLowerCase().localeCompare(b.path.toLowerCase()));
  const rows: NoteTreeRow<T>[] = [];
  let open: string[] = [];
  for (const doc of sorted) {
    const parts = doc.path.split("/");
    const folders = parts.slice(0, -1);
    let shared = 0;
    while (shared < open.length && shared < folders.length && open[shared] === folders[shared]) {
      shared += 1;
    }
    for (let depth = shared; depth < folders.length; depth += 1) {
      rows.push({
        kind: "folder",
        key: folders.slice(0, depth + 1).join("/"),
        name: folders[depth] as string,
        depth,
      });
    }
    open = folders;
    rows.push({ kind: "note", doc, name: parts.at(-1) as string, depth: folders.length });
  }
  return rows;
}

/** Notes of several owners together: each owner's folder tree under a heading, shared notes first. */
export function buildOwnerTree<T extends { path: string; botId: string | null }>(
  docs: readonly T[],
  botNames: ReadonlyMap<string, string>,
  sharedName: string,
): NoteTreeRow<T>[] {
  const groups = new Map<string, T[]>();
  for (const doc of docs)
    groups.set(doc.botId ?? "", [...(groups.get(doc.botId ?? "") ?? []), doc]);
  const owners = [...groups.entries()].map(([key, group]) => ({
    key,
    name: key ? (botNames.get(key) ?? "") : sharedName,
    group,
  }));
  owners.sort((a, b) => (a.key ? 1 : 0) - (b.key ? 1 : 0) || a.name.localeCompare(b.name));
  return owners.flatMap(({ key, name, group }) => [
    { kind: "folder" as const, key: `owner:${key}`, name, depth: 0 },
    ...buildNoteTree(group).map((row) => ({ ...row, depth: row.depth + 1 })),
  ]);
}
