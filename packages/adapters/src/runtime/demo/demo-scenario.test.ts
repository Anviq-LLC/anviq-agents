import { readdir, readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { loadScenario, scenarioDirectory, scenarioInstant } from "./demo-scenario.js";

const folder = scenarioDirectory();
const ids = (await readdir(folder))
  .filter((name) => name.endsWith(".json"))
  .map((name) => name.slice(0, -".json".length));

describe("demo scenarios", () => {
  it("ships at least one", () => {
    expect(ids.length).toBeGreaterThan(0);
  });

  describe.each(ids)("%s", (id) => {
    it("loads and every bot, group and file it names exists", async () => {
      const scenario = await loadScenario(id);
      expect(scenario.bots.length).toBeGreaterThan(0);
      expect(scenario.conversations.length).toBeGreaterThan(0);
    });

    it("answers every bot with canned replies", async () => {
      const scenario = await loadScenario(id);
      const answered = scenario.replies.map((reply) => reply.bot);
      for (const bot of scenario.bots) expect(answered).toContain(bot.key);
    });

    it("keeps every message in the past, so none shows a future time", async () => {
      const scenario = await loadScenario(id);
      for (const conversation of scenario.conversations)
        for (const message of conversation.messages)
          expect(message.when.daysAgo).toBeGreaterThan(0);
    });

    it("uses plain punctuation, as published copy does", async () => {
      const text = await readFile(new URL(`${id}.json`, folder), "utf8");
      expect(text).not.toMatch(/[\u2013\u2014\u2018\u2019\u201C\u201D\u2026]/);
    });

    it("never lets a canned reply mention another bot, which would wake it", async () => {
      const scenario = await loadScenario(id);
      const texts = scenario.replies.flatMap((reply) => [
        ...reply.answers.map((answer) => answer.text),
        ...reply.fallbacks,
      ]);
      for (const text of texts) expect(text).not.toContain("@");
    });

    it("holds only invented addresses and links", async () => {
      const text = await readFile(new URL(`${id}.json`, folder), "utf8");
      const addresses = text.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g) ?? [];
      const links = text.match(/https?:\/\/[^\s"\\]+/g) ?? [];
      const hosts = [
        ...addresses.map((address) => address.split("@")[1] ?? ""),
        ...links.map((link) => new URL(link).hostname),
      ];
      for (const host of hosts) expect(host).toMatch(/(^|\.)example\.(com|org|net)$/);
    });
  });
});

describe("scenarioInstant", () => {
  const now = new Date("2026-12-10T10:00:00Z");

  it("reads the clock time in the scenario's zone, in winter", () => {
    expect(scenarioInstant({ daysAgo: 2, time: "06:04" }, "Europe/Berlin", now).toISOString()).toBe(
      "2026-12-08T05:04:00.000Z",
    );
  });

  it("follows summer time", () => {
    const summer = new Date("2026-07-10T10:00:00Z");
    expect(
      scenarioInstant({ daysAgo: 1, time: "08:00" }, "Europe/Berlin", summer).toISOString(),
    ).toBe("2026-07-09T06:00:00.000Z");
  });

  it("counts days in the zone, not in UTC", () => {
    const lateEvening = new Date("2026-12-09T23:30:00Z");
    expect(
      scenarioInstant({ daysAgo: 0, time: "07:00" }, "Europe/Berlin", lateEvening).toISOString(),
    ).toBe("2026-12-10T06:00:00.000Z");
  });
});
