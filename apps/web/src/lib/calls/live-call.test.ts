import { describe, expect, it } from "vitest";
import {
  downsample,
  floatToPcm16,
  liveCallUrl,
  pcm16ToFloat,
  readLiveServerData,
} from "./live-call.js";

describe("live call audio", () => {
  it("converts the full pcm16 range", () => {
    const pcm = floatToPcm16(new Float32Array([1, -1, 0]));
    const view = new DataView(pcm.buffer);
    expect(view.getInt16(0, true)).toBe(32767);
    expect(view.getInt16(2, true)).toBe(-32768);
    expect(view.getInt16(4, true)).toBe(0);
    const back = pcm16ToFloat(pcm);
    expect(back[0]).toBeCloseTo(1);
    expect(back[1]).toBeCloseTo(-1);
    expect(back[2]).toBe(0);
  });

  it("averages samples down to the session rate", () => {
    const input = new Float32Array([0, 1, 0, 1]);
    expect(downsample(input, 4, 2)).toEqual(new Float32Array([0.5, 0.5]));
    expect(downsample(input, 2, 4)).toBe(input);
  });
});

describe("live call socket", () => {
  it("builds a same-origin socket url for the call", () => {
    expect(
      liveCallUrl("https://app.example/app/bot?x=1", {
        botId: "bot-1",
        callId: "call-1",
        spaceId: "space-1",
      }),
    ).toBe("wss://app.example/api/voice/live?botId=bot-1&callId=call-1&spaceId=space-1");
    expect(
      liveCallUrl("http://localhost:5173/app", { botId: "b", callId: "c", spaceId: null }),
    ).toBe("ws://localhost:5173/api/voice/live?botId=b&callId=c");
  });

  it("reads audio, transcripts, and the end of the call", () => {
    expect(readLiveServerData(new Uint8Array([1, 2]).buffer)).toEqual({
      kind: "audio",
      pcm: new Uint8Array([1, 2]),
    });
    expect(readLiveServerData(JSON.stringify({ type: "ready", sampleRate: 24000 }))).toEqual({
      kind: "ready",
      sampleRate: 24000,
    });
    expect(
      readLiveServerData(
        JSON.stringify({ type: "transcript", role: "assistant", text: "Hi", final: true }),
      ),
    ).toEqual({ kind: "transcript", role: "assistant", text: "Hi", final: true });
    expect(readLiveServerData(JSON.stringify({ type: "end" }))).toEqual({ kind: "end" });
    expect(readLiveServerData(JSON.stringify({ type: "interrupt" }))).toEqual({
      kind: "interrupt",
    });
    expect(readLiveServerData("not json")).toBeNull();
  });
});
