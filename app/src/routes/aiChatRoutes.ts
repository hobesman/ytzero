import type { Context, Hono } from "hono";
import { streamSSE } from "hono/streaming";
import {
  AiChatError,
  aiChatStatus,
  assertAiChatAccess,
  listAiChatModels,
  normalizeAiChatMessages,
  saveAiChatConfig,
  streamAiChatReply,
} from "../aiChat";

type ApiEnvironment = { Variables: { userId: number; sessionAdmin?: boolean; profileAdmin?: boolean } };
type Api = Hono<ApiEnvironment>;
type ApiContext = Context<ApiEnvironment>;

function failure(c: ApiContext, error: unknown) {
  if (error instanceof AiChatError) return c.json({ error: error.message, code: error.code }, error.status as 400);
  return c.json({ error: error instanceof Error ? error.message : String(error), code: "aichat_upstream_error" }, 500);
}

export function registerAiChatRoutes(api: Api, access: {
  isAdmin: (context: ApiContext) => boolean;
  currentUserId: (context: ApiContext) => number;
}): void {
  const { isAdmin, currentUserId } = access;

  // `access` tells the chat page up front whether this profile can chat, and if not, why.
  api.get("/plugins/aichat/config", async (c) => {
    let access = "ok";
    try { await assertAiChatAccess(currentUserId(c)); } catch (error) { access = error instanceof AiChatError ? error.code : "aichat_upstream_error"; }
    return c.json({ ...aiChatStatus(), access });
  });

  api.put("/plugins/aichat/config", async (c) => {
    if (!isAdmin(c)) return c.json({ error: "admin only" }, 403);
    try {
      const body = await c.req.json().catch(() => ({})) as { baseUrl?: unknown; model?: unknown };
      return c.json(await saveAiChatConfig({ baseUrl: body.baseUrl, model: body.model }));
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
    let status;
    let messages;
    try {
      status = await assertAiChatAccess(currentUserId(c));
      messages = normalizeAiChatMessages((await c.req.json().catch(() => ({})) as { messages?: unknown }).messages);
    } catch (error) {
      return failure(c, error);
    }
    const upstream = new AbortController();
    c.req.raw.signal.addEventListener("abort", () => upstream.abort(), { once: true });
    c.header("X-Accel-Buffering", "no");
    c.header("Cache-Control", "no-cache, no-store, no-transform");
    return streamSSE(c, async (stream) => {
      stream.onAbort(() => upstream.abort());
      try {
        for await (const text of streamAiChatReply(status, messages, upstream.signal)) {
          await stream.writeSSE({ event: "delta", data: JSON.stringify({ text }) });
        }
        if (!upstream.signal.aborted) await stream.writeSSE({ event: "done", data: "{}" });
      } catch (error) {
        const code = error instanceof AiChatError ? error.code : "aichat_upstream_error";
        const message = error instanceof Error ? error.message : String(error);
        await stream.writeSSE({ event: "error", data: JSON.stringify({ code, error: message, baseUrl: status.baseUrl }) }).catch(() => {});
      }
    });
  });
}
