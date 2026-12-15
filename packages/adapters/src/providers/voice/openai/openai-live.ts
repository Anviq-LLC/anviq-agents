import type { LiveVoiceFunctionTool, LiveVoiceSession, OpenLiveVoice } from "@anviq/adapter-kit";
import type { LiveSessionConfig } from "../../../voice/live-session.js";
import { openLiveSocket } from "../../../voice/live-session.js";

/** Current speech-to-speech model on the realtime socket. */
const LIVE_MODEL = "gpt-realtime-2.1";
const LIVE_URL = `wss://api.openai.com/v1/realtime?model=${LIVE_MODEL}`;
const TRANSCRIPTION_MODEL = "gpt-4o-mini-transcribe";
export const OPENAI_LIVE_SAMPLE_RATE = 24_000;

/** Session body for a spoken realtime call. Custom tools are the only ones we add. */
export function liveSessionUpdate(input: {
  voiceId: string;
  instructions: string;
  tools?: LiveVoiceFunctionTool[];
}): Record<string, unknown> {
  return {
    type: "session.update",
    session: {
      type: "realtime",
      model: LIVE_MODEL,
      instructions: input.instructions,
      output_modalities: ["audio"],
      // Low effort keeps a phone call responsive. Higher effort waits before it speaks.
      reasoning: { effort: "low" },
      audio: {
        input: {
          format: { type: "audio/pcm", rate: OPENAI_LIVE_SAMPLE_RATE },
          turn_detection: { type: "server_vad" },
          transcription: { model: TRANSCRIPTION_MODEL },
        },
        output: {
          format: { type: "audio/pcm", rate: OPENAI_LIVE_SAMPLE_RATE },
          voice: input.voiceId,
        },
      },
      tools: (input.tools ?? []).map((tool) => ({
        type: "function",
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters,
      })),
    },
  };
}

/** One spoken line, then the session instructions apply again on the next turn. */
export function speakOpeningMessage(text: string): Record<string, unknown> {
  return {
    type: "response.create",
    response: { instructions: `Say this once, exactly, then wait for the caller: ${text}` },
  };
}

export function openAiLiveConfig(request: OpenLiveVoice): LiveSessionConfig & { url: string } {
  return {
    url: LIVE_URL,
    sampleRate: OPENAI_LIVE_SAMPLE_RATE,
    audioTransport: "append",
    sessionUpdate: liveSessionUpdate({
      voiceId: request.voiceId,
      instructions: request.instructions,
      tools: request.tools,
    }),
    openingMessages: (text) => [speakOpeningMessage(text)],
  };
}

export function openOpenAiLiveVoice(request: OpenLiveVoice): LiveVoiceSession {
  return openLiveSocket(request, openAiLiveConfig(request));
}
