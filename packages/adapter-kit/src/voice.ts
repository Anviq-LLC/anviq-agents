import type { VoiceAccountErrorCode } from "@anviq/contracts";

export interface VoiceInfo {
  id: string;
  label: string;
  description?: string;
}

export interface VoiceModelInfo {
  id: string;
  label: string;
}

/** Provider evidence only; no transcript, audio or credentials. */
export interface VoiceUsage {
  model: string;
  unit: "characters" | "seconds" | "tokens";
  units: number;
  inputTokens?: number;
  outputTokens?: number;
  inputAudioTokens?: number;
  inputTextTokens?: number;
}

export interface SpeechClip {
  providerRequestId?: string;
  usage?: VoiceUsage;
  bytes: Uint8Array;
  mimeType: "audio/mpeg" | "audio/wav" | "audio/ogg";
  /** The voice actually used, when the provider substituted one for the requested voice. */
  voiceId?: string;
}

export interface VoiceCapabilities {
  catalog: boolean;
  synthesize: boolean;
  transcribe: boolean;
  /** The provider can filter its listed voices by language. */
  languages?: boolean;
  /** The provider can hold a live speech-to-speech session; see `openRealtimeSession`. */
  realtime?: boolean;
  /** The provider can hold a live speech session for a whole call. */
  live?: boolean;
}

/** A function the realtime model may call during a session. */
export interface RealtimeVoiceTool {
  name: string;
  description: string;
  /** JSON Schema for the arguments object. */
  parameters: Record<string, unknown>;
}

/** Wire audio format for a realtime session: G.711 μ-law 8 kHz (phone lines) or PCM16 24 kHz (in-app). */
export type RealtimeAudioFormat = "pcmu_8k" | "pcm16_24k";

export type RealtimeVoiceEvent =
  /** Base64 audio in the session's `audioFormat` to play. */
  | { type: "audio"; payload: string }
  /** The far end started talking: stop playing what is queued. */
  | { type: "speech_started" }
  | { type: "speech_partial"; delta: string }
  /** A finished line of speech: the model's own (`agent`) or the far end's (`party`). */
  | { type: "transcript"; speaker: "agent" | "party"; text: string; currentFinal?: boolean }
  | {
      type: "tool_call";
      currentResponse?: boolean;
      /** Aborts if the provider withdraws this pending call. */
      signal?: AbortSignal;
      callId: string;
      name: string;
      arguments: string;
    }
  /** The session ended; `error` says why when it was not closed on purpose. */
  | { type: "closed"; error?: string };

export interface RealtimeVoiceSessionRequest {
  apiKey: string;
  /** Without one, the adapter uses its default realtime model. */
  model?: string;
  voiceId?: string;
  instructions: string;
  tools: RealtimeVoiceTool[];
  /** BCP-47 language the call is expected in, as a transcription hint. */
  language?: string;
  /** Audio format both ways; defaults to `pcmu_8k` for phone lines. */
  audioFormat?: RealtimeAudioFormat;
  /** Called for each event, in order. */
  onEvent: (event: RealtimeVoiceEvent) => void;
  signal?: AbortSignal;
}

/** A live speech-to-speech session with a realtime model. */
export interface RealtimeVoiceSession {
  /** Base64 audio in the session's `audioFormat` from the caller. */
  appendAudio(payload: string): void;
  /** Stop the current reply before preparing a typed request. */
  interrupt?(): void;
  /** Add user input or untrusted context without elevating it to system instructions. */
  appendImage?(jpeg: string): void;
  /** True once the transport has queued the text and any requested reply. */
  appendText?(text: string, respond: boolean): boolean;
  /** Adds text the model reads as an instruction from its operator, then lets it reply. */
  instruct(text: string): void;
  /** Answers a `tool_call`; `respond` lets the model speak after reading it. */
  toolResult(callId: string, output: string, respond: boolean): void;
  close(): Promise<void>;
}

export interface VoiceVerifyResult {
  ok: boolean;
  message?: string;
  /** Set when the provider refused the account, as a request with the key would be. */
  code?: VoiceAccountErrorCode;
}

export interface VoiceSynthesizeRequest {
  text: string;
  voiceId: string;
  apiKey: string;
  /**
   * Connection speech model, for providers whose catalog entry sets `speechModel`. Without
   * one, each adapter uses its own default.
   */
  model?: string;
  signal?: AbortSignal;
}

export interface VoiceTranscribeRequest {
  model?: string;
  audio: Uint8Array;
  mimeType: string;
  apiKey: string;
  /**
   * Language of the recording, as a BCP-47 tag or an ISO 639-1 code. Providers treat it
   * as a hint: Fish Audio guesses when it is missing, and a wrong guess turns speech in
   * one language into lookalike words of another.
   */
  language?: string;
  signal?: AbortSignal;
}

/** A function the live session asks the server to run. The provider runs its own tools. */
export interface LiveVoiceFunctionTool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface LiveVoiceFunctionCall {
  callId: string;
  name: string;
  arguments: string;
}

interface LiveVoiceFunctionResult {
  output: string;
  /** False ends the turn without asking the model to speak again. */
  continue?: boolean;
}

interface LiveVoiceHandlers {
  /** PCM16 little-endian mono at the session sample rate. */
  audio(pcm: Uint8Array): void;
  transcript(role: "user" | "assistant", text: string, final: boolean): void;
  /** The caller started speaking. Stop playback. */
  interrupt(): void;
  functionCall(call: LiveVoiceFunctionCall): Promise<LiveVoiceFunctionResult>;
  /** The provider socket is up and will accept audio. */
  ready(): void;
  error(error: Error): void;
  close(): void;
}

export interface OpenLiveVoice {
  apiKey: string;
  voiceId: string;
  instructions: string;
  tools?: LiveVoiceFunctionTool[];
  signal?: AbortSignal;
  handlers: LiveVoiceHandlers;
}

export interface LiveVoiceSession {
  readonly sampleRate: number;
  sendAudio(pcm: Uint8Array): void;
  /** Speak this line once, as given, before the conversation continues. */
  speak(text: string): void;
  close(): void;
}
