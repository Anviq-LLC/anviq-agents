import type { OpenLiveVoice } from "@anviq/adapter-kit";
import { describe, expect, it } from "vitest";
import {
  liveSessionUpdate,
  speakOpeningMessage,
  XAI_LIVE_SAMPLE_RATE,
  xaiLiveConfig,
} from "./xai-live.js";

function request(): OpenLiveVoice {
  return {
    apiKey: "test-key",
    voiceId: "eve",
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

describe("xAI live session", () => {
  it("configures a spoken session with the provider's own search tools", () => {
    expect(liveSessionUpdate({ voiceId: "eve", instructions: "Be brief." })).toMatchObject({
      type: "session.update",
      session: {
        voice: "eve",
        instructions: "Be brief.",
        reasoning: { effort: "none" },
        turn_detection: { type: "server_vad" },
        audio: {
          input: { format: { type: "audio/pcm", rate: XAI_LIVE_SAMPLE_RATE }, transport: "binary" },
          output: {
            format: { type: "audio/pcm", rate: XAI_LIVE_SAMPLE_RATE },
            transport: "binary",
          },
        },
        tools: [{ type: "web_search" }, { type: "x_search" }],
      },
    });
  });

  it("opens a binary session and speaks the opening as a forced line", () => {
    const config = xaiLiveConfig(request());
    expect(config.url).toContain("wss://api.x.ai/");
    expect(config.audioTransport).toBe("binary");
    expect(config.openingMessages?.("Hi")).toEqual([speakOpeningMessage("Hi")]);
    expect(speakOpeningMessage("Hi")).toMatchObject({
      item: { type: "force_message", content: [{ text: "Hi" }] },
    });
    const tools = (config.sessionUpdate.session as { tools: Array<{ name?: string }> }).tools;
    expect(tools.some((tool) => tool.name === "end_call")).toBe(true);
  });
});
