import type { PointSourceInput } from "../threads/point-sources.js";

export const POINT_ASK_EVENT = "anviq:point-ask";
export const POINT_ASK_PID = "anviq_point";

const XKB: Record<string, string> = {
  Space: "space",
  Enter: "Return",
  PageUp: "Prior",
  PageDown: "Next",
  Backspace: "BackSpace",
};

export function pointAskChord(accelerator: string) {
  const parts = accelerator.split("+");
  const key = parts.pop() ?? "";
  const xkb = XKB[key] ?? (key.length === 1 ? key.toLowerCase() : key);
  const mods = parts.map((mod) =>
    mod === "Alt" || mod === "Option"
      ? "Alt"
      : mod === "Shift"
        ? "Shift"
        : mod === "Super" || mod === "Meta" || mod === "Command"
          ? "Super"
          : "Ctrl",
  );
  return { mods, key: xkb, sway: [...mods, xkb].join("+") };
}

export function pointAskFrameInset(platform: string): number {
  return platform === "darwin" ? 0 : 40;
}

export interface AnviqDesktopPointSource {
  key: string;
  source: Omit<PointSourceInput, "imageArtifactId">;
  icon?: string;
  crop?: string;
}

export interface AnviqDesktopPointBot {
  id: string;
  name: string;
  color: string;
}

export interface AnviqDesktopPointAskState {
  session: number;
  phase: "picking" | "composing" | "panel";
  sources: AnviqDesktopPointSource[];
  botId: string | null;
  typed?: string;
  liveDeviceId?: string;
  liveApp?: string;
  liveAlternate?: string;
}

export interface AnviqDesktopPointAskPrefs {
  shortcut: boolean;
  accelerator: string;
  tray: boolean;
}

export interface AnviqDesktopPointAskSettings extends AnviqDesktopPointAskPrefs {
  registered: boolean;
  command?: string;
}

const MODIFIER = "(?:Command|Control|CommandOrControl|Alt|Option|Super|Meta)";
const KEY =
  "(?:[A-Z0-9]|F(?:[1-9]|1[0-9]|2[0-4])|Space|Enter|Tab|Up|Down|Left|Right|Home|End|PageUp|PageDown|Insert|Delete|Backspace)";
const ACCELERATOR = new RegExp(
  `^(?=(?:[A-Za-z]+\\+)*${MODIFIER}\\+)(?:(?:${MODIFIER}|Shift)\\+){1,4}${KEY}$`,
);

export function isPointAccelerator(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 64 || !ACCELERATOR.test(value)) return false;
  const modifiers = value.split("+").slice(0, -1);
  return new Set(modifiers).size === modifiers.length;
}

export interface AnviqDesktopPointAsk {
  state: () => Promise<AnviqDesktopPointAskState | null>;
  onState: (listener: (state: AnviqDesktopPointAskState) => void) => () => void;
  setBots: (bots: AnviqDesktopPointBot[], current: string | null, owner: string) => Promise<void>;
  shareWindow?: (session: number, enabled: boolean) => Promise<string | undefined>;
  highlight?: (session: number, label: string, window?: string) => Promise<void>;
  layout: (height: number) => Promise<void>;
  sent: (session: number) => Promise<void>;
  close: () => Promise<void>;
  openInApp: (botId: string) => Promise<void>;
}
