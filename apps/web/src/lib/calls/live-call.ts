import { LIVE_VOICE_PATH } from "@anviq/contracts";

const DEFAULT_RATE = 24_000;
const QUEUE_BYTES = DEFAULT_RATE * 2;

export interface LiveCallPatch {
  phase?: "listening" | "speaking";
  caption?: string;
  heard?: string;
}

export interface LiveCallHandle {
  connect(): void;
  stop(): void;
  setMuted(muted: boolean): void;
}

type LiveServerEvent =
  | { kind: "audio"; pcm: Uint8Array }
  | { kind: "ready"; sampleRate: number }
  | { kind: "transcript"; role: "user" | "assistant"; text: string; final: boolean }
  | { kind: "interrupt" }
  | { kind: "end" }
  | { kind: "error"; message: string };

/** PCM16 little-endian mono. 1 maps to 32767 and -1 maps to -32768. */
export function floatToPcm16(samples: Float32Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(samples.length * 2);
  const view = new DataView(out.buffer);
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i] ?? 0));
    view.setInt16(i * 2, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
  }
  return out;
}

export function pcm16ToFloat(pcm: Uint8Array): Float32Array {
  const view = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength - (pcm.byteLength % 2));
  const samples = view.byteLength / 2;
  const out = new Float32Array(samples);
  for (let i = 0; i < samples; i++) {
    const value = view.getInt16(i * 2, true);
    out[i] = value < 0 ? value / 0x8000 : value / 0x7fff;
  }
  return out;
}

/** Average blocks of samples when the microphone is faster than the session. */
export function downsample(
  input: Float32Array,
  inputRate: number,
  outputRate: number,
): Float32Array {
  if (outputRate <= 0 || inputRate <= outputRate || input.length === 0) return input;
  const ratio = inputRate / outputRate;
  const length = Math.floor(input.length / ratio);
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(input.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    let count = 0;
    for (let j = start; j < end; j++) {
      sum += input[j] ?? 0;
      count += 1;
    }
    out[i] = count === 0 ? 0 : sum / count;
  }
  return out;
}

export function liveCallUrl(
  pageHref: string,
  target: { botId: string; callId: string; spaceId: string | null },
): string {
  const page = new URL(pageHref);
  page.protocol = page.protocol === "https:" ? "wss:" : "ws:";
  page.pathname = LIVE_VOICE_PATH;
  page.search = "";
  page.hash = "";
  page.searchParams.set("botId", target.botId);
  page.searchParams.set("callId", target.callId);
  if (target.spaceId) page.searchParams.set("spaceId", target.spaceId);
  return page.toString();
}

/** One server frame, binary audio or a JSON event. Anything else is ignored. */
export function readLiveServerData(data: unknown): LiveServerEvent | null {
  if (data instanceof ArrayBuffer) return { kind: "audio", pcm: new Uint8Array(data) };
  if (data instanceof Uint8Array) return { kind: "audio", pcm: data };
  if (typeof data !== "string") return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(data);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || !("type" in parsed)) return null;
  const record = parsed as Record<string, unknown>;
  if (record.type === "ready") {
    const sampleRate = record.sampleRate;
    return {
      kind: "ready",
      sampleRate: typeof sampleRate === "number" && sampleRate > 0 ? sampleRate : DEFAULT_RATE,
    };
  }
  if (record.type === "transcript") {
    const role = record.role === "assistant" ? "assistant" : record.role === "user" ? "user" : null;
    if (!role || typeof record.text !== "string" || !record.text) return null;
    return { kind: "transcript", role, text: record.text, final: record.final === true };
  }
  if (record.type === "interrupt") return { kind: "interrupt" };
  if (record.type === "end") return { kind: "end" };
  if (record.type === "error") {
    return {
      kind: "error",
      message: typeof record.message === "string" ? record.message : "The call dropped.",
    };
  }
  return null;
}

/**
 * Mic and playback for one live call. The microphone opens in this call so the click still
 * owns it; connect() runs after the ring.
 */
export function openLiveCall(input: {
  botId: string;
  callId: string;
  spaceId: string | null;
  opening?: string;
  onPatch: (patch: LiveCallPatch) => void;
  onExchange: (role: "user" | "bot", text: string) => void;
  onHangUp: () => void;
  onError: (message: string) => void;
}): LiveCallHandle {
  let muted = false;
  let stopped = false;
  let ready = false;
  let sampleRate = DEFAULT_RATE;
  let ending = false;
  let lastExchange = "";
  const queued: Uint8Array<ArrayBuffer>[] = [];
  let queuedBytes = 0;
  let socket: WebSocket | null = null;
  const playback = createPlayback();
  const capture = startCapture((message) => {
    if (!stopped) input.onError(message);
  });

  const sendPcm = (pcm: Uint8Array<ArrayBuffer>) => {
    if (stopped || muted || pcm.byteLength === 0 || !socket || socket.readyState !== WebSocket.OPEN)
      return;
    if (!ready) {
      queued.push(pcm);
      queuedBytes += pcm.byteLength;
      while (queuedBytes > QUEUE_BYTES && queued.length > 1) {
        const dropped = queued.shift();
        queuedBytes -= dropped?.byteLength ?? 0;
      }
      return;
    }
    socket.send(pcm);
  };

  capture.onPcm = sendPcm;

  const exchange = (role: "user" | "bot", text: string) => {
    const key = `${role}:${text}`;
    if (key === lastExchange) return;
    lastExchange = key;
    input.onExchange(role, text);
  };

  const hangUp = () => {
    if (stopped || ending) return;
    ending = true;
    playback.drain(() => {
      if (stopped) return;
      input.onHangUp();
    });
  };

  return {
    connect() {
      if (stopped || socket) return;
      const SocketCtor = globalThis.WebSocket;
      if (!SocketCtor || typeof window === "undefined") {
        input.onError("The call dropped.");
        return;
      }
      const ws = new SocketCtor(liveCallUrl(window.location.href, input));
      ws.binaryType = "arraybuffer";
      socket = ws;
      ws.onopen = () => {
        const line = input.opening?.trim();
        if (line) ws.send(JSON.stringify({ type: "speak", text: line.slice(0, 240) }));
      };
      ws.onmessage = (event) => {
        const message = readLiveServerData(event.data);
        if (!message || stopped) return;
        if (message.kind === "ready") {
          sampleRate = message.sampleRate;
          ready = true;
          capture.setRate(sampleRate);
          playback.setRate(sampleRate);
          for (const chunk of queued) ws.send(chunk);
          queued.length = 0;
          queuedBytes = 0;
          return;
        }
        if (message.kind === "audio") {
          input.onPatch({ phase: "speaking" });
          playback.play(message.pcm);
          return;
        }
        if (message.kind === "interrupt") {
          playback.interrupt();
          input.onPatch({ phase: "listening", caption: "" });
          return;
        }
        if (message.kind === "transcript") {
          const role = message.role === "assistant" ? "bot" : "user";
          if (message.final) exchange(role, message.text);
          input.onPatch(
            role === "bot"
              ? { phase: "speaking", caption: message.text }
              : { phase: "listening", heard: message.text },
          );
          return;
        }
        if (message.kind === "end") {
          hangUp();
          return;
        }
        input.onError(safeCallError(message.message));
      };
      ws.onerror = () => {
        if (!stopped && !ending) input.onError("The call dropped.");
      };
    },
    stop() {
      if (stopped) return;
      stopped = true;
      ending = true;
      try {
        if (socket && socket.readyState === WebSocket.OPEN)
          socket.send(JSON.stringify({ type: "stop" }));
      } catch {
        // The socket is already going away.
      }
      socket?.close();
      socket = null;
      capture.stop();
      playback.stop();
    },
    setMuted(next) {
      muted = next;
    },
  };
}

function safeCallError(message: string): string {
  if (!message || message.length > 120 || /https?:|wss?:/i.test(message))
    return "The call dropped.";
  return message;
}

function audioContextCtor(): (new () => AudioContext) | undefined {
  if (typeof globalThis.AudioContext === "function") return globalThis.AudioContext;
  const host = globalThis as { webkitAudioContext?: new () => AudioContext };
  return host.webkitAudioContext;
}

function startCapture(onError: (message: string) => void): {
  onPcm: ((pcm: Uint8Array<ArrayBuffer>) => void) | null;
  setRate(rate: number): void;
  stop(): void;
} {
  let rate = DEFAULT_RATE;
  let stopped = false;
  let stream: MediaStream | null = null;
  let context: AudioContext | null = null;
  let processor: ScriptProcessorNode | null = null;
  const handle: {
    onPcm: ((pcm: Uint8Array<ArrayBuffer>) => void) | null;
    setRate(rate: number): void;
    stop(): void;
  } = {
    onPcm: null,
    setRate(next) {
      rate = next;
    },
    stop() {
      stopped = true;
      processor?.disconnect();
      processor = null;
      for (const track of stream?.getTracks() ?? []) track.stop();
      stream = null;
      void context?.close();
      context = null;
    },
  };
  const Ctor = audioContextCtor();
  const devices = globalThis.navigator?.mediaDevices;
  if (!Ctor || !devices?.getUserMedia) {
    onError("Microphone failed");
    return handle;
  }
  try {
    context = new Ctor();
  } catch {
    onError("Microphone failed");
    return handle;
  }
  void context.resume();
  void devices
    .getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } })
    .then((opened) => {
      if (stopped || !context) {
        for (const track of opened.getTracks()) track.stop();
        return;
      }
      stream = opened;
      const source = context.createMediaStreamSource(opened);
      // The processor only runs while it sits in the audio graph. Zero gain keeps the mic
      // off the speakers; connecting it directly would play the caller back to themselves.
      processor = context.createScriptProcessor(4096, 1, 1);
      const silent = context.createGain();
      silent.gain.value = 0;
      source.connect(processor);
      processor.connect(silent);
      silent.connect(context.destination);
      processor.onaudioprocess = (event) => {
        if (stopped || !handle.onPcm) return;
        const samples = event.inputBuffer.getChannelData(0);
        handle.onPcm(floatToPcm16(downsample(samples, context?.sampleRate ?? rate, rate)));
      };
    })
    .catch(() => {
      if (!stopped) onError("Microphone failed");
    });
  return handle;
}

function createPlayback() {
  let context: AudioContext | null = null;
  let rate = DEFAULT_RATE;
  let nextTime = 0;
  const sources = new Set<AudioBufferSourceNode>();
  let onDrained: (() => void) | null = null;

  const maybeDrain = () => {
    if (!onDrained || sources.size > 0) return;
    const done = onDrained;
    onDrained = null;
    done();
  };

  return {
    setRate(next: number) {
      rate = next;
    },
    play(pcm: Uint8Array) {
      const Ctor = audioContextCtor();
      if (!context && Ctor) {
        try {
          context = new Ctor();
          nextTime = context.currentTime;
        } catch {
          context = null;
        }
      }
      if (!context) return;
      const samples = pcm16ToFloat(pcm);
      if (samples.length === 0) return;
      const buffer = context.createBuffer(1, samples.length, rate);
      buffer.getChannelData(0).set(samples);
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(context.destination);
      const start = Math.max(context.currentTime, nextTime);
      source.start(start);
      nextTime = start + buffer.duration;
      sources.add(source);
      source.onended = () => {
        sources.delete(source);
        maybeDrain();
      };
    },
    interrupt() {
      for (const source of sources) {
        try {
          source.stop();
        } catch {
          // Already finished.
        }
      }
      sources.clear();
      nextTime = context?.currentTime ?? 0;
      maybeDrain();
    },
    drain(done: () => void) {
      onDrained = done;
      maybeDrain();
    },
    stop() {
      onDrained = null;
      for (const source of sources) {
        try {
          source.stop();
        } catch {
          // Already finished.
        }
      }
      sources.clear();
      void context?.close();
      context = null;
    },
  };
}
