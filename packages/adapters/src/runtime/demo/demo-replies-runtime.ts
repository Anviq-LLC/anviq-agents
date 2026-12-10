import type {
  AdapterContext,
  AgentRunRequest,
  AgentRuntime,
  AgentRuntimeEvent,
} from "@anviq/adapter-kit";
import { BOT_MESSAGE_WAKE_CUE, STEERING_CONTINUATION_PROMPT } from "@anviq/core";
import type { PrismaClient } from "@anviq/db";
import { runAsSystem } from "@anviq/db";
import { BACKGROUND_HELPER_TASK_CUE } from "../../tasks/background-helpers.prompt.js";
import { REPLY_CONTEXT, ScriptedAgentRuntime } from "../scripted-runtime.js";
import type { DemoScenario } from "./demo-scenario.js";
import { loadScenario } from "./demo-scenario.js";

const PROMPT_LIMIT = 2000;

/**
 * Answers a person's message to a demo bot from the scenario's canned replies, and hands every
 * other run (helpers, bot-to-bot messages, resumed work) to the runtime it wraps. It runs only
 * when a demo scenario is named, so no other deployment sees it.
 */
export class DemoRepliesRuntime implements AgentRuntime {
  constructor(
    private readonly inner: AgentRuntime,
    private readonly scenario: DemoScenario,
    private readonly botName: (botId: string) => Promise<string | undefined>,
  ) {}

  describe() {
    return this.inner.describe();
  }

  abort(runId: string): Promise<void> {
    return this.inner.abort(runId);
  }

  async *run(
    request: AgentRunRequest,
    context?: Partial<AdapterContext>,
  ): AsyncIterable<AgentRuntimeEvent> {
    const text = await this.answer(request);
    yield* this.inner.run(
      text === undefined
        ? request
        : {
            ...request,
            // The canned line is the whole reply, so the scripted runtime needs only a short prompt.
            prompt: request.prompt.slice(0, PROMPT_LIMIT),
            script: [{ assistant: text, complete: true }],
          },
      context,
    );
  }

  private async answer(request: AgentRunRequest): Promise<string | undefined> {
    // The run appends the current time after the person's words; only the words are matched.
    const words = request.prompt.replace(REPLY_CONTEXT, "").split("\n\n<current_time>")[0] ?? "";
    if (!isPersonsMessage(request, words)) return undefined;
    const name = await this.botName(request.botId);
    const bot = this.scenario.bots.find((candidate) => candidate.name === name);
    const replies = bot && this.scenario.replies.find((candidate) => candidate.bot === bot.key);
    if (!replies) return undefined;
    const lower = words.toLowerCase();
    const match = replies.answers.find((answer) =>
      answer.keywords.some((keyword) => lower.includes(keyword.toLowerCase())),
    );
    if (match) return match.text;
    // Several fallbacks so asking twice does not repeat the same line.
    return replies.fallbacks[hash(lower) % replies.fallbacks.length];
  }
}

function isPersonsMessage(request: AgentRunRequest, words: string): boolean {
  if (request.resumeFromCheckpoint) return false;
  if (request.prompt.includes(STEERING_CONTINUATION_PROMPT)) return false;
  if (/<helper_result /.test(request.prompt)) return false;
  if (/^This is a (?:result|status) for work you delegated\./m.test(request.prompt)) return false;
  const lower = words.toLowerCase();
  return (
    !lower.startsWith(BACKGROUND_HELPER_TASK_CUE.toLowerCase()) &&
    !lower.startsWith(BOT_MESSAGE_WAKE_CUE.toLowerCase())
  );
}

function hash(text: string): number {
  let value = 0;
  for (const char of text) value = (value * 31 + char.charCodeAt(0)) >>> 0;
  return value;
}

/** The scripted runtime with the named scenario's canned replies, or the runtime as it is. */
export async function withDemoReplies(
  inner: AgentRuntime,
  prisma: PrismaClient,
  scenarioId: string | undefined,
): Promise<AgentRuntime> {
  if (!scenarioId || !(inner instanceof ScriptedAgentRuntime)) return inner;
  const scenario = await loadScenario(scenarioId);
  const names = new Map<string, string | undefined>();
  const botName = async (botId: string) => {
    if (!names.has(botId)) {
      const bot = await runAsSystem("name a demo bot", () =>
        prisma.bot.findUnique({ where: { id: botId }, select: { name: true } }),
      );
      names.set(botId, bot?.name);
    }
    return names.get(botId);
  };
  return new DemoRepliesRuntime(inner, scenario, botName);
}
