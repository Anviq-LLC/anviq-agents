import type { MemoryImportResult } from "@anviq/contracts";
import { batchNotes, prepareNoteImport } from "@anviq/contracts";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  ListSearchInput,
} from "@anviq/ui-web";
import { Tooltip, TooltipContent, TooltipTrigger } from "@anviq/ui-web/components/ui/tooltip";
import { useLingui } from "@lingui/react/macro";
import { Network, Plus, Upload } from "lucide-react";
import { useRef } from "react";
import { useSave } from "../../lib/query/query";
import { readNoteFiles } from "./note-import";

export type ImportSummary = { created: number; existed: number; left: number };

/** Search the notes, start a new one, bring in a vault, or see how the notes link up. */
export function MemoryToolbar({
  query,
  onQuery,
  graphOpen,
  onToggleGraph,
  onNew,
  target,
  stale,
  onImported,
  readOnly = false,
}: {
  query: string;
  onQuery: (query: string) => void;
  graphOpen: boolean;
  onToggleGraph: () => void;
  onNew: () => void;
  target: { scope: "bot" | "user"; botId?: string };
  stale: readonly (readonly unknown[])[];
  onImported: (summary: ImportSummary) => void;
  /** Notes of several owners together can be read and edited, but a new one needs an owner. */
  readOnly?: boolean;
}) {
  const { t } = useLingui();
  const folder = useRef<HTMLInputElement>(null);
  const loose = useRef<HTMLInputElement>(null);
  const importer = useSave({
    save: async (files: File[], rpc): Promise<ImportSummary> => {
      const { notes, rejected } = prepareNoteImport(await readNoteFiles(files));
      let created = 0;
      let existed = 0;
      let left = rejected.length;
      for (const batch of batchNotes(notes)) {
        const result: MemoryImportResult = await rpc.memory.importNotes({
          ...target,
          notes: batch,
        });
        created += result.created;
        existed += result.skipped.filter((entry) => entry.reason === "exists").length;
        left += result.skipped.filter((entry) => entry.reason === "invalid").length;
      }
      return { created, existed, left };
    },
    stale: stale as never,
    onSaved: onImported,
  });

  function pick(event: React.ChangeEvent<HTMLInputElement>) {
    const files = [...(event.target.files ?? [])];
    event.target.value = "";
    if (files.length) importer.run(files);
  }

  const iconButton = (
    label: string,
    onClick: () => void,
    icon: React.ReactNode,
    pressed?: boolean,
  ) => (
    <Tooltip>
      <TooltipTrigger
        render={<Button variant={pressed ? "secondary" : "ghost"} size="icon-sm" />}
        aria-label={label}
        aria-pressed={pressed}
        onClick={onClick}
      >
        {icon}
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );

  return (
    <div className="mb-2 flex items-center gap-1">
      <div className="min-w-0 flex-1">
        <ListSearchInput
          query={query}
          setQuery={onQuery}
          label={t`Search notes`}
          placeholder={t`Search notes`}
        />
      </div>
      {readOnly ? null : iconButton(t`New note`, onNew, <Plus className="size-4" />)}
      {readOnly ? null : (
        <DropdownMenu>
          <DropdownMenuTrigger
            aria-label={t`Import notes`}
            disabled={importer.pending}
            render={<Button variant="ghost" size="icon-sm" />}
          >
            <Upload className="size-4" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={() => folder.current?.click()}>
              {t`Folder of notes`}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => loose.current?.click()}>
              {t`Zip or markdown files`}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {readOnly
        ? null
        : iconButton(t`Graph`, onToggleGraph, <Network className="size-4" />, graphOpen)}
      <input
        ref={folder}
        type="file"
        hidden
        multiple
        // A folder pick is not in the typed attributes.
        {...{ webkitdirectory: "" }}
        data-testid="memory-import-folder"
        onChange={pick}
      />
      <input
        ref={loose}
        type="file"
        hidden
        multiple
        accept=".zip,.md,text/markdown"
        data-testid="memory-import-files"
        onChange={pick}
      />
      {importer.error ? (
        <span role="alert" className="text-body-sm text-destructive">
          {t`Could not import`}
        </span>
      ) : null}
    </div>
  );
}
