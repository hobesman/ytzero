import type { Context, Hono } from "hono";
import type { AlexaSkillKind } from "../alexa/alexaNowPlaying";
import { nowPlayingAsOf } from "../alexa/alexaNowPlaying";
import { decodePlaybackToken } from "../alexa/alexaPlayback";
import { roomRecord } from "../alexa/alexaRoomControl";
import { alexaNextPicks, type AlexaNextPicks } from "../alexa/alexaNextPicks";
import { createAlexaRoomHistory, type AlexaRoomHistory } from "../alexa/alexaRoomHistory";
import { roomListPlace } from "../alexa/alexaRoomQueueInsert";
import { normalizeRoomName, type AlexaRoomStore } from "../alexa/alexaRooms";
import type { AlexaRoomSettings } from "../alexa/alexaRoomSettings";
import { musicTracks, type StoredMusicTrack } from "../music/musicCatalog";

type ApiEnvironment = { Variables: { userId: number } };
type ApiContext = Context<ApiEnvironment>;

export interface AlexaRoomHistoryDependencies {
  currentUserId: (context: ApiContext) => number;
  rooms: AlexaRoomStore;
  settings: AlexaRoomSettings;
  history?: AlexaRoomHistory;
  findTracks?: (videoIds: readonly string[]) => Promise<Map<string, StoredMusicTrack>>;
  /** The song the music skill chose to follow each stream; see alexaNextPicks.ts. */
  nextPicks?: AlexaNextPicks;
}

/** How long "up next" waits for a song to be chosen; past it, the list shows it once chosen. */
const PICK_WAIT_MS = 5_000;

const within = <T>(promise: Promise<T | null> | undefined, ms: number): Promise<T | null> => {
  if (!promise) return Promise.resolve(null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([promise, new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), ms); })]).finally(() => clearTimeout(timer));
};

/** How many songs of a queue "up next" lists. */
const UPCOMING_LIMIT = 25;
const SKILLS: readonly AlexaSkillKind[] = ["music", "video", "books", "movies"];

export interface UpcomingSong { videoId: string; title: string; artist: string; art: string; durationMs: number | null }

/**
 * The room's queue as the tablet shows it: what the room's Echo played lately
 * (this room's, not the profile's whole history), and for music what comes
 * next. A saved queue's remaining songs are known; a station picks each song
 * as the one before starts, so only the song it has already picked is.
 */
export function registerAlexaRoomHistoryRoutes(api: Hono<ApiEnvironment>, dependencies: AlexaRoomHistoryDependencies) {
  const history = dependencies.history ?? createAlexaRoomHistory();
  const findTracks = dependencies.findTracks ?? musicTracks;
  const nextPicks = dependencies.nextPicks ?? alexaNextPicks;
  const song = (track: StoredMusicTrack): UpcomingSong => ({
    videoId: track.videoId, title: track.title, artist: track.artist, art: track.thumbnail, durationMs: track.duration ? track.duration * 1000 : null,
  });

  api.get("/alexa/rooms/:room/history", async (context) => {
    const room = normalizeRoomName(context.req.param("room"));
    const skill = context.req.query("skill") as AlexaSkillKind;
    if (!room) return context.json({ error: "invalid room" }, 400);
    if (!SKILLS.includes(skill)) return context.json({ error: "skill must be music, video or books" }, 400);
    return context.json({ room, skill, items: await history.list(dependencies.currentUserId(context), room, skill) });
  });

  api.get("/alexa/rooms/:room/upcoming", async (context) => {
    const room = normalizeRoomName(context.req.param("room"));
    if (!room) return context.json({ error: "invalid room" }, 400);
    const userId = dependencies.currentUserId(context);
    // A song Alexa never reported ending counts as finished once well past its end, as on the room page.
    const at = Date.now();
    const devices = (await dependencies.rooms.devices(userId)).filter((device) => device.skill === "music")
      .map((device) => device.nowPlaying ? { ...device, nowPlaying: nowPlayingAsOf(device.nowPlaying, at) } : device);
    const record = roomRecord(devices, room)?.record ?? null;
    const state = record && record.state !== "finished" ? decodePlaybackToken(record.token) : null;
    if (!state) return context.json({ room, playing: false, station: false, songs: [] });
    let ids: string[] = [];
    const queuedNext = decodePlaybackToken(record?.nextToken);
    const lined = queuedNext && queuedNext.videoId !== state.videoId ? record!.nextToken : null;
    // The saved list this song is in, or that was queued after this station song or the one Alexa lined up.
    const own = await roomListPlace(dependencies.settings, nextPicks, userId, record!.token);
    const place = own ?? (lined ? await roomListPlace(dependencies.settings, nextPicks, userId, lined) : null);
    const from = place ? place.index + (own ? 1 : 0) : 0;
    if (place) ids = place.queue.videoIds.slice(from, from + UPCOMING_LIMIT);
    if (!ids.length && queuedNext && queuedNext.videoId !== state.videoId) ids = [queuedNext.videoId];
    // Before Alexa queues it, the song the skill chose as this one started; one never chosen, such as across a restart, is chosen now.
    const chosen = !ids.length && record ? nextPicks.peek(userId, record.token) ?? await within(nextPicks.ensure(userId, record.token), PICK_WAIT_MS) : null;
    if (chosen && chosen.track.videoId !== state.videoId) ids = [chosen.track.videoId];
    const found = await findTracks(ids);
    const songs = ids.flatMap((id) => { const track = found.get(id); return track ? [song(track)] : []; });
    // Once a saved queue's songs run out, a station like its last one carries on.
    const station = !place || from + UPCOMING_LIMIT >= place.queue.videoIds.length;
    return context.json({ room, playing: true, station, songs });
  });
}
