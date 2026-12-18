import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ANVIQ_DOCS_URLS, BUILTIN_AGENT_SKILLS } from "./builtin-skills.prompt.js";

const repoFile = (path: string) => new URL(`../../../../${path}`, import.meta.url);

describe("Anviq Agents skill", () => {
  it("links only to published docs pages", () => {
    const skill = BUILTIN_AGENT_SKILLS.find((s) => s.name === "Anviq Agents")!;
    const urls = [...skill.content.matchAll(/https?:\/\/\S+/g)].map((match) => match[0]);
    expect(urls).toEqual(ANVIQ_DOCS_URLS);
    for (const url of urls) {
      if (url === "https://anviq.net/docs.md" || url === "https://anviq.net/changelog.md") continue;
      const slug = /^https:\/\/anviq\.net\/docs\/([\w-]+)\.md$/.exec(url)?.[1];
      expect(existsSync(repoFile(`docs/${slug}.md`)), url).toBe(true);
    }
  });
});

describe("built-in skills", () => {
  it("lists each skill with the description the model reads every turn", () => {
    expect(BUILTIN_AGENT_SKILLS.map(({ name, description }) => ({ name, description }))).toEqual([
      {
        name: "Grill Me",
        description: "Interview me relentlessly about a plan or design until we align.",
      },
      {
        name: "Anviq Agents",
        description: "What Anviq Agents is and how to use it: chat apps, computers, billing",
      },
    ]);
  });

  it("links the release notes", () => {
    expect(ANVIQ_DOCS_URLS).toContain("https://anviq.net/changelog.md");
  });
});
