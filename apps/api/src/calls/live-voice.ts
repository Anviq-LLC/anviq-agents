import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import type { LiveVoiceSession } from "@anviq/adapter-kit";
import { NoVoiceConfigured, voiceCatalogEntry } from "@anviq/adapters";
import type { Actor } from "@anviq/contracts";
import { LIVE_VOICE_PATH } from "@anviq/contracts";
import { ClientError, callClientNonce, sliceWellFormed } from "@anviq/core";
import {
  appendEventInTransaction,
  createThreadMessageInTransaction,
  IsolationError,
  runAsTenant,
} from "@anviq/db";
import { bestEffort, getLogger } from "@anviq/logging";
import type { WebSocket } from "ws";
import { WebSocketServer } from "ws";
import { z } from "zod";
import { resolveThreadTarget } from "../threads/thread-target.js";
import { liveCallInstructions } from "./live-voice.prompt.js";
import type { VoiceDeps } from "./voice.js";
import { resolveVoiceTarget, voiceProviderFor } from "./voice.js";

const LiveClientMessage = z.discriminatedUnion("type", [
  z.object({ type: z.literal("stop") }),
  z.object({ type: z.literal("speak"), text: z.string().max(240) }),
]);

const END_CALL_TOOL = {
  name: "end_call",
  description: "End the call after you have said goodbye.",
  parameters: {
    type: "object",
    properties: {
      title: { type: "string", description: "A few words naming what the call was about." },
    },
    required: ["title"],
  },
};

const TRANSCRIPT_MAX = 4_000;

export interface LiveVoiceGatewayDeps extends VoiceDeps {
  events: { notify(threadId: string, seq: number): Promise<void> };
  phoneCallsEnabled: boolean;
  authenticate(request: Request): Promise<Actor | null>;
}

/** Reads the call target from the upgrade URL. A bad id is refused rather than guessed. */
export function readLiveVoiceQuery(
  rawUrl: string | undefined,
): { botId: string; callId: string; spaceId: string | null } | null {
  const url = new URL(rawUrl ?? "/", "http://localhost");
  if (url.pathname !== LIVE_VOICE_PATH) return null;
  const botId = cleanId(url.searchParams.get("botId"));
  const callId = cleanId(url.searchParams.get("callId"));
  if (!botId || !callId) return null;
  return { botId, callId, spaceId: cleanId(url.searchParams.get("spaceId"), 80) };
}

export function createLiveVoiceGateway(deps: LiveVoiceGatewayDeps) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });

  const handleUpgrade = (request: IncomingMessage, socket: Duplex, head: Buffer): boolean => {
    if (new URL(request.url ?? "/", "http://localhost").pathname !== LIVE_VOICE_PATH) return false;
    const onError = (error: Error) =>
      getLogger().warn("live voice upgrade socket error", { error });
    socket.on("error", onError);
    void accept(deps, wss, request, socket, head).finally(() => socket.off("error", onError));
    return true;
  };

  return {
    handleUpgrade,
    close: () =>
      new Promise<void>((resolve) => {
        for (const client of wss.clients) client.close();
        wss.close(() => resolve());
      }),
  };
}

async function accept(
  deps: LiveVoiceGatewayDeps,
  wss: WebSocketServer,
  request: IncomingMessage,
  socket: Duplex,
  head: Buffer,
) {
  try {
    if (!deps.phoneCallsEnabled) return reject(socket, 404, "Not Found");
    const target = readLiveVoiceQuery(request.url);
    if (!target) return reject(socket, 400, "Bad Request");
    const actor = await deps.authenticate(upgradeRequest(request, target.spaceId));
    if (!actor) return reject(socket, 401, "Unauthorized");
    const opened = await runAsTenant(actor, () => openSession(deps, actor, target));
    wss.handleUpgrade(request, socket, head, (ws) => attach(deps, ws, opened, actor, target));
  } catch (error) {
    if (error instanceof NoVoiceConfigured) return reject(socket, 409, "Conflict");
    if (error instanceof IsolationError) return reject(socket, 404, "Not Found");
    if (error instanceof ClientError) {
      const conflict = error.kind === "CONFLICT";
      return reject(socket, conflict ? 409 : 400, conflict ? "Conflict" : "Bad Request");
    }
    getLogger().error("live voice upgrade failed", error);
    reject(socket, 500, "Internal Server Error");
  }
}

async function openSession(deps: LiveVoiceGatewayDeps, actor: Actor, target: { botId: string }) {
  const thread = await resolveThreadTarget(deps.prisma, actor, { botId: target.botId });
  if (thread.kind !== "bot") throw new IsolationError();
  const loaded = await resolveVoiceTarget(deps, actor, { botId: target.botId });
  const entry = voiceCatalogEntry(loaded.cred.provider);
  const provider = await voiceProviderFor(deps, loaded.cred.provider);
  if (!entry?.live || !provider.openLive) {
    throw new ClientError("CONFLICT", "This voice cannot hold a live call.");
  }
  return {
    threadId: thread.threadId,
    botId: thread.botId,
    instructions: liveCallInstructions(thread.bot.instructions),
    open: provider.openLive.bind(provider),
    apiKey: loaded.apiKey,
    voiceId: loaded.voiceId,
  };
}

function attach(
  deps: LiveVoiceGatewayDeps,
  ws: WebSocket,
  opened: Awaited<ReturnType<typeof openSession>>,
  actor: Actor,
  target: { botId: string; callId: string; threadId?: string },
) {
  const abort = new AbortController();
  let session: LiveVoiceSession | null = null;
  let closed = false;
  const sendJson = (message: Record<string, unknown>) => {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(message));
  };
  const finish = () => {
    if (closed) return;
    closed = true;
    abort.abort();
    session?.close();
    if (ws.readyState === ws.OPEN) ws.close();
  };
  try {
    session = opened.open({
      apiKey: opened.apiKey,
      voiceId: opened.voiceId,
      instructions: opened.instructions,
      tools: [END_CALL_TOOL],
      signal: abort.signal,
      handlers: {
        ready: () => sendJson({ type: "ready", sampleRate: session?.sampleRate ?? 24_000 }),
        audio: (pcm) => {
          if (ws.readyState === ws.OPEN) ws.send(pcm);
        },
        transcript: (role, text, final) => {
          sendJson({ type: "transcript", role, text, final });
          if (!final) return;
          void bestEffort(
            "live call transcript",
            writeUtterance(deps, actor, {
              threadId: opened.threadId,
              botId: opened.botId,
              callId: target.callId,
              role,
              text,
            }),
          );
        },
        interrupt: () => sendJson({ type: "interrupt" }),
        functionCall: async (call) => {
          if (call.name === END_CALL_TOOL.name) {
            sendJson({ type: "end" });
            return { output: "ok", continue: false };
          }
          return { output: JSON.stringify({ error: "Unknown tool." }), continue: true };
        },
        error: (error) => {
          sendJson({ type: "error", message: error.message });
          finish();
        },
        close: () => finish(),
      },
    });
  } catch (error) {
    getLogger().error("live voice session failed", error);
    sendJson({ type: "error", message: "The call dropped." });
    ws.close();
    return;
  }
  ws.on("message", (data, isBinary) => {
    if (isBinary) {
      const pcm = toBytes(data);
      if (pcm) session?.sendAudio(pcm);
      return;
    }
    const parsed = LiveClientMessage.safeParse(parseJson(data));
    if (!parsed.success) return;
    if (parsed.data.type === "stop") finish();
    else session?.speak(parsed.data.text);
  });
  ws.on("close", finish);
  ws.on("error", finish);
}

async function writeUtterance(
  deps: LiveVoiceGatewayDeps,
  actor: Actor,
  input: {
    threadId: string;
    botId: string;
    callId: string;
    role: "user" | "assistant";
    text: string;
  },
) {
  const text = sliceWellFormed(input.text.trim(), TRANSCRIPT_MAX);
  if (!text) return;
  const blocks = [{ kind: "text" as const, text }];
  const role = input.role === "user" ? "user" : "bot";
  const seq = await runAsTenant(actor, () =>
    deps.prisma.$transaction(async (tx) => {
      const message = await createThreadMessageInTransaction(tx, {
        threadId: input.threadId,
        role,
        blocks,
        botId: role === "bot" ? input.botId : undefined,
        authorUserId: role === "user" ? actor.userId : undefined,
        clientNonce: callClientNonce(input.callId),
      });
      const event = await appendEventInTransaction(tx, {
        spaceId: actor.spaceId,
        threadId: input.threadId,
        botId: input.botId,
        type: "thread.message.created",
        payload: { messageId: message.id, role, blocks, callId: input.callId },
      });
      return event.seq;
    }),
  );
  await deps.events.notify(input.threadId, seq);
}

function cleanId(value: string | null, max = 80): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > max || trimmed.includes(":") || /\s/.test(trimmed)) return null;
  return trimmed;
}

function upgradeRequest(request: IncomingMessage, spaceId: string | null): Request {
  const headers = new Headers();
  for (const [key, value] of Object.entries(request.headers)) {
    if (value === undefined) continue;
    headers.set(key, Array.isArray(value) ? value.join(", ") : value);
  }
  if (spaceId) headers.set("x-anviq-space-id", spaceId);
  const host = request.headers.host ?? "localhost";
  return new Request(`http://${host}${request.url ?? "/"}`, { headers });
}

function reject(socket: Duplex, status: number, text: string) {
  if (socket.writableEnded || socket.destroyed) return;
  socket.end(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}

function parseJson(data: unknown): unknown {
  const text =
    typeof data === "string"
      ? data
      : data instanceof Uint8Array
        ? new TextDecoder().decode(data)
        : "";
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function toBytes(data: unknown): Uint8Array | null {
  if (data instanceof Uint8Array && data.byteLength > 0) return data;
  return null;
}
