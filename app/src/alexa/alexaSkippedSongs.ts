import type { StoredMusicTrack } from "../music/musicCatalog";

/**
 * Songs someone chose that an Echo passed over because YouTube wouldn't
 * provide them. Alexa lets a skill speak only when spoken to, so a song that
 * falls out of a queue is explained on the room's screen instead. In memory:
 * a notice matters for a few minutes, not across a restart.
 */
export interface SkippedSong { videoId: string; title: string; artist: string }

export interface AlexaSkippedSongs {
  add: (userId: number, deviceId: string, track: Pick<StoredMusicTrack, "videoId" | "title" | "artist">) => void;
  /** The device's recent ones, oldest first. */
  recent: (userId: number, deviceId: string) => SkippedSong[];
}

/** How long the room's screen says so. */
export const SKIPPED_SONG_NOTICE_MS = 3 * 60_000;
/** A list with many unavailable songs shows its latest few. */
const PER_DEVICE = 3;
const DEVICE_LIMIT = 64;

export function createAlexaSkippedSongs(now: () => number = Date.now): AlexaSkippedSongs {
  const devices = new Map<string, (SkippedSong & { at: number })[]>();
  const key = (userId: number, deviceId: string) => `${userId}:${deviceId}`;
  const current = (id: string) => (devices.get(id) ?? []).filter((song) => now() - song.at < SKIPPED_SONG_NOTICE_MS);
  return {
    add: (userId, deviceId, { videoId, title, artist }) => {
      const id = key(userId, deviceId);
      const songs = [...current(id).filter((song) => song.videoId !== videoId), { videoId, title, artist, at: now() }];
      devices.delete(id);
      devices.set(id, songs.slice(-PER_DEVICE));
      while (devices.size > DEVICE_LIMIT) devices.delete(devices.keys().next().value!);
    },
    recent: (userId, deviceId) => current(key(userId, deviceId)).map(({ videoId, title, artist }) => ({ videoId, title, artist })),
  };
}

/** The server's one record, written by the music skill and read by the rooms API. */
export const alexaSkippedSongs = createAlexaSkippedSongs();
