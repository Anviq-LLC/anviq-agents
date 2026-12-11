import { diffLines } from "@anviq/contracts";
import { useMemo } from "react";
import { StyleSheet, Text, View } from "react-native";
import { mobileTokens } from "../../lib/appearance/appearance";
import { native, useThemedStyles } from "../../lib/native/native";

/** What changed between two versions of a note, line by line. */
export function MemoryDiffView({ before, after }: { before: string; after: string }) {
  const styles = useThemedStyles(createStyles);
  const lines = useMemo(() => diffLines(before, after), [before, after]);
  return (
    <View style={styles.box}>
      {lines.map((line, index) => (
        <Text
          // The same line can repeat, so its place in the diff is its identity.
          key={index}
          style={[
            styles.line,
            line.kind === "add" && styles.add,
            line.kind === "remove" && styles.remove,
          ]}
        >
          {line.kind === "add" ? "+ " : line.kind === "remove" ? "- " : "  "}
          {line.text}
        </Text>
      ))}
    </View>
  );
}

function createStyles() {
  const tokens = mobileTokens();
  return StyleSheet.create({
    box: { borderRadius: 10, backgroundColor: native.fill, padding: 10 },
    line: { color: native.secondaryLabel, fontFamily: "Courier", fontSize: 13, lineHeight: 18 },
    add: { color: tokens.success },
    remove: { color: tokens.destructive, textDecorationLine: "line-through" },
  });
}
