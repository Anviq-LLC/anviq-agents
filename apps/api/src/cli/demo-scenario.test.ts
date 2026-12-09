import { readdir, readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { loadScenario, scenarioDirectory } from "./demo-scenario.js";

const ids = (await readdir(scenarioDirectory))
  .filter((name) => name.endsWith(".json"))
  .map((name) => name.slice(0, -".json".length));

describe("demo scenarios", () => {
  it("ships at least one", () => {
    expect(ids.length).toBeGreaterThan(0);
  });

  describe.each(ids)("%s", (id) => {
    it("loads and every bot and file it names exists", async () => {
      const scenario = await loadScenario(id);
      expect(scenario.bots.length).toBeGreaterThan(0);
      expect(scenario.conversations.length).toBeGreaterThan(0);
    });

    it("uses plain punctuation, as published copy does", async () => {
      const text = await readFile(new URL(`${id}.json`, scenarioDirectory), "utf8");
      expect(text).not.toMatch(/[\u2013\u2014\u2018\u2019\u201C\u201D\u2026]/);
    });

    it("holds only invented addresses and links", async () => {
      const text = await readFile(new URL(`${id}.json`, scenarioDirectory), "utf8");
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
