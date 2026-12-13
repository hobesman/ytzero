import type { Context, Hono } from "hono";
import { streamSSE } from "hono/streaming";
import {
  AiChatError,
  aiChatStatus,
  assertAiChatAccess,
  chatMode,
  listAiChatModels,
  normalizeAiChatMessages,
  resolveAiChatModel,
  saveAiChatConfig,
  streamAiChatReply,
} from "../aiChat";
import { AiChatModeError, aiChatModes, saveAiChatModes, visibleAiChatModes } from "../aiChatModes";
import {
  aiChatConversationId,
  aiChatSavedFor,
  deleteSavedAiChat,
  listSavedAiChats,
  saveAiChatConversation,
  savedAiChat,
  savedAiChatProfiles,
} from "../aiChatHistory";
import { log } from "../logger";

// Well under the server's 120 s idle timeout and common proxy read timeouts (60 s).
const AI_CHAT_KEEPALIVE_MS = 15_000;

type ApiEnvironment = { Variables: { userId: number; sessionAdmin?: boolean; profileAdmin?: boolean } };
type Api = Hono<ApiEnvironment>;
type ApiContext = Context<ApiEnvironment>;

function failure(c: ApiContext, error: unknown) {
  if (error instanceof AiChatError) return c.json({ error: error.message, code: error.code }, error.status as 400);
  if (error instanceof AiChatModeError) return c.json({ error: error.message, code: "aichat_invalid_mode" }, 400);
  return c.json({ error: error instanceof Error ? error.message : String(error), code: "aichat_upstream_error" }, 500);
}

export function registerAiChatRoutes(api: Api, access: {
  isAdmin: (context: ApiContext) => boolean;
  currentUserId: (context: ApiContext) => number;
}): void {
  const { isAdmin, currentUserId } = access;

  // `access` tells the chat page up front whether this profile can chat, and if not, why.
  // Administrators get the modes with their instructions, everyone else names only.
  api.get("/plugins/aichat/config", async (c) => {
    let access = "ok";
    let childModesOnly = false;
    try { childModesOnly = (await assertAiChatAccess(currentUserId(c))).childModesOnly; } catch (error) { access = error instanceof AiChatError ? error.code : "aichat_upstream_error"; }
    const modes = isAdmin(c) ? aiChatModes() : visibleAiChatModes(aiChatModes(), childModesOnly);
    // `saved`: whether this profile's chats are saved, so the page can say so.
    return c.json({ ...aiChatStatus(), access, childModesOnly, modes, saved: await aiChatSavedFor(currentUserId(c)) });
  });

  api.put("/plugins/aichat/config", async (c) => {
    if (!isAdmin(c)) return c.json({ error: "admin only" }, 403);
    try {
      const body = await c.req.json().catch(() => ({})) as { baseUrl?: unknown; model?: unknown; modes?: unknown };
      const modes = body.modes === undefined ? aiChatModes() : await saveAiChatModes(body.modes);
      return c.json({ ...await saveAiChatConfig({ baseUrl: body.baseUrl, model: body.model }), modes });
    } catch (error) {
      return failure(c, error);
    }
  });

  // Lists models for an address before it is saved, so the admin can pick one.
  api.post("/plugins/aichat/models", async (c) => {
    if (!isAdmin(c)) return c.json({ error: "admin only" }, 403);
    try {
      const body = await c.req.json().catch(() => ({})) as { baseUrl?: unknown };
      return c.json({ models: await listAiChatModels(body.baseUrl) });
    } catch (error) {
      return failure(c, error);
    }
  });

  api.post("/plugins/aichat/chat", async (c) => {
    const userId = currentUserId(c);
    let status;
    let messages;
    let mode;
    let conversationId: string | null = null;
    try {
      const access = await assertAiChatAccess(userId);
      status = access.status;
      const body = await c.req.json().catch(() => ({})) as { messages?: unknown; modeId?: unknown; conversationId?: unknown };
      mode = chatMode(access, body.modeId);
      messages = normalizeAiChatMessages(body.messages);
      if (await aiChatSavedFor(userId)) conversationId = await aiChatConversationId(userId, body.conversationId);
    } catch (error) {
      return failure(c, error);
    }
    const upstream = new AbortController();
    c.req.raw.signal.addEventListener("abort", () => upstream.abort(), { once: true });
    c.header("X-Accel-Buffering", "no");
    c.header("Cache-Control", "no-cache, no-store, no-transform");
    return streamSSE(c, async (stream) => {
      stream.onAbort(() => upstream.abort());
      // One write at a time, so a keep-alive never lands inside another event.
      let writes = Promise.resolve();
      const send = (event: string, value: unknown) => {
        writes = writes.then(() => stream.writeSSE({ event, data: JSON.stringify(value) })).catch(() => upstream.abort());
        return writes;
      };
      // A model that is still loading can stay silent for minutes. The server's
      // idle timeout and reverse proxies close silent connections, so ping.
      const keepAlive = setInterval(() => void send("ping", {}), AI_CHAT_KEEPALIVE_MS);
      let model = "";
      let reply = "";
      let finished = false;
      try {
        // Say which model answers: with "use the loaded model" it can differ per reply.
        const needsVision = messages.some((message) => message.images?.length);
        model = await resolveAiChatModel(status, upstream.signal, needsVision);
        await send("model", { model });
        if (conversationId) await send("conversation", { id: conversationId });
        for await (const text of streamAiChatReply({ ...status, model }, messages, upstream.signal, mode?.instructions)) {
          reply += text;
          await send("delta", { text });
        }
        finished = true;
        if (!upstream.signal.aborted) await send("done", {});
      } catch (error) {
        const code = error instanceof AiChatError ? error.code : "aichat_upstream_error";
        const message = error instanceof Error ? error.message : String(error);
        await send("error", { code, error: message, baseUrl: status.baseUrl });
      } finally {
        clearInterval(keepAlive);
      }
      // Saved once a reply arrived, or the chat was stopped while one was awaited.
      // A request that failed before any reply leaves the saved record as it was.
      if (conversationId && model && (finished || reply || upstream.signal.aborted)) {
        await saveAiChatConversation({ id: conversationId, userId, mode, messages, reply, model })
          .catch((error) => log.warn("aichat.save_failed", { conversationId, error: error instanceof Error ? error.message : String(error) }));
      }
    });
  });

  // Saved chats are for the administrator only.
  api.get("/plugins/aichat/conversations", async (c) => {
    if (!isAdmin(c)) return c.json({ error: "admin only" }, 403);
    const userId = Number(c.req.query("userId"));
    const before = c.req.query("before");
    const [page, profiles] = await Promise.all([
      listSavedAiChats({ userId: Number.isInteger(userId) && userId > 0 ? userId : undefined, before: before || undefined }),
      savedAiChatProfiles(),
    ]);
    return c.json({ ...page, profiles });
  });

  api.get("/plugins/aichat/conversations/:id", async (c) => {
    if (!isAdmin(c)) return c.json({ error: "admin only" }, 403);
    const chat = await savedAiChat(c.req.param("id"));
    return chat ? c.json(chat) : c.json({ error: "not found" }, 404);
  });

  api.delete("/plugins/aichat/conversations/:id", async (c) => {
    if (!isAdmin(c)) return c.json({ error: "admin only" }, 403);
    return await deleteSavedAiChat(c.req.param("id")) ? c.json({ ok: true }) : c.json({ error: "not found" }, 404);
  });
}
