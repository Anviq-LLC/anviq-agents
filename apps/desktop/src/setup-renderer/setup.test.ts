// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type {
  AnviqSetup,
  DesktopReachability,
  DesktopSetup,
  DesktopSetupState,
} from "@anviq/contracts";
import type { Deferred } from "@anviq/core/test-async";
import { deferred } from "@anviq/core/test-async";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ES_MESSAGES } from "../main/locales/es.js";
import { HE_MESSAGES } from "../main/locales/he.js";
import { PL_MESSAGES } from "../main/locales/pl.js";

type DesktopSetupResult = Awaited<ReturnType<AnviqSetup["save"]>>;

const DEFAULT_LOCAL_URL = "http://127.0.0.1:6130";
const CLOUD_URL = "https://cloud.anviq.example";
const ENGLISH: AnviqSetup["locale"] = { lang: "en", dir: "ltr", messages: {} };

const srcDir = path.dirname(fileURLToPath(import.meta.url));
const setupBody = readFileSync(path.join(srcDir, "setup.html"), "utf8").match(
  /<body>([\s\S]*)<\/body>/,
)?.[1];
const setupScript = readFileSync(path.join(srcDir, "setup.js"), "utf8");

function element<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (node === null) throw new Error(`setup.html is missing #${id}`);
  return node as T;
}

async function flush(ticks = 30): Promise<void> {
  for (let i = 0; i < ticks; i += 1) await Promise.resolve();
}

function submitForm(): void {
  element<HTMLFormElement>("setup").dispatchEvent(
    new Event("submit", { bubbles: true, cancelable: true }),
  );
}

interface Harness {
  resolveCheck: (result: DesktopReachability) => void;
  saves: DesktopSetup[];
  resolveSave: (result: DesktopSetupResult) => void;
}

async function boot(
  saved: DesktopSetup | null,
  locale = ENGLISH,
  error?: string,
): Promise<Harness> {
  document.body.innerHTML = setupBody ?? "";
  const checkCalls: Array<Deferred<DesktopReachability>> = [];
  const stateCalls: Array<Deferred<DesktopSetupState>> = [];
  const saves: DesktopSetup[] = [];
  const saveCalls: Array<Deferred<DesktopSetupResult>> = [];

  const bridge: AnviqSetup = {
    platform: "win32",
    locale,
    state: () => {
      const call = deferred<DesktopSetupState>();
      stateCalls.push(call);
      return call.promise;
    },
    test: () => {
      const call = deferred<DesktopReachability>();
      checkCalls.push(call);
      return call.promise;
    },
    save: (setup) => {
      saves.push(setup);
      const call = deferred<DesktopSetupResult>();
      saveCalls.push(call);
      return call.promise;
    },
    quit: () => Promise.resolve(),
    openLink: () => Promise.resolve(),
    stack: {
      state: () =>
        Promise.resolve({
          phase: "idle",
          message: null,
          output: [],
          layerBytes: {},
          imageTag: "v0.0.0",
        }),
      start: () =>
        Promise.resolve({
          phase: "idle",
          message: null,
          output: [],
          layerBytes: {},
          imageTag: "v0.0.0",
        }),
      onChange: () => {},
    },
  };
  (window as { anviqSetup?: AnviqSetup }).anviqSetup = bridge;
  new Function(setupScript)();

  stateCalls.shift()?.resolve({
    defaultLocalUrl: DEFAULT_LOCAL_URL,
    cloudUrl: CLOUD_URL,
    saved,
    error,
  });
  await flush();
  expect(element<HTMLButtonElement>("continue").disabled).toBe(false);
  return {
    resolveCheck: (result) => checkCalls.shift()?.resolve(result),
    saves,
    resolveSave: (result) => saveCalls.shift()?.resolve(result),
  };
}

describe("setup", () => {
  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = "";
    delete (window as { anviqSetup?: AnviqSetup }).anviqSetup;
  });

  it("shows only the server address form without cloud or local stack radio choices", async () => {
    await boot(null);
    expect(document.querySelectorAll('input[name="mode"]')).toHaveLength(0);
    expect(element<HTMLInputElement>("server-url").value).toBe("");
    expect(element<HTMLButtonElement>("check").hidden).toBe(false);
    expect(element<HTMLButtonElement>("continue").hidden).toBe(false);
  });

  it("prefills a saved server address and custom headers", async () => {
    await boot(
      {
        mode: "existing",
        serverUrl: "https://anviq.example.com",
        headers: { "X-Access": "token" },
      },
      ENGLISH,
      "Could not reconnect to the saved server.",
    );
    expect(element<HTMLInputElement>("server-url").value).toBe("https://anviq.example.com");
    expect(element<HTMLTextAreaElement>("server-headers").value).toBe("X-Access: token");
    expect(element<HTMLDetailsElement>("server-headers-section").open).toBe(true);
    expect(element("status").textContent).toBe("Could not reconnect to the saved server.");
  });

  it("keeps an address edited while the connection check is pending", async () => {
    const ui = await boot({ mode: "existing", serverUrl: "https://one.example" });
    element<HTMLButtonElement>("check").click();
    await flush();
    expect(element("status").textContent).toBe("Checking…");

    element<HTMLInputElement>("server-url").value = "https://two.example";
    element<HTMLInputElement>("server-url").dispatchEvent(new Event("input"));
    ui.resolveCheck({ ok: true, url: "https://normalized.example" });
    await flush();

    expect(element<HTMLInputElement>("server-url").value).toBe("https://two.example");
    expect(element("status").textContent).toBe("");
  });

  it("saves the server address and headers, locking controls while connecting", async () => {
    const ui = await boot(null);
    element<HTMLInputElement>("server-url").value = "https://anviq.example.com";
    element<HTMLTextAreaElement>("server-headers").value = "CF-Access-Client-Id: demo";
    submitForm();
    await flush();

    expect(ui.saves).toEqual([
      {
        mode: "existing",
        serverUrl: "https://anviq.example.com",
        headers: { "CF-Access-Client-Id": "demo" },
      },
    ]);
    expect(element<HTMLButtonElement>("continue").disabled).toBe(true);
    expect(element<HTMLInputElement>("server-url").disabled).toBe(true);

    ui.resolveSave({ ok: false, error: "Could not open that server." });
    await flush();
    expect(element<HTMLButtonElement>("continue").disabled).toBe(false);
    expect(element<HTMLInputElement>("server-url").disabled).toBe(false);
    expect(element("status").textContent).toBe("Could not open that server.");
  });

  it("rejects malformed custom headers before saving", async () => {
    const ui = await boot(null);
    element<HTMLInputElement>("server-url").value = "https://anviq.example.com";
    element<HTMLTextAreaElement>("server-headers").value = "missing-colon";
    submitForm();
    await flush();
    expect(ui.saves).toEqual([]);
    expect(element("status").textContent).toBe("Invalid custom headers");
  });

  it("lays a right-to-left language out right to left", async () => {
    await boot(null, { lang: "he", dir: "rtl", messages: HE_MESSAGES });
    expect(document.documentElement.lang).toBe("he");
    expect(document.documentElement.dir).toBe("rtl");
    expect(element("continue").textContent).toBe(HE_MESSAGES.Continue);
  });

  it("renders the page and its messages in Spanish", async () => {
    const ui = await boot(null, { lang: "es", dir: "ltr", messages: ES_MESSAGES });
    expect(document.documentElement.lang).toBe("es");
    expect(document.documentElement.dir).toBe("ltr");
    expect(document.querySelector("h1")?.textContent).toBe("Te damos la bienvenida a Anviq Agents");
    expect(element("quit").textContent).toBe("Salir");
    expect(element("quit").title).toBe("Salir de Anviq Agents");
    expect(element<HTMLTextAreaElement>("server-headers").placeholder).toBe("Nombre: valor");
    expect(element("continue").textContent).toBe("Continuar");

    element<HTMLInputElement>("server-url").value = "one.example";
    element<HTMLButtonElement>("check").click();
    await flush();
    expect(element("status").textContent).toBe("Comprobando…");
    ui.resolveCheck({ ok: true, url: "https://one.example" });
    await flush();
    expect(element("status").textContent).toBe("Anviq Agents respondió en https://one.example.");
  });

  it("renders Polish setup controls and interpolates connection status", async () => {
    const ui = await boot(null, { lang: "pl", dir: "ltr", messages: PL_MESSAGES });
    expect(document.documentElement.lang).toBe("pl");
    expect(document.documentElement.dir).toBe("ltr");
    expect(document.querySelector("h1")?.textContent).toBe("Witaj w Anviq Agents");
    expect(element("continue").textContent).toBe(PL_MESSAGES.Continue);
    expect(element<HTMLTextAreaElement>("server-headers").placeholder).toBe(
      PL_MESSAGES["Name: value"],
    );

    element<HTMLInputElement>("server-url").value = "one.example";
    element<HTMLButtonElement>("check").click();
    await flush();
    expect(element("status").textContent).toBe(PL_MESSAGES["Checking…"]);
    ui.resolveCheck({ ok: true, url: "https://one.example" });
    await flush();
    expect(element("status").textContent).toBe(
      "Anviq Agents odpowiedziało pod adresem https://one.example.",
    );
  });
});
