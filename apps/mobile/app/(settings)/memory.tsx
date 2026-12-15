import { batchNotes, buildNoteTree, buildOwnerTree, prepareNoteImport } from "@anviq/contracts";
import { useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import {
  ActivityIndicator,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { NativeActionButton } from "../../components/native/native-action-button";
import { SettingsGroup, SettingsRow } from "../../components/settings/settings-group";
import { useSpaceChanges } from "../../lib/api/roster-signals";
import { errorText } from "../../lib/api/user-error";
import { mobileTokens } from "../../lib/appearance/appearance";
import { useSideInsets } from "../../lib/layout/side-insets";
import { pickNoteFiles } from "../../lib/memory/pick-notes";
import { native, useThemedStyles } from "../../lib/native/native";
import { queryClient, rpcQuery, useSave } from "../../lib/query/query";

/** The notes every bot in this space shares, or one bot's own when opened with its id. */
export default function MemoryScreen() {
  const router = useRouter();
  const { botId, all: allParam } = useLocalSearchParams<{ botId?: string; all?: string }>();
  const all = allParam === "1" && !botId;
  const target = botId ? ({ scope: "bot", botId } as const) : ({ scope: "user" } as const);
  const sideInsets = useSideInsets();
  const styles = useThemedStyles(createStyles);
  const { t } = useLingui();
  const read = rpcQuery("memory/list", all ? {} : target);
  const bots = useQuery({ ...rpcQuery("bots/list"), enabled: all }, queryClient).data;
  // A refetch replaces one still running, so a slow earlier read cannot bring back a deleted note.
  const { data: notes, error: failure, refetch } = useQuery(read, queryClient);
  const error = failure ? errorText(failure, t`Could not load memory`) : null;
  const [refreshing, setRefreshing] = useState(false);
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState<string | null>(null);
  const [summary, setSummary] = useState<{ created: number; existed: number; left: number } | null>(
    null,
  );

  // Bots write memory as they run, and a note may have changed in its editor.
  useFocusEffect(
    useCallback(() => {
      void refetch();
    }, [refetch]),
  );
  useSpaceChanges("memory", () => refetch(), true);

  async function refresh() {
    setRefreshing(true);
    await refetch();
    setRefreshing(false);
  }

  const create = useSave({
    save: async (name: string, send) =>
      send("memory/create", {
        ...target,
        path: /\.md$/i.test(name) ? name : `${name}.md`,
        content: "",
      }),
    stale: [read.queryKey],
    onSaved: (note) => {
      setCreating(null);
      router.push({ pathname: "/memory-note", params: { id: note.id, botId } });
    },
  });
  const importing = useSave({
    save: async (_: undefined, send) => {
      const files = await pickNoteFiles();
      if (!files) return null;
      const { notes: ready, rejected } = prepareNoteImport(files);
      let created = 0;
      let existed = 0;
      let left = rejected.length;
      for (const batch of batchNotes(ready)) {
        const result = await send("memory/importNotes", { ...target, notes: batch });
        created += result.created;
        existed += result.skipped.filter((entry) => entry.reason === "exists").length;
        left += result.skipped.filter((entry) => entry.reason === "invalid").length;
      }
      return { created, existed, left };
    },
    stale: [read.queryKey],
    onSaved: (outcome) => setSummary(outcome),
  });

  const needle = query.trim().toLowerCase();
  const shown = needle
    ? notes?.filter(
        (note) =>
          note.path.toLowerCase().includes(needle) || note.content.toLowerCase().includes(needle),
      )
    : notes;
  const rows = shown
    ? all
      ? buildOwnerTree(
          shown,
          new Map((bots ?? []).map((bot) => [bot.id, bot.name])),
          t`Shared notes`,
        )
      : buildNoteTree(shown)
    : [];

  return (
    <SafeAreaView edges={["bottom"]} style={styles.screen}>
      <ScrollView
        style={sideInsets}
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}
      >
        {!notes && !error ? (
          <ActivityIndicator color={native.secondaryLabel} accessibilityLabel={t`Loading…`} />
        ) : null}
        {notes ? (
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder={t`Search notes`}
            accessibilityLabel={t`Search notes`}
            autoCorrect={false}
            clearButtonMode="while-editing"
            style={styles.input}
          />
        ) : null}
        {notes?.length === 0 ? (
          <Text style={styles.secondary}>{t`Nothing remembered yet`}</Text>
        ) : null}
        {shown?.length ? (
          <SettingsGroup>
            {rows.map((row) =>
              row.kind === "folder" ? (
                <Text
                  key={row.key}
                  style={[styles.folder, { paddingStart: 16 + row.depth * 16 }]}
                  accessibilityRole="header"
                >
                  {row.name}
                </Text>
              ) : (
                <SettingsRow
                  key={row.doc.id}
                  accessibilityRole="button"
                  chevron="right"
                  onPress={() =>
                    router.push({
                      pathname: "/memory-note",
                      params: { id: row.doc.id, botId: row.doc.botId ?? undefined },
                    })
                  }
                  title={row.name}
                />
              ),
            )}
          </SettingsGroup>
        ) : null}
        {notes && !all && !botId ? (
          <NativeActionButton
            fill={false}
            label={t`Every bot's notes`}
            onPress={() => router.push({ pathname: "/memory", params: { all: "1" } })}
            prominence="secondary"
          />
        ) : null}
        {notes && !all ? (
          creating === null ? (
            <>
              <NativeActionButton
                fill={false}
                label={t`New note`}
                onPress={() => setCreating("")}
                prominence="secondary"
              />
              <NativeActionButton
                fill={false}
                label={t`Graph`}
                onPress={() => router.push({ pathname: "/memory-graph", params: { botId } })}
                prominence="secondary"
              />
              <NativeActionButton
                fill={false}
                label={t`Import notes`}
                busy={importing.pending}
                onPress={() => importing.run(undefined)}
                prominence="secondary"
              />
            </>
          ) : (
            <>
              <TextInput
                value={creating}
                onChangeText={setCreating}
                placeholder={t`Folder/Name`}
                accessibilityLabel={t`Note name`}
                autoCapitalize="none"
                autoCorrect={false}
                autoFocus
                style={styles.input}
              />
              <NativeActionButton
                fill={false}
                label={t`Create`}
                busy={create.pending}
                disabled={!creating.trim()}
                onPress={() => create.run(creating.trim())}
              />
              <NativeActionButton
                fill={false}
                label={t`Cancel`}
                onPress={() => setCreating(null)}
                prominence="secondary"
              />
            </>
          )
        ) : null}
        {summary ? (
          <Text accessibilityRole="summary" style={styles.secondary}>
            {t`Notes imported: ${summary.created}`}
            {summary.existed ? ` ${t`Already there: ${summary.existed}`}` : ""}
            {summary.left ? ` ${t`Left out: ${summary.left}`}` : ""}
          </Text>
        ) : null}
        {create.error ? (
          <Text accessibilityRole="alert" style={styles.error}>
            {errorText(create.error, t`Could not create the note`)}
          </Text>
        ) : null}
        {importing.error ? (
          <Text accessibilityRole="alert" style={styles.error}>
            {errorText(importing.error, t`Could not import`)}
          </Text>
        ) : null}
        {error ? (
          <Text accessibilityRole="alert" style={styles.error}>
            {error}
          </Text>
        ) : null}
        {error && !notes ? (
          <NativeActionButton
            fill={false}
            label={t`Retry`}
            // Back to the spinner while it reads again.
            onPress={() => void queryClient.resetQueries({ queryKey: read.queryKey })}
            prominence="secondary"
          />
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

function createStyles() {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: native.groupedPage },
    content: { padding: 20, gap: 16 },
    input: {
      borderRadius: 10,
      backgroundColor: native.fill,
      color: native.label,
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontSize: 15,
    },
    secondary: { color: native.secondaryLabel, fontSize: 15 },
    folder: { color: native.secondaryLabel, fontSize: 13, fontWeight: "600", paddingVertical: 8 },
    error: { color: mobileTokens().destructive, fontSize: 13 },
  });
}
