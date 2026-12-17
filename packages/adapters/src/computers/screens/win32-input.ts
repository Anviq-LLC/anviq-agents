import { abortableDelay } from "@anviq/core";
import type { LibraryHandle } from "koffi";
import koffi from "koffi";
import { HostScreenError } from "./host-screen.js";

const INPUT_MOUSE = 0;
const INPUT_KEYBOARD = 1;

const MOUSEEVENTF_MOVE = 0x0001;
const MOUSEEVENTF_LEFTDOWN = 0x0002;
const MOUSEEVENTF_LEFTUP = 0x0004;
const MOUSEEVENTF_RIGHTDOWN = 0x0008;
const MOUSEEVENTF_RIGHTUP = 0x0010;
const MOUSEEVENTF_WHEEL = 0x0800;
const MOUSEEVENTF_HWHEEL = 0x1000;
const MOUSEEVENTF_VIRTUALDESK = 0x4000;
const MOUSEEVENTF_ABSOLUTE = 0x8000;

const KEYEVENTF_EXTENDEDKEY = 0x0001;
const KEYEVENTF_KEYUP = 0x0002;
const KEYEVENTF_UNICODE = 0x0004;

const WHEEL_DELTA = 120;
const SM_XVIRTUALSCREEN = 76;
const SM_YVIRTUALSCREEN = 77;
const SM_CXVIRTUALSCREEN = 78;
const SM_CYVIRTUALSCREEN = 79;
const GW_HWNDNEXT = 2;
const SW_RESTORE = 9;

export interface Win32Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface Win32VirtualScreen {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Win32WindowTarget {
  pid: number;
  title?: string;
  /** Observed screenshot dimensions used to map screenshot-pixel coordinates onto the window. */
  imageSize?: { width: number; height: number };
}

export interface Win32PhysicalInput {
  click(
    target: Win32WindowTarget,
    options: { x: number; y: number; button?: "left" | "right"; double?: boolean },
    signal: AbortSignal,
  ): Promise<void>;
  type(target: Win32WindowTarget, text: string, signal: AbortSignal): Promise<void>;
  key(
    target: Win32WindowTarget,
    key: string,
    modifiers: readonly ("cmd" | "shift" | "option" | "ctrl")[] | undefined,
    signal: AbortSignal,
  ): Promise<void>;
  scroll(
    target: Win32WindowTarget,
    options: {
      direction: "up" | "down" | "left" | "right";
      amount: number;
      x?: number;
      y?: number;
    },
    signal: AbortSignal,
  ): Promise<void>;
}

const SPECIAL_VKS: Record<string, { vk: number; extended?: boolean }> = {
  return: { vk: 0x0d },
  enter: { vk: 0x0d },
  tab: { vk: 0x09 },
  escape: { vk: 0x1b },
  esc: { vk: 0x1b },
  backspace: { vk: 0x08 },
  back: { vk: 0x08 },
  delete: { vk: 0x2e, extended: true },
  del: { vk: 0x2e, extended: true },
  insert: { vk: 0x2d, extended: true },
  space: { vk: 0x20 },
  " ": { vk: 0x20 },
  up: { vk: 0x26, extended: true },
  down: { vk: 0x28, extended: true },
  left: { vk: 0x25, extended: true },
  right: { vk: 0x27, extended: true },
  home: { vk: 0x24, extended: true },
  end: { vk: 0x23, extended: true },
  pageup: { vk: 0x21, extended: true },
  pagedown: { vk: 0x22, extended: true },
  f1: { vk: 0x70 },
  f2: { vk: 0x71 },
  f3: { vk: 0x72 },
  f4: { vk: 0x73 },
  f5: { vk: 0x74 },
  f6: { vk: 0x75 },
  f7: { vk: 0x76 },
  f8: { vk: 0x77 },
  f9: { vk: 0x78 },
  f10: { vk: 0x79 },
  f11: { vk: 0x7a },
  f12: { vk: 0x7b },
};

const MODIFIER_VKS: Record<"cmd" | "shift" | "option" | "ctrl", number> = {
  // Primary app shortcut modifier on Windows is Ctrl (cmd maps to Ctrl for cross-platform prompts).
  cmd: 0x11,
  ctrl: 0x11,
  shift: 0x10,
  option: 0x12,
};

/** Maps a HostScreenAction key name to a Win32 virtual-key code, if known. */
export function win32VirtualKey(key: string): { vk: number; extended?: boolean } | undefined {
  const lower = key.trim().toLowerCase();
  if (!lower) return undefined;
  if (SPECIAL_VKS[lower]) return SPECIAL_VKS[lower];
  if (lower.length === 1) {
    const code = lower.toUpperCase().charCodeAt(0);
    if ((code >= 0x30 && code <= 0x39) || (code >= 0x41 && code <= 0x5a)) {
      return { vk: code };
    }
  }
  return undefined;
}

/** Scales a point in screenshot-pixel space onto screen-pixel coordinates inside `rect`. */
export function windowPointToScreen(
  rect: Win32Rect,
  point: { x: number; y: number },
  imageSize?: { width: number; height: number },
): { x: number; y: number } {
  const winWidth = Math.max(1, rect.right - rect.left);
  const winHeight = Math.max(1, rect.bottom - rect.top);
  const scaleX = imageSize && imageSize.width > 0 ? winWidth / imageSize.width : 1;
  const scaleY = imageSize && imageSize.height > 0 ? winHeight / imageSize.height : 1;
  const clampedX = Math.min(Math.max(0, Math.round(point.x * scaleX)), winWidth - 1);
  const clampedY = Math.min(Math.max(0, Math.round(point.y * scaleY)), winHeight - 1);
  return { x: rect.left + clampedX, y: rect.top + clampedY };
}

/** Converts screen pixels into normalized 0..65535 virtual-desktop SendInput coordinates. */
export function normalizeVirtualDesktopPoint(
  screenPoint: { x: number; y: number },
  desktop: Win32VirtualScreen,
): { dx: number; dy: number } {
  const width = Math.max(1, desktop.width);
  const height = Math.max(1, desktop.height);
  const rx = (screenPoint.x - desktop.x) / Math.max(1, width - 1);
  const ry = (screenPoint.y - desktop.y) / Math.max(1, height - 1);
  return {
    dx: Math.min(65_535, Math.max(0, Math.round(rx * 65_535))),
    dy: Math.min(65_535, Math.max(0, Math.round(ry * 65_535))),
  };
}

/** Byte size of Win32 INPUT struct: 40 bytes on 64-bit, 28 bytes on 32-bit. */
export function win32InputStructSize(is64Bit = process.arch === "x64" || process.arch === "arm64") {
  return is64Bit ? 40 : 28;
}

/** Encodes a single Win32 MOUSEINPUT entry into a Buffer matching the native INPUT ABI. */
export function encodeMouseInput(
  entry: { dx?: number; dy?: number; mouseData?: number; flags: number },
  is64Bit = process.arch === "x64" || process.arch === "arm64",
): Buffer {
  const size = win32InputStructSize(is64Bit);
  const unionOffset = is64Bit ? 8 : 4;
  const buf = Buffer.alloc(size);
  buf.writeUInt32LE(INPUT_MOUSE, 0);
  buf.writeInt32LE(entry.dx ?? 0, unionOffset);
  buf.writeInt32LE(entry.dy ?? 0, unionOffset + 4);
  buf.writeInt32LE(entry.mouseData ?? 0, unionOffset + 8);
  buf.writeUInt32LE(entry.flags >>> 0, unionOffset + 12);
  return buf;
}

/** Encodes a single Win32 KEYBDINPUT entry into a Buffer matching the native INPUT ABI. */
export function encodeKeyboardInput(
  entry: { vk?: number; scan?: number; flags?: number },
  is64Bit = process.arch === "x64" || process.arch === "arm64",
): Buffer {
  const size = win32InputStructSize(is64Bit);
  const unionOffset = is64Bit ? 8 : 4;
  const buf = Buffer.alloc(size);
  buf.writeUInt32LE(INPUT_KEYBOARD, 0);
  buf.writeUInt16LE(entry.vk ?? 0, unionOffset);
  buf.writeUInt16LE(entry.scan ?? 0, unionOffset + 2);
  buf.writeUInt32LE((entry.flags ?? 0) >>> 0, unionOffset + 4);
  return buf;
}

/** Encodes UTF-16 text into Win32 KEYEVENTF_UNICODE events (with Return/Tab handled as VKs). */
export function encodeUnicodeTextInputs(
  text: string,
  is64Bit = process.arch === "x64" || process.arch === "arm64",
): Buffer[] {
  const events: Buffer[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code === 0x0d) {
      if (text.charCodeAt(i + 1) === 0x0a) i += 1;
      events.push(encodeKeyboardInput({ vk: 0x0d }, is64Bit));
      events.push(encodeKeyboardInput({ vk: 0x0d, flags: KEYEVENTF_KEYUP }, is64Bit));
      continue;
    }
    if (code === 0x0a) {
      events.push(encodeKeyboardInput({ vk: 0x0d }, is64Bit));
      events.push(encodeKeyboardInput({ vk: 0x0d, flags: KEYEVENTF_KEYUP }, is64Bit));
      continue;
    }
    if (code === 0x09) {
      events.push(encodeKeyboardInput({ vk: 0x09 }, is64Bit));
      events.push(encodeKeyboardInput({ vk: 0x09, flags: KEYEVENTF_KEYUP }, is64Bit));
      continue;
    }
    events.push(encodeKeyboardInput({ scan: code, flags: KEYEVENTF_UNICODE }, is64Bit));
    events.push(
      encodeKeyboardInput({ scan: code, flags: KEYEVENTF_UNICODE | KEYEVENTF_KEYUP }, is64Bit),
    );
  }
  return events;
}

type KoffiFunction = ReturnType<LibraryHandle["func"]>;

interface User32Api {
  SendInput: KoffiFunction;
  GetSystemMetrics: KoffiFunction;
  GetTopWindow: KoffiFunction;
  GetWindow: KoffiFunction;
  GetWindowThreadProcessId: KoffiFunction;
  IsWindowVisible: KoffiFunction;
  IsIconic: KoffiFunction;
  GetWindowTextW: KoffiFunction;
  GetWindowRect: KoffiFunction;
  GetForegroundWindow: KoffiFunction;
  SetForegroundWindow: KoffiFunction;
  BringWindowToTop: KoffiFunction;
  ShowWindow: KoffiFunction;
  AttachThreadInput: KoffiFunction;
  GetCurrentThreadId: KoffiFunction;
}

let cachedUser32: User32Api | null | undefined;

function loadUser32(): User32Api {
  if (cachedUser32) return cachedUser32;
  if (cachedUser32 === null || process.platform !== "win32") {
    throw new HostScreenError(
      "Windows mouse and keyboard control is unavailable on this computer.",
    );
  }
  try {
    const user32 = koffi.load("user32.dll");
    const kernel32 = koffi.load("kernel32.dll");
    cachedUser32 = {
      SendInput: user32.func(
        "uint32_t __stdcall SendInput(uint32_t cInputs, void *pInputs, int cbSize)",
      ),
      GetSystemMetrics: user32.func("int __stdcall GetSystemMetrics(int nIndex)"),
      GetTopWindow: user32.func("void * __stdcall GetTopWindow(void *hWnd)"),
      GetWindow: user32.func("void * __stdcall GetWindow(void *hWnd, uint32_t uCmd)"),
      GetWindowThreadProcessId: user32.func(
        "uint32_t __stdcall GetWindowThreadProcessId(void *hWnd, uint32_t *lpdwProcessId)",
      ),
      IsWindowVisible: user32.func("int __stdcall IsWindowVisible(void *hWnd)"),
      IsIconic: user32.func("int __stdcall IsIconic(void *hWnd)"),
      GetWindowTextW: user32.func(
        "int __stdcall GetWindowTextW(void *hWnd, uint16_t *lpString, int nMaxCount)",
      ),
      GetWindowRect: user32.func("int __stdcall GetWindowRect(void *hWnd, int32_t *lpRect)"),
      GetForegroundWindow: user32.func("void * __stdcall GetForegroundWindow()"),
      SetForegroundWindow: user32.func("int __stdcall SetForegroundWindow(void *hWnd)"),
      BringWindowToTop: user32.func("int __stdcall BringWindowToTop(void *hWnd)"),
      ShowWindow: user32.func("int __stdcall ShowWindow(void *hWnd, int nCmdShow)"),
      AttachThreadInput: user32.func(
        "int __stdcall AttachThreadInput(uint32_t idAttach, uint32_t idAttachTo, int fAttach)",
      ),
      GetCurrentThreadId: kernel32.func("uint32_t __stdcall GetCurrentThreadId()"),
    };
    return cachedUser32;
  } catch {
    cachedUser32 = null;
    throw new HostScreenError(
      "Windows mouse and keyboard control is unavailable on this computer.",
    );
  }
}

function windowPid(api: User32Api, hwnd: unknown): number {
  if (!hwnd) return 0;
  const pidBuf = new Uint32Array(1);
  api.GetWindowThreadProcessId(hwnd, pidBuf);
  return pidBuf[0] ?? 0;
}

function windowTitle(api: User32Api, hwnd: unknown): string {
  const buf = new Uint16Array(512);
  const length = Number(api.GetWindowTextW(hwnd, buf, buf.length)) || 0;
  if (length <= 0) return "";
  return Buffer.from(buf.buffer, 0, length * 2).toString("utf16le");
}

function findWindowForPid(api: User32Api, pid: number, title?: string): unknown {
  let hwnd = api.GetTopWindow(null);
  let fallback: unknown = null;
  let guard = 0;
  while (hwnd && guard < 2_000) {
    guard += 1;
    if (windowPid(api, hwnd) === pid && api.IsWindowVisible(hwnd)) {
      if (!title) return hwnd;
      if (windowTitle(api, hwnd) === title) return hwnd;
      if (!fallback) fallback = hwnd;
    }
    hwnd = api.GetWindow(hwnd, GW_HWNDNEXT);
  }
  return fallback;
}

function getWindowRect(api: User32Api, hwnd: unknown): Win32Rect {
  const rect = new Int32Array(4);
  if (!api.GetWindowRect(hwnd, rect)) {
    throw new HostScreenError("Could not read the target window's position.");
  }
  return { left: rect[0]!, top: rect[1]!, right: rect[2]!, bottom: rect[3]! };
}

function getVirtualScreen(api: User32Api): Win32VirtualScreen {
  return {
    x: Number(api.GetSystemMetrics(SM_XVIRTUALSCREEN)) || 0,
    y: Number(api.GetSystemMetrics(SM_YVIRTUALSCREEN)) || 0,
    width: Number(api.GetSystemMetrics(SM_CXVIRTUALSCREEN)) || 1920,
    height: Number(api.GetSystemMetrics(SM_CYVIRTUALSCREEN)) || 1080,
  };
}

async function focusWindow(
  api: User32Api,
  target: Win32WindowTarget,
  selfPid: number,
  signal: AbortSignal,
): Promise<{ hwnd: unknown; rect: Win32Rect }> {
  if (target.pid === selfPid) {
    throw new HostScreenError("Anviq Agents can't use its own window.");
  }
  const hwnd = findWindowForPid(api, target.pid, target.title);
  if (!hwnd) {
    throw new HostScreenError(
      "Target window is not visible. Ask the user to open it and try again.",
    );
  }
  if (api.IsIconic(hwnd)) {
    api.ShowWindow(hwnd, SW_RESTORE);
  }
  const fg = api.GetForegroundWindow();
  const fgTid = fg ? Number(api.GetWindowThreadProcessId(fg, new Uint32Array(1))) : 0;
  const curTid = Number(api.GetCurrentThreadId());
  const attached =
    fgTid !== 0 && fgTid !== curTid && Boolean(api.AttachThreadInput(curTid, fgTid, 1));
  try {
    api.BringWindowToTop(hwnd);
    api.SetForegroundWindow(hwnd);
  } finally {
    if (attached) api.AttachThreadInput(curTid, fgTid, 0);
  }
  await abortableDelay(60, signal);
  const activeFg = api.GetForegroundWindow();
  if (activeFg && windowPid(api, activeFg) === selfPid) {
    throw new HostScreenError("Anviq Agents can't send input to its own window.");
  }
  return { hwnd, rect: getWindowRect(api, hwnd) };
}

function dispatchInputs(api: User32Api, events: Buffer[]) {
  if (events.length === 0) return;
  const stride = win32InputStructSize();
  const batch = Buffer.concat(events);
  const sent = Number(api.SendInput(events.length, batch, stride));
  if (sent === 0) {
    throw new HostScreenError(
      "Windows blocked mouse or keyboard input for this window (for example, an administrator window).",
    );
  }
}

/**
 * Native Windows mouse & keyboard driver over user32.dll SendInput.
 * Always verifies the target and foreground window are not `selfPid`.
 */
export function createWin32PhysicalInput(options: { selfPid: number }): Win32PhysicalInput {
  return {
    async click(target, opts, signal) {
      signal.throwIfAborted();
      const api = loadUser32();
      const { rect } = await focusWindow(api, target, options.selfPid, signal);
      const desktop = getVirtualScreen(api);
      const screenPt = windowPointToScreen(rect, { x: opts.x, y: opts.y }, target.imageSize);
      const { dx, dy } = normalizeVirtualDesktopPoint(screenPt, desktop);
      const moveFlags = MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK;
      const downFlag = opts.button === "right" ? MOUSEEVENTF_RIGHTDOWN : MOUSEEVENTF_LEFTDOWN;
      const upFlag = opts.button === "right" ? MOUSEEVENTF_RIGHTUP : MOUSEEVENTF_LEFTUP;
      dispatchInputs(api, [
        encodeMouseInput({ dx, dy, flags: moveFlags }),
        encodeMouseInput({ dx, dy, flags: moveFlags | downFlag }),
        encodeMouseInput({ dx, dy, flags: moveFlags | upFlag }),
      ]);
      if (opts.double) {
        await abortableDelay(40, signal);
        dispatchInputs(api, [
          encodeMouseInput({ dx, dy, flags: moveFlags | downFlag }),
          encodeMouseInput({ dx, dy, flags: moveFlags | upFlag }),
        ]);
      }
    },

    async type(target, text, signal) {
      signal.throwIfAborted();
      if (!text) return;
      const api = loadUser32();
      await focusWindow(api, target, options.selfPid, signal);
      const events = encodeUnicodeTextInputs(text);
      // Send in bounded chunks so long pastes don't overflow Windows' input queue.
      for (let i = 0; i < events.length; i += 64) {
        signal.throwIfAborted();
        dispatchInputs(api, events.slice(i, i + 64));
      }
    },

    async key(target, keyName, modifiers, signal) {
      signal.throwIfAborted();
      const api = loadUser32();
      await focusWindow(api, target, options.selfPid, signal);
      const uniqueMods = [...new Set((modifiers ?? []).map((mod) => MODIFIER_VKS[mod]))];
      const mapped = win32VirtualKey(keyName);
      if (!mapped && keyName.length !== 1) {
        throw new HostScreenError(`Unsupported Windows key: "${keyName}".`);
      }
      const events: Buffer[] = [];
      for (const modVk of uniqueMods) {
        events.push(encodeKeyboardInput({ vk: modVk }));
      }
      if (mapped) {
        const ext = mapped.extended ? KEYEVENTF_EXTENDEDKEY : 0;
        events.push(encodeKeyboardInput({ vk: mapped.vk, flags: ext }));
        events.push(encodeKeyboardInput({ vk: mapped.vk, flags: ext | KEYEVENTF_KEYUP }));
      } else {
        const code = keyName.charCodeAt(0);
        events.push(encodeKeyboardInput({ scan: code, flags: KEYEVENTF_UNICODE }));
        events.push(
          encodeKeyboardInput({ scan: code, flags: KEYEVENTF_UNICODE | KEYEVENTF_KEYUP }),
        );
      }
      for (const modVk of [...uniqueMods].reverse()) {
        events.push(encodeKeyboardInput({ vk: modVk, flags: KEYEVENTF_KEYUP }));
      }
      dispatchInputs(api, events);
    },

    async scroll(target, opts, signal) {
      signal.throwIfAborted();
      const api = loadUser32();
      const { rect } = await focusWindow(api, target, options.selfPid, signal);
      const desktop = getVirtualScreen(api);
      const point =
        opts.x !== undefined && opts.y !== undefined
          ? windowPointToScreen(rect, { x: opts.x, y: opts.y }, target.imageSize)
          : {
              x: Math.round((rect.left + rect.right) / 2),
              y: Math.round((rect.top + rect.bottom) / 2),
            };
      const { dx, dy } = normalizeVirtualDesktopPoint(point, desktop);
      const moveFlags = MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK;
      const horizontal = opts.direction === "left" || opts.direction === "right";
      const sign = opts.direction === "up" || opts.direction === "right" ? 1 : -1;
      const delta = sign * WHEEL_DELTA * Math.max(1, opts.amount);
      dispatchInputs(api, [
        encodeMouseInput({ dx, dy, flags: moveFlags }),
        encodeMouseInput({
          flags: horizontal ? MOUSEEVENTF_HWHEEL : MOUSEEVENTF_WHEEL,
          mouseData: delta,
        }),
      ]);
    },
  };
}
