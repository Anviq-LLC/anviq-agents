import type { OpenLiveVoice } from "@anviq/adapter-kit";
import { describe, expect, it } from "vitest";
import {
  liveSessionUpdate,
  OPENAI_LIVE_SAMPLE_RATE,
  openAiLiveConfig,
  speakOpeningMessage,
} from "./openai-live.js";

function request(): OpenLiveVoice {
  return {
    apiKey: "test-key",
    voiceId: "marin",
    instructions: "Be brief.",
    tools: [
      {
        name: "end_call",
        description: "Hang up.",
        parameters: { type: "object", properties: {} },
      },
    ],
    handlers: {
      audio: () => undefined,
      transcript: () => undefined,
      interrupt: () => undefined,
      functionCall: async () => ({ output: "ok" }),
      ready: () => undefined,
      error: () => undefined,
      close: () => undefined,
    },
  };
}

describe("OpenAI live session", () => {
  it("configures a realtime spoken session at the pcm rate", () => {
    expect(liveSessionUpdate({ voiceId: "marin", instructions: "Be brief." })).toMatchObject({
      type: "session.update",
      session: {
        type: "realtime",
        model: "gpt-realtime-2.1",
        instructions: "Be brief.",
        output_modalities: ["audio"],
        reasoning: { effort: "low" },
        audio: {
          input: {
            format: { type: "audio/pcm", rate: OPENAI_LIVE_SAMPLE_RATE },
            turn_detection: { type: "server_vad" },
          },
          output: { voice: "marin" },
        },
        tools: [],
      },
    });
  });

  it("opens an append session and speaks the opening as one response", () => {
    const config = openAiLiveConfig(request());
    expect(config.url).toContain("wss://api.openai.com/");
    expect(config.audioTransport).toBe("append");
    expect(config.openingMessages?.("Hi")).toEqual([speakOpeningMessage("Hi")]);
    const tools = (config.sessionUpdate.session as { tools: Array<{ name?: string }> }).tools;
    expect(tools).toEqual([expect.objectContaining({ type: "function", name: "end_call" })]);
  });
});
