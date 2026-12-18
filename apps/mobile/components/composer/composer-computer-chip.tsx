import type { MenuAction } from "@expo/ui/community/menu";
import { MenuView } from "@expo/ui/community/menu";
import { ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type { ViewStyle } from "react-native";
import { Text, View } from "react-native";
import type { ComposerComputer } from "../../lib/composer/composer-computer";
import {
  computerMenuActionId,
  parseComputerMenuActionId,
} from "../../lib/composer/computer-menu-action";
import { useMobileTokens, useResolvedAppearance } from "../../lib/native/native";
import { NativeSymbol } from "../native/native-symbol";

/** The chat's "Run on" computer picker in the composer, backed by a native menu. */
export function ComputerChip({
  computer,
  full,
  style,
}: {
  computer: ComposerComputer;
  full: boolean;
  style?: ViewStyle;
}) {
  const { t } = useLingui();
  const tokens = useMobileTokens();
  const colorScheme = useResolvedAppearance();
  const actions: MenuAction[] = computer.options.map((option) => ({
    id: computerMenuActionId(option.value),
    title: option.label,
    state: option.value === computer.value ? "on" : "off",
    attributes: option.disabled || computer.disabled ? { disabled: true } : undefined,
  }));

  return (
    <MenuView
      title={t`Run on`}
      actions={actions}
      colorScheme={colorScheme}
      onPressAction={(event) => {
        if (computer.disabled) return;
        const next = parseComputerMenuActionId(event.nativeEvent.event);
        if (next !== null) computer.onSelect(next);
      }}
    >
      <View
        accessible
        accessibilityRole="button"
        accessibilityLabel={t`Run on: ${ph({ computer: computer.label })}`}
        style={[
          {
            flexDirection: "row",
            alignItems: "center",
            gap: 4,
            height: 28,
            flexShrink: 1,
            opacity: computer.disabled ? 0.5 : 1,
          },
          style,
        ]}
      >
        <NativeSymbol
          ios="desktopcomputer"
          android="desktop-outline"
          size={15}
          color={tokens.foreground}
        />
        {full ? (
          <Text numberOfLines={1} style={{ color: tokens.mutedForeground, fontSize: 13 }}>
            {t`Run on`}
          </Text>
        ) : null}
        {full ? (
          <Text numberOfLines={1} style={{ color: tokens.foreground, fontSize: 14, flexShrink: 1 }}>
            {computer.label}
          </Text>
        ) : null}
        <NativeSymbol
          ios="chevron.down"
          android="chevron-down"
          size={11}
          color={tokens.mutedForeground}
        />
      </View>
    </MenuView>
  );
}
