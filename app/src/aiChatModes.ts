import { database } from "./database";
import { getSetting, reloadSettingCache } from "./db";

// Instruction modes for AI chat: named instructions an administrator writes
// (for example a math tutor that gives hints, not answers). The server adds
// a mode's instructions as the system message, so whoever is chatting cannot
// change or skip them. Modes are portable configuration: they hold no
// machine-bound values and travel in backups with the AI chat plugin.
// This module must not import ./plugins, which imports it for the backup adapter.

const MODES_KEY = "plugin_aichat_modes";
export const AI_CHAT_MAX_MODES = 12;
const MAX_NAME = 60;
const MAX_INSTRUCTIONS = 8_000;

export interface AiChatMode {
  id: string;
  name: string;
  instructions: string;
  /** Child profiles may use this mode even when AI chat is otherwise closed to them. */
  allowChildProfiles: boolean;
}

export class AiChatModeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AiChatModeError";
  }
}

function newModeId(): string {
  return `mode-${crypto.randomUUID().slice(0, 8)}`;
}

/** Validates admin input; keeps known ids, gives new modes an id. Throws AiChatModeError. */
export function normalizeAiChatModes(value: unknown): AiChatMode[] {
  if (!Array.isArray(value)) throw new AiChatModeError("Modes must be a list");
  if (value.length > AI_CHAT_MAX_MODES) throw new AiChatModeError(`At most ${AI_CHAT_MAX_MODES} modes`);
  const seen = new Set<string>();
  return value.map((entry) => {
    const input = (entry && typeof entry === "object" ? entry : {}) as Record<string, unknown>;
    const name = typeof input.name === "string" ? input.name.trim() : "";
    const instructions = typeof input.instructions === "string" ? input.instructions.trim() : "";
    if (!name) throw new AiChatModeError("Every mode needs a name");
    if (name.length > MAX_NAME) throw new AiChatModeError(`A mode name can be at most ${MAX_NAME} characters`);
    if (!instructions) throw new AiChatModeError(`The mode "${name}" has no instructions`);
    if (instructions.length > MAX_INSTRUCTIONS) throw new AiChatModeError(`The instructions for "${name}" can be at most ${MAX_INSTRUCTIONS} characters`);
    let id = typeof input.id === "string" && /^mode-[a-z0-9-]{1,40}$/.test(input.id) ? input.id : newModeId();
    while (seen.has(id)) id = newModeId();
    seen.add(id);
    return { id, name, instructions, allowChildProfiles: input.allowChildProfiles === true };
  });
}

export function aiChatModes(): AiChatMode[] {
  const raw = getSetting(MODES_KEY);
  if (!raw) return [];
  try { return normalizeAiChatModes(JSON.parse(raw)); } catch { return []; }
}

export async function saveAiChatModes(value: unknown): Promise<AiChatMode[]> {
  const modes = normalizeAiChatModes(value);
  // Through `database`, like setPluginSettings: a portable restore runs this
  // inside its transaction, and a write on another connection would wait on it.
  await database.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .run(MODES_KEY, JSON.stringify(modes));
  await reloadSettingCache();
  return modes;
}

/** What a profile may see of the modes: names only, and for a child limited to modes, only theirs. */
export function visibleAiChatModes(modes: AiChatMode[], childModesOnly: boolean): Array<{ id: string; name: string }> {
  return modes.filter((mode) => !childModesOnly || mode.allowChildProfiles).map(({ id, name }) => ({ id, name }));
}

interface SettingsAdapter {
  id: string;
  scope: "instance" | "profile";
  schemaVersion: number;
  export(userId: number): Promise<unknown>;
  restore(userId: number, value: unknown): Promise<void>;
}

/**
 * Wraps the AI chat settings adapter so backups also carry the modes.
 * Version 1 archives have no `modes` and leave the current modes as they are.
 */
export function withAiChatModesBackup(adapter: SettingsAdapter): SettingsAdapter {
  return {
    ...adapter,
    schemaVersion: 2,
    async export(userId) {
      return { ...(await adapter.export(userId) as object), modes: aiChatModes() };
    },
    async restore(userId, value) {
      await adapter.restore(userId, value);
      const modes = (value as { modes?: unknown } | null)?.modes;
      if (Array.isArray(modes)) {
        try { await saveAiChatModes(modes); } catch { /* an invalid list leaves the current modes */ }
      }
    },
  };
}
