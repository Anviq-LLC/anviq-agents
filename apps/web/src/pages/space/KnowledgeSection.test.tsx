// @vitest-environment jsdom

import type { AgentSkillCatalogEntry } from "@anviq/contracts";
import { deferred, flush } from "@anviq/core/test-async";
import { ORPCError } from "@orpc/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ComponentProps, ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ list: vi.fn(), create: vi.fn(), get: vi.fn() }));
const botsApi = vi.hoisted(() => ({ list: vi.fn(async () => []) }));
const organization = vi.hoisted(() => ({ id: "org-1", role: "member" }));
const memoryApi = vi.hoisted(() => ({
  list: vi.fn(async () => []),
  remove: vi.fn(),
  update: vi.fn(),
  history: vi.fn(async () => []),
  create: vi.fn(),
  rename: vi.fn(),
  importNotes: vi.fn(),
  budget: vi.fn(async () => ({
    limitBytes: 32768,
    usedBytes: 0,
    documents: [],
    omitted: [],
  })),
}));
// One space, so no "Available in" choice appears.
vi.mock("../../components/integrations/space-availability", () => ({
  AvailabilityControl: () => null,
  AvailabilityLabel: () => null,
  reachesOtherSpaces: () => false,
  useOwnSpaces: () => [],
}));

vi.mock("../../lib/query/rpc", () => {
  const client = { agentSkills: api, memory: memoryApi, bots: botsApi };
  return {
    rpc: client,
    rpcForSpace: () => client,
    createSpaceRpc: () => client,
    selectedSpaceId: () => null,
  };
});
vi.mock("../../lib/pages/artifact-open", () => ({ downloadArtifactBytes: vi.fn() }));
vi.mock("@anviq/chat-ui/web", () => ({
  // Draws each page link as a button, as the real renderer does with its open callback.
  ChatMarkdown: ({
    children,
    onOpenPage,
  }: {
    children: string;
    onOpenPage?: (id: string) => void;
  }) => (
    <div data-testid="markdown">
      {children.split(/(\[[^\]]*\]\(page:[^)]*\))/).map((part) => {
        const link = /^\[([^\]]*)\]\(page:([^)]*)\)$/.exec(part);
        return link ? (
          <button key={part} type="button" onClick={() => onOpenPage?.(link[2] as string)}>
            {link[1]}
          </button>
        ) : (
          part
        );
      })}
    </div>
  ),
}));
vi.mock("@anviq/ui-web", () => {
  const Container = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return {
    Button: ({ variant: _variant, ...props }: ComponentProps<"button"> & { variant?: string }) => (
      <button {...props} />
    ),
    SectionHeading: ({
      variant: _variant,
      ...props
    }: ComponentProps<"h3"> & { variant?: string }) => <h3 {...props} />,
    Field: Container,
    FieldLabel: ({ htmlFor, children }: ComponentProps<"label">) => (
      <label htmlFor={htmlFor}>{children}</label>
    ),
    FormActions: ({ destructive, children }: { destructive?: ReactNode; children?: ReactNode }) => (
      <div>
        {destructive}
        {children}
      </div>
    ),
    Checkbox: ({
      onCheckedChange,
      ...props
    }: ComponentProps<"input"> & { onCheckedChange: (checked: boolean) => void }) => (
      <input
        {...props}
        type="checkbox"
        onChange={(event) => onCheckedChange(event.target.checked)}
      />
    ),
    Textarea: (props: ComponentProps<"textarea">) => <textarea {...props} />,
    ListSearchInput: ({
      query,
      setQuery,
      label,
    }: {
      query: string;
      setQuery: (query: string) => void;
      label: string;
    }) => <input aria-label={label} value={query} onChange={(e) => setQuery(e.target.value)} />,
    OptionSelect: ({
      value,
      options,
      onValueChange,
      "aria-label": label,
    }: {
      value: string;
      options: { value: string; label: string }[];
      onValueChange: (value: string) => void;
      "aria-label"?: string;
    }) => (
      <select aria-label={label} value={value} onChange={(e) => onValueChange(e.target.value)}>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    ),
    DropdownMenu: Container,
    DropdownMenuContent: Container,
    DropdownMenuItem: ({ children, onClick }: { children?: ReactNode; onClick?: () => void }) => (
      <button type="button" onClick={onClick}>
        {children}
      </button>
    ),
    DropdownMenuTrigger: ({
      render: _render,
      children,
      ...props
    }: ComponentProps<"button"> & { render?: unknown }) => <button {...props}>{children}</button>,
    Skeleton: Container,
    Tabs: Container,
    TabsList: Container,
    TabsTrigger: Container,
    TabsContent: Container,
    Badge: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
  };
});

import { downloadArtifactBytes } from "../../lib/pages/artifact-open";
import { spaceQueries } from "../../lib/query/query";

vi.mock("../../lib/spaces/organizations", () => ({
  useOrganizations: () => ({
    organizations: [organization],
    activeOrganizationId: organization.id,
  }),
}));

import { AgentSkills, KnowledgeSection, SpaceMemorySection } from "./KnowledgeSection";

const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
let queryClient = newClient();

afterEach(() => {
  queryClient.clear();
  queryClient = newClient();
});

async function settle() {
  await act(flush);
}

async function show(root: Root, node: ReactNode) {
  await act(async () =>
    root.render(<QueryClientProvider client={queryClient}>{node}</QueryClientProvider>),
  );
  await settle();
}

it("disables skill rows while a completed save is refreshing the catalog", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const skill = {
    id: "skill-fixture",
    name: "greeting",
    description: "Greet politely",
    content: "Hello",
  };
  const refresh = deferred<(typeof skill)[]>();
  api.list.mockResolvedValueOnce([skill]).mockReturnValueOnce(refresh.promise);
  api.create.mockResolvedValue(skill);
  api.get.mockResolvedValue(skill);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const button = (text: string) => {
    const found = [...container.querySelectorAll("button")].find((entry) =>
      entry.textContent?.includes(text),
    );
    if (!found) throw new Error(`Missing button: ${text}`);
    return found;
  };
  try {
    await show(root, <AgentSkills />);
    await act(async () => button("New skill").click());
    await act(async () => button("Save").click());
    expect(api.create).toHaveBeenCalledOnce();
    expect(api.list).toHaveBeenCalledTimes(2);
    expect(button("greeting").disabled).toBe(true);
    await act(async () => button("greeting").click());
    expect(api.get).not.toHaveBeenCalled();
    await act(async () => refresh.resolve([skill]));
    expect(button("greeting").disabled).toBe(false);
    await act(async () => button("greeting").click());
    expect(container.querySelector("textarea")?.value).toBe("Hello");
  } finally {
    await act(async () => {
      refresh.resolve([skill]);
      root.unmount();
    });
    container.remove();
    vi.unstubAllGlobals();
  }
});

it("submits the chosen shared scope after losing management permission", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  organization.role = "admin";
  api.list.mockResolvedValue([]);
  api.create.mockRejectedValue(new ORPCError("FORBIDDEN"));
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const button = (name: string) =>
    [...container.querySelectorAll("button")].find((entry) => entry.textContent === name)!;
  try {
    await show(root, <AgentSkills />);
    await act(async () => button("New skill").click());
    await act(async () =>
      container.querySelector<HTMLInputElement>("input[type=checkbox]")!.click(),
    );
    organization.role = "member";
    await show(root, <AgentSkills />);
    await act(async () => button("Save").click());
    expect(api.create).toHaveBeenLastCalledWith({
      content: expect.stringContaining("name: my-skill"),
      organization: true,
    });
    expect(container.textContent).toContain("Could not save skill");
  } finally {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  }
});

it("badges built-in skills and leaves plugin skills to their plugin", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const catalog: AgentSkillCatalogEntry[] = [
    {
      id: "builtin:Grill Me",
      name: "Grill Me",
      description: "Interview me relentlessly about a plan or design until we align.",
      source: "builtin",
      readOnly: true,
    },
    {
      id: "plugin:mail",
      name: "Triage mail",
      description: "Sort the inbox",
      source: "plugin",
      readOnly: true,
    },
    {
      id: "user-1",
      name: "greeting",
      description: "Greet politely",
      source: "user",
      readOnly: false,
    },
  ];
  api.list.mockReset();
  api.get.mockReset();
  api.list.mockResolvedValueOnce(catalog);
  api.get.mockImplementation(async ({ skillId }: { skillId: string }) => {
    const entry = catalog.find((skill) => skill.id === skillId);
    if (!entry) throw new Error(`Missing skill: ${skillId}`);
    return { ...entry, content: "Steps", createdAt: "", updatedAt: "" };
  });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const button = (text: string) => {
    const found = [...container.querySelectorAll("button")].find((entry) =>
      entry.textContent?.includes(text),
    );
    if (!found) throw new Error(`Missing button: ${text}`);
    return found;
  };
  try {
    await show(root, <AgentSkills />);
    expect(button("Grill Me").textContent).toContain("Built-in");
    // Plugin skills are listed by their plugin in the Skills dialog, not one by one here.
    expect(container.textContent).not.toContain("Triage mail");
    expect(button("greeting").textContent).not.toContain("Built-in");
    expect(button("greeting").textContent).not.toContain("Plugin");
    await act(async () => button("Grill Me").click());
    expect(container.querySelector("textarea")?.readOnly).toBe(true);
    expect(container.textContent).toContain("Built-in");
    expect(button("Close")).toBeTruthy();
    expect(button("Remove")).toBeTruthy();
    expect(container.textContent).not.toContain("Save");
  } finally {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});

it("deletes a bot memory document after confirmation but never MEMORY.md", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const doc = (id: string, path: string) => ({
    id,
    scope: "bot" as const,
    botId: "bot-fixture",
    path,
    content: `# ${path}`,
    revision: 1,
    updatedAt: "",
  });
  api.list.mockReset();
  api.list.mockResolvedValue([]);
  memoryApi.list.mockResolvedValueOnce([
    doc("memory-index", "MEMORY.md"),
    doc("memory-project", "projects/retired.md"),
  ] as never);
  memoryApi.remove.mockResolvedValue({ ok: true });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const button = (text: string) => {
    const found = [...container.querySelectorAll("button")].find((entry) =>
      entry.textContent?.includes(text),
    );
    if (!found) throw new Error(`Missing button: ${text}`);
    return found;
  };
  try {
    await show(root, <KnowledgeSection botId="bot-fixture" />);
    await act(async () => button("MEMORY.md").click());
    expect(container.textContent).not.toContain("Delete");
    await act(async () => button("projects/retired.md").click());
    await act(async () => button("Delete").click());
    expect(memoryApi.remove).not.toHaveBeenCalled();
    memoryApi.list.mockResolvedValueOnce([doc("memory-index", "MEMORY.md")] as never);
    await act(async () => button("Confirm delete").click());
    await settle();
    expect(memoryApi.remove).toHaveBeenCalledWith({ documentId: "memory-project" });
    expect(memoryApi.list).toHaveBeenCalledTimes(2);
    expect(container.textContent).not.toContain("projects/retired.md");
    expect(container.textContent).toContain("MEMORY.md");
  } finally {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});

it("downloads only each row’s saved markdown with its own filename", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const doc = {
    id: "memory-fixture",
    scope: "bot",
    botId: "bot-fixture",
    path: "MEMORY.md",
    content: "Fixture memory",
    revision: 1,
    updatedAt: "",
  };
  memoryApi.list
    .mockReset()
    .mockResolvedValue([
      doc,
      { ...doc, id: "other-fixture", path: "projects/notes.md", content: "Other document" },
    ] as never);
  api.list.mockResolvedValue([]);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  try {
    await show(root, <KnowledgeSection botId="bot-fixture" />);
    const download = container.querySelector<HTMLButtonElement>('[aria-label="Download"]')!;
    expect(download).not.toBeNull();
    expect(download.parentElement?.textContent).toContain("MEMORY.md");
    memoryApi.list.mockResolvedValueOnce([
      { ...doc, content: "Latest saved memory", revision: 2 },
      { ...doc, id: "other-fixture", path: "projects/notes.md", content: "Other document" },
    ] as never);
    await act(async () => download.click());
    expect(memoryApi.list).toHaveBeenCalledTimes(2);
    expect(downloadArtifactBytes).toHaveBeenLastCalledWith(
      "MEMORY.md",
      "text/markdown",
      new TextEncoder().encode("Latest saved memory"),
    );
    const downloads = container.querySelectorAll<HTMLButtonElement>('[aria-label="Download"]');
    await act(async () => downloads[1]!.click());
    expect(downloadArtifactBytes).toHaveBeenLastCalledWith(
      "notes.md",
      "text/markdown",
      new TextEncoder().encode("Other document"),
    );
    expect(container.querySelector("h3")?.textContent).toBe("Memory");
    expect(container.querySelector("textarea")).toBeNull();
  } finally {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});

it("hides empty bot memory and limits long lists to five documents", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    memoryApi.list.mockReset().mockResolvedValueOnce([]);
    await show(root, <KnowledgeSection key="empty" botId="fixture" />);
    expect(host.querySelector("[data-testid=bot-knowledge-memory] textarea")).toBeNull();
    expect(host.textContent).not.toContain(".md");
    memoryApi.list.mockResolvedValueOnce(
      Array.from({ length: 7 }, (_, i) => ({
        id: `doc-${i}`,
        path: `notes/${i}.md`,
        content: "Fixture",
        revision: 1,
        scope: "bot",
        botId: "fixture",
        updatedAt: "",
      })) as never,
    );
    await show(root, <KnowledgeSection key="busy" botId="fixture" />);
    expect(host.textContent).not.toContain("notes/6.md");
    await act(async () =>
      [...host.querySelectorAll("button")]
        .find((node) => node.textContent === "Show more")!
        .click(),
    );
    expect(host.textContent).toContain("notes/6");
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it.each([" \n", "# Fixture\n\n"])("hides empty memory: %j", async (content) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  memoryApi.list.mockResolvedValueOnce([{ id: "empty", path: "MEMORY.md", content }] as never);
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await show(root, <KnowledgeSection botId="fixture" />);
    expect(host.textContent).not.toContain("MEMORY.md");
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("keeps the last cleared memory document available to reopen in the session", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const doc = { id: "memory", path: "MEMORY.md", content: "Saved memory", revision: 1 };
  memoryApi.list.mockReset().mockResolvedValueOnce([doc] as never);
  memoryApi.update.mockResolvedValueOnce({ ...doc, content: "", revision: 2 });
  const host = document.createElement("div");
  const root = createRoot(host);
  const button = (text: string) =>
    [...host.querySelectorAll("button")].find((node) => node.textContent === text)!;
  try {
    await show(root, <KnowledgeSection botId="fixture" />);
    await act(async () => button("MEMORY.md").click());
    await act(async () => button("Edit").click());
    await act(async () => {
      const field = host.querySelector("textarea")!;
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, "");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    memoryApi.list.mockResolvedValueOnce([{ ...doc, content: "", revision: 2 }] as never);
    await act(async () => button("Save").click());
    await settle();
    expect(memoryApi.update).toHaveBeenCalledWith({
      documentId: "memory",
      content: "",
      expectedRevision: 1,
    });
    expect(host.textContent).toContain("MEMORY.md");
    await act(async () => button("MEMORY.md").click());
    expect(host.querySelector("textarea")?.value).toBe("");
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it.each(["missing", "failed"])(
  "does not export cached memory when the current read is %s",
  async (result) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const doc = { id: "memory", path: "MEMORY.md", content: "Cached memory", revision: 1 };
    memoryApi.list.mockReset().mockResolvedValueOnce([doc] as never);
    vi.mocked(downloadArtifactBytes).mockClear();
    const host = document.createElement("div");
    const root = createRoot(host);
    try {
      await show(root, <KnowledgeSection botId="fixture" />);
      if (result === "missing") memoryApi.list.mockResolvedValueOnce([]);
      else memoryApi.list.mockRejectedValueOnce(new Error("offline"));
      await act(async () =>
        host.querySelector<HTMLButtonElement>('[aria-label="Download"]')!.click(),
      );
      expect(downloadArtifactBytes).not.toHaveBeenCalled();
      expect(host.textContent).toContain("Could not load");
    } finally {
      await act(async () => root.unmount());
      vi.unstubAllGlobals();
    }
  },
);

it("opens skills from the composer's cached list and saves back into it", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const entry = (id: string, name: string): AgentSkillCatalogEntry => ({
    id,
    name,
    description: "",
    source: "user",
    readOnly: false,
  });
  const sharedKey = spaceQueries(null, null).agentSkills.list.queryKey();
  queryClient.setQueryData(sharedKey, [entry("cached", "cached-skill")]);
  const resolveRead = deferred<AgentSkillCatalogEntry[]>();
  api.list
    .mockReset()
    .mockImplementationOnce(() => resolveRead.promise)
    .mockResolvedValueOnce([entry("cached", "cached-skill"), entry("new", "new-skill")]);
  api.create.mockReset().mockResolvedValue(entry("new", "new-skill"));
  const host = document.createElement("div");
  const root = createRoot(host);
  const button = (text: string) =>
    [...host.querySelectorAll("button")].find((node) => node.textContent?.includes(text));
  try {
    await show(root, <AgentSkills />);
    expect(button("cached-skill")).toBeTruthy();
    expect(api.list).toHaveBeenCalledTimes(1);
    await act(async () => button("New skill")!.click());
    await act(async () => button("Save")!.click());
    await settle();
    await act(async () => resolveRead.resolve([entry("cached", "cached-skill")]));
    await settle();
    expect(button("new-skill")).toBeTruthy();
    expect(queryClient.getQueryData(sharedKey)?.map((skill) => skill.id)).toEqual([
      "cached",
      "new",
    ]);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("says how much memory no longer reaches the bot", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    memoryApi.list.mockReset().mockResolvedValue([
      {
        id: "doc-1",
        path: "MEMORY.md",
        content: "Fixture memory",
        revision: 1,
        scope: "bot",
        botId: "fixture",
        updatedAt: "",
      },
    ] as never);
    memoryApi.budget.mockResolvedValue({
      limitBytes: 32768,
      usedBytes: 32768,
      documents: [
        {
          scope: "bot",
          path: "MEMORY.md",
          revision: 1,
          totalBytes: 40960,
          includedBytes: 30720,
          truncated: true,
        },
      ],
      omitted: [
        {
          scope: "bot",
          path: "notes/old.md",
          revision: 1,
          totalBytes: 10240,
          includedBytes: 0,
          truncated: false,
        },
      ],
    } as never);

    await show(root, <KnowledgeSection botId="fixture" />);

    expect(host.textContent).toContain("About 20 KB of memory no longer reaches the bot.");
  } finally {
    memoryApi.budget.mockReset().mockResolvedValue({
      limitBytes: 32768,
      usedBytes: 0,
      documents: [],
      omitted: [],
    });
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

async function openMemory() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const doc = { id: "memory", path: "notes/plan.md", content: "Saved", revision: 1 };
  memoryApi.list.mockReset().mockResolvedValue([doc] as never);
  memoryApi.update.mockReset();
  memoryApi.remove.mockReset();
  memoryApi.budget.mockClear();
  const host = document.createElement("div");
  const root = createRoot(host);
  const button = (text: string) =>
    [...host.querySelectorAll("button")].find((node) => node.textContent === text)!;
  await show(root, <KnowledgeSection botId="fixture" />);
  await act(async () => button("notes/plan.md").click());
  await act(async () => button("Edit").click());
  await act(async () => {
    const field = host.querySelector("textarea")!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
      field,
      "Edited",
    );
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  return {
    doc,
    host,
    button,
    async cleanup() {
      await act(async () => root.unmount());
      vi.unstubAllGlobals();
    },
  };
}

it("saves a memory document once, holds the editor meanwhile, then reads the list and budget again", async () => {
  const memory = await openMemory();
  try {
    const saving = deferred<object>();
    memoryApi.update.mockReturnValue(saving.promise);
    await act(async () => {
      memory.button("Save").click();
      memory.button("Save").click();
    });
    expect(memoryApi.update).toHaveBeenCalledTimes(1);
    expect(memory.host.querySelector("textarea")?.disabled).toBe(true);
    expect(memory.button("Cancel").disabled).toBe(true);
    expect(memory.button("notes/plan.md").disabled).toBe(true);

    const reads = [memoryApi.list.mock.calls.length, memoryApi.budget.mock.calls.length];
    const saved = { ...memory.doc, content: "Edited", revision: 2 };
    memoryApi.list.mockResolvedValue([saved] as never);
    await act(async () => saving.resolve(saved));
    await settle();
    expect(memoryApi.list).toHaveBeenCalledTimes(reads[0]! + 1);
    expect(memoryApi.budget).toHaveBeenCalledTimes(reads[1]! + 1);
    expect(memory.host.querySelector("textarea")).toBeNull();
    expect(memory.button("notes/plan.md").disabled).toBe(false);
  } finally {
    await memory.cleanup();
  }
});

it("says when a memory document was not saved or removed, and offers the editor again", async () => {
  const memory = await openMemory();
  try {
    memoryApi.update.mockRejectedValue(new Error("offline"));
    await act(async () => memory.button("Save").click());
    await settle();
    expect(memory.host.textContent).toContain("Could not save");
    expect(memory.host.querySelector("textarea")?.disabled).toBe(false);
    expect(memory.host.querySelector("textarea")?.value).toBe("Edited");

    memoryApi.remove.mockRejectedValue(new Error("offline"));
    await act(async () => memory.button("Delete").click());
    await act(async () => memory.button("Confirm delete").click());
    await settle();
    expect(memory.host.textContent).toContain("Could not remove");
    expect(memory.host.textContent).not.toContain("Could not save");
    expect(memory.button("Confirm delete").disabled).toBe(false);
    expect(memoryApi.list).toHaveBeenCalledTimes(1);
  } finally {
    await memory.cleanup();
  }
});

function setValue(field: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto =
    field instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(field, value);
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

const note = (id: string, path: string, content: string, revision = 1) => ({
  id,
  scope: "bot" as const,
  botId: "fixture",
  path,
  content,
  revision,
  updatedAt: "",
});

async function mountMemory(docs: object[]) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  memoryApi.list.mockReset().mockResolvedValue(docs as never);
  for (const call of [
    memoryApi.update,
    memoryApi.remove,
    memoryApi.create,
    memoryApi.rename,
    memoryApi.importNotes,
  ])
    call.mockReset();
  memoryApi.history.mockReset().mockResolvedValue([]);
  const host = document.createElement("div");
  // A form only submits while it is part of the document.
  document.body.append(host);
  const root = createRoot(host);
  await show(root, <KnowledgeSection botId="fixture" />);
  return {
    host,
    button: (text: string) =>
      [...host.querySelectorAll("button")].find(
        (node) => node.textContent === text,
      ) as HTMLButtonElement,
    byLabel: (label: string) => host.querySelector(`[aria-label="${label}"]`) as HTMLElement,
    async cleanup() {
      await act(async () => root.unmount());
      host.remove();
      vi.unstubAllGlobals();
    },
  };
}

it("keeps an edit beside the newer text when the note changed elsewhere, and saves it on request", async () => {
  const memory = await openMemory();
  try {
    memoryApi.update.mockRejectedValueOnce(new ORPCError("CONFLICT", { message: "Changed" }));
    memoryApi.list.mockResolvedValue([{ ...memory.doc, content: "Theirs", revision: 2 }] as never);
    await act(async () => memory.button("Save").click());
    await settle();
    expect(memory.host.textContent).toContain("This note changed while you were editing.");
    expect(memory.host.textContent).not.toContain("Could not save");
    expect(memory.host.querySelector("textarea")?.value).toBe("Edited");
    expect(memory.button("Save").disabled).toBe(true);
    memoryApi.update.mockResolvedValue({ ...memory.doc, content: "Edited", revision: 3 });
    await act(async () => memory.button("Save mine").click());
    await settle();
    expect(memoryApi.update).toHaveBeenLastCalledWith({
      documentId: "memory",
      content: "Edited",
      expectedRevision: 2,
    });
  } finally {
    await memory.cleanup();
  }
});

it("takes the newer text instead of the edit when asked", async () => {
  const memory = await openMemory();
  try {
    memoryApi.update.mockRejectedValueOnce(new ORPCError("CONFLICT", { message: "Changed" }));
    memoryApi.list.mockResolvedValue([{ ...memory.doc, content: "Theirs", revision: 2 }] as never);
    await act(async () => memory.button("Save").click());
    await settle();
    await act(async () => memory.button("Use latest").click());
    expect(memory.host.querySelector("textarea")?.value).toBe("Theirs");
    expect(memory.host.textContent).not.toContain("This note changed");
  } finally {
    await memory.cleanup();
  }
});

it("shows a save made elsewhere in an open note that has no edits", async () => {
  const doc = note("memory", "notes/plan.md", "Saved");
  const memory = await mountMemory([doc]);
  try {
    await act(async () => memory.button("notes/plan.md").click());
    await act(async () => memory.button("Edit").click());
    memoryApi.list.mockResolvedValue([{ ...doc, content: "Newer", revision: 2 }] as never);
    await act(async () => {
      await queryClient.invalidateQueries();
    });
    await settle();
    expect(memory.host.querySelector("textarea")?.value).toBe("Newer");
    expect(memory.host.textContent).not.toContain("This note changed");
  } finally {
    await memory.cleanup();
  }
});

it("follows a [[link]] to its note and lists what links back", async () => {
  const memory = await mountMemory([
    note("a", "notes/a.md", "See [[B]]"),
    note("b", "notes/b.md", "Beta body"),
  ]);
  try {
    await act(async () => memory.button("notes/a.md").click());
    const link = memory.host.querySelector<HTMLButtonElement>('[data-testid="markdown"] button')!;
    expect(link.textContent).toBe("B");
    await act(async () => link.click());
    expect(memory.host.textContent).toContain("Beta body");
    expect(memory.host.textContent).toContain("Linked from");
    expect(memory.button("a")).toBeTruthy();
  } finally {
    await memory.cleanup();
  }
});

it("narrows the list to notes that match the search", async () => {
  const memory = await mountMemory([
    note("a", "notes/a.md", "Alpha"),
    note("b", "notes/b.md", "Beta"),
  ]);
  try {
    await act(async () => setValue(memory.byLabel("Search notes") as HTMLInputElement, "beta"));
    expect(memory.host.textContent).toContain("notes/b.md");
    expect(memory.host.textContent).not.toContain("notes/a.md");
  } finally {
    await memory.cleanup();
  }
});

it("shows who saved each version and restores an earlier one into the editor", async () => {
  const memory = await mountMemory([note("memory", "notes/plan.md", "two", 2)]);
  try {
    memoryApi.history.mockResolvedValue([
      {
        revision: 2,
        content: "two",
        createdAt: "2026-01-02T00:00:00.000Z",
        author: { kind: "bot", name: "Scout" },
      },
      {
        revision: 1,
        content: "one",
        createdAt: "2026-01-01T00:00:00.000Z",
        author: { kind: "you" },
      },
    ] as never);
    await act(async () => memory.button("notes/plan.md").click());
    await act(async () => memory.button("History").click());
    await settle();
    expect(memory.host.textContent).toContain("Scout");
    expect(memory.host.textContent).toContain("You");
    const first = [...memory.host.querySelectorAll("button")].find((node) =>
      node.textContent?.includes("Scout"),
    )!;
    await act(async () => first.click());
    expect(memory.host.querySelector("pre")?.textContent).toContain("+ two");
    const older = [...memory.host.querySelectorAll("button")].find((node) =>
      node.textContent?.includes("You"),
    )!;
    await act(async () => older.click());
    await act(async () => memory.button("Restore this version").click());
    expect(memory.host.querySelector("textarea")?.value).toBe("one");
    expect(memoryApi.update).not.toHaveBeenCalled();
  } finally {
    await memory.cleanup();
  }
});

it("creates a note from a name and opens it for writing", async () => {
  const existing = note("memory", "notes/plan.md", "Saved");
  const memory = await mountMemory([existing]);
  try {
    const created = note("fresh", "People/Ana.md", "");
    memoryApi.create.mockResolvedValue(created as never);
    memoryApi.list.mockResolvedValue([existing, created] as never);
    await act(async () => memory.byLabel("New note").click());
    await act(async () => setValue(memory.byLabel("Note name") as HTMLInputElement, "People/Ana"));
    await act(async () => memory.button("Create").click());
    await settle();
    expect(memoryApi.create).toHaveBeenCalledWith({
      scope: "bot",
      botId: "fixture",
      path: "People/Ana.md",
      content: "",
    });
    expect(memory.byLabel("People/Ana.md")?.tagName).toBe("TEXTAREA");
  } finally {
    await memory.cleanup();
  }
});

it("renames a note, keeping the .md ending", async () => {
  const existing = note("memory", "notes/plan.md", "Saved");
  const memory = await mountMemory([existing]);
  try {
    const renamed = { ...existing, path: "notes/renamed.md" };
    memoryApi.rename.mockResolvedValue(renamed as never);
    memoryApi.list.mockResolvedValue([renamed] as never);
    await act(async () => memory.button("notes/plan.md").click());
    await act(async () => memory.button("Rename").click());
    expect((memory.byLabel("Note name") as HTMLInputElement).value).toBe("notes/plan");
    await act(async () =>
      setValue(memory.byLabel("Note name") as HTMLInputElement, "notes/renamed"),
    );
    await act(async () =>
      memory.host.querySelector<HTMLButtonElement>('button[type="submit"]')!.click(),
    );
    await settle();
    expect(memoryApi.rename).toHaveBeenCalledWith({
      documentId: "memory",
      path: "notes/renamed.md",
    });
  } finally {
    await memory.cleanup();
  }
});

it("imports picked markdown files and says what it did", async () => {
  const memory = await mountMemory([note("memory", "notes/plan.md", "Saved")]);
  try {
    memoryApi.importNotes.mockResolvedValue({
      created: 1,
      skipped: [{ path: "x.md", reason: "exists" }],
    } as never);
    const input = memory.host.querySelector<HTMLInputElement>(
      '[data-testid="memory-import-files"]',
    )!;
    Object.defineProperty(input, "files", {
      value: [new File(["Hello"], "a.md"), new File(["x"], "pic.png")],
    });
    await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
    await settle();
    expect(memoryApi.importNotes).toHaveBeenCalledWith({
      scope: "bot",
      botId: "fixture",
      notes: [{ path: "a.md", content: "Hello" }],
    });
    expect(memory.host.textContent).toContain("Notes imported: 1");
    expect(memory.host.textContent).toContain("Already there: 1");
    expect(memory.host.textContent).toContain("Left out: 1");
  } finally {
    await memory.cleanup();
  }
});

it("draws the notes as a graph and opens one from it", async () => {
  const memory = await mountMemory([
    note("a", "notes/a.md", "See [[B]]"),
    note("b", "notes/b.md", "Beta body"),
  ]);
  try {
    await act(async () => memory.byLabel("Graph").click());
    // The graph is loaded on demand, so its chunk arrives a moment after the click.
    await vi.waitFor(() =>
      expect(memory.host.querySelector('[data-testid="memory-graph"]')).not.toBeNull(),
    );
    const nodes = memory.host.querySelectorAll('[data-testid="memory-graph"] [role="button"]');
    expect(nodes).toHaveLength(2);
    await act(async () =>
      (memory.byLabel("b") as unknown as SVGElement).dispatchEvent(
        new MouseEvent("click", { bubbles: true }),
      ),
    );
    expect(memory.host.textContent).toContain("Beta body");
  } finally {
    await memory.cleanup();
  }
});

it("opens a bot note that sits past the first five rows", async () => {
  const docs = Array.from({ length: 7 }, (_, i) => note(`d${i}`, `notes/${i}.md`, `Body ${i}`));
  const memory = await mountMemory(docs);
  try {
    expect(memory.host.textContent).not.toContain("notes/6.md");
    await act(async () => memory.byLabel("Graph").click());
    await vi.waitFor(() =>
      expect(memory.host.querySelector('[data-testid="memory-graph"]')).not.toBeNull(),
    );
    await act(async () =>
      (memory.byLabel("6") as unknown as SVGElement).dispatchEvent(
        new MouseEvent("click", { bubbles: true }),
      ),
    );
    expect(memory.host.textContent).toContain("Body 6");
  } finally {
    await memory.cleanup();
  }
});

it("keeps unsaved typing when another note is opened and brings it back", async () => {
  const memory = await mountMemory([
    note("a", "notes/a.md", "Alpha"),
    note("b", "notes/b.md", "Beta"),
  ]);
  try {
    await act(async () => memory.button("notes/a.md").click());
    await act(async () => memory.button("Edit").click());
    await act(async () => setValue(memory.byLabel("notes/a.md") as HTMLTextAreaElement, "Alpha!!"));
    await act(async () => memory.button("notes/b.md").click());
    expect(memory.host.textContent).toContain("Beta");
    await act(async () => memory.button("notes/a.md").click());
    expect((memory.byLabel("notes/a.md") as HTMLTextAreaElement).value).toBe("Alpha!!");
  } finally {
    await memory.cleanup();
  }
});

it("says why a note name was refused and clears that on cancel", async () => {
  const memory = await mountMemory([note("a", "notes/a.md", "Alpha")]);
  try {
    memoryApi.create.mockRejectedValue(
      new ORPCError("MEMORY_NOTE_EXISTS", { message: "notes/a.md already exists." }),
    );
    await act(async () => memory.byLabel("New note").click());
    await act(async () => setValue(memory.byLabel("Note name") as HTMLInputElement, "notes/a"));
    await act(async () => memory.button("Create").click());
    await settle();
    expect(memory.host.textContent).toContain("A note with that name already exists");
    await act(async () => memory.button("Cancel").click());
    expect(memory.host.textContent).not.toContain("A note with that name already exists");
  } finally {
    await memory.cleanup();
  }
});

it("counts a folder file that is too large as left out instead of importing it empty", async () => {
  const memory = await mountMemory([note("memory", "notes/plan.md", "Saved")]);
  try {
    memoryApi.importNotes.mockResolvedValue({ created: 1, skipped: [] } as never);
    const input = memory.host.querySelector<HTMLInputElement>(
      '[data-testid="memory-import-folder"]',
    )!;
    const huge = new File(["x"], "huge.md");
    Object.defineProperty(huge, "size", { value: 300 * 1024 });
    Object.defineProperty(input, "files", { value: [new File(["Hello"], "a.md"), huge] });
    await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
    await settle();
    expect(memoryApi.importNotes).toHaveBeenCalledWith({
      scope: "bot",
      botId: "fixture",
      notes: [{ path: "a.md", content: "Hello" }],
    });
    expect(memory.host.textContent).toContain("Left out: 1");
  } finally {
    await memory.cleanup();
  }
});

it("lists every owner's notes as folders under that owner's name, without a way to add one", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  botsApi.list.mockResolvedValue([{ id: "bot-1", name: "Scout", archivedAt: null }] as never);
  memoryApi.list.mockReset().mockImplementation((async (input: { scope?: string }) => {
    const shared = note("s", "Plan.md", "Shared plan");
    const mine = { ...note("b", "People/Ana.md", "About Ana"), scope: "bot", botId: "bot-1" };
    return input.scope === "user" ? [shared] : [shared, mine];
  }) as never);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await show(root, <SpaceMemorySection />);
    expect(host.textContent).toContain("Plan.md");
    const picker = host.querySelector<HTMLSelectElement>('[aria-label="Whose notes"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(
        picker,
        "all",
      );
      picker.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await settle();
    expect(host.textContent).toContain("Scout");
    expect(host.textContent).toContain("People");
    expect(host.textContent).toContain("Ana.md");
    expect(host.querySelector('[aria-label="New note"]')).toBeNull();
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it("says a note over the size limit is too long when saving it fails", async () => {
  const memory = await mountMemory([note("a", "notes/a.md", "Alpha")]);
  try {
    memoryApi.update.mockRejectedValue(new Error("Invalid input"));
    await act(async () => memory.button("notes/a.md").click());
    await act(async () => memory.button("Edit").click());
    await act(async () =>
      setValue(memory.byLabel("notes/a.md") as HTMLTextAreaElement, "x".repeat(300 * 1024)),
    );
    await act(async () => memory.button("Save").click());
    await settle();
    expect(memory.host.textContent).toContain("This note is over 256 KB");
  } finally {
    await memory.cleanup();
  }
});

it("keeps the shared-notes explanation to the shared notes", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  botsApi.list.mockResolvedValue([
    { id: "b2", name: "Zed", archivedAt: null },
    { id: "b1", name: "Ann", archivedAt: null },
  ] as never);
  memoryApi.list.mockReset().mockResolvedValue([] as never);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await show(root, <SpaceMemorySection />);
    expect(host.textContent).toContain("Every bot in this space reads these notes");
    const picker = host.querySelector<HTMLSelectElement>('[aria-label="Whose notes"]')!;
    expect([...picker.options].map((option) => option.textContent)).toEqual([
      "Shared notes",
      "Ann",
      "Zed",
      "Everything",
    ]);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(
        picker,
        "b1",
      );
      picker.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await settle();
    expect(host.textContent).not.toContain("Every bot in this space reads these notes");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
