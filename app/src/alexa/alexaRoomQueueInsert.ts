import type { AlexaNextPicks } from "./alexaNextPicks";
import { nowPlayingAsOf } from "./alexaNowPlaying";
import { decodePlaybackToken } from "./alexaPlayback";
import { roomRecord } from "./alexaRoomControl";
import type { AlexaRoomStore } from "./alexaRooms";
import { ALEXA_QUEUE_MAX_SONGS, type AlexaRoomQueue, type AlexaRoomSettings } from "./alexaRoomSettings";

/** "Play next" puts songs straight after what plays; "Add to queue" after the queue's other songs. */
export type RoomQueuePlacement = "next" | "last";

export interface RoomQueueInsertDependencies {
  rooms: AlexaRoomStore;
  settings: AlexaRoomSettings;
  picks: AlexaNextPicks;
}

/** How long to wait for a stream's choice, to see whether it leads into a list. */
const PICK_WAIT_MS = 5_000;

const within = <T>(promise: Promise<T | null> | undefined, ms: number): Promise<T | null> => {
  if (!promise) return Promise.resolve(null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([promise.catch(() => null), new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), ms); })])
    .finally(() => clearTimeout(timer));
};

/**
 * The stream the room's music Echo plays, and the one Alexa has already lined
 * up after it, if any; null when no music plays there.
 */
export async function roomMusicStreams(rooms: AlexaRoomStore, userId: number, room: string, at: number): Promise<{ token: string; nextToken: string | null } | null> {
  const devices = (await rooms.devices(userId)).filter((device) => device.skill === "music")
    .map((device) => device.nowPlaying ? { ...device, nowPlaying: nowPlayingAsOf(device.nowPlaying, at) } : device);
  const record = roomRecord(devices, room)?.record ?? null;
  const state = record && record.state !== "finished" ? decodePlaybackToken(record.token) : null;
  if (!record || !state) return null;
  const next = decodePlaybackToken(record.nextToken);
  return { token: record.token, nextToken: next && next.videoId !== state.videoId ? record.nextToken! : null };
}

/**
 * Where a stream stands in the room's saved list of songs: its own place, or,
 * for a station's song that songs were queued after, the place just before
 * the list's next song. Null when it isn't in a list still saved.
 */
export async function roomListPlace(settings: AlexaRoomSettings, picks: AlexaNextPicks, userId: number, token: string): Promise<{ queue: AlexaRoomQueue; index: number } | null> {
  const state = decodePlaybackToken(token);
  if (!state) return null;
  const pick = state.queue ? null : await within(picks.get(userId, token), PICK_WAIT_MS);
  const ref = state.queue ?? (pick?.queue ? { id: pick.queue.id, index: pick.queue.index - 1 } : null);
  if (!ref) return null;
  const queue = await settings.queueById(userId, ref.id);
  return queue && !queue.seed && ref.index >= 0 && ref.index < queue.videoIds.length ? { queue, index: ref.index } : null;
}

/**
 * Puts songs into what the room's Echo plays: after the song playing, or
 * after the one Alexa has already lined up, since that one can't be taken
 * back. Playing a list, the list changes in place. Playing a station, the
 * song playing and the new songs become the room's list, and the station
 * carries on once they are done. Null when no music plays in the room.
 */
export async function insertIntoRoomQueue(
  dependencies: RoomQueueInsertDependencies, userId: number, room: string, videoIds: readonly string[], placement: RoomQueuePlacement, now: number,
): Promise<AlexaRoomQueue | null> {
  const streams = await roomMusicStreams(dependencies.rooms, userId, room, now);
  if (!streams) return null;
  const latest = streams.nextToken ?? streams.token;
  const current = decodePlaybackToken(latest)!.videoId;
  const adding = videoIds.filter((id) => id !== current);
  const place = await roomListPlace(dependencies.settings, dependencies.picks, userId, latest);
  let queue: AlexaRoomQueue;
  let index: number;
  if (place) {
    // Songs already played stay put, so every place in the list still means the same song.
    const played = place.queue.videoIds.slice(0, place.index + 1);
    const rest = place.queue.videoIds.slice(place.index + 1).filter((id) => !adding.includes(id));
    const songs = (placement === "next" ? [...played, ...adding, ...rest] : [...played, ...rest, ...adding]).slice(0, ALEXA_QUEUE_MAX_SONGS);
    await dependencies.settings.setQueueSongs(userId, place.queue.queueId, songs);
    queue = { ...place.queue, videoIds: songs };
    index = place.index;
  } else {
    queue = await dependencies.settings.saveQueue(userId, room, { title: "", seed: null, videoIds: [current, ...adding] }, now);
    index = 0;
  }
  dependencies.picks.rechoose(userId, latest, { id: queue.queueId, index });
  return queue;
}
