import { describe, expect, it } from "vitest";
import {
  encodeKeyboardInput,
  encodeMouseInput,
  encodeUnicodeTextInputs,
  normalizeVirtualDesktopPoint,
  win32InputStructSize,
  win32VirtualKey,
  windowPointToScreen,
} from "./win32-input.js";

describe("win32 input encoding and coordinate mapping", () => {
  it("matches the native Win32 INPUT struct sizes on 64-bit and 32-bit", () => {
    expect(win32InputStructSize(true)).toBe(40);
    expect(win32InputStructSize(false)).toBe(28);
  });

  it("encodes x64 MOUSEINPUT fields at exact ABI offsets", () => {
    const buf = encodeMouseInput({ dx: 32768, dy: 16384, mouseData: -360, flags: 0x8001 }, true);
    expect(buf.byteLength).toBe(40);
    expect(buf.readUInt32LE(0)).toBe(0); // INPUT_MOUSE
    expect(buf.readInt32LE(8)).toBe(32768);
    expect(buf.readInt32LE(12)).toBe(16384);
    expect(buf.readInt32LE(16)).toBe(-360);
    expect(buf.readUInt32LE(20)).toBe(0x8001);
  });

  it("encodes x64 KEYBDINPUT fields at exact ABI offsets", () => {
    const buf = encodeKeyboardInput({ vk: 0x0d, scan: 0x0041, flags: 0x0002 }, true);
    expect(buf.byteLength).toBe(40);
    expect(buf.readUInt32LE(0)).toBe(1); // INPUT_KEYBOARD
    expect(buf.readUInt16LE(8)).toBe(0x0d);
    expect(buf.readUInt16LE(10)).toBe(0x0041);
    expect(buf.readUInt32LE(12)).toBe(0x0002);
  });

  it("encodes Unicode text with Return and Tab virtual keys", () => {
    const events = encodeUnicodeTextInputs("A\r\n\tü", true);
    // 'A' (2) + '\r\n' (2) + '\t' (2) + 'ü' (2) = 8 events
    expect(events).toHaveLength(8);
    // 'A' uses KEYEVENTF_UNICODE (0x0004)
    expect(events[0]!.readUInt16LE(10)).toBe("A".charCodeAt(0));
    expect(events[0]!.readUInt32LE(12)).toBe(0x0004);
    // '\r\n' collapses to single VK_RETURN (0x0d)
    expect(events[2]!.readUInt16LE(8)).toBe(0x0d);
    // '\t' uses VK_TAB (0x09)
    expect(events[4]!.readUInt16LE(8)).toBe(0x09);
    // 'ü' uses KEYEVENTF_UNICODE
    expect(events[6]!.readUInt16LE(10)).toBe("ü".charCodeAt(0));
  });

  it("scales resized screenshot coordinates onto the real window rectangle", () => {
    const rect = { left: 100, top: 200, right: 2100, bottom: 1200 }; // 2000x1000 window
    const screen = windowPointToScreen(rect, { x: 500, y: 250 }, { width: 1000, height: 500 });
    expect(screen).toEqual({ x: 1100, y: 700 });
  });

  it("normalizes multi-monitor virtual desktop coordinates into 0..65535", () => {
    const desktop = { x: -1920, y: 0, width: 3840, height: 1080 };
    expect(normalizeVirtualDesktopPoint({ x: -1920, y: 0 }, desktop)).toEqual({ dx: 0, dy: 0 });
    expect(normalizeVirtualDesktopPoint({ x: 1919, y: 1079 }, desktop)).toEqual({
      dx: 65_535,
      dy: 65_535,
    });
  });

  it("maps special and alphanumeric keys to Win32 virtual keys", () => {
    expect(win32VirtualKey("return")).toEqual({ vk: 0x0d });
    expect(win32VirtualKey("escape")).toEqual({ vk: 0x1b });
    expect(win32VirtualKey("up")).toEqual({ vk: 0x26, extended: true });
    expect(win32VirtualKey("a")).toEqual({ vk: 0x41 });
    expect(win32VirtualKey("9")).toEqual({ vk: 0x39 });
    expect(win32VirtualKey("f12")).toEqual({ vk: 0x7b });
    expect(win32VirtualKey("unknown-key")).toBeUndefined();
  });
});
