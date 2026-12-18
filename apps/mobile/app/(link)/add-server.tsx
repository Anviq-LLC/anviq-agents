import { typeScale } from "@anviq/ui-tokens";
import { useLingui } from "@lingui/react/macro";
import { useMutation } from "@tanstack/react-query";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { NativeActionButton } from "../../components/native/native-action-button";
import { NativeSymbol } from "../../components/native/native-symbol";
import { cancelHeaderOptions } from "../../components/native/sheet-header";
import { confirmMobileServerLink, inspectMobileServerLink } from "../../lib/api/server-link";
import { mobileTokens } from "../../lib/appearance/appearance";
import { useSideInsets } from "../../lib/layout/side-insets";
import { native, useMobileTokens, useThemedStyles } from "../../lib/native/native";
import { queryClient } from "../../lib/query/query";
import { confirmUnsentSendLoss } from "../../lib/thread/send/unsent-send-warning";

/**
 * Explicit confirmation screen for `anviq://add-server?url=...` links and QR codes.
 * Always displays the exact canonical server address and requires confirmation before saving.
 */
export default function AddServerScreen() {
  const { t } = useLingui();
  const router = useRouter();
  const tokens = useMobileTokens();
  const styles = useThemedStyles(createStyles);
  const sideInsets = useSideInsets();
  const { link } = useLocalSearchParams<{ link?: string | string[] }>();
  const rawLink = Array.isArray(link) ? link[0] : link;
  const inspected = useMemo(() => inspectMobileServerLink(rawLink), [rawLink]);
  const [error, setError] = useState<string | null>(null);
  const active = useRef(true);
  const submitting = useRef(false);
  const confirmation = useMutation(
    {
      mutationFn: (origin: string) =>
        confirmMobileServerLink(origin, {
          confirmUnsentLoss: () => confirmUnsentSendLoss("server-switch"),
        }),
      onSuccess: (result) => {
        if (!active.current) return;
        if (!result.ok) {
          if (result.error) setError(result.error);
          return;
        }
        active.current = false;
        router.replace("/sign-in");
      },
      onSettled: () => {
        submitting.current = false;
      },
    },
    queryClient,
  );
  const pending = confirmation.isPending;

  useEffect(() => {
    return () => {
      active.current = false;
    };
  }, []);

  function close() {
    if (!active.current) return;
    active.current = false;
    if (router.canGoBack()) router.back();
    else router.replace("/sign-in");
  }

  function confirm() {
    if (!inspected.ok || submitting.current) return;
    submitting.current = true;
    setError(null);
    confirmation.mutate(inspected.origin);
  }

  const title = !inspected.ok
    ? t`Invalid server link`
    : inspected.status === "current"
      ? t`Current server`
      : inspected.status === "saved"
        ? t`Switch server?`
        : t`Add server?`;

  const actionLabel = pending
    ? t`Checking…`
    : !inspected.ok
      ? t`Close`
      : inspected.status === "current"
        ? t`Continue to sign in`
        : inspected.status === "saved"
          ? t`Switch and sign in`
          : t`Add and sign in`;

  return (
    <SafeAreaView edges={["bottom"]} style={styles.screen}>
      <Stack.Screen
        options={{
          title: t`Server`,
          ...cancelHeaderOptions(t`Cancel`, close),
        }}
      />
      <ScrollView
        style={sideInsets}
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="automatic"
      >
        <View style={styles.icon}>
          <NativeSymbol
            ios={inspected.ok ? "server.rack" : "exclamationmark.triangle"}
            android={inspected.ok ? "server-outline" : "warning-outline"}
            size={32}
            color={inspected.ok ? tokens.mutedForeground : tokens.destructive}
          />
        </View>
        <Text accessibilityRole="header" style={styles.title}>
          {title}
        </Text>
        {inspected.ok ? (
          <View style={styles.addressBox}>
            <Text selectable style={styles.address} testID="add-server-origin">
              {inspected.origin}
            </Text>
            {inspected.status === "saved" ? (
              <Text style={styles.note}>{t`Already in recent servers`}</Text>
            ) : null}
          </View>
        ) : (
          <Text accessibilityRole="alert" style={styles.error}>
            {inspected.error}
          </Text>
        )}
        {error ? (
          <Text accessibilityRole="alert" style={styles.error}>
            {error}
          </Text>
        ) : null}
        <View style={styles.actions}>
          <NativeActionButton
            disabled={pending}
            label={actionLabel}
            onPress={() => (inspected.ok ? void confirm() : close())}
            prominence={inspected.ok ? "primary" : "secondary"}
          />
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

function createStyles() {
  const tokens = mobileTokens();
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: native.page },
    content: { paddingHorizontal: 24, paddingTop: 28, paddingBottom: 24, gap: 16 },
    icon: { alignItems: "center" },
    title: { ...typeScale.title, color: native.label, textAlign: "center" },
    addressBox: {
      backgroundColor: tokens.muted,
      borderRadius: 13,
      paddingHorizontal: 16,
      paddingVertical: 14,
      gap: 4,
      alignItems: "center",
    },
    address: { ...typeScale.body, color: native.label, textAlign: "center" },
    note: { ...typeScale.caption, color: native.secondaryLabel, textAlign: "center" },
    error: { ...typeScale.body, color: tokens.destructive, textAlign: "center" },
    actions: { marginTop: 8 },
  });
}
