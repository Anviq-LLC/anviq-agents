import type { LiveVoiceFunctionCall, LiveVoiceSession, OpenLiveVoice } from "@anviq/adapter-kit";
import { getLogger } from "@anviq/logging";
import WebSocket from "ws";

export interface LiveSocket {
  send(data: string | Uint8Array): void;
  close(): void;
  on(event: "open" | "message" | "close" | "error", listener: (...args: unknown[]) => void): void;
}

export interface LiveSessionConfig {
  sampleRate: number;
  /** The provider's own session.update message, sent once the socket opens. */
  sessionUpdate: Record<string, unknown>;
  /** Binary frames, or a base64 append event, whichever that provider accepts. */
  audioTransport: "binary" | "append";
  /** Provider wire format for the one opening line. */
  openingMessages?: (text: string) => Record<string, unknown>[];
}

interface LiveEffect {
  audio?: Uint8Array;
  transcript?: { role: "user" | "assistant"; text: string; final: boolean };
  interrupt?: boolean;
  functionCall?: LiveVoiceFunctionCall;
  responseStarted?: boolean;
  responseDone?: boolean;
}

/** Maps one server event onto the neutral session. Unknown events are ignored. */
export function translateLiveServerEvent(event: unknown): LiveEffect | null {
  if (!event || typeof event !== "object" || !("type" in event)) return null;
  const type = String(event.type);
  const record = event as Record<string, unknown>;
  if (type === "input_audio_buffer.speech_started") return { interrupt: true };
  if (type === "response.created") return { responseStarted: true };
  if (type === "response.done") return { responseDone: true };
  // Current audio deltas and the earlier names for the same bytes.
  if (type === "response.output_audio.delta" || type === "response.audio.delta") {
    const pcm = decodeAudio(record.delta ?? record.audio);
    return pcm ? { audio: pcm } : null;
  }
  const call = functionCallFrom(type, record);
  if (call) return { functionCall: call };
  if (
    type === "conversation.item.input_audio_transcription.updated" ||
    type === "conversation.item.input_audio_transcription.completed" ||
    type === "conversation.item.input_audio_transcription.delta"
  ) {
    const text =
      stringField(record, "transcript") ??
      stringField(record, "text") ??
      stringField(record, "delta");
    if (!text) return null;
    return { transcript: { role: "user", text, final: type.endsWith(".completed") } };
  }
  if (
    type === "response.output_audio_transcript.done" ||
    type === "response.audio_transcript.done"
  ) {
    const text = stringField(record, "transcript") ?? stringField(record, "text");
    if (!text) return null;
    return { transcript: { role: "assistant", text, final: true } };
  }
  if (
    type === "response.output_audio_transcript.delta" ||
    type === "response.audio_transcript.delta"
  ) {
    const text = stringField(record, "delta") ?? stringField(record, "transcript");
    if (!text) return null;
    return { transcript: { role: "assistant", text, final: false } };
  }
  return null;
}

/**
 * Holds one live call on a provider socket. The provider supplies the session body and how audio
 * is framed; this owns the queue, transcripts, and function-call turn.
 */
export function createLiveSession(
  request: OpenLiveVoice,
  socket: LiveSocket,
  config: LiveSessionConfig,
): LiveVoiceSession {
  let opened = false;
  let closed = false;
  let spoken = false;
  let responseOpen = false;
  let opening: string | null = null;
  let assistant = "";
  const queued: Uint8Array[] = [];
  let queuedBytes = 0;
  const pending: LiveVoiceFunctionCall[] = [];
  const seenCalls = new Set<string>();
  let settleTimer: ReturnType<typeof setTimeout> | null = null;
  const queueCap = config.sampleRate * 2;

  const sendJson = (message: Record<string, unknown>) => {
    if (closed) return;
    socket.send(JSON.stringify(message));
  };

  const sendAudioFrame = (pcm: Uint8Array) => {
    if (config.audioTransport === "binary") {
      socket.send(pcm);
      return;
    }
    sendJson({ type: "input_audio_buffer.append", audio: Buffer.from(pcm).toString("base64") });
  };

  const flushAudio = () => {
    for (const chunk of queued) sendAudioFrame(chunk);
    queued.length = 0;
    queuedBytes = 0;
  };

  const settle = () => {
    if (closed || responseOpen || pending.length === 0) return;
    const batch = pending.splice(0);
    void (async () => {
      const results: Array<{ callId: string; output: string; continue: boolean }> = [];
      for (const call of batch) {
        try {
          const result = await request.handlers.functionCall(call);
          results.push({
            callId: call.callId,
            output: result.output,
            continue: result.continue !== false,
          });
        } catch (error) {
          getLogger().warn("live voice function failed", {
            name: call.name,
            error: error instanceof Error ? error.name : "unknown",
          });
          results.push({
            callId: call.callId,
            output: JSON.stringify({ error: "The tool failed." }),
            continue: true,
          });
        }
      }
      if (closed) return;
      for (const result of results) {
        sendJson({
          type: "conversation.item.create",
          item: { type: "function_call_output", call_id: result.callId, output: result.output },
        });
      }
      if (results.every((result) => result.continue)) sendJson({ type: "response.create" });
    })();
  };

  const scheduleSettle = () => {
    if (responseOpen || pending.length === 0) return;
    if (settleTimer) clearTimeout(settleTimer);
    settleTimer = setTimeout(() => {
      settleTimer = null;
      settle();
    }, 0);
  };

  const sayOpening = (text: string) => {
    if (!config.openingMessages || spoken || closed) return;
    spoken = true;
    for (const message of config.openingMessages(text)) sendJson(message);
  };

  socket.on("open", () => {
    if (closed) return;
    opened = true;
    sendJson(config.sessionUpdate);
    if (opening) sayOpening(opening);
    opening = null;
    flushAudio();
    request.handlers.ready();
  });

  socket.on("message", (data, isBinary) => {
    if (closed) return;
    if (isBinary) {
      const pcm = toBytes(data);
      if (pcm) request.handlers.audio(pcm);
      return;
    }
    const text = typeof data === "string" ? data : toText(data);
    if (!text) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return;
    }
    const effect = translateLiveServerEvent(parsed);
    if (!effect) {
      if (isErrorEvent(parsed)) {
        getLogger().warn("live voice session error");
        request.handlers.error(new Error("The live voice session dropped."));
      }
      return;
    }
    if (effect.responseStarted) responseOpen = true;
    if (effect.interrupt) request.handlers.interrupt();
    if (effect.audio) request.handlers.audio(effect.audio);
    if (effect.transcript) deliverTranscript(effect.transcript);
    if (effect.functionCall && !seenCalls.has(effect.functionCall.callId)) {
      seenCalls.add(effect.functionCall.callId);
      pending.push(effect.functionCall);
    }
    if (effect.responseDone) responseOpen = false;
    if (effect.functionCall || effect.responseDone) scheduleSettle();
  });

  socket.on("error", () => {
    if (closed) return;
    request.handlers.error(new Error("The live voice session dropped."));
  });

  socket.on("close", () => {
    if (closed) return;
    closed = true;
    if (settleTimer) clearTimeout(settleTimer);
    request.handlers.close();
  });

  const session: LiveVoiceSession = {
    sampleRate: config.sampleRate,
    sendAudio(pcm) {
      if (closed || pcm.byteLength === 0) return;
      if (!opened) {
        queued.push(pcm);
        queuedBytes += pcm.byteLength;
        while (queuedBytes > queueCap && queued.length > 1) {
          const dropped = queued.shift();
          queuedBytes -= dropped?.byteLength ?? 0;
        }
        return;
      }
      sendAudioFrame(pcm);
    },
    speak(text) {
      const line = text.trim();
      if (!line || closed || spoken || opening) return;
      if (!opened) {
        opening = line;
        return;
      }
      sayOpening(line);
    },
    close() {
      if (closed) return;
      closed = true;
      if (settleTimer) clearTimeout(settleTimer);
      socket.close();
    },
  };

  function deliverTranscript(transcript: {
    role: "user" | "assistant";
    text: string;
    final: boolean;
  }) {
    if (transcript.role === "assistant" && !transcript.final) {
      assistant += transcript.text;
      request.handlers.transcript("assistant", assistant, false);
      return;
    }
    if (transcript.role === "assistant") assistant = "";
    request.handlers.transcript(transcript.role, transcript.text, transcript.final);
  }

  request.signal?.addEventListener("abort", () => session.close(), { once: true });
  if (request.signal?.aborted) session.close();
  return session;
}

function asLiveSocket(socket: unknown): LiveSocket {
  return socket as LiveSocket;
}

export function openLiveSocket(
  request: OpenLiveVoice,
  config: LiveSessionConfig & { url: string },
): LiveVoiceSession {
  const socket = new WebSocket(config.url, {
    headers: { authorization: `Bearer ${request.apiKey}` },
  });
  return createLiveSession(request, asLiveSocket(socket), config);
}

function functionCallFrom(
  type: string,
  record: Record<string, unknown>,
): LiveVoiceFunctionCall | null {
  if (type === "response.function_call_arguments.done") {
    return callFields(record);
  }
  if (type !== "response.output_item.done") return null;
  const item = record.item;
  if (!item || typeof item !== "object") return null;
  const row = item as Record<string, unknown>;
  if (row.type !== "function_call") return null;
  return callFields(row);
}

function callFields(record: Record<string, unknown>): LiveVoiceFunctionCall | null {
  const callId = stringField(record, "call_id");
  const name = stringField(record, "name");
  const args = stringField(record, "arguments");
  if (!callId || !name || args === undefined) return null;
  return { callId, name, arguments: args };
}

function stringField(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  return typeof value === "string" ? value : undefined;
}

function decodeAudio(value: unknown): Uint8Array | null {
  if (typeof value !== "string" || !value) return null;
  try {
    const bytes = Buffer.from(value, "base64");
    return bytes.byteLength > 0 ? new Uint8Array(bytes) : null;
  } catch {
    return null;
  }
}

function toBytes(data: unknown): Uint8Array | null {
  if (data instanceof Uint8Array) return data;
  if (typeof data === "string") return new TextEncoder().encode(data);
  return null;
}

function toText(data: unknown): string | null {
  if (typeof data === "string") return data;
  if (data instanceof Uint8Array) return new TextDecoder().decode(data);
  return null;
}

function isErrorEvent(event: unknown): boolean {
  return Boolean(event && typeof event === "object" && "type" in event && event.type === "error");
}
