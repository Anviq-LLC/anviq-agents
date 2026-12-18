import type { MemoryRevisionEntry } from "@anviq/contracts";
import { Button, Skeleton } from "@anviq/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Notice } from "../../components/Notice";
import { useSpaceQueries } from "../../lib/query/query";
import { MemoryDiff } from "./MemoryDiff";

/** Every saved version of a note, who saved it, and what each save changed. */
export function MemoryHistory({
  documentId,
  onRestore,
}: {
  documentId: string;
  onRestore: (content: string) => void;
}) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const history = useQuery(queries.memory.history.queryOptions({ input: { documentId } }));
  const [picked, setPicked] = useState<number | null>(null);
  const entries = history.data;

  function who(entry: MemoryRevisionEntry): string {
    switch (entry.author.kind) {
      case "you":
        return t`You`;
      case "teammate":
        return entry.author.name || t`A teammate`;
      case "bot":
        return entry.author.name || t`A bot`;
      default:
        return t`Earlier version`;
    }
  }

  if (history.isPending) return <Skeleton className="mt-2 h-10 w-full" />;
  if (!entries) {
    return (
      <Notice tone="error" className="mt-2">
        {t`Could not load`}
      </Notice>
    );
  }
  return (
    <ul
      className="mt-2 divide-y divide-border rounded-lg border border-border"
      data-testid="memory-history"
    >
      {entries.map((entry, index) => {
        const open = picked === entry.revision;
        return (
          <li key={entry.revision}>
            <Button
              variant="ghost"
              type="button"
              aria-expanded={open}
              onClick={() => setPicked(open ? null : entry.revision)}
              className="h-auto w-full justify-between whitespace-normal px-2.5 py-2 text-start"
            >
              <span className="text-body-sm text-foreground">{who(entry)}</span>
              <span className="text-body-sm text-muted-foreground">
                {new Date(entry.createdAt).toLocaleString()}
              </span>
            </Button>
            {open ? (
              <div className="space-y-2 px-2.5 pb-2.5">
                <MemoryDiff before={entries[index + 1]?.content ?? ""} after={entry.content} />
                {index > 0 ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    type="button"
                    onClick={() => onRestore(entry.content)}
                  >
                    <Trans>Restore this version</Trans>
                  </Button>
                ) : null}
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
