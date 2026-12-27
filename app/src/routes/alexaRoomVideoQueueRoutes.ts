import type { Context, Hono } from "hono";
import { nowPlayingAsOf, type NowPlaying } from "../alexa/alexaNowPlaying";
import { RoomControlError, roomRecord, roomSpelling, type RoomControlDependencies } from "../alexa/alexaRoomControl";
import { parseRoomVideoRequest, playRoomVideo, type RoomVideoLookup } from "../alexa/alexaRoomVideo";
import type { AlexaRoomSettings } from "../alexa/alexaRoomSettings";
import { normalizeRoomName, type AlexaRoomStore } from "../alexa/alexaRooms";
import { alexaVideo, playlistVideos, type AlexaVideo } from "../alexa/alexaVideoCatalog";
import { decodePlaylistToken, playlistStart } from "../alexa/alexaVideoPlaylist";
import { createAlexaVideoQueue, decodeVideoQueueToken, VIDEO_QUEUE_MAX, type AlexaVideoQueue } from "../alexa/alexaVideoQueue";
import { decodeShuffleToken } from "../alexa/alexaVideoShuffle";
import { decodeVideoToken } from "../alexa/alexaVideoSkill";

type ApiEnvironment = { Variables: { userId: number } };
type ApiContext = Context<ApiEnvironment>;

export interface AlexaRoomVideoQueueDependencies {
  currentUserId: (context: ApiContext) => number;
  rooms: AlexaRoomStore;
  settings: AlexaRoomSettings;
  now: () => number;
  /** Home Assistant's controls, or why there are none. */
  controls: () => RoomControlDependencies | string;
  videoLookup: (userId: number) => RoomVideoLookup;
  queue?: AlexaVideoQueue;
  findVideo?: (userId: number, videoId: string) => Promise<AlexaVideo | null>;
  /** Adds a YouTube search result to the catalog, so it can be served. */
  importVideo?: (userId: number, videoId: string) => Promise<void>;
  playlist?: (userId: number, playlistId: string) => Promise<AlexaVideo[] | null>;
}

/** The video the room's Echo plays or is paused on, through Hoban Tube; null when there is none. */
export async function roomVideoPlaying(rooms: AlexaRoomStore, userId: number, room: string, at: number): Promise<{ videoId: string; record: NowPlaying } | null> {
  const devices = (await rooms.devices(userId)).filter((device) => device.skill === "video")
    .map((device) => device.nowPlaying ? { ...device, nowPlaying: nowPlayingAsOf(device.nowPlaying, at) } : device);
  const record = roomRecord(devices, room)?.record ?? null;
  const videoId = record && (record.state === "playing" || record.state === "paused") ? decodeVideoToken(record.token) : null;
  return record && videoId ? { videoId, record } : null;
}

const defaultPlaylist = async (userId: number, playlistId: string) => (await playlistVideos(userId, playlistId).catch(() => null))?.videos ?? null;

/** The room's video queue: what waits after the video its Echo plays, and adding to it or taking from it. */
export function registerAlexaRoomVideoQueueRoutes(api: Hono<ApiEnvironment>, dependencies: AlexaRoomVideoQueueDependencies): void {
  const { currentUserId, rooms, settings, now } = dependencies;
  const queue = dependencies.queue ?? createAlexaVideoQueue();
  const findVideo = dependencies.findVideo ?? alexaVideo;
  const importVideo = dependencies.importVideo ?? (async (userId, videoId) => { await (await import("../onDemandVideoImport")).ensureOnDemandVideo(videoId, userId); });
  const playlist = dependencies.playlist ?? defaultPlaylist;

  const answer = async (context: ApiContext, userId: number, room: string) => {
    const playing = await roomVideoPlaying(rooms, userId, room, now());
    const found = await Promise.all((await queue.list(userId, room)).filter((id) => id !== playing?.videoId).map((id) => findVideo(userId, id)));
    const token = playing ? decodeVideoQueueToken(playing.record.token)?.after ?? playing.record.token : null;
    return context.json({
      room, playing: Boolean(playing),
      videos: found.flatMap((video) => video ? [{
        videoId: video.videoId, title: video.title, channel: video.channelTitle, art: video.thumbnail, durationMs: video.duration ? video.duration * 1000 : null,
      }] : []),
      // What carries on once these have played.
      continues: decodePlaylistToken(token) ? "playlist" : decodeShuffleToken(token) ? "shuffle" : null,
    });
  };

  api.get("/alexa/rooms/:room/video/queue", async (context) => {
    const room = normalizeRoomName(context.req.param("room"));
    if (!room) return context.json({ error: "invalid room" }, 400);
    return answer(context, currentUserId(context), room);
  });

  // "Play next" / "Add to queue": a video or playlist as POST …/video takes it, with placement "next" | "last". With no video playing there, it plays.
  api.post("/alexa/rooms/:room/video/queue", async (context) => {
    const given = normalizeRoomName(context.req.param("room"));
    const body = await context.req.json().catch(() => null) as Record<string, unknown> | null;
    const request = parseRoomVideoRequest(body);
    const placement = body?.placement === "next" || body?.placement === "last" ? body.placement : null;
    if (!given || !placement || (request?.kind !== "video" && request?.kind !== "playlist")) {
      return context.json({ error: "give a room and { kind: \"video\", videoId } or { kind: \"playlist\", playlistId } with placement: \"next\" | \"last\"" }, 400);
    }
    const userId = currentUserId(context);
    const room = await roomSpelling(await rooms.devices(userId), settings, userId, given);
    const playing = await roomVideoPlaying(rooms, userId, room, now());
    if (!playing) {
      const ready = dependencies.controls();
      if (typeof ready === "string") return context.json({ error: ready }, 503);
      try {
        const started = await playRoomVideo(ready, dependencies.videoLookup(userId), userId, room, request);
        await queue.clear(userId, room);
        return context.json({ started });
      } catch (error) {
        if (error instanceof RoomControlError) return context.json({ error: error.message }, error.status);
        throw error;
      }
    }
    let videos: AlexaVideo[];
    if (request.kind === "video") {
      let video = await findVideo(userId, request.videoId);
      if (!video) {
        await importVideo(userId, request.videoId).catch(() => {});
        video = await findVideo(userId, request.videoId);
      }
      if (!video) return context.json({ error: "YT Zero couldn't find that video." }, 404);
      videos = [video];
    } else {
      const all = await playlist(userId, request.playlistId);
      if (!all) return context.json({ error: "YT Zero couldn't find that playlist." }, 404);
      // From the first the profile hasn't finished, as playing the playlist would.
      const first = playlistStart(all);
      videos = first ? all.slice(all.indexOf(first)) : [];
    }
    const ids = videos.filter((video) => video.playable).map((video) => video.videoId).slice(0, VIDEO_QUEUE_MAX);
    if (!ids.length) return context.json({ error: request.kind === "video" ? "That video can't be played on an Echo." : "Nothing in that playlist can be played on an Echo." }, 400);
    const adding = ids.filter((id) => id !== playing.videoId);
    if (adding.length) await queue.add(userId, room, adding, placement, now());
    return context.json({ inserted: true, added: adding.length });
  });

  api.delete("/alexa/rooms/:room/video/queue/:videoId", async (context) => {
    const room = normalizeRoomName(context.req.param("room"));
    if (!room) return context.json({ error: "invalid room" }, 400);
    const userId = currentUserId(context);
    await queue.remove(userId, room, context.req.param("videoId"));
    return answer(context, userId, room);
  });
}
