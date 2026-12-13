import { randomUUID } from "node:crypto";
import { database } from "./database";
import { getSetting } from "./db";
import { isChildUser } from "./childTime";
import type { AiChatMessage } from "./aiChat";
import type { AiChatMode } from "./aiChatModes";

// Saved AI chat conversations, for the administrator to review. Each save
// stores the conversation as the model last received it, plus its reply, so
// asking again after an error replaces the record rather than repeating it.
// Kept until the administrator deletes them; excluded from portable backups.

/** A plugin setting (AI_CHAT_SETTINGS): when on, only child profiles' chats are saved. */
const CHILD_CHATS_ONLY_KEY = "plugin_aichat_save_child_chats_only";
const CONVERSATION_ID = /^chat-[0-9a-f-]{36}$/;
const PREVIEW_CHARACTERS = 160;
export const AI_CHAT_HISTORY_PAGE = 50;

export interface SavedAiChatSummary {
  id: string;
  userId: number;
  profileName: string;
  modeName: string;
  startedAt: string;
  updatedAt: string;
  messageCount: number;
  hasPhotos: boolean;
  preview: string;
}

export interface SavedAiChatMessage {
  role: "user" | "assistant";
  content: string;
  images: string[];
  model: string | null;
  createdAt: string;
}

/** Whether this profile's chats are saved. */
export async function aiChatSavedFor(userId: number): Promise<boolean> {
  if (getSetting(CHILD_CHATS_ONLY_KEY) !== "1") return true;
  return isChildUser(userId);
}

/**
 * The conversation a chat request continues: the one the page names, if it
 * belongs to this profile, otherwise a new id. Nothing is written until a reply is saved.
 */
export async function aiChatConversationId(userId: number, requested: unknown): Promise<string> {
  if (typeof requested === "string" && CONVERSATION_ID.test(requested)) {
    const row = await database.prepare("SELECT user_id FROM ai_chat_conversations WHERE id = ?").get<{ user_id: number }>(requested);
    if (!row || Number(row.user_id) === userId) return requested;
  }
  return `chat-${randomUUID()}`;
}

/** Replaces the saved messages of a conversation with `messages` followed by `reply` (when there is one). */
export async function saveAiChatConversation(input: {
  id: string;
  userId: number;
  mode: AiChatMode | null;
  messages: AiChatMessage[];
  reply: string;
  model: string;
}): Promise<void> {
  const now = new Date().toISOString();
  const rows = input.reply ? [...input.messages, { role: "assistant" as const, content: input.reply }] : input.messages;
  await database.transaction(async () => {
    const existing = await database.prepare("SELECT user_id FROM ai_chat_conversations WHERE id = ?").get<{ user_id: number }>(input.id);
    if (existing && Number(existing.user_id) !== input.userId) return;
    // Earlier messages keep the time they were first saved and the model that answered them.
    const saved = await database.prepare("SELECT position, role, model, created_at FROM ai_chat_messages WHERE conversation_id = ?")
      .all<{ position: number; role: string; model: string | null; created_at: string }>(input.id);
    const earlier = new Map(saved.map((row) => [Number(row.position), row]));
    if (existing) {
      await database.prepare("UPDATE ai_chat_conversations SET updated_at = ? WHERE id = ?").run(now, input.id);
    } else {
      await database.prepare("INSERT INTO ai_chat_conversations (id, user_id, mode_id, mode_name, started_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
        .run(input.id, input.userId, input.mode?.id ?? null, input.mode?.name ?? "", now, now);
    }
    await database.prepare("DELETE FROM ai_chat_messages WHERE conversation_id = ?").run(input.id);
    for (const [position, message] of rows.entries()) {
      const isReply = input.reply && position === rows.length - 1;
      const before = earlier.get(position);
      const model = isReply ? input.model : before?.role === message.role ? before.model : null;
      await database.prepare("INSERT INTO ai_chat_messages (conversation_id, position, role, content, images_json, model, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run(input.id, position, message.role, message.content, JSON.stringify(message.images ?? []), model, before?.created_at ?? now);
    }
  })();
}

/** Newest first, `AI_CHAT_HISTORY_PAGE` at a time; `before` is the last conversation of the previous page. */
export async function listSavedAiChats(filter: { userId?: number; before?: string }): Promise<{ conversations: SavedAiChatSummary[]; more: boolean }> {
  const where: string[] = [];
  const params: unknown[] = [];
  if (filter.userId) { where.push("c.user_id = ?"); params.push(filter.userId); }
  if (filter.before) {
    const cursor = await database.prepare("SELECT updated_at, id FROM ai_chat_conversations WHERE id = ?").get<{ updated_at: string; id: string }>(filter.before);
    if (cursor) {
      where.push("(c.updated_at < ? OR (c.updated_at = ? AND c.id < ?))");
      params.push(cursor.updated_at, cursor.updated_at, cursor.id);
    }
  }
  const rows = await database.prepare(`
    SELECT c.id, c.user_id, COALESCE(u.name, '') AS profile_name, c.mode_name, c.started_at, c.updated_at,
      (SELECT COUNT(*) FROM ai_chat_messages m WHERE m.conversation_id = c.id) AS message_count,
      (SELECT COUNT(*) FROM ai_chat_messages m WHERE m.conversation_id = c.id AND m.images_json <> '[]') AS photo_messages,
      (SELECT m.content FROM ai_chat_messages m WHERE m.conversation_id = c.id AND m.role = 'user' ORDER BY m.position LIMIT 1) AS first_message
    FROM ai_chat_conversations c
    LEFT JOIN users u ON u.id = c.user_id
    ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
    ORDER BY c.updated_at DESC, c.id DESC
    LIMIT ${AI_CHAT_HISTORY_PAGE + 1}
  `).all<{ id: string; user_id: number; profile_name: string; mode_name: string; started_at: string; updated_at: string; message_count: number; photo_messages: number; first_message: string | null }>(...params);
  return {
    more: rows.length > AI_CHAT_HISTORY_PAGE,
    conversations: rows.slice(0, AI_CHAT_HISTORY_PAGE).map((row) => ({
      id: row.id,
      userId: Number(row.user_id),
      profileName: row.profile_name,
      modeName: row.mode_name,
      startedAt: row.started_at,
      updatedAt: row.updated_at,
      messageCount: Number(row.message_count),
      hasPhotos: Number(row.photo_messages) > 0,
      preview: (row.first_message ?? "").replace(/\s+/g, " ").trim().slice(0, PREVIEW_CHARACTERS),
    })),
  };
}

/** Profiles that have saved chats, for the review filter. */
export async function savedAiChatProfiles(): Promise<Array<{ id: number; name: string }>> {
  const rows = await database.prepare(`
    SELECT DISTINCT u.id, u.name FROM ai_chat_conversations c JOIN users u ON u.id = c.user_id ORDER BY u.name
  `).all<{ id: number; name: string }>();
  return rows.map((row) => ({ id: Number(row.id), name: row.name }));
}

export async function savedAiChat(id: string): Promise<{ conversation: SavedAiChatSummary; messages: SavedAiChatMessage[] } | null> {
  if (!CONVERSATION_ID.test(id)) return null;
  const row = await database.prepare(`
    SELECT c.id, c.user_id, COALESCE(u.name, '') AS profile_name, c.mode_name, c.started_at, c.updated_at
    FROM ai_chat_conversations c LEFT JOIN users u ON u.id = c.user_id WHERE c.id = ?
  `).get<{ id: string; user_id: number; profile_name: string; mode_name: string; started_at: string; updated_at: string }>(id);
  if (!row) return null;
  const messages = await database.prepare("SELECT role, content, images_json, model, created_at FROM ai_chat_messages WHERE conversation_id = ? ORDER BY position")
    .all<{ role: "user" | "assistant"; content: string; images_json: string; model: string | null; created_at: string }>(id);
  const parsed = messages.map((message) => ({
    role: message.role,
    content: message.content,
    images: parseImages(message.images_json),
    model: message.model,
    createdAt: message.created_at,
  }));
  return {
    conversation: {
      id: row.id,
      userId: Number(row.user_id),
      profileName: row.profile_name,
      modeName: row.mode_name,
      startedAt: row.started_at,
      updatedAt: row.updated_at,
      messageCount: parsed.length,
      hasPhotos: parsed.some((message) => message.images.length > 0),
      preview: (parsed.find((message) => message.role === "user")?.content ?? "").replace(/\s+/g, " ").trim().slice(0, PREVIEW_CHARACTERS),
    },
    messages: parsed,
  };
}

export async function deleteSavedAiChat(id: string): Promise<boolean> {
  if (!CONVERSATION_ID.test(id)) return false;
  return database.transaction(async () => {
    const row = await database.prepare("SELECT id FROM ai_chat_conversations WHERE id = ?").get(id);
    if (!row) return false;
    // Explicit, so it does not depend on the connection enforcing foreign keys.
    await database.prepare("DELETE FROM ai_chat_messages WHERE conversation_id = ?").run(id);
    await database.prepare("DELETE FROM ai_chat_conversations WHERE id = ?").run(id);
    return true;
  })();
}

function parseImages(value: string): string[] {
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}
