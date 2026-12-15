import type { LiveVoiceFunctionTool, LiveVoiceSession, OpenLiveVoice } from "@anviq/adapter-kit";
import type { LiveSessionConfig } from "../../../voice/live-session.js";
import { openLiveSocket } from "../../../voice/live-session.js";

/** grok-voice-latest is the current speech-to-speech model. */
const LIVE_URL = "wss://api.x.ai/v1/realtime?model=grok-voice-latest";
export const XAI_LIVE_SAMPLE_RATE = 24_000;

/** Session configuration sent once the socket opens. Search tools run on the provider. */
export function liveSessionUpdate(input: {
  voiceId: string;
  instructions: string;
  tools?: LiveVoiceFunctionTool[];
}): Record<string, unknown> {
  return {
    type: "session.update",
    session: {
      voice: input.voiceId,
      instructions: input.instructions,
      // A phone call should answer as it hears you. The default high effort waits.
      reasoning: { effort: "none" },
      turn_detection: { type: "server_vad" },
      audio: {
        input: {
          format: { type: "audio/pcm", rate: XAI_LIVE_SAMPLE_RATE },
          transport: "binary",
          transcription: { model: "grok-transcribe" },
        },
        output: {
          format: { type: "audio/pcm", rate: XAI_LIVE_SAMPLE_RATE },
          transport: "binary",
        },
      },
      tools: [
        { type: "web_search" },
        { type: "x_search" },
        ...(input.tools ?? []).map((tool) => ({
          type: "function",
          name: tool.name,
          description: tool.description,
          parameters: tool.parameters,
        })),
      ],
    },
  };
}

export function speakOpeningMessage(text: string): Record<string, unknown> {
  return {
    type: "conversation.item.create",
    item: {
      type: "force_message",
      role: "assistant",
      interruptible: true,
      content: [{ type: "output_text", text }],
    },
  };
}

export function xaiLiveConfig(request: OpenLiveVoice): LiveSessionConfig & { url: string } {
  return {
    url: LIVE_URL,
    sampleRate: XAI_LIVE_SAMPLE_RATE,
    audioTransport: "binary",
    sessionUpdate: liveSessionUpdate({
      voiceId: request.voiceId,
      instructions: request.instructions,
      tools: request.tools,
    }),
    openingMessages: (text) => [speakOpeningMessage(text)],
  };
}

export function openXaiLiveVoice(request: OpenLiveVoice): LiveVoiceSession {
  return openLiveSocket(request, xaiLiveConfig(request));
}
