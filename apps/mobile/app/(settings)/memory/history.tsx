import type { MemoryRevisionEntry } from "@anviq/contracts";
import { fetchFresh } from "@anviq/core/query";
import { useLingui } from "@lingui/react/macro";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { ActivityIndicator, Alert, ScrollView, StyleSheet, Text } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { MemoryDiffView } from "../../../components/memory/memory-diff-view";
import { NativeActionButton } from "../../../components/native/native-action-button";
import { SettingsGroup, SettingsRow } from "../../../components/settings/settings-group";
import { errorText } from "../../../lib/api/user-error";
import { mobileTokens } from "../../../lib/appearance/appearance";
import { useSideInsets } from "../../../lib/layout/side-insets";
import { native, useThemedStyles } from "../../../lib/native/native";
import { queryClient, rpcQuery, useSave } from "../../../lib/query/query";
import { useScreenQuery } from "../../../lib/query/screen-query";

/** Every saved version of one note: who saved it, what it changed, and a way back to it. */
export default function MemoryHistoryScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const sideInsets = useSideInsets();
  const styles = useThemedStyles(createStyles);
  const { t } = useLingui();
  const read = rpcQuery("memory/history", { documentId: id });
  const history = useScreenQuery(read);
  const entries = history.data;
  const [picked, setPicked] = useState<number | null>(null);
  const restoring = useSave({
    save: async (entry: MemoryRevisionEntry, send) => {
      const latest = await fetchFresh(queryClient, read);
      await send("memory/update", {
        documentId: id,
        content: entry.content,
        expectedRevision: latest[0]?.revision,
      });
    },
    onSaved: () => router.back(),
    closesScreen: true,
  });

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

  function confirmRestore(entry: MemoryRevisionEntry) {
    Alert.alert(t`Restore this version?`, undefined, [
      { text: t`Cancel`, style: "cancel" },
      { text: t`Restore`, onPress: () => restoring.run(entry) },
    ]);
  }

  return (
    <SafeAreaView edges={["bottom"]} style={styles.screen}>
      <ScrollView
        style={sideInsets}
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="automatic"
      >
        {!entries && !history.error ? (
          <ActivityIndicator color={native.secondaryLabel} accessibilityLabel={t`Loading…`} />
        ) : null}
        {entries ? (
          <SettingsGroup>
            {entries.map((entry) => (
              <SettingsRow
                key={entry.revision}
                accessibilityRole="button"
                title={who(entry)}
                value={new Date(entry.createdAt).toLocaleString()}
                onPress={() => setPicked(picked === entry.revision ? null : entry.revision)}
              />
            ))}
          </SettingsGroup>
        ) : null}
        {entries && picked !== null
          ? (() => {
              const index = entries.findIndex((entry) => entry.revision === picked);
              const entry = entries[index];
              if (!entry) return null;
              return (
                <>
                  <MemoryDiffView
                    before={entries[index + 1]?.content ?? ""}
                    after={entry.content}
                  />
                  {index > 0 ? (
                    <NativeActionButton
                      fill={false}
                      label={t`Restore this version`}
                      disabled={restoring.pending}
                      onPress={() => confirmRestore(entry)}
                      prominence="secondary"
                    />
                  ) : null}
                </>
              );
            })()
          : null}
        {history.error ? (
          <Text accessibilityRole="alert" style={styles.error}>
            {errorText(history.error, t`Could not load`)}
          </Text>
        ) : null}
        {restoring.error ? (
          <Text accessibilityRole="alert" style={styles.error}>
            {errorText(restoring.error, t`Could not save`)}
          </Text>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

function createStyles() {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: native.groupedPage },
    content: { padding: 20, gap: 16 },
    error: { color: mobileTokens().destructive, fontSize: 13 },
  });
}
