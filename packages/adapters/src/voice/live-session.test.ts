import type { OpenLiveVoice } from "@anviq/adapter-kit";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LiveSocket } from "./live-session.js";
import { createLiveSession, translateLiveServerEvent } from "./live-session.js";

class FakeSocket implements LiveSocket {
  sent: Array<string | Uint8Array> = [];
  closed = false;
  private listeners = new Map<string, (...args: unknown[]) => void>();

  send(data: string | Uint8Array) {
    this.sent.push(data);
  }

  close() {
    this.closed = true;
    this.listeners.get("close")?.();
  }

  on(event: "open" | "message" | "close" | "error", listener: (...args: unknown[]) => void) {
    this.listeners.set(event, listener);
  }

  emit(event: "open" | "message" | "close" | "error", ...args: unknown[]) {
    this.listeners.get(event)?.(...args);
  }

  json(): unknown[] {
    return this.sent
      .filter((item): item is string => typeof item === "string")
      .map((item) => JSON.parse(item));
  }
}

function request(handlers: Partial<OpenLiveVoice["handlers"]> = {}): OpenLiveVoice {
  return {
    apiKey: "test-key",
    voiceId: "voice",
    instructions: "Be brief.",
    handlers: {
      audio: vi.fn(),
      transcript: vi.fn(),
      interrupt: vi.fn(),
      functionCall: vi.fn(async () => ({ output: "ok" })),
      ready: vi.fn(),
      error: vi.fn(),
      close: vi.fn(),
      ...handlers,
    },
  };
}

const sessionUpdate = { type: "session.update", session: { instructions: "Be brief." } };

describe("translateLiveServerEvent", () => {
  it("reads audio, transcripts, barge-in and function calls from either event name", () => {
    expect(translateLiveServerEvent({ type: "input_audio_buffer.speech_started" })).toEqual({
      interrupt: true,
    });
    expect(
      translateLiveServerEvent({
        type: "response.function_call_arguments.done",
        name: "end_call",
        call_id: "call-1",
        arguments: "{}",
      }),
    ).toEqual({ functionCall: { callId: "call-1", name: "end_call", arguments: "{}" } });
    expect(
      translateLiveServerEvent({
        type: "response.output_item.done",
        item: { type: "function_call", name: "end_call", call_id: "call-2", arguments: "{}" },
      }),
    ).toEqual({ functionCall: { callId: "call-2", name: "end_call", arguments: "{}" } });
    expect(
      translateLiveServerEvent({
        type: "conversation.item.input_audio_transcription.completed",
        transcript: "hello",
      }),
    ).toEqual({ transcript: { role: "user", text: "hello", final: true } });
    expect(translateLiveServerEvent({ type: "session.updated" })).toBeNull();
    const pcm = Buffer.from([1, 2]).toString("base64");
    expect(
      translateLiveServerEvent({ type: "response.output_audio.delta", delta: pcm })?.audio,
    ).toEqual(new Uint8Array([1, 2]));
    expect(translateLiveServerEvent({ type: "response.audio.delta", delta: pcm })?.audio).toEqual(
      new Uint8Array([1, 2]),
    );
  });
});

describe("createLiveSession", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("sends the provider session, then one continuation after every function result", async () => {
    vi.useFakeTimers();
    const socket = new FakeSocket();
    const functionCall = vi.fn(async () => ({ output: "done" }));
    createLiveSession(request({ functionCall }), socket, {
      sampleRate: 24_000,
      sessionUpdate,
      audioTransport: "binary",
    });
    socket.emit("open");
    socket.emit("message", JSON.stringify({ type: "response.created" }), false);
    socket.emit(
      "message",
      JSON.stringify({
        type: "response.function_call_arguments.done",
        name: "lookup",
        call_id: "a",
        arguments: "{}",
      }),
      false,
    );
    socket.emit(
      "message",
      JSON.stringify({
        type: "response.output_item.done",
        item: { type: "function_call", name: "lookup", call_id: "a", arguments: "{}" },
      }),
      false,
    );
    socket.emit(
      "message",
      JSON.stringify({
        type: "response.function_call_arguments.done",
        name: "lookup",
        call_id: "b",
        arguments: "{}",
      }),
      false,
    );
    socket.emit("message", JSON.stringify({ type: "response.done" }), false);
    await vi.advanceTimersByTimeAsync(0);
    expect(functionCall).toHaveBeenCalledTimes(2);
    const messages = socket.json();
    expect(messages[0]).toEqual(sessionUpdate);
    const outputs = messages.filter(
      (message) =>
        typeof message === "object" &&
        message !== null &&
        "item" in message &&
        (message.item as { type?: string }).type === "function_call_output",
    );
    expect(outputs).toHaveLength(2);
    expect(
      messages.filter((message) => (message as { type?: string }).type === "response.create"),
    ).toHaveLength(1);
  });

  it("does not ask for another spoken turn when a function ends the call", async () => {
    vi.useFakeTimers();
    const socket = new FakeSocket();
    createLiveSession(
      request({ functionCall: vi.fn(async () => ({ output: "ok", continue: false })) }),
      socket,
      { sampleRate: 24_000, sessionUpdate, audioTransport: "binary" },
    );
    socket.emit("open");
    socket.emit("message", JSON.stringify({ type: "response.done" }), false);
    socket.emit(
      "message",
      JSON.stringify({
        type: "response.function_call_arguments.done",
        name: "end_call",
        call_id: "bye",
        arguments: "{}",
      }),
      false,
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(socket.json().some((message) => "item" in (message as object))).toBe(true);
    expect(
      socket.json().some((message) => (message as { type?: string }).type === "response.create"),
    ).toBe(false);
  });

  it("speaks a queued opening once and forwards binary audio", () => {
    const socket = new FakeSocket();
    const audio = vi.fn();
    const session = createLiveSession(request({ audio }), socket, {
      sampleRate: 24_000,
      sessionUpdate,
      audioTransport: "binary",
      openingMessages: (text) => [{ type: "speak", text }],
    });
    session.speak("Hello");
    session.speak("Again");
    const pcm = new Uint8Array([9, 0]);
    session.sendAudio(pcm);
    expect(socket.sent).toHaveLength(0);
    socket.emit("open");
    expect(socket.json()[1]).toEqual({ type: "speak", text: "Hello" });
    expect(socket.sent.some((item) => item instanceof Uint8Array && item[0] === 9)).toBe(true);
    socket.emit("message", pcm, true);
    expect(audio).toHaveBeenCalledWith(pcm);
    session.speak("Later");
    expect(
      socket.json().filter((message) => (message as { type?: string }).type === "speak"),
    ).toHaveLength(1);
  });

  it("sends caller audio as append events when the provider asks for them", () => {
    const socket = new FakeSocket();
    const session = createLiveSession(request(), socket, {
      sampleRate: 24_000,
      sessionUpdate,
      audioTransport: "append",
    });
    const pcm = new Uint8Array([1, 2]);
    session.sendAudio(pcm);
    socket.emit("open");
    expect(socket.sent.some((item) => item instanceof Uint8Array)).toBe(false);
    expect(socket.json()).toContainEqual({
      type: "input_audio_buffer.append",
      audio: Buffer.from(pcm).toString("base64"),
    });
  });
});
