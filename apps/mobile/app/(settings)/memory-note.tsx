import { ChatMarkdown } from "@anviq/chat-ui/native";
import type { MemoryDocument } from "@anviq/contracts";
import {
  buildMemoryGraph,
  isDeletableMemoryDocument,
  linkWikilinks,
  MEMORY_NOTE_MAX_BYTES,
  noteTitle,
  splitFrontmatter,
} from "@anviq/contracts";
import { fetchFresh } from "@anviq/core/query";
import { ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useLocalSearchParams, usePreventRemove, useRouter } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Alert, ScrollView, StyleSheet, Text, TextInput } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { NativeActionButton } from "../../components/native/native-action-button";
import { useSpaceChanges } from "../../lib/api/roster-signals";
import { errorText } from "../../lib/api/user-error";
import { mobileTokens } from "../../lib/appearance/appearance";
import { useSideInsets } from "../../lib/layout/side-insets";
import {
  native,
  useMobileTokens,
  useResolvedAppearance,
  useThemedStyles,
} from "../../lib/native/native";
import { useScreenHeader } from "../../lib/navigation/screen-header";
import { formRead, queryClient, rpcQuery, taggedQueryKey, useSave } from "../../lib/query/query";
import { useScreenQuery } from "../../lib/query/screen-query";

function errorCode(error: unknown): unknown {
  return (error as { code?: unknown } | null)?.code;
}

/** One memory note: a bot's when opened with its id, otherwise one shared by the space's bots. */
export default function MemoryNoteScreen() {
  const params = useLocalSearchParams<{ id: string; botId?: string }>();
  const router = useRouter();
  const sideInsets = useSideInsets();
  const styles = useThemedStyles(createStyles);
  const tokens = useMobileTokens();
  const colorScheme = useResolvedAppearance();
  const { t } = useLingui();
  const [note, setNote] = useState<MemoryDocument | null>(null);
  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [gone, setGone] = useState(false);
  const [closing, setClosing] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const offered = useRef(0);
  const { id, botId } = params;

  // There is no single-note read, so find the note in its bot's or the space's list.
  const botList = formRead(
    rpcQuery("memory/list", botId ? { botId, scope: "bot" } : { scope: "user" }),
  );
  // Each note reads the list afresh: another note's read is not this one as it is now.
  const listRead = {
    ...botList,
    queryKey: taggedQueryKey<MemoryDocument[]>([...botList.queryKey, id]),
  };
  const listQuery = useScreenQuery(listRead, { onForeground: false });
  // How much of the bot's memory no longer fits in what it reads; shared notes have no one bot.
  const budgetQuery = useScreenQuery(rpcQuery("memory/budget", { botId: botId ?? "" }), {
    enabled: Boolean(botId),
  });
  const budget = botId ? budgetQuery.data : undefined;
  const bytesLeftOut = budget
    ? budget.omitted.reduce((sum, entry) => sum + entry.totalBytes, 0) +
      budget.documents.reduce((sum, entry) => sum + entry.totalBytes - entry.includedBytes, 0)
    : 0;
  const leftOutKb = Math.ceil(bytesLeftOut / 1024);
  const { refetch } = listQuery;
  // Bots and teammates save notes too, so the list is read again when the server says it moved.
  useSpaceChanges(
    "memory",
    () => {
      void refetch();
      if (botId) void budgetQuery.refetch();
    },
    true,
  );
  // Only what this visit read: a copy an earlier one left is not the note as it is now.
  const listed =
    listQuery.isFetchedAfterMount && listQuery.status === "success" ? listQuery.data : undefined;

  // A different note in the same screen starts from its own content, never the previous one's.
  const [shown, setShown] = useState<string | null>(null);
  const key = `${botId ?? ""}:${id}`;
  if (shown !== null && shown !== key) {
    setShown(null);
    setNote(null);
    setDraft("");
    setEditing(false);
    setRenaming(null);
    setGone(false);
    offered.current = 0;
  }
  useEffect(() => {
    if (!listed || shown === key) return;
    const found = listed.find((doc) => doc.id === id);
    setShown(key);
    if (!found) return setGone(true);
    setNote(found);
    setDraft(found.content);
    setEditing(found.content === "");
  }, [listed, shown, key, id]);

  const saving = useSave({
    save: async (
      input: { documentId: string; content: string; expectedRevision?: number },
      send,
    ): Promise<
      { kind: "saved"; note: MemoryDocument } | { kind: "changed"; latest?: MemoryDocument }
    > => {
      try {
        return { kind: "saved", note: await send("memory/update", input) };
      } catch (reason) {
        if (errorCode(reason) === "NOT_FOUND") return { kind: "changed" };
        if (errorCode(reason) !== "CONFLICT") throw reason;
        const latest = await fetchFresh(queryClient, listRead).catch(() => {
          throw new Error(t`Could not save`);
        });
        return { kind: "changed", latest: latest.find((doc) => doc.id === input.documentId) };
      }
    },
    onSaved: (outcome) => {
      if (outcome.kind === "saved") {
        setNote(outcome.note);
        setClosing(true);
      } else if (!outcome.latest) setGone(true);
      else offerLatest(outcome.latest);
    },
  });
  const removal = useSave({
    save: async (documentId: string, send) => {
      // Already deleted elsewhere: the outcome asked for.
      await send("memory/remove", { documentId }).catch((reason: unknown) => {
        if (errorCode(reason) !== "NOT_FOUND") throw reason;
      });
    },
    onSaved: () => setClosing(true),
    closesScreen: true,
  });
  const renamer = useSave({
    save: async (path: string, send) => send("memory/rename", { documentId: id, path }),
    stale: [botList.queryKey],
    onSaved: (renamed) => {
      setNote((current) =>
        current ? { ...current, path: renamed.path, revision: renamed.revision } : renamed,
      );
      setRenaming(null);
    },
  });
  const busy = saving.pending || removal.pending || renamer.pending;
  const loadFailed = Boolean(listQuery.error) && !listQuery.isFetching && !note && !gone;
  const state = gone ? "gone" : note ? "ready" : loadFailed ? "failed" : "loading";
  const error = loadFailed
    ? errorText(listQuery.error, t`Could not load memory`)
    : saving.error
      ? new TextEncoder().encode(draft).length > MEMORY_NOTE_MAX_BYTES
        ? t`This note is over 256 KB. Shorten it to save.`
        : errorText(saving.error, t`Could not save`)
      : removal.error
        ? errorText(removal.error, t`Could not delete note`)
        : renamer.error
          ? errorText(renamer.error, t`Could not rename`)
          : null;

  useEffect(() => {
    if (closing) router.back();
  }, [closing, router]);

  const dirty = Boolean(note) && draft !== note?.content;
  // A save made elsewhere shows at once while nothing here is changed; otherwise the author picks.
  const newest = listed?.find((doc) => doc.id === id);
  useEffect(() => {
    if (!newest || !note || busy || newest.revision <= note.revision) return;
    if (draft === note.content) {
      setNote(newest);
      setDraft(newest.content);
    } else if (offered.current < newest.revision) {
      offered.current = newest.revision;
      offerLatest(newest);
    }
  }, [newest, note, draft, busy]);

  // A note deleted elsewhere keeps its draft on screen, read-only, with nothing left to save,
  // and leaving still asks before the draft is lost.
  const writable = state === "ready" && !busy && !closing;
  usePreventRemove(dirty && !closing && !discarding, ({ repeat }) => {
    // A save in flight decides the outcome; discarding now could not stop it.
    if (busy) return;
    Alert.alert(t`Discard changes?`, undefined, [
      { text: t`Cancel`, style: "cancel" },
      {
        text: t`Discard`,
        style: "destructive",
        onPress: () => {
          setDiscarding(true);
          repeat();
        },
      },
    ]);
  });

  function offerLatest(found: MemoryDocument) {
    // The edit stays in the editor until its author picks which version wins.
    Alert.alert(t`This note changed`, undefined, [
      { text: t`Cancel`, style: "cancel" },
      {
        text: t`Use latest`,
        onPress: () => {
          setNote(found);
          setDraft(found.content);
        },
      },
      {
        text: t`Save mine`,
        style: "destructive",
        onPress: () => save(found.revision),
      },
    ]);
  }

  function save(expectedRevision = note?.revision) {
    if (!note) return;
    removal.reset();
    saving.run({ documentId: note.id, content: draft, expectedRevision });
  }

  function confirmDelete() {
    if (!note) return;
    Alert.alert(t`Delete ${ph({ name: note.path })}?`, undefined, [
      { text: t`Cancel`, style: "cancel" },
      {
        text: t`Delete`,
        style: "destructive",
        onPress: () => {
          saving.reset();
          removal.run(note.id);
        },
      },
    ]);
  }

  const graph = useMemo(() => (listed ? buildMemoryGraph(listed) : null), [listed]);
  const backlinks = (note && graph?.backlinks.get(note.id)) ?? [];
  const readable = useMemo(
    () => (listed ? linkWikilinks(splitFrontmatter(draft).body, listed) : draft),
    [draft, listed],
  );
  const canRename = note ? isDeletableMemoryDocument(note.path) : false;

  useScreenHeader({
    title: note?.path ?? "",
    action:
      !note || state === "gone"
        ? null
        : editing
          ? { label: t`Save`, disabled: !(dirty && writable), onPress: () => save() }
          : { label: t`Edit`, disabled: !writable, onPress: () => setEditing(true) },
  });

  return (
    <SafeAreaView edges={["bottom"]} style={styles.screen}>
      <ScrollView
        style={sideInsets}
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
      >
        {state === "loading" ? (
          <ActivityIndicator color={native.secondaryLabel} accessibilityLabel={t`Loading…`} />
        ) : null}
        {note && editing ? (
          <TextInput
            value={draft}
            onChangeText={setDraft}
            accessibilityLabel={note.path}
            editable={writable}
            multiline
            textAlignVertical="top"
            style={styles.editor}
          />
        ) : null}
        {note && !editing ? (
          <ChatMarkdown
            palette={tokens}
            colorScheme={colorScheme}
            onOpenPage={(pageId) =>
              router.push({ pathname: "/memory-note", params: { id: pageId, botId } })
            }
          >
            {readable}
          </ChatMarkdown>
        ) : null}
        {state === "gone" ? (
          <Text style={styles.secondary}>{t`This note no longer exists`}</Text>
        ) : null}
        {leftOutKb > 0 ? (
          <Text style={styles.secondary}>
            {t`About ${leftOutKb} KB of memory no longer reaches the bot.`}
          </Text>
        ) : null}
        {note && backlinks.length > 0 ? (
          <>
            <Text style={styles.secondary}>{t`Linked from`}</Text>
            {backlinks.map((from) => {
              const source = listed?.find((doc) => doc.id === from);
              return source ? (
                <NativeActionButton
                  key={from}
                  fill={false}
                  label={noteTitle(source.path)}
                  onPress={() =>
                    router.push({ pathname: "/memory-note", params: { id: from, botId } })
                  }
                  prominence="plain"
                />
              ) : null;
            })}
          </>
        ) : null}
        {error ? (
          <Text accessibilityRole="alert" style={styles.error}>
            {error}
          </Text>
        ) : null}
        {state === "failed" ? (
          <NativeActionButton
            fill={false}
            label={t`Retry`}
            onPress={() => void refetch()}
            prominence="secondary"
          />
        ) : null}
        {note && state !== "gone" ? (
          <NativeActionButton
            disabled={busy || closing}
            fill={false}
            label={t`History`}
            onPress={() =>
              router.push({ pathname: "/memory/history", params: { id: note.id, botId } })
            }
            prominence="secondary"
          />
        ) : null}
        {note && state !== "gone" && canRename ? (
          renaming === null ? (
            <NativeActionButton
              disabled={busy || closing}
              fill={false}
              label={t`Rename`}
              onPress={() => setRenaming(note.path.replace(/\.md$/i, ""))}
              prominence="secondary"
            />
          ) : (
            <>
              <TextInput
                value={renaming}
                onChangeText={setRenaming}
                accessibilityLabel={t`Note name`}
                autoCapitalize="none"
                autoCorrect={false}
                style={styles.input}
              />
              <NativeActionButton
                fill={false}
                label={t`Rename`}
                busy={renamer.pending}
                disabled={!renaming.trim() || busy}
                onPress={() =>
                  renamer.run(
                    /\.md$/i.test(renaming.trim()) ? renaming.trim() : `${renaming.trim()}.md`,
                  )
                }
              />
              <NativeActionButton
                fill={false}
                label={t`Cancel`}
                onPress={() => setRenaming(null)}
                prominence="secondary"
              />
            </>
          )
        ) : null}
        {note && state !== "gone" && isDeletableMemoryDocument(note.path) ? (
          <NativeActionButton
            disabled={busy || closing}
            fill={false}
            label={t`Delete`}
            onPress={confirmDelete}
            prominence="destructive"
          />
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

function createStyles() {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: native.page },
    content: { padding: 16, gap: 14 },
    editor: {
      minHeight: 320,
      borderRadius: 12,
      backgroundColor: native.fill,
      color: native.label,
      padding: 14,
      fontSize: 15,
      lineHeight: 21,
    },
    input: {
      borderRadius: 10,
      backgroundColor: native.fill,
      color: native.label,
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontSize: 15,
    },
    secondary: { color: native.secondaryLabel, fontSize: 15 },
    error: { color: mobileTokens().destructive, fontSize: 13 },
  });
}
