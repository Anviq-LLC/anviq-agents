import { execFile } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { pollUntil } from "@anviq/core/retry";
import { getDefaultEnvironment } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { HostScreen, HostScreenAction, HostScreenObservation } from "./host-screen.js";
import {
  actThenObserve,
  boundedHostScreenTree,
  checkLiveWindow,
  checkScreenSnapshot,
  HOST_SCREEN_MAX_ELEMENTS,
  HOST_SCREEN_MAX_IMAGE_DIMENSION,
  HostScreenError,
  LIVE_SCREEN_READ_MS,
  screenSnapshot,
  windowsScreenActionError,
} from "./host-screen.js";
import type { Win32PhysicalInput } from "./win32-input.js";
import { createWin32PhysicalInput } from "./win32-input.js";

export type { Win32PhysicalInput };
export { createWin32PhysicalInput };

/** The JSON envelope every agent-desktop command prints. */
export interface AgentDesktopEnvelope {
  ok: boolean;
  data?: unknown;
  error?: { code: string; message?: string; disposition?: { retry?: string } };
}

/** Runs one agent-desktop command to completion and returns its envelope. */
export type AgentDesktopRun = (
  args: readonly string[],
  signal: AbortSignal,
) => Promise<AgentDesktopEnvelope>;

export interface AgentDesktopHostScreenOptions {
  run: AgentDesktopRun;
  /** This app's own process. Driving it could answer its own approval cards. */
  selfPid: number;
  /** Shrinks a PNG so its long edge is at most `maxDimension`. */
  fitImage?: (
    png: Buffer,
    maxDimension: number,
  ) => { png: Buffer; width: number; height: number } | undefined;
  /**
   * Optional Win32 physical mouse & keyboard backend used when the user allows mouse & keyboard
   * control on Windows. When omitted, actions stay strictly headless UI Automation.
   */
  physicalInput?: Win32PhysicalInput;
  /**
   * Optional fallback screenshot provider (e.g. Electron desktopCapturer) for full-screen
   * observation ("Desktop" / "Screen") or windows whose direct capture fails.
   */
  captureFallback?: (target: {
    pid: number;
    title?: string;
    fullScreen?: boolean;
  }) => Promise<{ png: Buffer; width: number; height: number } | undefined>;
}

export const SCREEN_DRIVER_BLOCKED_MESSAGE =
  "Windows stopped screen control from starting on this computer. Security settings such as Smart App Control can block it; ask the user to check them.";

interface AgentDesktopWindow {
  id: string;
  title?: string;
  app_name: string;
  pid: number;
  accessible?: boolean;
  minimized?: boolean;
  visible?: boolean;
}

interface AgentDesktopNode {
  ref_id?: string;
  role?: string;
  name?: string;
  value?: string;
  description?: string;
  states?: string[];
  subtree_truncated?: boolean;
  children?: AgentDesktopNode[];
}

interface AgentDesktopRows {
  snapshot_id?: string;
  complete?: boolean;
  tree?: AgentDesktopNode;
  matches?: AgentDesktopNode[];
  window?: { title?: string };
}

interface Target {
  name: string;
  pid: number;
  windowId: string;
  title?: string;
}

const DESKTOP_TARGET_NAMES = new Set(["desktop", "screen"]);

const LAUNCH_WAIT_MS = 4_000;
const OBSERVE_TIMEOUT_MS = "8000";
const REF = /^@([^:\s]+):e(\d+)$/;
// The OS calls the app primary shortcut modifier ctrl on Windows; cmd there is the Windows key.
const MODIFIERS = { cmd: "ctrl", ctrl: "ctrl", option: "alt", shift: "shift" } as const;

/** A command the CLI refused, with whether it may already have taken effect. */
class AgentDesktopError extends HostScreenError {
  constructor(
    message: string,
    readonly code: string,
    readonly notDelivered: boolean,
  ) {
    super(message);
  }
}

/**
 * Runs agent-desktop as this app's child, one process per command. Its state root stays apart
 * from any standalone install, and it reads only the environment it needs.
 */
export function agentDesktopCli(options: {
  /** Resolves to the executable, fetching it first if needed. */
  command: () => Promise<string>;
  home: string;
}): AgentDesktopRun {
  return async (args, signal) => {
    const command = await options.command();
    return new Promise((resolve, reject) => {
      execFile(
        command,
        args,
        {
          env: { ...getDefaultEnvironment(), AGENT_DESKTOP_HOME: options.home },
          signal,
          timeout: 60_000,
          maxBuffer: 64 * 1024 * 1024,
          windowsHide: true,
          encoding: "utf8",
        },
        (error, stdout) => {
          if (signal.aborted) return reject(signal.reason);
          const envelope = parseEnvelope(stdout);
          if (envelope) return resolve(envelope);
          reject(
            error?.syscall?.startsWith("spawn")
              ? new HostScreenError(SCREEN_DRIVER_BLOCKED_MESSAGE)
              : (error ?? new Error("no envelope")),
          );
        },
      );
    });
  };
}

function parseEnvelope(stdout: string): AgentDesktopEnvelope | undefined {
  try {
    const value = JSON.parse(stdout) as AgentDesktopEnvelope;
    return typeof value?.ok === "boolean" ? value : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Windows screen control over agent-desktop's UI Automation CLI. Every action is headless: it
 * never moves the pointer, types through the keyboard, or brings a window forward, so gestures
 * that only exist as physical input are refused with a way around them.
 */
export function createAgentDesktopHostScreen(options: AgentDesktopHostScreenOptions): HostScreen {
  const close = new AbortController();
  // The latest snapshot per window: element numbers in actions refer to it.
  const snapshots = new Map<string, string>();
  // The latest observed screenshot dimensions per window for scaling coordinate input.
  const screenshotSizes = new Map<string, { width: number; height: number }>();

  async function call(app: string, args: string[], signal: AbortSignal): Promise<unknown> {
    signal.throwIfAborted();
    const both = AbortSignal.any([signal, close.signal]);
    let envelope: AgentDesktopEnvelope;
    try {
      envelope = await options.run(args, both);
    } catch (error) {
      if (signal.aborted || error instanceof HostScreenError) throw error;
      throw new HostScreenError("Screen control stopped responding. Try again.");
    }
    if (envelope.ok) return envelope.data;
    const code = envelope.error?.code ?? "INTERNAL";
    const retry = envelope.error?.disposition?.retry;
    const message = refusal(app, code, envelope.error?.message);
    throw new AgentDesktopError(
      retry && retry !== "safe"
        ? `${message} It may have taken effect; check before repeating it.`
        : message,
      code,
      retry === "safe",
    );
  }

  async function listWindows(query: string, signal: AbortSignal): Promise<AgentDesktopWindow[]> {
    const windows = await call(query, ["list-windows"], signal);
    return Array.isArray(windows)
      ? (windows as AgentDesktopWindow[]).filter((window) => window?.id && window.app_name)
      : [];
  }

  /** Only the exact program the user approved, with or without .exe; a near name could be another app. */
  function named(windows: AgentDesktopWindow[], query: string) {
    const wanted = query.trim().toLowerCase();
    return windows.filter((window) => {
      const name = window.app_name.toLowerCase();
      return name === wanted || name === `${wanted}.exe`;
    });
  }

  function notOpen(windows: AgentDesktopWindow[], query: string) {
    const wanted = query.trim().toLowerCase();
    const near = [
      ...new Set(
        windows
          .map((window) => appName(window))
          .filter((name) => name.toLowerCase().includes(wanted)),
      ),
    ].slice(0, 3);
    return new HostScreenError(
      near.length
        ? `No open app is named exactly "${query}". Open apps with similar names: ${near.join(", ")}.`
        : `No app named "${query}" is open. Ask the user to open it, then try again.`,
    );
  }

  function windowsWithin(query: string, ms: number, signal: AbortSignal) {
    return pollUntil(
      async () => {
        const matching = named(await listWindows(query, signal), query);
        return matching.length > 0 && matching;
      },
      { intervalMs: 400, timeoutMs: ms, signal, onTimeout: (): AgentDesktopWindow[] => [] },
    );
  }

  async function target(query: string, signal: AbortSignal, selectedPid?: number): Promise<Target> {
    const windows = await listWindows(query, signal);
    let matching = named(windows, query);
    if (selectedPid) {
      matching = matching.filter((w) => w.pid === selectedPid);
      if (!matching.length) throw notOpen(windows, query);
    }
    if (!matching.length) {
      // Windows launches only programs it can find by bare name, like notepad.
      const launched = await call(query, ["launch", "--", query], signal).catch((error) => {
        if (!(error instanceof HostScreenError)) throw error;
      });
      if (!launched) throw notOpen(windows, query);
      matching = await windowsWithin(query, LAUNCH_WAIT_MS, signal);
    }
    if (matching.some((window) => window.pid === options.selfPid))
      throw new HostScreenError("Anviq Agents can't use its own window.");
    const usable = matching.filter(
      (window) => window.accessible !== false && window.visible !== false,
    );
    // The list runs front to back, so the first restored window is the one the user sees.
    const window = usable.find((window) => !window.minimized);
    const name = matching[0] ? appName(matching[0]) : query;
    if (!window)
      throw new HostScreenError(
        usable.length
          ? `${name} is minimized. Ask the user to restore its window, then try again.`
          : `${name} is open but shows no window. Ask the user to open one, then try again.`,
      );
    if (selectedPid) checkLiveWindow(name, window.title);
    return {
      name,
      pid: window.pid,
      windowId: window.id,
      ...(window.title ? { title: window.title } : {}),
    };
  }

  function fitCapturedPng(captured: { png: Buffer; width: number; height: number }) {
    const fitted =
      Math.max(captured.width, captured.height) > HOST_SCREEN_MAX_IMAGE_DIMENSION &&
      options.fitImage
        ? options.fitImage(captured.png, HOST_SCREEN_MAX_IMAGE_DIMENSION)
        : captured;
    return (
      fitted && {
        mimeType: "image/png" as const,
        data: fitted.png.toString("base64"),
        width: fitted.width,
        height: fitted.height,
      }
    );
  }

  async function safeFallbackCapture(targetInfo: {
    pid: number;
    title?: string;
    fullScreen?: boolean;
  }) {
    if (!options.captureFallback) return undefined;
    try {
      return await options.captureFallback(targetInfo);
    } catch {
      return undefined;
    }
  }

  async function observeDesktop(signal: AbortSignal): Promise<HostScreenObservation> {
    let windows: AgentDesktopWindow[] = [];
    const fallbackPromise = safeFallbackCapture({ pid: 0, fullScreen: true });
    try {
      windows = await listWindows("Desktop", signal);
    } catch {
      windows = [];
    }
    const fallback = await fallbackPromise;
    const lines = windows
      .filter((w) => w.pid !== options.selfPid && w.visible !== false && !w.minimized)
      .slice(0, HOST_SCREEN_MAX_ELEMENTS)
      .map((w) => {
        const name = appName(w);
        return w.title
          ? `- window ${JSON.stringify(w.title)} (app: ${JSON.stringify(name)})`
          : `- window (app: ${JSON.stringify(name)})`;
      });
    const image = fallback ? fitCapturedPng(fallback) : undefined;
    if (!image && lines.length === 0) {
      throw new HostScreenError("Could not capture the Windows desktop.");
    }
    return {
      app: "Desktop",
      title: "Desktop",
      ...boundedHostScreenTree(lines.join("\n") || "(no open app windows)", false),
      ...(image ? { image } : {}),
    };
  }

  async function rows(found: Target, signal: AbortSignal, live: boolean, query?: string) {
    const timeout = live && query ? String(LIVE_SCREEN_READ_MS) : OBSERVE_TIMEOUT_MS;
    const scope = ["--window-id", found.windowId, "--timeout-ms", timeout];
    const snapshotArgs = ["snapshot", ...scope, "--compact", "--max-depth", "40"];
    const read = (args: string[]) =>
      call(found.name, args, signal) as Promise<AgentDesktopRows | null>;
    let data: AgentDesktopRows | null;
    if (query) {
      try {
        data = await read([
          "find",
          ...scope,
          `--text=${query}`,
          "--limit",
          String(HOST_SCREEN_MAX_ELEMENTS),
        ]);
      } catch (error) {
        if (!(error instanceof AgentDesktopError) || error.code !== "TIMEOUT") throw error;
        // The locator can time out walking a large window even when a compact snapshot succeeds.
        const snapshot = await read(snapshotArgs);
        if (!snapshot?.tree || !snapshot.snapshot_id) throw error;
        const matches: AgentDesktopNode[] = [];
        const text = query.toLowerCase();
        let truncated = snapshot.complete === false;
        function search(node: AgentDesktopNode) {
          if (node.subtree_truncated) truncated = true;
          if (
            [node.name, node.value, node.description].some((value) =>
              value?.toLowerCase().includes(text),
            )
          ) {
            if (matches.length === HOST_SCREEN_MAX_ELEMENTS) {
              truncated = true;
              return;
            }
            matches.push(node);
          }
          for (const child of node.children ?? []) search(child);
        }
        search(snapshot.tree);
        if (!matches.length) throw error;
        data = {
          snapshot_id: snapshot.snapshot_id,
          window: snapshot.window,
          complete: !truncated,
          matches,
        };
      }
    } else {
      data = await read(snapshotArgs);
    }
    const snapshot = typeof data?.snapshot_id === "string" ? data.snapshot_id : "";
    if (snapshot) snapshots.set(found.windowId, snapshot);
    else snapshots.delete(found.windowId);
    const lines: string[] = [];
    let truncated = data?.complete === false;
    const visit = (node: AgentDesktopNode, depth: number) => {
      if (lines.length >= HOST_SCREEN_MAX_ELEMENTS) {
        truncated = true;
        return;
      }
      lines.push(`${"  ".repeat(depth)}- ${row(node, snapshot)}`);
      if (node.subtree_truncated) truncated = true;
      for (const child of node.children ?? []) visit(child, depth + 1);
    };
    if (data?.tree) visit(data.tree, 0);
    for (const match of data?.matches ?? []) visit({ ...match, children: [] }, 0);
    return {
      snapshot,
      ...boundedHostScreenTree(lines.join("\n"), truncated),
      title: data?.window?.title || found.title,
    };
  }

  async function screenshot(found: Target, signal: AbortSignal) {
    let captured: { png: Buffer; width: number; height: number } | undefined;
    try {
      const data = (await call(
        found.name,
        ["screenshot", "--window-id", found.windowId],
        signal,
      )) as {
        data?: string;
        format?: string;
        width?: number;
        height?: number;
      } | null;
      if (data?.data && data.format === "png" && data.width && data.height) {
        captured = {
          png: Buffer.from(data.data, "base64"),
          width: data.width,
          height: data.height,
        };
      }
    } catch (error) {
      if (!(error instanceof HostScreenError)) throw error;
    }
    if (!captured && options.captureFallback) {
      captured = await safeFallbackCapture({ pid: found.pid, title: found.title });
    }
    if (!captured) return undefined;
    const result = fitCapturedPng(captured);
    if (result) {
      screenshotSizes.set(found.windowId, { width: result.width, height: result.height });
    }
    return result;
  }

  function winTarget(found: Target) {
    return {
      pid: found.pid,
      title: found.title,
      imageSize: screenshotSizes.get(found.windowId),
    };
  }

  async function observeTarget(
    found: Target,
    signal: AbortSignal,
    query?: string,
    live = false,
  ): Promise<HostScreenObservation> {
    const [{ tree, treeComplete, title, snapshot }, image] = await Promise.all([
      rows(found, signal, live, query),
      // The tree is what bots act on; a window that refuses capture still has one.
      live
        ? undefined
        : screenshot(found, signal).catch((error) => {
            if (!(error instanceof HostScreenError)) throw error;
          }),
    ]);
    if (live) checkLiveWindow(found.name, title);
    return {
      app: found.name,
      ...(title ? { title } : {}),
      tree,
      ...(live
        ? {
            treeComplete: treeComplete && !query,
            guideWindow: found.title ?? "",
            snapshot: screenSnapshot(found.windowId, snapshot),
          }
        : {}),
      ...(image ? { image } : {}),
    };
  }

  function ref(found: Target, element: number) {
    const snapshot = snapshots.get(found.windowId);
    if (!snapshot) throw new HostScreenError(`Observe ${found.name} before using element numbers.`);
    return `@${snapshot}:e${element}`;
  }

  async function perform(
    found: Target,
    action: HostScreenAction,
    signal: AbortSignal,
    live: boolean,
  ) {
    const run = (...args: string[]) => call(found.name, args, signal);
    const physical = options.physicalInput;
    switch (action.kind) {
      case "click":
        if (action.x !== undefined && action.y !== undefined) {
          if (!physical) {
            throw new HostScreenError(
              "On Windows, click an element number; clicking a point would move the user's pointer.",
            );
          }
          await physical.click(
            winTarget(found),
            { x: action.x, y: action.y, button: action.button, double: action.double },
            signal,
          );
          return;
        }
        if (action.element === undefined)
          throw new HostScreenError("click needs an element or both x and y.");
        if (action.double || action.button === "right")
          throw new HostScreenError(
            physical
              ? "On Windows, double and right clicks need x and y coordinates from the screenshot."
              : "On Windows, double and right clicks would move the user's pointer. Click the element, or use set or menu instead.",
          );
        await run("click", "--", ref(found, action.element));
        return;
      case "type":
        if (!physical) {
          throw new HostScreenError(
            "On Windows, type would take over the user's keyboard. Use set with the field's whole new text instead.",
          );
        }
        if (action.element !== undefined) {
          await run("click", "--", ref(found, action.element)).catch((error) => {
            if (!(error instanceof AgentDesktopError) || error.code !== "ACTION_NOT_SUPPORTED")
              throw error;
          });
        }
        await physical.type(winTarget(found), action.text, signal);
        return;
      case "set": {
        const element = ref(found, action.element);
        try {
          await run("set-value", "--", element, action.value);
        } catch (error) {
          // A pop-up or list takes its choice by name rather than as a value.
          if (
            live ||
            !(error instanceof AgentDesktopError) ||
            (error.code !== "ACTION_NOT_SUPPORTED" && error.code !== "POLICY_DENIED") ||
            !error.notDelivered
          )
            throw error;
          try {
            await run("select", "--", element, action.value);
          } catch (selectError) {
            if (
              !physical ||
              !(selectError instanceof AgentDesktopError) ||
              (selectError.code !== "ACTION_NOT_SUPPORTED" && selectError.code !== "POLICY_DENIED")
            )
              throw selectError;
            // Fall back to focusing the element and replacing its text via physical keyboard input.
            try {
              await run("click", "--", element);
            } catch (clickError) {
              if (!(clickError instanceof HostScreenError)) throw clickError;
            }
            await physical.key(winTarget(found), "a", ["ctrl"], signal);
            await physical.type(winTarget(found), action.value, signal);
          }
        }
        return;
      }
      case "key": {
        if (action.element !== undefined) {
          if (!physical) {
            throw new HostScreenError(
              "On Windows, keys go to whichever element has focus. Leave out element, or use set or click instead.",
            );
          }
          await run("click", "--", ref(found, action.element)).catch((error) => {
            if (!(error instanceof AgentDesktopError) || error.code !== "ACTION_NOT_SUPPORTED")
              throw error;
          });
          await physical.key(winTarget(found), action.key, action.modifiers, signal);
          return;
        }
        const key = action.key.length === 1 ? action.key.toLowerCase() : action.key;
        const modifiers = [...new Set((action.modifiers ?? []).map((name) => MODIFIERS[name]))];
        try {
          await run("press", "--window-id", found.windowId, "--", [...modifiers, key].join("+"));
        } catch (error) {
          if (
            !physical ||
            !(error instanceof AgentDesktopError) ||
            (error.code !== "POLICY_DENIED" && error.code !== "ACTION_NOT_SUPPORTED")
          )
            throw error;
          await physical.key(winTarget(found), action.key, action.modifiers, signal);
        }
        return;
      }
      case "scroll": {
        if (action.element === undefined && action.x !== undefined && action.y !== undefined) {
          if (!physical) {
            throw new HostScreenError(
              "On Windows, scroll an element number; scrolling at a point would move the user's pointer.",
            );
          }
          await physical.scroll(
            winTarget(found),
            { direction: action.direction, amount: action.amount ?? 3, x: action.x, y: action.y },
            signal,
          );
          return;
        }
        const area =
          action.element !== undefined
            ? ref(found, action.element)
            : await first(run, ["find", "--window-id", found.windowId, "--role", "scrollarea"]);
        if (!area) {
          if (physical) {
            await physical.scroll(
              winTarget(found),
              { direction: action.direction, amount: action.amount ?? 3 },
              signal,
            );
            return;
          }
          throw new HostScreenError(`Nothing in ${found.name} scrolls.`);
        }
        await run(
          "scroll",
          "--direction",
          action.direction,
          "--amount",
          String(action.amount ?? 3),
          "--",
          area,
        );
        return;
      }
      case "menu": {
        const [top, ...items] = action.path;
        const scope = ["--window-id", found.windowId];
        let item = await first(run, [
          "find",
          ...scope,
          "--role",
          "menuitem",
          `--name=${top}`,
          "--exact",
        ]);
        for (const name of items) {
          if (!item) break;
          await run("click", "--", item);
          item = await first(run, [
            "find",
            ...scope,
            "--surface",
            "menu",
            `--name=${name}`,
            "--exact",
          ]);
        }
        if (!item)
          throw new HostScreenError(`${found.name} has no menu item ${action.path.join(" > ")}.`);
        await run("click", "--", item);
        return;
      }
      case "wait":
        await sleep(action.ms, undefined, { signal });
        return;
    }
  }

  return {
    async observe(scope, app, observeOptions) {
      if (DESKTOP_TARGET_NAMES.has(app.trim().toLowerCase()) && options.captureFallback) {
        return observeDesktop(scope.signal);
      }
      return observeTarget(
        await target(app, scope.signal, scope.pid),
        scope.signal,
        observeOptions?.query,
        scope.live,
      );
    },
    async act(scope, app, actions) {
      const error = windowsScreenActionError(actions);
      if (error) return { completed: 0, error };
      const live = Boolean(scope.live || scope.snapshot || scope.liveGrant);
      // Find the window again each time: the last action may have closed it or opened another.
      return actThenObserve(
        scope.signal,
        actions,
        async (action) => {
          const found = await target(app, scope.signal, scope.pid);
          checkScreenSnapshot(scope, found.windowId, snapshots.get(found.windowId));
          await perform(found, action, scope.signal, live);
        },
        async (signal) =>
          observeTarget(await target(app, signal, scope.pid), signal, undefined, live),
        live,
      );
    },
    async close() {
      close.abort();
    },
  };
}

/** The first match's element, or undefined when nothing matches. */
async function first(run: (...args: string[]) => Promise<unknown>, args: string[]) {
  const data = (await run(...args, "--first")) as { match?: AgentDesktopNode | null } | null;
  return data?.match?.ref_id;
}

function appName(window: AgentDesktopWindow) {
  return window.app_name.replace(/\.exe$/i, "");
}

function row(node: AgentDesktopNode, snapshot: string) {
  const match = node.ref_id ? REF.exec(node.ref_id) : null;
  const parts = [
    ...(match && match[1] === snapshot ? [`[${match[2]}]`] : []),
    node.role || "element",
    ...(node.name ? [JSON.stringify(node.name)] : []),
    ...(node.value && node.value !== node.name ? [`= ${JSON.stringify(node.value)}`] : []),
    ...(node.states?.length ? [`(${node.states.join(", ")})`] : []),
  ];
  return parts.join(" ");
}

/** What a refused command means for the bot, without the CLI's internals or file paths. */
function refusal(app: string, code: string, message: string | undefined) {
  switch (code) {
    case "STALE_REF":
    case "SNAPSHOT_NOT_FOUND":
    case "ELEMENT_NOT_FOUND":
    case "AMBIGUOUS_TARGET":
      return `${app} changed since the last observation. Observe it again and use the new element numbers.`;
    case "POLICY_DENIED":
      return `Windows won't send that to ${app} without taking over the user's pointer or keyboard. Use click, set, or menu instead.`;
    case "PERM_DENIED":
      return `Windows doesn't let Anviq Agents use ${app}, usually because it runs as administrator.`;
    case "APP_UNRESPONSIVE":
      return `${app} is not responding.`;
    case "TIMEOUT":
      return `${app} didn't respond in time. The element may be disabled or still loading.`;
    case "APP_NOT_FOUND":
    case "WINDOW_NOT_FOUND":
      return `${app}'s window closed.`;
    case "ACTION_FAILED":
    case "ACTION_NOT_SUPPORTED":
    case "INVALID_ARGS":
      return message || "That element can't do that.";
    default:
      return "Screen control failed. Try again.";
  }
}
