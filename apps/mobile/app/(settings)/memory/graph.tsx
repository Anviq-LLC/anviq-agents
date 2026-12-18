import { buildMemoryGraph, GRAPH_MAX_NODES, layoutGraph } from "@anviq/contracts";
import { useLingui } from "@lingui/react/macro";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useMemo } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, Text, useWindowDimensions } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import Svg, { Circle, G, Line, Text as SvgText } from "react-native-svg";
import { errorText } from "../../../lib/api/user-error";
import { mobileTokens } from "../../../lib/appearance/appearance";
import { useSideInsets } from "../../../lib/layout/side-insets";
import { native, useMobileTokens, useThemedStyles } from "../../../lib/native/native";
import { rpcQuery } from "../../../lib/query/query";
import { useScreenQuery } from "../../../lib/query/screen-query";

/** Every note as a dot and every link as a line; a tap opens the note. */
export default function MemoryGraphScreen() {
  const { botId } = useLocalSearchParams<{ botId?: string }>();
  const router = useRouter();
  const styles = useThemedStyles(createStyles);
  const sideInsets = useSideInsets();
  const tokens = useMobileTokens();
  const { t } = useLingui();
  const { width, height } = useWindowDimensions();
  const docs = useScreenQuery(
    rpcQuery("memory/list", botId ? { botId, scope: "bot" } : { scope: "user" }),
  );
  const size = { width: Math.max(280, width - 16), height: Math.max(360, height - 220) };
  const picture = useMemo(() => {
    if (!docs.data) return null;
    const graph = buildMemoryGraph(docs.data);
    const kept = [...graph.nodes].sort((a, b) => b.degree - a.degree).slice(0, GRAPH_MAX_NODES);
    const ids = new Set(kept.map((node) => node.id));
    const edges = graph.edges.filter((edge) => ids.has(edge.from) && ids.has(edge.to));
    const placed = layoutGraph(
      kept.map((node) => node.id),
      edges,
      size.width,
      size.height,
    );
    return { nodes: kept, edges, at: new Map(placed.map((p) => [p.id, p])) };
  }, [docs.data, size.width, size.height]);

  return (
    <SafeAreaView edges={["bottom"]} style={styles.screen}>
      <ScrollView
        style={sideInsets}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={styles.content}
      >
        {!picture && !docs.error ? (
          <ActivityIndicator color={native.secondaryLabel} accessibilityLabel={t`Loading…`} />
        ) : null}
        {picture ? (
          <Svg width={size.width} height={size.height} accessibilityLabel={t`Note graph`}>
            {picture.edges.map((edge) => {
              const from = picture.at.get(edge.from);
              const to = picture.at.get(edge.to);
              return from && to ? (
                <Line
                  key={`${edge.from}>${edge.to}`}
                  x1={from.x}
                  y1={from.y}
                  x2={to.x}
                  y2={to.y}
                  stroke={tokens.border}
                  strokeWidth={1}
                />
              ) : null;
            })}
            {picture.nodes.map((node) => {
              const at = picture.at.get(node.id);
              if (!at) return null;
              const radius = 5 + Math.min(node.degree, 8);
              return (
                <G
                  key={node.id}
                  accessible
                  accessibilityRole="button"
                  accessibilityLabel={node.title}
                  onPress={() =>
                    router.push({ pathname: "/memory-note", params: { id: node.id, botId } })
                  }
                >
                  <Circle cx={at.x} cy={at.y} r={radius} fill={tokens.mutedForeground} />
                  <SvgText
                    x={at.x}
                    y={at.y - radius - 4}
                    fontSize={11}
                    textAnchor="middle"
                    fill={tokens.foreground}
                  >
                    {node.title.length > 18 ? `${node.title.slice(0, 17)}…` : node.title}
                  </SvgText>
                </G>
              );
            })}
          </Svg>
        ) : null}
        {docs.error ? (
          <Text accessibilityRole="alert" style={styles.error}>
            {errorText(docs.error, t`Could not load memory`)}
          </Text>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

function createStyles() {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: native.page },
    content: { padding: 8 },
    error: { color: mobileTokens().destructive, fontSize: 13, padding: 12 },
  });
}
