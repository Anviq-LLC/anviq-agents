import { afterEach, describe, expect, it, vi } from "vitest";
import { Speaker } from "./tts.js";

const prepare = vi.hoisted(() => vi.fn());

vi.mock("./voice-consent.js", () => ({
  ensureVoiceConsent: vi.fn(async () => undefined),
  invalidateVoiceConsent: vi.fn(),
}));
vi.mock("../query/rpc.js", () => ({
  rpc: { voice: { prepare } },
  selectedSpaceId: () => null,
  withSpaceHeaders: (headers: Record<string, string>) => headers,
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  prepare.mockReset();
});

type FakeUtterance = { text: string; onend: (() => void) | null; onerror: (() => void) | null };

function stubDeviceSpeech() {
  const spoken: FakeUtterance[] = [];
  const cancel = vi.fn();
  vi.stubGlobal(
    "SpeechSynthesisUtterance",
    class {
      onend: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(readonly text: string) {}
    },
  );
  const synthesis = {
    speak: (utterance: FakeUtterance) => spoken.push(utterance),
    cancel,
    getVoices: () => [
      { localService: true, default: true, lang: "en-US", name: "Local voice", voiceURI: "local" },
    ],
  };
  vi.stubGlobal("speechSynthesis", synthesis);
  vi.stubGlobal("window", { speechSynthesis: synthesis });
  vi.stubGlobal("fetch", vi.fn());
  return { spoken, cancel };
}

describe("Speaker without a voice provider", () => {
  it("reads the text with the device's voices and sends no audio request", async () => {
    const { spoken } = stubDeviceSpeech();
    prepare.mockResolvedValue({ ready: false });
    const speaker = new Speaker();

    const done = speaker.speak("Hello there.", { botId: "bot-1" });
    await vi.waitFor(() => expect(spoken).toHaveLength(1));
    expect(spoken[0]?.text).toBe("Hello there.");
    expect(speaker.state).toMatchObject({ status: "speaking", caption: "Hello there." });

    spoken[0]?.onend?.();
    await expect(done).resolves.toBeUndefined();
    expect(speaker.state).toEqual({ status: "idle" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("cancels the device voice when stopped", async () => {
    const { spoken, cancel } = stubDeviceSpeech();
    prepare.mockResolvedValue({ ready: false });
    const speaker = new Speaker();

    const done = speaker.speak("Hello there.");
    await vi.waitFor(() => expect(spoken).toHaveLength(1));
    speaker.stop();

    await expect(done).resolves.toBeUndefined();
    expect(cancel).toHaveBeenCalled();
  });

  it("asks for a provider when the device has no speech either", async () => {
    vi.stubGlobal("speechSynthesis", undefined);
    prepare.mockResolvedValue({ ready: false });
    const speaker = new Speaker();

    await expect(speaker.speak("Hello there.")).resolves.toBe(
      "Add a voice provider key and pick a voice in Voice settings.",
    );
  });

  it("keeps using the provider once one is ready", async () => {
    const { spoken } = stubDeviceSpeech();
    prepare.mockResolvedValue({ ready: true, utterances: [] });
    const speaker = new Speaker();

    await expect(speaker.speak("Hello there.")).resolves.toBeUndefined();
    expect(spoken).toHaveLength(0);
  });
});
