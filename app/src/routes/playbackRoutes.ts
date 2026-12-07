import type { Context, Hono } from "hono";
import { database } from "../database";
import { parsePlaybackContext, playbackContextBelongsToUser } from "../playbackContext";
import { directStreamPrefetcher } from "../nativePlayback";
import { resolveAdjacentPlaybackVideoId, resolveUpcomingPlaybackVideoIds, UPCOMING_LIMIT } from "../playbackAdjacent";
import { videoExistsStmt, videoSelect, type VideoRow } from "../videoRoutesSupport";

type ApiEnvironment = { Variables: { userId: number; sessionAdmin?: boolean; profileAdmin?: boolean } };
type Api = Hono<ApiEnvironment>;
type ApiContext = Context<ApiEnvironment>;

const contextOwnedBy = (context: Parameters<typeof playbackContextBelongsToUser>[0], userId: number) =>
  playbackContextBelongsToUser(context, userId, (sql, ...params) => database.prepare(sql).get(...params));

export function persistsPlaybackContext(context: ReturnType<typeof parsePlaybackContext>): boolean {
  return context?.kind !== "session";
}

export async function savePlaybackContext(userId: number, videoId: string, value: unknown): Promise<void> {
  const context = parsePlaybackContext(value);
  if (!persistsPlaybackContext(context)) return;
  if (context && await contextOwnedBy(context, userId)) {
    await database.prepare(
      `INSERT INTO user_videos (user_id, video_id, playback_context_json) VALUES (?, ?, ?)
       ON CONFLICT(user_id, video_id) DO UPDATE SET playback_context_json=excluded.playback_context_json`
    ).run(userId, videoId, JSON.stringify(context));
    return;
  }
  await database.prepare("UPDATE user_videos SET playback_context_json=NULL WHERE user_id=? AND video_id=?").run(userId, videoId);
}

export function registerPlaybackRoutes(
  api: Api,
  access: {
    currentUserId: (context: ApiContext) => number;
    attachTags: (userId: number, videos: VideoRow[]) => Promise<Array<VideoRow & Record<string, unknown>>>;
  },
): void {
  const { currentUserId, attachTags } = access;

  api.post("/playback/adjacent", async (c) => {
    const uid = currentUserId(c);
    const body = await c.req.json().catch(() => ({})) as { video_id?: unknown; direction?: unknown; relative?: unknown; context?: unknown };
    if (typeof body.video_id !== "string" || !await videoExistsStmt.get(body.video_id)) return c.json({ video_id: null });
    const context = parsePlaybackContext(body.context);
    if (!context || !await contextOwnedBy(context, uid)) return c.json({ video_id: null });
    const direction = body.direction === "oldest" ? "oldest" : "newest";
    const relative = body.relative === "previous" ? "previous" : "next";
    const videoId = await resolveAdjacentPlaybackVideoId(uid, body.video_id, context, direction, relative);
    // Prepare up next while this video plays, so the next one starts at once.
    if (videoId && relative === "next") void directStreamPrefetcher.prefetchUpNext(uid, videoId, context, direction).catch(() => {});
    return c.json({ video_id: videoId });
  });

  // The run a details page will actually play after this video, so clients can
  // show more than a single next card without walking the order request by
  // request. Same ownership checks as /playback/adjacent.
  api.post("/playback/upcoming", async (c) => {
    const uid = currentUserId(c);
    const body = await c.req.json().catch(() => ({})) as { video_id?: unknown; direction?: unknown; limit?: unknown; context?: unknown };
    if (typeof body.video_id !== "string" || !await videoExistsStmt.get(body.video_id)) return c.json({ videos: [] });
    const context = parsePlaybackContext(body.context);
    if (!context || !await contextOwnedBy(context, uid)) return c.json({ videos: [] });
    const direction = body.direction === "oldest" ? "oldest" : "newest";
    const requested = Number(body.limit);
    const limit = Number.isFinite(requested) ? Math.min(Math.max(1, Math.trunc(requested)), UPCOMING_LIMIT) : UPCOMING_LIMIT;
    const ids = await resolveUpcomingPlaybackVideoIds(uid, body.video_id, context, direction, limit);
    if (!ids.length) return c.json({ videos: [] });
    const placeholders = ids.map(() => "?").join(",");
    const rows = await database.prepare(`${videoSelect(uid)} WHERE v.video_id IN (${placeholders})`).all(...ids) as VideoRow[];
    const byId = new Map(rows.map((row) => [row.video_id, row]));
    const ordered = ids.flatMap((id) => byId.get(id) ? [byId.get(id)!] : []);
    return c.json({ videos: await attachTags(uid, ordered) });
  });
}
