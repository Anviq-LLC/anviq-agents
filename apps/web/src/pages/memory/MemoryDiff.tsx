import { diffLines } from "@anviq/contracts";
import { useMemo } from "react";

/** What changed between two versions of a note, line by line. */
export function MemoryDiff({ before, after }: { before: string; after: string }) {
  const lines = useMemo(() => diffLines(before, after), [before, after]);
  return (
    <pre
      className="max-h-64 overflow-auto rounded-lg bg-muted/50 p-2 font-mono text-body-sm whitespace-pre-wrap"
      dir="auto"
    >
      {lines.map((line, index) => (
        <div
          // The same line can repeat, so the place in the diff is its identity.
          key={index}
          className={
            line.kind === "add"
              ? "text-success"
              : line.kind === "remove"
                ? "text-foreground/70 line-through"
                : "text-muted-foreground"
          }
        >
          {line.kind === "add" ? "+ " : line.kind === "remove" ? "- " : "  "}
          {line.text}
        </div>
      ))}
    </pre>
  );
}
