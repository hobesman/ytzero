import { database } from "../database";
import type { AsyncDatabaseClient } from "../databaseClient";
import { withoutStreamStart } from "./alexaStreamTokens";

/**
 * The videos waiting in a room: what "Play next" and "Add to queue" on a room
 * screen put after the video its Echo plays. The list holds only what is
 * still to come: a video leaves it when it starts. A playlist or shuffle that
 * was playing carries on once the list is empty, so a queued video's stream
 * token carries that stream's own token after its video ID.
 */
export type VideoQueuePlacement = "next" | "last";

/** The most videos one room's queue holds. */
export const VIDEO_QUEUE_MAX = 200;
const PREFIX = "yvq.";
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const roomKey = (room: string) => room.toLowerCase();

export interface QueuedVideoPlace {
  videoId: string;
  /** The playlist or shuffle token to carry on from afterwards. */
  after: string | null;
}

export const encodeVideoQueueToken = (place: QueuedVideoPlace) => `${PREFIX}${place.videoId}${place.after ? `.${place.after}` : ""}`;

export function decodeVideoQueueToken(given: unknown): QueuedVideoPlace | null {
  if (typeof given !== "string") return null;
  const token = withoutStreamStart(given);
  if (!token.startsWith(PREFIX)) return null;
  const videoId = token.slice(PREFIX.length, PREFIX.length + 11);
  const rest = token.slice(PREFIX.length + 11);
  if (!VIDEO_ID.test(videoId) || (rest && !/^\..+$/.test(rest))) return null;
  return { videoId, after: rest ? rest.slice(1) : null };
}

export function createAlexaVideoQueue(db: AsyncDatabaseClient = database) {
  const list = async (userId: number, room: string): Promise<string[]> => {
    const row = await db.prepare("SELECT video_ids FROM alexa_room_video_queues WHERE user_id = ? AND room_key = ?").get<{ video_ids: string }>(userId, roomKey(room));
    return row?.video_ids.match(/[A-Za-z0-9_-]{11}/g) ?? [];
  };
  /** Changes the list in one step, so an Echo taking a video and a screen adding one can't undo each other. */
  const change = (userId: number, room: string, edit: (videoIds: string[]) => string[], now = Date.now()): Promise<string[]> => db.transaction(async () => {
    const videoIds = edit(await list(userId, room)).slice(0, VIDEO_QUEUE_MAX);
    if (videoIds.length) {
      await db.prepare(`INSERT INTO alexa_room_video_queues (user_id, room_key, video_ids, saved_at) VALUES (?, ?, ?, ?)
        ON CONFLICT (user_id, room_key) DO UPDATE SET video_ids = excluded.video_ids, saved_at = excluded.saved_at`)
        .run(userId, roomKey(room), videoIds.join(""), new Date(now).toISOString());
    } else {
      await db.prepare("DELETE FROM alexa_room_video_queues WHERE user_id = ? AND room_key = ?").run(userId, roomKey(room));
    }
    return videoIds;
  })();
  return {
    list,
    /** Puts videos first or last; one already waiting moves rather than playing twice. */
    add(userId: number, room: string, videoIds: readonly string[], placement: VideoQueuePlacement, now?: number): Promise<string[]> {
      const adding = [...new Set(videoIds.filter((id) => VIDEO_ID.test(id)))];
      return change(userId, room, (waiting) => {
        const rest = waiting.filter((id) => !adding.includes(id));
        return placement === "next" ? [...adding, ...rest] : [...rest, ...adding];
      }, now);
    },
    remove: (userId: number, room: string, videoId: string) => change(userId, room, (waiting) => waiting.filter((id) => id !== videoId)),
    clear: async (userId: number, room: string): Promise<void> => {
      await db.prepare("DELETE FROM alexa_room_video_queues WHERE user_id = ? AND room_key = ?").run(userId, roomKey(room));
    },
  };
}

export type AlexaVideoQueue = ReturnType<typeof createAlexaVideoQueue>;
