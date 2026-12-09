export type LineChange = { kind: "same" | "add" | "remove"; text: string };

/** Past this many line pairs the table would be slow, so the whole text is shown as replaced. */
const MAX_PAIRS = 4_000_000;

/** A line diff of two texts, for showing what an edit changed. */
export function diffLines(before: string, after: string): LineChange[] {
  const a = before === "" ? [] : before.split("\n");
  const b = after === "" ? [] : after.split("\n");
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA -= 1;
    endB -= 1;
  }
  const head = a.slice(0, start).map((text): LineChange => ({ kind: "same", text }));
  const tail = a.slice(endA).map((text): LineChange => ({ kind: "same", text }));
  const x = a.slice(start, endA);
  const y = b.slice(start, endB);
  if (x.length * y.length > MAX_PAIRS) {
    return [
      ...head,
      ...x.map((text): LineChange => ({ kind: "remove", text })),
      ...y.map((text): LineChange => ({ kind: "add", text })),
      ...tail,
    ];
  }
  const width = y.length + 1;
  const table = new Uint32Array((x.length + 1) * width);
  for (let i = x.length - 1; i >= 0; i -= 1) {
    for (let j = y.length - 1; j >= 0; j -= 1) {
      table[i * width + j] =
        x[i] === y[j]
          ? (table[(i + 1) * width + j + 1] ?? 0) + 1
          : Math.max(table[(i + 1) * width + j] ?? 0, table[i * width + j + 1] ?? 0);
    }
  }
  const middle: LineChange[] = [];
  let i = 0;
  let j = 0;
  while (i < x.length && j < y.length) {
    if (x[i] === y[j]) {
      middle.push({ kind: "same", text: x[i] as string });
      i += 1;
      j += 1;
    } else if ((table[(i + 1) * width + j] ?? 0) >= (table[i * width + j + 1] ?? 0)) {
      middle.push({ kind: "remove", text: x[i] as string });
      i += 1;
    } else {
      middle.push({ kind: "add", text: y[j] as string });
      j += 1;
    }
  }
  for (; i < x.length; i += 1) middle.push({ kind: "remove", text: x[i] as string });
  for (; j < y.length; j += 1) middle.push({ kind: "add", text: y[j] as string });
  return [...head, ...middle, ...tail];
}
