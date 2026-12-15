import { describe, expect, it } from "vitest";
import { readLiveVoiceQuery } from "./live-voice.js";
import { liveCallInstructions } from "./live-voice.prompt.js";

describe("readLiveVoiceQuery", () => {
  it("reads the call target and leaves a missing space empty", () => {
    expect(readLiveVoiceQuery("/api/voice/live?botId=bot-1&callId=call-1&spaceId=space-1")).toEqual(
      {
        botId: "bot-1",
        callId: "call-1",
        spaceId: "space-1",
      },
    );
    expect(readLiveVoiceQuery("/api/voice/live?botId=bot-1&callId=call-1")).toEqual({
      botId: "bot-1",
      callId: "call-1",
      spaceId: null,
    });
  });

  it("refuses a target that is not a single call id", () => {
    expect(readLiveVoiceQuery("/api/voice/live?botId=bot-1&callId=call:1")).toBeNull();
    expect(readLiveVoiceQuery("/api/voice/other?botId=bot-1&callId=call-1")).toBeNull();
    expect(readLiveVoiceQuery("/api/voice/live?botId=&callId=call-1")).toBeNull();
  });
});

describe("liveCallInstructions", () => {
  it("keeps the spoken rules and the bot persona", () => {
    const text = liveCallInstructions("You are Ada.");
    expect(text).toContain("live voice call");
    expect(text).toContain("end_call");
    expect(text).toContain("You are Ada.");
    expect(liveCallInstructions("  ")).not.toContain("You are Ada.");
  });
});
