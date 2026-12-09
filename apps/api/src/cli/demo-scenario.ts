import { readFile } from "node:fs/promises";
import { z } from "zod";

const scenarioSchema = z.strictObject({
  id: z.string(),
  title: z.string(),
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
      bot: z.string(),
      messages: z.array(
        z.strictObject({
          role: z.enum(["user", "bot"]),
          text: z.string(),
          files: z.array(z.string()).optional(),
        }),
      ),
    }),
  ),
});

export type DemoScenario = z.infer<typeof scenarioSchema>;

export const scenarioDirectory = new URL("../../../../infra/preview/scenarios/", import.meta.url);

/** Reads a scenario file and refuses one whose names point at nothing. */
export async function loadScenario(id: string): Promise<DemoScenario> {
  if (!/^[a-z0-9-]+$/.test(id))
    throw new Error("A scenario name is lowercase letters, digits and hyphens");
  const scenario = scenarioSchema.parse(
    JSON.parse(await readFile(new URL(`${id}.json`, scenarioDirectory), "utf8")),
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
  for (const conversation of scenario.conversations) {
    known(conversation.bot, "a conversation");
    const owned = scenario.files.filter((file) => file.bot === conversation.bot).map((f) => f.name);
    for (const message of conversation.messages) {
      for (const name of message.files ?? []) {
        if (!owned.includes(name)) {
          throw new Error(
            `Scenario ${scenario.id}: ${conversation.bot} attaches unknown file ${name}`,
          );
        }
      }
    }
  }
}
