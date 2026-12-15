// Copyright 2026 Anviq LLC. All rights reserved.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Person } from "./team-harness.js";
import { createTeamHarness } from "./team-harness.js";

const hasDb = process.env.VERIFY_DATABASE === "1" && Boolean(process.env.DATABASE_URL);
const describeWithDatabase = hasDb ? describe : describe.skip;

/**
 * What a person keeps in their own Personal space stays theirs. Neither a fellow member nor the
 * team's owner (the most privileged person in the team) can list, read, search, write to or
 * export it, whether they act in their own space or name hers, and no setting changes this.
 */
describeWithDatabase("team space isolation", () => {
  let harness: Awaited<ReturnType<typeof createTeamHarness>>["harness"];
  let ana: Person;
  let ben: Person;
  let cy: Person;
  let needle: string;
  let anaBotId: string;
  let anaGroupId: string;
  let anaArtifactId: string;
  let anaNoteId: string;

  beforeAll(async () => {
    const created = await createTeamHarness("team-isolation", ["cy", "ana", "ben"]);
    harness = created.harness;
    [cy, ana, ben] = (await Promise.all(
      created.people.map((person) => created.harness.personal(person)),
    )) as [Person, Person, Person];
    needle = `needle-${harness.stamp}`;

    const bot = await harness.ok<{ id: string }>(ana, "bots/create", {
      name: "Ana Bot",
      title: "",
      description: "",
      instructions: "",
      notifyOnFinish: false,
    });
    anaBotId = bot.id;
    const second = await harness.ok<{ id: string }>(ana, "bots/create", {
      name: "Ana Helper",
      title: "",
      description: "",
      instructions: "",
      notifyOnFinish: false,
    });
    await harness.ok(ana, "threads/send", { botId: anaBotId, text: `Remember ${needle}` });
    const group = await harness.ok<{ id: string }>(ana, "groups/create", {
      name: "Ana only",
      botIds: [anaBotId, second.id],
    });
    anaGroupId = group.id;
    await harness.ok(ana, "scratchpad/create", { botId: anaBotId, title: needle, notes: needle });
    const artifact = await harness.ok<{ id: string }>(ana, "artifacts/create", {
      botId: anaBotId,
      name: `${needle}.txt`,
      mimeType: "text/plain",
      contentBase64: Buffer.from(needle).toString("base64"),
    });
    anaArtifactId = artifact.id;
    const note = await harness.ok<{ id: string }>(ana, "memory/create", {
      scope: "bot",
      botId: anaBotId,
      path: "People/Ana.md",
      content: needle,
    });
    anaNoteId = note.id;
  }, 120_000);

  afterAll(async () => {
    await harness?.stop();
  });

  it("keeps a note, its history, rename and import to its owner", async () => {
    const history = await harness.ok<Array<{ revision: number; author: { kind: string } }>>(
      ana,
      "memory/history",
      { documentId: anaNoteId },
    );
    expect(history).toHaveLength(1);
    expect(history[0]?.author.kind).toBe("you");
    await harness.ok(ana, "memory/update", {
      documentId: anaNoteId,
      content: "two",
      expectedRevision: 1,
    });
    const after = await harness.ok<Array<{ revision: number }>>(ana, "memory/history", {
      documentId: anaNoteId,
    });
    expect(after.map((entry) => entry.revision)).toEqual([2, 1]);
    await harness.denied(ana, "memory/create", {
      scope: "bot",
      botId: anaBotId,
      path: "People/Ana.md",
      content: "",
    });
    await harness.denied(ana, "memory/create", {
      scope: "bot",
      botId: anaBotId,
      path: "../escape.md",
      content: "",
    });
    const renamed = await harness.ok<{ path: string }>(ana, "memory/rename", {
      documentId: anaNoteId,
      path: "People/Ana Voss.md",
    });
    expect(renamed.path).toBe("People/Ana Voss.md");
    const imported = await harness.ok<{ created: number; skipped: Array<{ reason: string }> }>(
      ana,
      "memory/importNotes",
      {
        scope: "bot",
        botId: anaBotId,
        notes: [
          { path: "People/Ana Voss.md", content: "overwrite?" },
          { path: "Daily/one.md", content: "new" },
          { path: "..\bad.md", content: "x" },
        ],
      },
    );
    expect(imported.created).toBe(1);
    expect(imported.skipped.map((entry) => entry.reason).sort()).toEqual(["exists", "invalid"]);
  });

  it("lets the owner of the chats see them, as a baseline", async () => {
    const bots = await harness.ok<Array<{ id: string }>>(ana, "bots/list");
    expect(bots.map((bot) => bot.id)).toContain(anaBotId);
    const messages = await harness.ok(ana, "threads/messages", { botId: anaBotId });
    expect(JSON.stringify(messages)).toContain(needle);
  });

  it("refuses anyone else who names her space", async () => {
    for (const person of [ben, cy]) {
      const named = { ...person, spaceId: ana.spaceId };
      for (const procedure of ["bots/list", "groups/list", "spaces/list", "memory/list"]) {
        await harness.denied(named, procedure, {}, needle);
      }
      await harness.denied(named, "threads/messages", { botId: anaBotId }, needle);
      await harness.denied(named, "search/query", { q: needle }, needle);
    }
  });

  for (const [label, person] of [
    ["a fellow member", () => ben],
    ["the team's owner", () => cy],
  ] as const) {
    it(`keeps one person's bot chats from ${label}`, async () => {
      const intruder = person();
      const bots = await harness.ok<Array<{ id: string }>>(intruder, "bots/list");
      expect(bots.map((bot) => bot.id)).not.toContain(anaBotId);
      const groups = await harness.ok<Array<{ id: string }>>(intruder, "groups/list");
      expect(groups.map((group) => group.id)).not.toContain(anaGroupId);
      const nav = await harness.ok(intruder, "spaces/list");
      expect(JSON.stringify(nav)).not.toContain(anaBotId);
      expect(JSON.stringify(nav)).not.toContain(anaGroupId);

      for (const target of [{ botId: anaBotId }, { groupId: anaGroupId }]) {
        await harness.denied(intruder, "threads/head", target, needle);
        await harness.denied(intruder, "threads/get", target, needle);
        await harness.denied(intruder, "threads/messages", target, needle);
        await harness.denied(intruder, "threads/subscribe", { ...target, cursor: -1 }, needle);
        await harness.denied(
          intruder,
          "threads/send",
          { ...target, text: "reading over your shoulder" },
          needle,
        );
        await harness.denied(intruder, "threads/stop", target, needle);
      }
      await harness.denied(intruder, "bots/get", { botId: anaBotId }, needle);
      await harness.denied(intruder, "bots/update", { botId: anaBotId, name: "Taken" }, needle);
      await harness.denied(intruder, "bots/archive", { botId: anaBotId }, needle);
      await harness.denied(intruder, "bots/remove", { botId: anaBotId }, needle);
      await harness.denied(intruder, "groups/get", { groupId: anaGroupId }, needle);
      await harness.denied(intruder, "export/bot", { botId: anaBotId }, needle);
    });

    it(`keeps one person's search, files, notes and memory from ${label}`, async () => {
      const intruder = person();
      const found = await harness.ok(intruder, "search/query", { q: needle });
      expect(JSON.stringify(found)).not.toContain(needle);
      const files = await harness.ok(intruder, "artifacts/listSpace", {});
      expect(JSON.stringify(files)).not.toContain(needle);
      await harness.hidden(intruder, "artifacts/list", { botId: anaBotId }, needle);
      await harness.denied(intruder, "artifacts/getById", { artifactId: anaArtifactId }, needle);
      await harness.denied(
        intruder,
        "artifacts/get",
        { botId: anaBotId, artifactId: anaArtifactId },
        needle,
      );
      await harness.denied(intruder, "artifacts/remove", { artifactId: anaArtifactId }, needle);
      await harness.hidden(intruder, "scratchpad/list", { botId: anaBotId }, needle);
      await harness.hidden(intruder, "routines/list", { botId: anaBotId }, needle);
      await harness.hidden(intruder, "memory/list", { botId: anaBotId }, needle);
      await harness.denied(intruder, "memory/history", { documentId: anaNoteId }, needle);
      await harness.denied(
        intruder,
        "memory/rename",
        { documentId: anaNoteId, path: "x.md" },
        needle,
      );
      await harness.denied(
        intruder,
        "memory/create",
        { scope: "bot", botId: anaBotId, path: "x.md", content: "hi" },
        needle,
      );
      await harness.denied(
        intruder,
        "memory/importNotes",
        { scope: "bot", botId: anaBotId, notes: [{ path: "x.md", content: "hi" }] },
        needle,
      );
      const exported = await harness.ok(intruder, "memory/exportMarkdown", {});
      expect(JSON.stringify(exported)).not.toContain(needle);
    });
  }
});
