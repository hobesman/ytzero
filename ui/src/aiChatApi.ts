import { ApiError, http } from "./apiHttp";
import { apiFetch } from "./apiTransport";

export interface AiChatStatus {
  baseUrl: string;
  model: string;
  configured: boolean;
  /** Use a model LM Studio already has loaded; `model` only when none is. */
  preferLoaded?: boolean;
  /** "ok", or the error code that would refuse this profile's chat (config GET only). */
  access?: string;
  /** A child profile that may chat only in modes open to child profiles. */
  childModesOnly?: boolean;
  /** Administrators get every mode with its instructions; others get names only. */
  modes?: AiChatMode[];
}
export interface AiChatMode {
  id: string;
  name: string;
  instructions?: string;
  allowChildProfiles?: boolean;
}
export interface AiChatMessage {
  role: "user" | "assistant";
  content: string;
  /** Photos sent with a user message, as image data URLs. */
  images?: string[];
}

export class AiChatStreamError extends Error {
  constructor(message: string, readonly code: string, readonly baseUrl?: string) {
    super(message);
    this.name = "AiChatStreamError";
  }
}

export const aiChatApi = {
  config: () => http<AiChatStatus>("/plugins/aichat/config"),
  updateConfig: (body: { baseUrl?: string; model?: string; modes?: Array<Omit<AiChatMode, "id"> & { id?: string }> }) =>
    http<AiChatStatus>("/plugins/aichat/config", { method: "PUT", body: JSON.stringify(body) }),
  models: (baseUrl: string) =>
    http<{ models: string[] }>("/plugins/aichat/models", { method: "POST", body: JSON.stringify({ baseUrl }) }),
};

/** Splits a server-sent-event body into `{ event, data }` records. */
export function parseServerSentEvents(buffer: string): { events: Array<{ event: string; data: string }>; rest: string } {
  const events: Array<{ event: string; data: string }> = [];
  const blocks = buffer.replace(/\r\n/g, "\n").split("\n\n");
  const rest = blocks.pop() ?? "";
  for (const block of blocks) {
    let event = "message";
    const data: string[] = [];
    for (const line of block.split("\n")) {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
    }
    if (data.length) events.push({ event, data: data.join("\n") });
  }
  return { events, rest };
}

/**
 * Sends the conversation and calls `onText` with each piece of the reply.
 * Resolves when the reply is complete; rejects with AiChatStreamError or
 * ApiError. Aborting `signal` stops the reply on the server too.
 */
export async function streamAiChat(messages: AiChatMessage[], onText: (text: string) => void, signal: AbortSignal, onModel?: (model: string) => void, modeId?: string): Promise<void> {
  const response = await apiFetch("/api/plugins/aichat/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
    body: JSON.stringify({ messages, modeId }),
    signal,
  });
  if (!response.ok || !response.body) {
    const body = await response.json().catch(() => ({})) as { error?: string; code?: string };
    throw new ApiError(body.error ?? `HTTP ${response.status}`, response.status, body.code);
  }
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    const parsed = parseServerSentEvents(buffer + value);
    buffer = parsed.rest;
    for (const { event, data } of parsed.events) {
      const payload = JSON.parse(data) as { text?: string; model?: string; code?: string; error?: string; baseUrl?: string };
      if (event === "delta" && payload.text) onText(payload.text);
      else if (event === "model" && payload.model) onModel?.(payload.model);
      else if (event === "error") throw new AiChatStreamError(payload.error ?? "", payload.code ?? "aichat_upstream_error", payload.baseUrl);
      else if (event === "done") return;
    }
  }
  // The stream closed without a final event: the connection broke off.
  throw new AiChatStreamError("The connection closed before the reply finished", "aichat_upstream_error");
}
