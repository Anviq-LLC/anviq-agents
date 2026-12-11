import { ChatMarkdown } from "@anviq/chat-ui/web";
import type { MemoryDocument } from "@anviq/contracts";
import {
  isDeletableMemoryDocument,
  linkWikilinks,
  noteTitle,
  splitFrontmatter,
} from "@anviq/contracts";
import { Button, Textarea } from "@anviq/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { useMemo, useState } from "react";
import { MemoryDiff } from "./MemoryDiff";
import { MemoryHistory } from "./MemoryHistory";

const fieldClass = "mt-2 w-full font-mono text-body-sm leading-relaxed";

/**
 * One open note: read with its links followed, or edited. When someone else saves it first, the
 * edit stays here beside the newer text until its author picks which one stands.
 */
export function MemoryNotePanel({
  doc,
  docs,
  draft,
  onDraft,
  busy,
  newer,
  backlinks,
  confirmingDelete,
  onSave,
  onClose,
  onDelete,
  onOpenNote,
  onRename,
  onUseNewer,
  onSaveMine,
}: {
  doc: MemoryDocument;
  docs: readonly MemoryDocument[];
  draft: string;
  onDraft: (content: string) => void;
  busy: boolean;
  /** The saved text when it moved on from the version this edit started from. */
  newer: MemoryDocument | undefined;
  backlinks: readonly MemoryDocument[];
  confirmingDelete: boolean;
  onSave: () => void;
  onClose: () => void;
  onDelete: () => void;
  onOpenNote: (id: string) => void;
  onRename: (path: string) => void;
  onUseNewer: () => void;
  onSaveMine: () => void;
}) {
  const { t } = useLingui();
  const [editing, setEditing] = useState(doc.content === "" || draft !== doc.content);
  const [showHistory, setShowHistory] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const dirty = draft !== doc.content;
  const readable = useMemo(() => linkWikilinks(splitFrontmatter(draft).body, docs), [draft, docs]);
  const canRename = isDeletableMemoryDocument(doc.path);

  return (
    <div className="space-y-2 pb-2">
      {newer ? (
        <div role="alert" className="space-y-2 rounded-lg border border-border p-2.5">
          <p className="text-body-sm text-destructive">
            <Trans>This note changed while you were editing.</Trans>
          </p>
          <MemoryDiff before={newer.content} after={draft} />
          <div className="flex gap-2">
            <Button
              variant="secondary"
              size="sm"
              type="button"
              disabled={busy}
              onClick={onUseNewer}
            >
              <Trans>Use latest</Trans>
            </Button>
            <Button variant="ghost" size="sm" type="button" disabled={busy} onClick={onSaveMine}>
              <Trans>Save mine</Trans>
            </Button>
          </div>
        </div>
      ) : null}

      {renaming !== null ? (
        <form
          className="flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            onRename(renaming);
            setRenaming(null);
          }}
        >
          <input
            aria-label={t`Note name`}
            value={renaming}
            onChange={(event) => setRenaming(event.target.value)}
            className="min-w-0 flex-1 rounded-lg border border-input bg-transparent px-2 py-1 text-body"
            dir="auto"
          />
          <Button size="sm" type="submit" variant="secondary" disabled={busy || !renaming.trim()}>
            <Trans>Rename</Trans>
          </Button>
          <Button size="sm" type="button" variant="ghost" onClick={() => setRenaming(null)}>
            <Trans>Cancel</Trans>
          </Button>
        </form>
      ) : null}

      {editing ? (
        <Textarea
          aria-label={doc.path}
          disabled={busy}
          value={draft}
          onChange={(event) => onDraft(event.target.value)}
          rows={Math.min(16, Math.max(4, draft.split("\n").length + 1))}
          className={fieldClass}
          dir="auto"
        />
      ) : (
        <div className="mt-2 rounded-lg bg-muted/30 p-3" dir="auto" data-testid="memory-note-view">
          <ChatMarkdown onOpenPage={onOpenNote}>{readable}</ChatMarkdown>
        </div>
      )}

      {backlinks.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1 text-body-sm text-muted-foreground">
          <span>
            <Trans>Linked from</Trans>
          </span>
          {backlinks.map((link) => (
            <Button
              key={link.id}
              variant="ghost"
              size="xs"
              type="button"
              onClick={() => onOpenNote(link.id)}
            >
              {noteTitle(link.path)}
            </Button>
          ))}
        </div>
      ) : null}

      <div className="flex flex-wrap gap-2">
        {editing ? (
          <Button
            variant="secondary"
            size="sm"
            type="button"
            disabled={busy || !dirty || Boolean(newer)}
            onClick={onSave}
          >
            <Trans>Save</Trans>
          </Button>
        ) : (
          <Button variant="secondary" size="sm" type="button" onClick={() => setEditing(true)}>
            <Trans>Edit</Trans>
          </Button>
        )}
        <Button variant="ghost" type="button" disabled={busy} onClick={onClose} size="sm">
          {editing ? <Trans>Cancel</Trans> : <Trans>Close</Trans>}
        </Button>
        <Button
          variant="ghost"
          type="button"
          size="sm"
          aria-expanded={showHistory}
          onClick={() => setShowHistory((open) => !open)}
        >
          <Trans>History</Trans>
        </Button>
        {canRename ? (
          <Button
            variant="ghost"
            type="button"
            size="sm"
            disabled={busy}
            onClick={() => setRenaming(doc.path.replace(/\.md$/i, ""))}
          >
            <Trans>Rename</Trans>
          </Button>
        ) : null}
        {isDeletableMemoryDocument(doc.path) ? (
          <Button
            variant="ghost"
            type="button"
            disabled={busy}
            onClick={onDelete}
            size="sm"
            className="ml-auto text-destructive"
          >
            {confirmingDelete ? <Trans>Confirm delete</Trans> : <Trans>Delete</Trans>}
          </Button>
        ) : null}
      </div>

      {showHistory ? (
        <MemoryHistory
          documentId={doc.id}
          onRestore={(content) => {
            onDraft(content);
            setEditing(true);
            setShowHistory(false);
          }}
        />
      ) : null}
    </div>
  );
}
