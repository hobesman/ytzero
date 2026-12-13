import { getSetting, setSetting } from "./db";
import { isChildUser } from "./childTime";
import { pluginEnabled } from "./plugins";
import { aiChatModes, type AiChatMode } from "./aiChatModes";

// AI chat relays a conversation to an OpenAI-compatible server such as
// LM Studio. The browser never talks to that server: the address is a LAN
// location of this installation, so it and the chosen model are machine-bound
// configuration and stay out of portable backups. Saved conversations live in aiChatHistory.ts.

const BASE_URL_KEY = "plugin_aichat_base_url";
const MODEL_KEY = "plugin_aichat_model";
export const AI_CHAT_MAX_MESSAGES = 60;
export const AI_CHAT_MAX_CHARACTERS = 100_000;
// Photos arrive as data URLs the browser has already shrunk (about 1600 px).
export const AI_CHAT_MAX_IMAGES_PER_MESSAGE = 4;
export const AI_CHAT_MAX_IMAGES = 8;
const MAX_IMAGE_CHARACTERS = 4_000_000;
const IMAGE_DATA_URL = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/;
// A model that is not loaded yet can take a while to start answering.
const FIRST_RESPONSE_TIMEOUT_MS = 180_000;
const MODELS_TIMEOUT_MS = 8_000;
const LOADED_MODELS_TIMEOUT_MS = 3_000;

export type AiChatErrorCode =
  | "aichat_disabled"
  | "aichat_child_blocked"
  | "aichat_not_configured"
  | "aichat_invalid_config"
  | "aichat_invalid_messages"
  | "aichat_invalid_mode"
  | "aichat_no_vision_model"
  | "aichat_unreachable"
  | "aichat_timeout"
  | "aichat_upstream_error";

export class AiChatError extends Error {
  constructor(readonly code: AiChatErrorCode, message: string, readonly status = 400) {
    super(message);
    this.name = "AiChatError";
  }
}

export interface AiChatMessage {
  role: "user" | "assistant";
  content: string;
  /** Photos sent with a user message, as image data URLs. */
  images?: string[];
}
export interface AiChatStatus {
  baseUrl: string;
  model: string;
  configured: boolean;
  /** Use a model LM Studio already has loaded; `model` only when none is. */
  preferLoaded: boolean;
}

export function normalizeAiChatBaseUrl(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) return "";
  let parsed: URL;
  try { parsed = new URL(value.trim()); } catch { throw new AiChatError("aichat_invalid_config", "The server address is not a valid URL"); }
  if ((parsed.protocol !== "http:" && parsed.protocol !== "https:") || parsed.username || parsed.password || parsed.hash) {
    throw new AiChatError("aichat_invalid_config", "The server address must be an http(s) URL without credentials");
  }
  // People often paste the API root shown by LM Studio; store the origin path without it.
  parsed.pathname = parsed.pathname.replace(/\/+$/, "").replace(/\/v1$/, "");
  parsed.search = "";
  return parsed.toString().replace(/\/$/, "");
}

export function aiChatStatus(): AiChatStatus {
  const baseUrl = getSetting(BASE_URL_KEY)?.trim() ?? "";
  const model = getSetting(MODEL_KEY)?.trim() ?? "";
  // A plugin setting (AI_CHAT_SETTINGS), on unless turned off.
  const preferLoaded = getSetting("plugin_aichat_prefer_loaded_model") !== "0";
  return { baseUrl, model, configured: Boolean(baseUrl && model), preferLoaded };
}

/**
 * The model to ask for. With `preferLoaded`, LM Studio's own API says which
 * chat (llm) or vision (vlm) models are loaded: the configured model wins if
 * it is one of them, otherwise the first loaded one. With none loaded, or a
 * server without that API, the configured model is used and the server loads
 * it on demand.
 */
export async function resolveAiChatModel(status: AiChatStatus, signal?: AbortSignal, needsVision = false): Promise<string> {
  if (!status.preferLoaded && !needsVision) return status.model;
  const models = await lmStudioModels(status.baseUrl, signal);
  // No load-state API (another OpenAI-compatible server): the configured model.
  if (!models) return status.model;
  const loaded = models.filter((model) => model.state === "loaded" && (model.type === "llm" || model.type === "vlm"));
  if (needsVision) {
    // Photos need a vision model. One that is not loaded is never requested
    // here, so a chat doesn't start loading a model while someone switches
    // models in LM Studio; the exception is a vision model chosen in the
    // settings with "use the loaded model" turned off.
    const configured = models.find((model) => model.id === status.model);
    if (configured?.type === "vlm" && (configured.state === "loaded" || !status.preferLoaded)) return status.model;
    const vision = loaded.find((model) => model.type === "vlm");
    if (vision) return vision.id;
    throw new AiChatError("aichat_no_vision_model", "Photos need a vision model, and none is loaded in LM Studio", 409);
  }
  if (loaded.some((model) => model.id === status.model)) return status.model;
  return loaded[0]?.id ?? status.model;
}

/** LM Studio's own model list with load states, or null when the server has no such API. */
async function lmStudioModels(baseUrl: string, signal?: AbortSignal): Promise<Array<{ id: string; state: unknown; type: unknown }> | null> {
  try {
    const timeout = AbortSignal.timeout(LOADED_MODELS_TIMEOUT_MS);
    const response = await fetch(`${baseUrl}/api/v0/models`, {
      headers: { Accept: "application/json" },
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (!response.ok) return null;
    const body = await response.json() as { data?: Array<{ id?: unknown; state?: unknown; type?: unknown }> };
    return (body.data ?? [])
      .filter((model) => typeof model?.id === "string")
      .map((model) => ({ id: model.id as string, state: model.state, type: model.type }));
  } catch {
    return null;
  }
}

export async function saveAiChatConfig(input: { baseUrl?: unknown; model?: unknown }): Promise<AiChatStatus> {
  if (input.baseUrl !== undefined) await setSetting(BASE_URL_KEY, normalizeAiChatBaseUrl(input.baseUrl));
  if (input.model !== undefined) {
    if (typeof input.model !== "string") throw new AiChatError("aichat_invalid_config", "The model must be text");
    await setSetting(MODEL_KEY, input.model.trim().slice(0, 300));
  }
  return aiChatStatus();
}

export interface AiChatAccess {
  status: AiChatStatus;
  modes: AiChatMode[];
  /** A child profile that may chat only in modes open to child profiles. */
  childModesOnly: boolean;
}

/** Plugin, profile and configuration checks shared by every chat request. */
export async function assertAiChatAccess(userId: number): Promise<AiChatAccess> {
  if (!pluginEnabled("aichat")) throw new AiChatError("aichat_disabled", "AI chat is turned off", 404);
  const modes = aiChatModes();
  let childModesOnly = false;
  if (getSetting("plugin_aichat_allow_child_profiles") !== "1" && await isChildUser(userId)) {
    if (!modes.some((mode) => mode.allowChildProfiles)) {
      throw new AiChatError("aichat_child_blocked", "AI chat is not available to child profiles", 403);
    }
    childModesOnly = true;
  }
  const status = aiChatStatus();
  if (!status.configured) throw new AiChatError("aichat_not_configured", "AI chat has no server or model configured", 409);
  return { status, modes, childModesOnly };
}

/** The mode a chat request names, checked against what this profile may use. */
export function chatMode(access: AiChatAccess, modeId: unknown): AiChatMode | null {
  if (modeId === undefined || modeId === null || modeId === "") {
    if (access.childModesOnly) throw new AiChatError("aichat_child_blocked", "Child profiles can chat only in a mode opened to them", 403);
    return null;
  }
  const mode = access.modes.find((item) => item.id === modeId);
  if (!mode) throw new AiChatError("aichat_invalid_mode", "This mode no longer exists", 409);
  if (access.childModesOnly && !mode.allowChildProfiles) {
    throw new AiChatError("aichat_child_blocked", "This mode is not available to child profiles", 403);
  }
  return mode;
}

function connectionError(error: unknown, baseUrl: string, timedOut: boolean): AiChatError {
  if (error instanceof AiChatError) return error;
  if (timedOut) return new AiChatError("aichat_timeout", `No answer from ${baseUrl} in time`, 504);
  return new AiChatError("aichat_unreachable", `Could not reach ${baseUrl}`, 502);
}

/** Lists chat models the server reports; embedding models cannot chat. */
export async function listAiChatModels(baseUrlOverride?: unknown): Promise<string[]> {
  const baseUrl = baseUrlOverride === undefined ? aiChatStatus().baseUrl : normalizeAiChatBaseUrl(baseUrlOverride);
  if (!baseUrl) throw new AiChatError("aichat_not_configured", "No server address is configured", 409);
  const timeout = AbortSignal.timeout(MODELS_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(`${baseUrl}/v1/models`, { headers: { Accept: "application/json" }, signal: timeout });
  } catch (error) {
    throw connectionError(error, baseUrl, timeout.aborted);
  }
  if (!response.ok) throw new AiChatError("aichat_upstream_error", `${baseUrl} answered HTTP ${response.status}`, 502);
  const body = await response.json().catch(() => null) as { data?: Array<{ id?: unknown }> } | null;
  return (body?.data ?? [])
    .map((model) => typeof model?.id === "string" ? model.id : "")
    .filter((id) => id && !/embed/i.test(id));
}

export function normalizeAiChatMessages(value: unknown): AiChatMessage[] {
  if (!Array.isArray(value) || value.length === 0) throw new AiChatError("aichat_invalid_messages", "Send at least one message");
  let imageCount = 0;
  const messages = value.slice(-AI_CHAT_MAX_MESSAGES).map((entry) => {
    const role = (entry as { role?: unknown })?.role;
    const content = (entry as { content?: unknown })?.content;
    const images = (entry as { images?: unknown })?.images;
    if ((role !== "user" && role !== "assistant") || typeof content !== "string") {
      throw new AiChatError("aichat_invalid_messages", "Messages must have a user or assistant role and text content");
    }
    if (images === undefined || (Array.isArray(images) && images.length === 0)) return { role, content } as AiChatMessage;
    if (role !== "user" || !Array.isArray(images) || images.length > AI_CHAT_MAX_IMAGES_PER_MESSAGE
      || images.some((image) => typeof image !== "string" || image.length > MAX_IMAGE_CHARACTERS || !IMAGE_DATA_URL.test(image))) {
      throw new AiChatError("aichat_invalid_messages", `Photos must be JPEG, PNG or WebP images, at most ${AI_CHAT_MAX_IMAGES_PER_MESSAGE} per message`);
    }
    imageCount += images.length;
    return { role, content, images } as AiChatMessage;
  });
  if (imageCount > AI_CHAT_MAX_IMAGES) {
    throw new AiChatError("aichat_invalid_messages", `A conversation can hold at most ${AI_CHAT_MAX_IMAGES} photos; start a new chat`);
  }
  const last = messages[messages.length - 1];
  if (last.role !== "user" || (!last.content.trim() && !last.images?.length)) {
    throw new AiChatError("aichat_invalid_messages", "The last message must be a user message with text or a photo");
  }
  if (messages.reduce((total, message) => total + message.content.length, 0) > AI_CHAT_MAX_CHARACTERS) {
    throw new AiChatError("aichat_invalid_messages", "The conversation is too long; start a new chat");
  }
  return messages;
}

/**
 * Pulls `choices[0].delta.content` pieces out of an OpenAI-style
 * server-sent-event body. Reasoning text (`reasoning_content`) is skipped.
 */
export async function* readChatCompletionStream(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const chunk of body as unknown as AsyncIterable<Uint8Array>) {
    buffer += decoder.decode(chunk, { stream: true });
    let newline: number;
    while ((newline = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (data === "[DONE]") return;
      let parsed: any;
      try { parsed = JSON.parse(data); } catch { continue; }
      if (parsed?.error) throw new AiChatError("aichat_upstream_error", String(parsed.error?.message ?? parsed.error), 502);
      const text = parsed?.choices?.[0]?.delta?.content;
      if (typeof text === "string" && text) yield text;
    }
  }
}

/** Streams the assistant reply for a conversation, piece by piece. */
/** The messages as the OpenAI-style API takes them: a system message for the mode, image parts for photos. */
export function upstreamAiChatMessages(messages: AiChatMessage[], instructions?: string): unknown[] {
  const converted = messages.map(({ role, content, images }) => images?.length
    ? { role, content: [...(content.trim() ? [{ type: "text", text: content }] : []), ...images.map((url) => ({ type: "image_url", image_url: { url } }))] }
    : { role, content });
  return instructions ? [{ role: "system", content: instructions }, ...converted] : converted;
}

export async function* streamAiChatReply(status: AiChatStatus, messages: AiChatMessage[], signal: AbortSignal, instructions?: string): AsyncGenerator<string> {
  // The timeout covers only the wait for the first response; a long answer may
  // stream for longer than that once it has started.
  const firstResponse = new AbortController();
  const timer = setTimeout(() => firstResponse.abort(), FIRST_RESPONSE_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(`${status.baseUrl}/v1/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
      body: JSON.stringify({ model: status.model, messages: upstreamAiChatMessages(messages, instructions), stream: true }),
      signal: AbortSignal.any([signal, firstResponse.signal]),
    });
  } catch (error) {
    if (signal.aborted) return;
    throw connectionError(error, status.baseUrl, firstResponse.signal.aborted);
  } finally {
    clearTimeout(timer);
  }
  if (!response.ok || !response.body) {
    const detail = await response.text().catch(() => "");
    throw new AiChatError("aichat_upstream_error", `${status.baseUrl} answered HTTP ${response.status}${detail ? `: ${detail.slice(0, 300)}` : ""}`, 502);
  }
  try {
    yield* readChatCompletionStream(response.body);
  } catch (error) {
    if (signal.aborted) return;
    throw error instanceof AiChatError ? error : new AiChatError("aichat_upstream_error", `The connection to ${status.baseUrl} broke off`, 502);
  }
}
