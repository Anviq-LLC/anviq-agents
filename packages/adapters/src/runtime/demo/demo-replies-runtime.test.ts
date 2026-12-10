import type { AgentRunRequest, AgentRuntimeEvent } from "@anviq/adapter-kit";
import { buildBotMessageWakePrompt, STEERING_CONTINUATION_PROMPT } from "@anviq/core";
import { describe, expect, it } from "vitest";
import { helperPrompt, resultPrompt } from "../../tasks/background-helpers.prompt.js";
import { ScriptedAgentRuntime } from "../scripted-runtime.js";
import { DemoRepliesRuntime } from "./demo-replies-runtime.js";
import { loadScenario } from "./demo-scenario.js";

const scenario = await loadScenario("german-smb");
const names = new Map([
  ["bot-anja", "Anja"],
  ["bot-lena", "Lena"],
  ["bot-other", "Somebody"],
]);
const runtime = new DemoRepliesRuntime(new ScriptedAgentRuntime(), scenario, async (botId) =>
  names.get(botId),
);

function request(botId: string, prompt: string, extra: Partial<AgentRunRequest> = {}) {
  return {
    botId,
    threadId: "thread-1",
    runId: `run-${Math.random()}`,
    prompt,
    instructions: "",
    history: [],
    tools: [],
    model: { provider: "scripted", id: "scripted" },
    ...extra,
  } as AgentRunRequest;
}

async function textOf(input: AgentRunRequest) {
  const events: AgentRuntimeEvent[] = [];
  for await (const event of runtime.run(input)) events.push(event);
  return events.find((event) => event.type === "text");
}

describe("DemoRepliesRuntime", () => {
  it("answers a person in the bot's own words when a keyword matches", async () => {
    const reply = await textOf(request("bot-anja", "Welche Rechnungen sind überfällig?"));
    expect(reply).toMatchObject({ text: expect.stringContaining("2.322,90 EUR") });
  });

  it("answers each bot from its own replies", async () => {
    const reply = await textOf(request("bot-lena", "Wer hat nächste Woche Urlaub?"));
    expect(reply).toMatchObject({ text: expect.stringContaining("Jonas Albrecht") });
  });

  it("matches only the person's words, not the time the run appends", async () => {
    const stamped = "Wie spät ist es\n\n<current_time>\nStatus: overdue, upcoming\n</current_time>";
    const reply = await textOf(request("bot-anja", stamped));
    expect(reply).not.toMatchObject({ text: expect.stringContaining("2.322,90 EUR") });
  });

  it("falls back to a line in the bot's voice, and varies it with the question", async () => {
    const lines = new Set<string>();
    for (const prompt of ["Wie spät ist es", "Erzähl mir etwas", "xyz", "Was gibt es Neues"]) {
      const reply = await textOf(request("bot-anja", prompt));
      expect(reply).toMatchObject({ text: expect.any(String) });
      lines.add((reply as { text: string }).text);
    }
    expect(lines.size).toBeGreaterThan(1);
  });

  it("answers an answered question the same way twice", async () => {
    const first = await textOf(request("bot-anja", "Wie spät ist es"));
    const second = await textOf(request("bot-anja", "Wie spät ist es"));
    expect(second).toEqual(first);
  });

  it("leaves a bot with no canned replies to the scripted runtime", async () => {
    const reply = await textOf(request("bot-other", "Welche Rechnungen sind überfällig?"));
    expect(reply).toMatchObject({ text: expect.stringContaining("on it.") });
  });

  it("hands internal prompts on, so bots never answer each other in a loop", async () => {
    const from = { id: "bot-lena", name: "Lena" };
    const wake = buildBotMessageWakePrompt({ from, text: "Bitte prüfen", intent: "request" });
    for (const prompt of [
      wake,
      helperPrompt({ name: "venues", task: "Find venues", instructions: "" }),
      resultPrompt("venues", "completed", "found it"),
      `${STEERING_CONTINUATION_PROMPT} Nachricht`,
    ]) {
      const reply = await textOf(request("bot-anja", prompt));
      expect(reply).not.toMatchObject({ text: expect.stringContaining("2.322,90 EUR") });
    }
    const resumed = await textOf(
      request("bot-anja", "Welche Rechnungen sind überfällig?", {
        resumeFromCheckpoint: "checkpoint-1",
      }),
    );
    expect(resumed).not.toMatchObject({ text: expect.stringContaining("2.322,90 EUR") });
  });
});
