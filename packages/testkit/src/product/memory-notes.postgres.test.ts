import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { MemoryDocument, MemoryImportResult, MemoryRevisionEntry } from "@anviq/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BotIntroHarness } from "../discard-bot-intro.js";
import { discardBotIntroFromCreate } from "../discard-bot-intro.js";
import { sessionCookieHeader } from "../index.js";

type App = { request: (input: string, init?: RequestInit) => Response | Promise<Response> };

process.env.WAKEUP_DRIVER = "memory";
process.env.SANDBOX_PROVIDER = "fake";
process.env.AGENT_RUNTIME = "scripted";

const hasDb = process.env.VERIFY_DATABASE === "1" && Boolean(process.env.DATABASE_URL);
const describeNotes = hasDb ? describe : describe.skip;
let harness: BotIntroHarness | undefined;

describeNotes("memory notes", () => {
  let app: App;
  let stop: () => Promise<void>;
  const stamp = Date.now();

  beforeAll(async () => {
    const { createApp } = await import("@anviq/api/app");
    const handles = await createApp({
      databaseUrl: process.env.DATABASE_URL!,
      dataDir: mkdtempSync(path.join(tmpdir(), "anviq-memory-notes-")),
      sandboxProvider: "fake",
      agentRuntime: "scripted",
    });
    app = handles.app;
    stop = handles.stop;
    harness = handles;
  });

  afterAll(async () => {
    await stop?.();
  });

  it("creates, edits, renames, imports and keeps history for a bot's notes", async () => {
    const cookie = await signup(app, `notes-${stamp}@anviq.test`, "Note Owner");
    const bot = await createBot(app, cookie, "Scribe");
    const created = await rpc<MemoryDocument>(app, cookie, "memory/create", {
      scope: "bot",
      botId: bot.id,
      path: "People\\Ana.md",
      content: "one",
    });
    expect(created.path).toBe("People/Ana.md");

    // The same path again is refused, and so is a path that escapes the notes.
    expect(
      (
        await raw(app, cookie, "memory/create", {
          scope: "bot",
          botId: bot.id,
          path: "People/Ana.md",
          content: "",
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await raw(app, cookie, "memory/create", {
          scope: "bot",
          botId: bot.id,
          path: "../x.md",
          content: "",
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await raw(app, cookie, "memory/create", {
          scope: "bot",
          botId: bot.id,
          path: "MEMORY.md",
          content: "",
        })
      ).status,
    ).toBe(400);

    await rpc(app, cookie, "memory/update", {
      documentId: created.id,
      content: "two",
      expectedRevision: 1,
    });
    const stale = await raw(app, cookie, "memory/update", {
      documentId: created.id,
      content: "three",
      expectedRevision: 1,
    });
    expect(stale.status).toBe(409);

    const history = await rpc<MemoryRevisionEntry[]>(app, cookie, "memory/history", {
      documentId: created.id,
    });
    expect(history.map((entry) => [entry.revision, entry.content, entry.author.kind])).toEqual([
      [2, "two", "you"],
      [1, "one", "you"],
    ]);

    const linker = await rpc<MemoryDocument>(app, cookie, "memory/create", {
      scope: "bot",
      botId: bot.id,
      path: "Index.md",
      content: "See [[Ana|her]] and [[Nobody]].",
    });
    const renamed = await rpc<MemoryDocument>(app, cookie, "memory/rename", {
      documentId: created.id,
      path: "People/Ana Voss.md",
    });
    expect(renamed.path).toBe("People/Ana Voss.md");
    const afterRename = await rpc<MemoryDocument[]>(app, cookie, "memory/list", {
      scope: "bot",
      botId: bot.id,
    });
    expect(afterRename.find((doc) => doc.id === linker.id)?.content).toBe(
      "See [[Ana Voss|her]] and [[Nobody]].",
    );
    expect(
      (await raw(app, cookie, "memory/rename", { documentId: created.id, path: "MEMORY.md" }))
        .status,
    ).toBe(400);

    await rpc(app, cookie, "memory/create", {
      scope: "bot",
      botId: bot.id,
      path: "Daily/one.md",
      content: "x",
    });
    const clash = await raw(app, cookie, "memory/rename", {
      documentId: created.id,
      path: "Daily/one.md",
    });
    expect(clash.status).toBe(409);
    const caseClash = await raw(app, cookie, "memory/create", {
      scope: "bot",
      botId: bot.id,
      path: "daily/ONE.md",
    });
    expect(caseClash.status).toBe(409);
    expect(
      (await raw(app, cookie, "memory/create", { scope: "bot", botId: bot.id, path: "x/.md" }))
        .status,
    ).toBe(400);
    const selfLinked = await rpc<MemoryDocument>(app, cookie, "memory/create", {
      scope: "bot",
      botId: bot.id,
      path: "Loop.md",
      content: "Back to [[Loop]]",
    });
    await rpc(app, cookie, "memory/rename", { documentId: selfLinked.id, path: "Circle.md" });
    const afterLoop = await rpc<MemoryDocument[]>(app, cookie, "memory/list", {
      scope: "bot",
      botId: bot.id,
    });
    expect(afterLoop.find((doc) => doc.id === selfLinked.id)?.content).toBe("Back to [[Circle]]");
    const listedPaths = afterLoop.map((doc) => doc.path);
    expect(listedPaths).toEqual([...listedPaths].sort());

    const imported = await rpc<MemoryImportResult>(app, cookie, "memory/importNotes", {
      scope: "bot",
      botId: bot.id,
      notes: [
        { path: "People/Ana Voss.md", content: "overwrite?" },
        { path: "Daily/two.md", content: "new" },
        { path: "..\\bad.md", content: "x" },
      ],
    });
    expect(imported.created).toBe(1);
    expect(imported.skipped.map((entry) => entry.reason).sort()).toEqual(["exists", "invalid"]);
    const listed = await rpc<MemoryDocument[]>(app, cookie, "memory/list", {
      botId: bot.id,
      scope: "bot",
    });
    expect(listed.find((doc) => doc.path === "People/Ana Voss.md")?.content).toBe("two");

    const tooMuch = await raw(app, cookie, "memory/importNotes", {
      scope: "user",
      notes: Array.from({ length: 3 }, (_, i) => ({
        path: `big${i}.md`,
        content: "y".repeat(2 * 1024 * 1024),
      })),
    });
    expect(tooMuch.status).toBeGreaterThanOrEqual(400);
  });

  it("keeps one person's notes, history, renames and imports from another's", async () => {
    const owner = await signup(app, `notes-own-${stamp}@anviq.test`, "Owner");
    const intruder = await signup(app, `notes-out-${stamp}@anviq.test`, "Intruder");
    const bot = await createBot(app, owner, "Private");
    const needle = `needle-${stamp}`;
    const note = await rpc<MemoryDocument>(app, owner, "memory/create", {
      scope: "bot",
      botId: bot.id,
      path: "secret.md",
      content: needle,
    });
    const refused = async (proc: string, body: unknown) => {
      const response = await raw(app, intruder, proc, body);
      const text = await response.text();
      expect(response.status, `${proc}: ${text}`).toBeGreaterThanOrEqual(400);
      expect(text).not.toContain(needle);
    };
    await refused("memory/history", { documentId: note.id });
    await refused("memory/rename", { documentId: note.id, path: "taken.md" });
    await refused("memory/create", { scope: "bot", botId: bot.id, path: "x.md", content: "hi" });
    await refused("memory/importNotes", {
      scope: "bot",
      botId: bot.id,
      notes: [{ path: "x.md", content: "hi" }],
    });
    await refused("memory/update", { documentId: note.id, content: "gone" });
    const after = await rpc<MemoryDocument[]>(app, owner, "memory/list", {
      botId: bot.id,
      scope: "bot",
    });
    expect(after.find((doc) => doc.id === note.id)?.content).toBe(needle);
  });
});

async function createBot(app: App, cookie: string, name: string) {
  return rpc<{ id: string }>(app, cookie, "bots/create", {
    name,
    title: name,
    description: "tests notes",
    instructions: "",
    notifyOnFinish: true,
  });
}

async function signup(app: App, email: string, name: string) {
  const response = await app.request("/api/auth/sign-up/email", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://127.0.0.1:5173" },
    body: JSON.stringify({ email, password: "test-password-123", name }),
  });
  expect(response.status).toBeLessThan(400);
  return sessionCookieHeader(response);
}

async function raw(app: App, cookie: string, proc: string, body: unknown) {
  return app.request(`/rpc/${proc}`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie, origin: "http://127.0.0.1:5173" },
    body: JSON.stringify({ json: body }),
  });
}

async function rpc<T>(app: App, cookie: string, proc: string, body: unknown = {}): Promise<T> {
  const res = await raw(app, cookie, proc, body);
  const text = await res.text();
  const parsed = JSON.parse(text) as { json?: T; error?: { message?: string } };
  if (res.status >= 400 || parsed.error) {
    throw new Error(`${proc} ${res.status}: ${parsed.error?.message ?? text}`);
  }
  return discardBotIntroFromCreate(harness, cookie, proc, parsed.json as T);
}
