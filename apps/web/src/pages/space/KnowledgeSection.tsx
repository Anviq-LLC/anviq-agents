import type { AgentSkill, AgentSkillCatalogEntry, MemoryDocument } from "@anviq/contracts";
import {
  buildMemoryGraph,
  buildNoteTree,
  buildOwnerTree,
  isEmptyBotMemory,
  MEMORY_NOTE_MAX_BYTES,
} from "@anviq/contracts";
import { activeOrganizationForSpace, canShareWithOrganization, sortOwnSkills } from "@anviq/core";
import { fetchFresh, writeSaved } from "@anviq/core/query";
import {
  Badge,
  Button,
  Checkbox,
  Field,
  FieldLabel,
  FormActions,
  OptionSelect,
  SectionHeading,
  Skeleton,
  Textarea,
} from "@anviq/ui-web";
import { Tooltip, TooltipContent, TooltipTrigger } from "@anviq/ui-web/components/ui/tooltip";
import { Trans, useLingui } from "@lingui/react/macro";
import { ORPCError } from "@orpc/client";
import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Plus } from "lucide-react";
import { lazy, Suspense, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  AvailabilityControl,
  AvailabilityLabel,
  reachesOtherSpaces,
  useOwnSpaces,
} from "../../components/integrations/space-availability";
import { downloadArtifactBytes } from "../../lib/pages/artifact-open";
import { useSave, useSpaceQueries } from "../../lib/query/query";
import { useSpaceRpc } from "../../lib/query/space-rpc";
import { useOrganizations } from "../../lib/spaces/organizations";
import { MemoryNotePanel } from "../memory/MemoryNotePanel";
import type { ImportSummary } from "../memory/MemoryToolbar";
import { MemoryToolbar } from "../memory/MemoryToolbar";

const NO_DOCS: MemoryDocument[] = [];
const NO_SKILLS: AgentSkillCatalogEntry[] = [];

const fieldClass = "mt-2 w-full font-mono text-body-sm leading-relaxed";

function rowClass(open: boolean): string {
  return `h-auto w-full justify-start whitespace-normal px-2.5 py-2.5 text-start ${open ? "bg-muted" : ""}`;
}

/**
 * Bot memory. Skills belong to the person in a space, not to one bot, so they live in
 * the Skills dialog; memory shared across bots lives in the Memory settings overlay.
 */
export function KnowledgeSection({ botId }: { botId: string }) {
  return (
    <MemoryDocumentList
      key={botId}
      input={{ botId, scope: "bot" }}
      testId="bot-knowledge-memory"
      compact
    />
  );
}

/** The space's shared memory documents, mounted in the Memory settings overlay. */
export function SpaceMemorySection() {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const botsQuery = useQuery(queries.bots.list.queryOptions());
  const bots = useMemo(
    () =>
      (botsQuery.data ?? [])
        .filter((bot) => !bot.archivedAt)
        .sort((a, b) => a.name.localeCompare(b.name)),
    [botsQuery.data],
  );
  const [owner, setOwner] = useState("shared");
  const options = [
    { value: "shared", label: t`Shared notes` },
    ...bots.map((bot) => ({ value: bot.id, label: bot.name })),
    { value: "all", label: t`Everything` },
  ];
  const input =
    owner === "shared"
      ? ({ scope: "user" } as const)
      : owner === "all"
        ? ({} as const)
        : ({ scope: "bot", botId: owner } as const);
  const botNames = useMemo(() => new Map(bots.map((bot) => [bot.id, bot.name])), [bots]);
  return (
    <section
      className="rounded-xl border border-border px-4 py-4"
      data-testid="space-memory-documents"
    >
      <SectionHeading variant="heading">
        {owner === "shared" ? <Trans>Shared memory</Trans> : <Trans>Memory</Trans>}
      </SectionHeading>
      {owner === "shared" ? (
        <p className="mt-1 text-body-sm text-muted-foreground">
          <Trans>Every bot in this space reads these notes and keeps them up to date.</Trans>
        </p>
      ) : null}
      {bots.length ? (
        <div className="mt-3">
          <OptionSelect
            aria-label={t`Whose notes`}
            value={options.some((option) => option.value === owner) ? owner : "shared"}
            options={options}
            onValueChange={setOwner}
          />
        </div>
      ) : null}
      <div className="mt-3">
        <MemoryDocumentList
          key={owner}
          input={input}
          testId="space-memory-list"
          ownerNames={botNames}
        />
      </div>
    </section>
  );
}

type ListRow =
  | { kind: "folder"; key: string; name: string; depth: number }
  | { kind: "note"; doc: MemoryDocument; name: string; depth: number };

const flatRows = (docs: readonly MemoryDocument[]): ListRow[] =>
  docs.map((doc) => ({ kind: "note", doc, name: doc.path, depth: 0 }));

/** Folders as headings; with several owners, each owner's notes sit under their own heading. */
function treeRows(
  docs: readonly MemoryDocument[],
  byOwner: boolean,
  ownerNames: ReadonlyMap<string, string> | undefined,
  sharedName: string,
): ListRow[] {
  return byOwner ? buildOwnerTree(docs, ownerNames ?? new Map(), sharedName) : buildNoteTree(docs);
}

function isConflict(error: unknown): boolean {
  return error instanceof ORPCError && error.code === "CONFLICT";
}

type MemoryChange =
  | { kind: "save"; doc: MemoryDocument; revision?: number }
  | { kind: "remove"; doc: MemoryDocument }
  | { kind: "download"; doc: MemoryDocument }
  | { kind: "create"; path: string; content?: string }
  | { kind: "rename"; doc: MemoryDocument; path: string };

const MemoryGraph = lazy(() => import("../memory/MemoryGraph"));

function MemoryDocumentList({
  input,
  testId,
  compact = false,
  ownerNames,
}: {
  input: { botId?: string; scope?: "bot" | "user" };
  testId: string;
  compact?: boolean;
  /** Bot names by id, to head each owner's notes when several owners are listed together. */
  ownerNames?: ReadonlyMap<string, string>;
}) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const queryClient = useQueryClient();
  const list = queries.memory.list.queryOptions({ input });
  // Bots write memory as they run, so every open refreshes behind the cached list.
  const listQuery = useQuery({ ...list, refetchOnMount: "always" });
  const docs = useMemo(
    () => [...(listQuery.data ?? NO_DOCS)].sort((a, b) => a.path.localeCompare(b.path)),
    [listQuery.data],
  );
  const loading = listQuery.isPending;
  const all = input.scope === undefined;
  const ownerInput = { scope: input.scope ?? "user", botId: input.botId };
  const budgetInput = input.scope === "bot" && input.botId ? { botId: input.botId } : null;
  const budgetOptions = budgetInput
    ? queries.memory.budget.queryOptions({ input: budgetInput })
    : null;
  const budgetQuery = useQuery(
    budgetOptions ?? { queryKey: ["memory-budget", "none"], queryFn: skipToken },
  );
  const budget = budgetInput && budgetQuery.data ? budgetQuery.data : null;
  const bytesLeftOut = budget
    ? budget.omitted.reduce((sum, entry) => sum + entry.totalBytes, 0) +
      budget.documents.reduce((sum, entry) => sum + entry.totalBytes - entry.includedBytes, 0)
    : 0;
  const kb = Math.ceil(bytesLeftOut / 1024);
  const [showAll, setShowAll] = useState(false);
  // Once shown, the index note stays listed while the panel is open, even if emptied.
  const [memoryShown, setMemoryShown] = useState(false);
  const hasMemory = docs.some((doc) => !isEmptyBotMemory(doc));
  if (hasMemory && !memoryShown) setMemoryShown(true);
  const [openId, setOpenId] = useState<string | null>(null);
  // Typing in a note that is left for another one waits here until the person comes back.
  const parked = useRef(new Map<string, { draft: string; baseline: string; revision?: number }>());
  const openPath = useRef("");
  const [draft, setDraft] = useState("");
  const [baseline, setBaseline] = useState("");
  const [loadedRevision, setLoadedRevision] = useState<number | undefined>();
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState<string | null>(null);
  const [graphOpen, setGraphOpen] = useState(false);
  const [imported, setImported] = useState<ImportSummary | null>(null);
  const change = useSave({
    save: async (action: MemoryChange, rpc) => {
      if (action.kind === "download") {
        const latest = (await fetchFresh(queryClient, list)).find(
          (entry) => entry.id === action.doc.id,
        );
        if (!latest) throw new Error("Document unavailable");
        downloadArtifactBytes(
          latest.path.split("/").at(-1) ?? latest.path,
          "text/markdown",
          new TextEncoder().encode(latest.content),
        );
        return undefined;
      }
      if (action.kind === "remove") {
        await rpc.memory.remove({ documentId: action.doc.id });
        await setDocs((current) => current.filter((entry) => entry.id !== action.doc.id));
        return undefined;
      }
      if (action.kind === "create") {
        const created = await rpc.memory.create({
          ...ownerInput,
          path: action.path,
          content: action.content ?? "",
        });
        await setDocs((current) => [...current, created]);
        return created;
      }
      if (action.kind === "rename") {
        const renamed = await rpc.memory.rename({ documentId: action.doc.id, path: action.path });
        await setDocs((current) =>
          current.map((entry) => (entry.id === renamed.id ? renamed : entry)),
        );
        return renamed;
      }
      const updated = await rpc.memory.update({
        documentId: action.doc.id,
        content: draft,
        expectedRevision: action.revision ?? loadedRevision,
      });
      await setDocs((current) =>
        current.map((entry) => (entry.id === updated.id ? updated : entry)),
      );
      return updated;
    },
    stale: ({ kind }) =>
      kind === "download"
        ? []
        : [list.queryKey, ...(budgetOptions ? [budgetOptions.queryKey] : [])],
    onSaved: (saved, action) => {
      if (action.kind === "create" && saved) {
        setCreating(null);
        openDoc(saved);
      } else if (action.kind === "rename" && saved) {
        setBaseline(saved.content === baseline ? saved.content : baseline);
      } else if (action.kind !== "download") {
        closeDoc();
        if ("doc" in action) parked.current.delete(action.doc.id);
      }
    },
    onFailed: async (failure, action) => {
      if (action.kind !== "save" || !isConflict(failure)) return;
      try {
        await fetchFresh(queryClient, list);
      } catch {
        // Keep the draft even if refreshing fails.
      }
    },
  });
  const importStale = [list.queryKey, ...(budgetOptions ? [budgetOptions.queryKey] : [])];
  const busy = change.pending;

  const openNow = docs.find((doc) => doc.id === openId);
  const behind = openNow && openNow.revision !== loadedRevision ? openNow : undefined;
  const editedHere = draft !== baseline;
  // Someone else saved the note I have open: take it as is while I have changed nothing.
  useEffect(() => {
    if (!behind || draft !== baseline) return;
    setLoadedRevision(behind.revision);
    setBaseline(behind.content);
    setDraft(behind.content);
  }, [behind, draft, baseline]);
  const newer = behind && editedHere ? behind : undefined;

  // Links only mean something among one owner's notes, so a note in a mixed list sees just its own.
  const openOwner = docs.find((doc) => doc.id === openId);
  const ownerDocs = useMemo(
    () =>
      all && openOwner
        ? docs.filter((doc) => doc.scope === openOwner.scope && doc.botId === openOwner.botId)
        : docs,
    [all, docs, openOwner],
  );
  const graph = useMemo(() => buildMemoryGraph(ownerDocs), [ownerDocs]);
  const needle = query.trim().toLowerCase();
  // A bot's empty index note is not worth a row.
  const listed = compact && !memoryShown ? docs.filter((doc) => !isEmptyBotMemory(doc)) : docs;
  const matching = needle
    ? listed.filter(
        (doc) =>
          doc.path.toLowerCase().includes(needle) || doc.content.toLowerCase().includes(needle),
      )
    : listed;

  const refusal = change.error instanceof ORPCError ? change.error.code : null;
  const refusedName =
    refusal === "MEMORY_NOTE_EXISTS"
      ? t`A note with that name already exists`
      : refusal === "MEMORY_PATH_INVALID"
        ? t`That name cannot be used`
        : null;
  const actionError =
    change.error && !(change.input?.kind === "save" && isConflict(change.error) && newer)
      ? change.input?.kind === "remove"
        ? t`Could not remove`
        : change.input?.kind === "save"
          ? new TextEncoder().encode(draft).length > MEMORY_NOTE_MAX_BYTES
            ? t`This note is over 256 KB. Shorten it to save.`
            : t`Could not save`
          : change.input?.kind === "create"
            ? (refusedName ?? t`Could not create the note`)
            : change.input?.kind === "rename"
              ? (refusedName ?? t`Could not rename`)
              : t`Could not load`
      : null;
  const error = actionError ?? (listQuery.isError ? t`Could not load` : null);

  /** What the save confirmed shows at once, even when the list cannot be read again. */
  function setDocs(update: (current: MemoryDocument[]) => MemoryDocument[]) {
    return writeSaved(queryClient, list.queryKey, (current) => update(current ?? []));
  }

  function parkOpenDraft() {
    if (openId && openNow && editedHere) {
      parked.current.set(openId, { draft, baseline, revision: loadedRevision });
    }
  }

  function openDoc(doc: MemoryDocument) {
    parkOpenDraft();
    const kept = parked.current.get(doc.id);
    parked.current.delete(doc.id);
    openPath.current = doc.path;
    setLoadedRevision(kept ? kept.revision : doc.revision);
    setOpenId(doc.id);
    setDraft(kept ? kept.draft : doc.content);
    setBaseline(kept ? kept.baseline : doc.content);
    change.reset();
    setConfirmingDelete(false);
  }

  function closeDoc() {
    parkOpenDraft();
    setOpenId(null);
    setConfirmingDelete(false);
  }

  function openNote(id: string) {
    const doc = docs.find((entry) => entry.id === id);
    if (doc) openDoc(doc);
  }

  function remove(doc: MemoryDocument) {
    if (confirmingDelete) change.run({ kind: "remove", doc });
    else setConfirmingDelete(true);
  }

  const limited = compact && !showAll && !needle ? matching.slice(0, 5) : matching;
  // The note being read stays on screen even when it is past the first few or filtered out.
  const shown = openNow && !limited.includes(openNow) ? [...limited, openNow] : limited;
  const rows = compact ? flatRows(shown) : treeRows(shown, all, ownerNames, t`Shared notes`);
  const deletedElsewhere = openId !== null && !openNow && editedHere && !loading;
  return (
    <section className={compact ? "mt-6" : undefined}>
      {compact ? (
        <SectionHeading variant="label" className="mb-2">
          <Trans>Memory</Trans>
        </SectionHeading>
      ) : null}
      <div data-testid={testId} className={compact ? "rounded-xl bg-muted/50 p-4" : undefined}>
        <MemoryToolbar
          query={query}
          onQuery={setQuery}
          graphOpen={graphOpen}
          onToggleGraph={() => setGraphOpen((open) => !open)}
          onNew={() => setCreating("")}
          target={ownerInput}
          readOnly={all}
          stale={importStale}
          onImported={setImported}
        />
        {creating !== null ? (
          <form
            className="mb-2 flex gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              const name = creating.trim();
              if (name)
                change.run({ kind: "create", path: /\.md$/i.test(name) ? name : `${name}.md` });
            }}
          >
            <input
              aria-label={t`Note name`}
              // biome-ignore lint/a11y/noAutofocus: the field was just opened by the person
              autoFocus
              value={creating}
              onChange={(event) => setCreating(event.target.value)}
              placeholder={t`Folder/Name`}
              className="min-w-0 flex-1 rounded-lg border border-input bg-transparent px-2 py-1 text-body"
              dir="auto"
            />
            <Button size="sm" type="submit" variant="secondary" disabled={busy || !creating.trim()}>
              <Trans>Create</Trans>
            </Button>
            <Button
              size="sm"
              type="button"
              variant="ghost"
              onClick={() => {
                setCreating(null);
                change.reset();
              }}
            >
              <Trans>Cancel</Trans>
            </Button>
          </form>
        ) : null}
        {imported ? (
          <p role="status" className="pb-2 text-body-sm text-muted-foreground">
            {t`Notes imported: ${imported.created}`}
            {imported.existed ? ` ${t`Already there: ${imported.existed}`}` : ""}
            {imported.left ? ` ${t`Left out: ${imported.left}`}` : ""}
          </p>
        ) : null}
        {error ? <div className="pb-2 text-body-sm text-destructive">{error}</div> : null}
        {kb > 0 ? (
          <p className="pb-2 text-body-sm text-muted-foreground" data-testid="memory-budget-note">
            {t`About ${kb} KB of memory no longer reaches the bot.`}
          </p>
        ) : null}
        {graphOpen ? (
          <div className="pb-2">
            <Suspense fallback={<Skeleton className="h-40 w-full" />}>
              <MemoryGraph docs={docs} selectedId={openId} onOpen={openNote} />
            </Suspense>
          </div>
        ) : null}
        {loading ? <Skeleton className="h-10 w-full" /> : null}
        {!compact && !loading && docs.length === 0 && !error ? (
          <div className="py-1 text-body-sm text-muted-foreground">
            <Trans>Nothing remembered yet</Trans>
          </div>
        ) : null}
        <div>
          {rows.map((row) =>
            row.kind !== "note" ? (
              <div
                key={row.key}
                className="pb-1 pt-3 text-body-sm font-medium text-muted-foreground"
                style={{ paddingInlineStart: row.depth * 16 }}
                dir="auto"
              >
                {row.name}
              </div>
            ) : (
              <div
                key={row.doc.id}
                className="border-b border-border last:border-0"
                style={{ paddingInlineStart: row.depth * 16 }}
              >
                <div className="flex items-center gap-2">
                  <Button
                    variant="ghost"
                    type="button"
                    disabled={busy}
                    onClick={() => (openId === row.doc.id ? closeDoc() : openDoc(row.doc))}
                    className="-ms-2 h-auto min-w-0 flex-1 justify-start whitespace-normal px-2 py-2.5 text-start"
                  >
                    <span
                      className="min-w-0 truncate text-body font-normal text-foreground"
                      dir="auto"
                    >
                      {compact ? row.doc.path : row.name}
                    </span>
                  </Button>
                  <Tooltip>
                    <TooltipTrigger
                      render={<Button variant="ghost" size="icon-sm" />}
                      aria-label={t`Download`}
                      disabled={busy}
                      onClick={() => change.run({ kind: "download", doc: row.doc })}
                    >
                      <Download className="size-4" />
                    </TooltipTrigger>
                    <TooltipContent>
                      <Trans>Download</Trans>
                    </TooltipContent>
                  </Tooltip>
                </div>
                {openId === row.doc.id && openNow ? (
                  <MemoryNotePanel
                    doc={{ ...openNow, content: baseline }}
                    docs={ownerDocs}
                    draft={draft}
                    onDraft={setDraft}
                    busy={busy}
                    newer={newer}
                    backlinks={(graph.backlinks.get(row.doc.id) ?? []).flatMap((id) =>
                      ownerDocs.filter((entry) => entry.id === id),
                    )}
                    confirmingDelete={confirmingDelete}
                    onSave={() => change.run({ kind: "save", doc: openNow })}
                    onClose={closeDoc}
                    onDelete={() => remove(openNow)}
                    onOpenNote={openNote}
                    onRename={(path) =>
                      change.run({
                        kind: "rename",
                        doc: openNow,
                        path: /\.md$/i.test(path.trim()) ? path.trim() : `${path.trim()}.md`,
                      })
                    }
                    onUseNewer={() => {
                      if (!behind) return;
                      setLoadedRevision(behind.revision);
                      setBaseline(behind.content);
                      setDraft(behind.content);
                    }}
                    onSaveMine={() =>
                      behind &&
                      change.run({ kind: "save", doc: openNow, revision: behind.revision })
                    }
                  />
                ) : null}
              </div>
            ),
          )}
        </div>
        {deletedElsewhere ? (
          <div className="flex items-center gap-2 py-2 text-body-sm">
            <span className="min-w-0 flex-1">
              <Trans>This note was deleted by someone else. Your changes are still here.</Trans>
            </span>
            <Button
              size="sm"
              variant="secondary"
              disabled={busy}
              onClick={() => change.run({ kind: "create", path: openPath.current, content: draft })}
            >
              <Trans>Restore note</Trans>
            </Button>
          </div>
        ) : null}
        {compact && matching.length > 5 && !showAll && !needle ? (
          <Button
            variant="ghost"
            size="sm"
            className="w-full text-muted-foreground"
            onClick={() => setShowAll(true)}
          >
            <Trans>Show more</Trans>
          </Button>
        ) : null}
      </div>
    </section>
  );
}

function SkillSourceBadge({ source }: { source: AgentSkillCatalogEntry["source"] }) {
  if (source !== "builtin" && source !== "plugin") return null;
  return (
    <Badge
      variant="secondary"
      className="rounded-full px-1.5 py-0 text-caption font-normal text-muted-foreground"
    >
      {source === "builtin" ? <Trans>Built-in</Trans> : <Trans>Plugin</Trans>}
    </Badge>
  );
}

const NEW_SKILL_TEMPLATE = `---
name: my-skill
description: What this skill does and when the agent should use it.
---

Steps the agent should follow.
`;

/** Your own skills in this space, plus the built-in ones; plugin skills are listed by plugin. */
export function AgentSkills({
  onCreateWithChat,
  hideCreateButton = false,
  hasExternalSkills = false,
  createRequest = 0,
}: {
  onCreateWithChat?: () => void;
  hideCreateButton?: boolean;
  hasExternalSkills?: boolean;
  /** Incrementing this opens the inline new-skill editor when controlled by a parent menu. */
  createRequest?: number;
} = {}) {
  const organizationList = useOrganizations();
  const canShare = canShareWithOrganization(activeOrganizationForSpace(organizationList));
  const organizationScopeId = useId();
  const [forOrganization, setForOrganization] = useState(false);

  const rpc = useSpaceRpc();
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const queryClient = useQueryClient();
  // The same list the composer offers as skill mentions, so a change here shows there at once.
  const list = queries.agentSkills.list.queryOptions();
  const listQuery = useQuery({ ...list, refetchOnMount: "always" });
  const skills = sortOwnSkills(listQuery.data ?? NO_SKILLS);
  const loading = listQuery.isPending;
  const [open, setOpen] = useState<AgentSkill | null>(null);
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [actionError, setError] = useState<string | null>(null);
  const error = actionError ?? (listQuery.isError ? t`Could not load` : null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const selection = useRef(0);
  const spaceCount = useOwnSpaces().length;

  async function refresh() {
    return fetchFresh(queryClient, list);
  }

  useEffect(
    () => () => {
      selection.current += 1;
    },
    [],
  );

  const handledCreateRequest = useRef(createRequest);
  const editorStateRef = useRef({ busy, creating, open: Boolean(open) });
  editorStateRef.current = { busy, creating, open: Boolean(open) };

  useEffect(() => {
    if (createRequest <= handledCreateRequest.current) return;
    handledCreateRequest.current = createRequest;
    const state = editorStateRef.current;
    if (state.busy || state.creating || state.open) return;
    selection.current += 1;
    setOpen(null);
    setForOrganization(false);
    setCreating(true);
    setConfirmingDelete(false);
    setDraft(NEW_SKILL_TEMPLATE);
    setError(null);
  }, [createRequest]);

  async function openSkill(entry: AgentSkillCatalogEntry) {
    if (busy) return;
    const current = ++selection.current;
    setCreating(false);
    setConfirmingDelete(false);
    setError(null);
    try {
      const skill = await rpc.agentSkills.get({ skillId: entry.id });
      // A slower response must not clobber a newer selection or a fresh draft.
      if (current !== selection.current) return;
      setOpen(skill);
      setDraft(skill.content);
    } catch {
      if (current !== selection.current) return;
      setError(t`Could not load skill`);
    }
  }

  async function save() {
    if (busy || !draft.trim()) return;
    setBusy(true);
    setError(null);
    try {
      if (creating) {
        await rpc.agentSkills.create({
          content: draft,
          ...(forOrganization ? { organization: true } : {}),
        });
      } else if (open) {
        await rpc.agentSkills.update({ skillId: open.id, content: draft });
      }
      setOpen(null);
      setCreating(false);
      setConfirmingDelete(false);
      try {
        await refresh();
      } catch {
        setError(t`Could not load`);
      }
    } catch {
      setError(t`Could not save skill`);
    } finally {
      setBusy(false);
    }
  }

  async function remove(skill: AgentSkill) {
    if (busy) return;
    if (!confirmingDelete) {
      setConfirmingDelete(true);
      return;
    }
    const skillId = skill.id;
    setBusy(true);
    setError(null);
    try {
      await rpc.agentSkills.remove({ skillId });
      if (open?.id === skillId) {
        setOpen(null);
        setConfirmingDelete(false);
      }
      try {
        await refresh();
      } catch {
        setError(t`Could not load`);
      }
    } catch {
      setError(t`Could not delete skill`);
    } finally {
      setBusy(false);
    }
  }

  const editorOpen = creating || open;
  return (
    <div data-testid="bot-knowledge-skills">
      {error ? <div className="px-2.5 pb-2 text-body-sm text-destructive">{error}</div> : null}
      {loading ? <Skeleton className="h-10 w-full" /> : null}
      {!loading && skills.length === 0 && !hasExternalSkills && !editorOpen && !error ? (
        <div className="px-2.5 py-1 text-body text-muted-foreground">
          <Trans>No skills yet</Trans>
        </div>
      ) : null}
      {!editorOpen
        ? skills.map((entry) => (
            <Button
              variant="ghost"
              key={entry.id}
              type="button"
              disabled={busy}
              onClick={() => void openSkill(entry)}
              className={`${rowClass(false)} -mx-2.5 w-[calc(100%+1.25rem)] block`}
            >
              <span className="flex w-full items-center justify-between gap-3">
                <span className="min-w-0 truncate text-body font-normal text-foreground" dir="auto">
                  {entry.name}
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  <AvailabilityLabel availability={entry.availability} />
                  {entry.organization ? (
                    <Trans>Organization</Trans>
                  ) : (
                    <SkillSourceBadge source={entry.source} />
                  )}
                </span>
              </span>
              <span className="mt-0.5 block truncate text-body-sm text-muted-foreground" dir="auto">
                {entry.description}
              </span>
            </Button>
          ))
        : null}
      {creating && (canShare || forOrganization) ? (
        <Field orientation="horizontal" className="mb-3">
          <Checkbox
            id={organizationScopeId}
            checked={forOrganization}
            onCheckedChange={setForOrganization}
            disabled={busy}
          />
          <FieldLabel htmlFor={organizationScopeId}>
            <Trans>Share with organization</Trans>
          </FieldLabel>
        </Field>
      ) : null}
      {editorOpen ? (
        <div className="pb-2">
          {open ? (
            <div className="flex min-h-7 items-center gap-2">
              <div className="min-w-0 truncate text-body font-normal text-foreground" dir="auto">
                {open.name}
              </div>
              {open.organization ? (
                <Trans>Organization</Trans>
              ) : (
                <SkillSourceBadge source={open.source} />
              )}
              {open.source === "user" && !open.organization ? (
                <div className="ms-auto">
                  <AvailabilityControl
                    kind="skill"
                    id={open.id}
                    availability={open.availability}
                    onChanged={async () => {
                      // Another skill may have been opened while this was saving; leave it alone.
                      const opened = selection.current;
                      // Narrowed away from this space, the skill can no longer be read here.
                      const here = (await refresh()).some((entry) => entry.id === open.id);
                      if (selection.current !== opened) return;
                      if (!here) {
                        selection.current += 1;
                        setOpen(null);
                        return;
                      }
                      const fresh = await rpc.agentSkills.get({ skillId: open.id });
                      if (selection.current === opened) setOpen(fresh);
                    }}
                  />
                </div>
              ) : null}
            </div>
          ) : null}
          <Textarea
            aria-label="SKILL.md"
            disabled={busy}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            rows={Math.min(20, Math.max(8, draft.split("\n").length + 1))}
            readOnly={Boolean(open?.readOnly)}
            className={fieldClass}
            dir="auto"
          />
          <FormActions
            className="mt-3"
            destructive={
              open && (!open.readOnly || open.source === "builtin") ? (
                <Button
                  variant="ghost"
                  size="sm"
                  type="button"
                  disabled={busy}
                  onClick={() => void remove(open)}
                  className={
                    confirmingDelete ? "bg-destructive/10 text-destructive" : "text-destructive"
                  }
                >
                  {confirmingDelete ? (
                    open.source === "builtin" ? (
                      <Trans>Confirm removal</Trans>
                    ) : reachesOtherSpaces(open.availability, spaceCount) ? (
                      <Trans>Remove from every space?</Trans>
                    ) : (
                      <Trans>Confirm delete</Trans>
                    )
                  ) : open.source === "builtin" ? (
                    <Trans>Remove</Trans>
                  ) : (
                    <Trans>Delete</Trans>
                  )}
                </Button>
              ) : null
            }
          >
            <Button
              variant="ghost"
              size="sm"
              type="button"
              disabled={busy}
              onClick={() => {
                selection.current += 1;
                setOpen(null);
                setCreating(false);
                setConfirmingDelete(false);
              }}
              className="text-muted-foreground"
            >
              {open?.readOnly ? <Trans>Close</Trans> : <Trans>Cancel</Trans>}
            </Button>
            {!open?.readOnly ? (
              <Button
                variant="secondary"
                size="sm"
                type="button"
                disabled={busy || !draft.trim() || (!creating && draft === open?.content)}
                onClick={() => void save()}
              >
                <Trans>Save</Trans>
              </Button>
            ) : null}
          </FormActions>
        </div>
      ) : hideCreateButton ? null : (
        <Button
          variant="ghost"
          type="button"
          disabled={busy}
          onClick={() => {
            if (onCreateWithChat) {
              onCreateWithChat();
              return;
            }
            selection.current += 1;
            setOpen(null);
            setForOrganization(false);
            setCreating(true);
            setConfirmingDelete(false);
            setDraft(NEW_SKILL_TEMPLATE);
            setError(null);
          }}
          className="-mx-2.5 mt-2 h-auto min-h-11 w-[calc(100%+1.25rem)] justify-between px-2.5 py-2.5 text-body font-normal text-foreground"
        >
          <Trans>New skill</Trans>
          <Plus aria-hidden="true" className="size-4 text-muted-foreground" />
        </Button>
      )}
    </div>
  );
}
