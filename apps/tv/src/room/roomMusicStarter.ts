import type { MusicApi, MusicSeed, MusicTrack } from "../music/musicApi";
import type { MusicStarter } from "../music/musicRemote";
import type { RoomQueueRequest, RoomQueueSongs } from "./roomApi";

/** Randomly reordered copy; `random` is for tests. */
export function shuffled<T>(items: readonly T[], random: () => number = Math.random): T[] {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index--) {
    const other = Math.floor(random() * (index + 1));
    [copy[index], copy[other]] = [copy[other]!, copy[index]!];
  }
  return copy;
}

/** The music screens' starter, with the song menu's own way to queue one. */
export type RoomMusicStarter = MusicStarter & { enqueueFromMenu?: (track: MusicTrack, placement: "next" | "last") => void };

/** Songs to queue, named by `title` where they have a name. */
export type RoomSongs = { title: string; load: () => Promise<string[]> };

/**
 * Room mode's stand-in for the music session: the music screens call it as
 * they would music mode's, and it sends what they asked for to the room
 * instead of playing it on the phone.
 *
 * The room queue has no shuffle, so a shuffled album or list of songs goes as
 * its songs in a shuffled order (as the web room page does); a station then
 * doesn't follow them. A playlist seed is already shuffled by the server.
 */
export function roomMusicStarter({ api, play, enqueue, titles, random }: {
  api: Pick<MusicApi, "album" | "playlist">;
  /** `songs`: what "Play next" or "Add to queue" would add instead, for a request that has them; fetched only if chosen. */
  play: (request: RoomQueueRequest, songs?: RoomSongs) => void;
  /** "Play next" / "Add to queue" into what the room plays; it tells the listener how that went. `fromMenu`: picked from a song's menu, so deliberate. */
  enqueue?: (songs: RoomQueueSongs, fromMenu: boolean) => void;
  /** Names for the stations that come without one. */
  titles: { mix: string; liked: string };
  random?: () => number;
}): RoomMusicStarter {
  const titleFor = (seed: MusicSeed, from: string | undefined) => from
    ?? (seed.kind === "mix" ? titles.mix : seed.kind === "liked" ? titles.liked : "");
  const ids = (tracks: readonly MusicTrack[]) => tracks.map((track) => track.videoId);
  /** The songs a seed stands for: the one tapped, or the whole album or playlist. A station has none to list. */
  const songsOf = (seed: MusicSeed, title: string): RoomSongs | undefined => {
    if (seed.kind === "track") return { title, load: async () => [seed.videoId] };
    if (seed.kind !== "album" && seed.kind !== "playlist") return undefined;
    const startAt = seed.startAt;
    if (startAt) return { title: "", load: async () => [startAt] };
    return { title, load: async () => ids((seed.kind === "album" ? await api.album(seed.browseId) : await api.playlist(seed.playlistId)).tracks) };
  };
  return {
    // Fetching a station ahead only helps a phone that is about to play it.
    warm() {},
    async start(seed, options = {}) {
      const title = titleFor(seed, options.from);
      if (options.shuffle && seed.kind === "album") {
        const album = await api.album(seed.browseId).catch(() => null);
        if (album?.tracks.length) {
          const videoIds = ids(shuffled(album.tracks, random));
          play({ title, videoIds }, { title, load: async () => videoIds });
          return;
        }
      }
      play({ title, seed }, songsOf(seed, title));
    },
    async playTracks(tracks: MusicTrack[], options) {
      const ordered = options.shuffle ? shuffled(tracks, random) : tracks;
      const start = options.startAt ? Math.max(0, ordered.findIndex((track) => track.videoId === options.startAt)) : 0;
      const videoIds = ordered.slice(start).map((track) => track.videoId);
      if (!videoIds.length) return;
      // A song tapped in a list plays the list from there, but only that song goes into the queue.
      const tapped = options.startAt ? ordered[start] : undefined;
      play({ title: options.from, videoIds }, tapped ? { title: tapped.title, load: async () => [tapped.videoId] } : { title: options.from, load: async () => videoIds });
    },
    ...(enqueue ? {
      // False: the room's own notice says how it went, not the music screens'.
      async enqueueTracks(tracks: MusicTrack[], placement: "next" | "last", from: string) {
        if (tracks.length) enqueue({ title: from, videoIds: ids(tracks), placement }, false);
        return false;
      },
      enqueueFromMenu(track: MusicTrack, placement: "next" | "last") {
        enqueue({ title: track.title, videoIds: [track.videoId], placement }, true);
      },
    } : {}),
  };
}
