import { readFile } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";

const when = z.strictObject({
  daysAgo: z.number().int().min(0).max(60),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
});

const scenarioSchema = z.strictObject({
  id: z.string(),
  title: z.string(),
  timezone: z.string(),
  bots: z.array(
    z.strictObject({
      key: z.string(),
      name: z.string(),
      title: z.string(),
      description: z.string(),
      instructions: z.string(),
    }),
  ),
  groups: z.array(z.strictObject({ name: z.string(), bots: z.array(z.string()) })),
  routines: z.array(
    z.strictObject({
      bot: z.string(),
      name: z.string(),
      prompt: z.string(),
      crons: z.array(z.string()),
      timezone: z.string(),
    }),
  ),
  files: z.array(
    z.strictObject({
      bot: z.string(),
      name: z.string(),
      mimeType: z.string(),
      text: z.string(),
    }),
  ),
  memory: z.array(
    z.strictObject({
      scope: z.enum(["user", "bot"]),
      bot: z.string().optional(),
      path: z.string(),
      content: z.string(),
    }),
  ),
  conversations: z.array(
    z.strictObject({
      bot: z.string().optional(),
      group: z.string().optional(),
      messages: z.array(
        z.strictObject({
          role: z.enum(["user", "bot"]),
          from: z.string().optional(),
          when,
          text: z.string(),
          files: z.array(z.string()).optional(),
        }),
      ),
    }),
  ),
  replies: z.array(
    z.strictObject({
      bot: z.string(),
      answers: z.array(z.strictObject({ keywords: z.array(z.string()).min(1), text: z.string() })),
      fallbacks: z.array(z.string()).min(2),
    }),
  ),
});

export type DemoScenario = z.infer<typeof scenarioSchema>;
export type DemoMessageTime = z.infer<typeof when>;

/**
 * Where scenario files live. A preview names the folder, because a bundled server cannot find it
 * from its own location; source and tests fall back to the folder in the repository.
 */
export function scenarioDirectory(): URL {
  const named = process.env.DEMO_SCENARIO_DIR;
  if (named) return pathToFileURL(resolve(named) + sep);
  return new URL("../../../../../infra/preview/scenarios/", import.meta.url);
}

/** Reads a scenario file and refuses one whose names point at nothing. */
export async function loadScenario(id: string): Promise<DemoScenario> {
  if (!/^[a-z0-9-]+$/.test(id))
    throw new Error("A scenario name is lowercase letters, digits and hyphens");
  const scenario = scenarioSchema.parse(
    JSON.parse(await readFile(new URL(`${id}.json`, scenarioDirectory()), "utf8")),
  );
  if (scenario.id !== id) throw new Error(`Scenario ${id} declares the id ${scenario.id}`);
  checkReferences(scenario);
  return scenario;
}

function checkReferences(scenario: DemoScenario) {
  const keys = scenario.bots.map((bot) => bot.key);
  const names = scenario.bots.map((bot) => bot.name);
  if (new Set(keys).size !== keys.length || new Set(names).size !== names.length) {
    throw new Error(`Scenario ${scenario.id} repeats a bot key or name`);
  }
  const known = (key: string, where: string) => {
    if (!keys.includes(key))
      throw new Error(`Scenario ${scenario.id}: ${where} names unknown bot ${key}`);
  };
  for (const group of scenario.groups)
    for (const key of group.bots) known(key, `group ${group.name}`);
  for (const routine of scenario.routines) known(routine.bot, `routine ${routine.name}`);
  for (const file of scenario.files) known(file.bot, `file ${file.name}`);
  for (const note of scenario.memory) {
    if (note.scope === "bot") known(note.bot ?? "", `memory ${note.path}`);
  }
  for (const reply of scenario.replies) known(reply.bot, "a reply set");
  for (const conversation of scenario.conversations) checkConversation(scenario, conversation);
}

function checkConversation(
  scenario: DemoScenario,
  conversation: DemoScenario["conversations"][number],
) {
  const where = conversation.bot ?? conversation.group ?? "a conversation";
  if (Boolean(conversation.bot) === Boolean(conversation.group)) {
    throw new Error(`Scenario ${scenario.id}: ${where} names exactly one of a bot and a group`);
  }
  const group = conversation.group
    ? scenario.groups.find((candidate) => candidate.name === conversation.group)
    : undefined;
  if (conversation.group && !group) {
    throw new Error(`Scenario ${scenario.id}: unknown group ${conversation.group}`);
  }
  if (conversation.bot && !scenario.bots.some((bot) => bot.key === conversation.bot)) {
    throw new Error(
      `Scenario ${scenario.id}: a conversation names unknown bot ${conversation.bot}`,
    );
  }
  const owned = scenario.files
    .filter((file) => file.bot === conversation.bot)
    .map((file) => file.name);
  let previous = Number.POSITIVE_INFINITY;
  for (const message of conversation.messages) {
    // A group message from a bot says which member wrote it.
    if (group && message.role === "bot" && !group.bots.includes(message.from ?? "")) {
      throw new Error(`Scenario ${scenario.id}: ${where} has a bot message from a non-member`);
    }
    if (!group && message.from) {
      throw new Error(`Scenario ${scenario.id}: ${where} names a speaker outside a group`);
    }
    const age = message.when.daysAgo * 1440 - minutes(message.when.time);
    if (age > previous) throw new Error(`Scenario ${scenario.id}: ${where} is out of order`);
    previous = age;
    for (const name of message.files ?? []) {
      if (!owned.includes(name)) {
        throw new Error(`Scenario ${scenario.id}: ${where} attaches unknown file ${name}`);
      }
    }
  }
}

function minutes(time: string): number {
  const [hours = 0, mins = 0] = time.split(":").map(Number);
  return hours * 60 + mins;
}

/** The moment a message happened: that many days before now, at that clock time in the zone. */
export function scenarioInstant(at: DemoMessageTime, zone: string, now = new Date()): Date {
  const today = zoneParts(now, zone);
  const day = Date.UTC(today.year, today.month - 1, today.day) - at.daysAgo * 86_400_000;
  const guess = new Date(day + minutes(at.time) * 60_000);
  // The zone's offset at that moment, so summer and winter time both come out right.
  const shown = zoneParts(guess, zone);
  const offset =
    Date.UTC(shown.year, shown.month - 1, shown.day, shown.hour, shown.minute) - guess.getTime();
  return new Date(guess.getTime() - offset);
}

function zoneParts(date: Date, zone: string) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: zone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    hourCycle: "h23",
  }).formatToParts(date);
  const value = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  return {
    year: value("year"),
    month: value("month"),
    day: value("day"),
    hour: value("hour"),
    minute: value("minute"),
  };
}
