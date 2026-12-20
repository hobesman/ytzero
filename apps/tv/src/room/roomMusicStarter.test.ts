import { describe, expect, test } from "bun:test";
import type { MusicAlbumPage, MusicTrack } from "../music/musicApi";
import type { RoomQueueRequest, RoomQueueSongs } from "./roomApi";
import { roomMusicStarter, shuffled } from "./roomMusicStarter";

const track = (videoId: string) => ({ videoId, title: videoId }) as MusicTrack;
const titles = { mix: "Your mix", liked: "Liked songs" };

function setup(album?: Partial<MusicAlbumPage>) {
  const sent: RoomQueueRequest[] = [];
  const starter = roomMusicStarter({
    api: { album: async () => ({ tracks: [], ...album }) as MusicAlbumPage },
    play: (request) => sent.push(request), titles, random: () => 0,
  });
  return { sent, starter };
}

describe("room music starter", () => {
  test("sends an album's songs for play next or add to queue, in order", async () => {
    const queued: RoomQueueSongs[] = [];
    const starter = roomMusicStarter({ api: { album: async () => ({ tracks: [] }) as unknown as MusicAlbumPage }, play: () => {}, enqueue: (songs) => queued.push(songs), titles });
    expect(await starter.enqueueTracks!([track("a"), track("b")], "next", "Abbey Road")).toBe(false);
    await starter.enqueueTracks!([track("c")], "last", "Help!");
    expect(queued).toEqual([{ title: "Abbey Road", videoIds: ["a", "b"], placement: "next" }, { title: "Help!", videoIds: ["c"], placement: "last" }]);
    // Without a way to queue into the room, the music screens leave the buttons out.
    expect(setup().starter.enqueueTracks).toBeUndefined();
  });

  test("sends a seed as it is, titled", async () => {
    const { sent, starter } = setup();
    await starter.start({ kind: "playlist", playlistId: "PL1", inOrder: true }, { from: "Road trip" });
    await starter.start({ kind: "mix" });
    await starter.start({ kind: "track", videoId: "abc" });
    expect(sent).toEqual([
      { title: "Road trip", seed: { kind: "playlist", playlistId: "PL1", inOrder: true } },
      { title: "Your mix", seed: { kind: "mix" } },
      { title: "", seed: { kind: "track", videoId: "abc" } },
    ]);
  });

  test("a shuffled album goes as its songs in a shuffled order", async () => {
    const { sent, starter } = setup({ tracks: [track("a"), track("b"), track("c")] });
    await starter.start({ kind: "album", browseId: "MPRE1" }, { shuffle: true, from: "Album" });
    expect(sent).toEqual([{ title: "Album", videoIds: shuffled(["a", "b", "c"], () => 0) }]);
  });

  test("a shuffled album whose songs can't be fetched still plays from its seed", async () => {
    const { sent, starter } = setup();
    await starter.start({ kind: "album", browseId: "MPRE1" }, { shuffle: true, from: "Album" });
    expect(sent).toEqual([{ title: "Album", seed: { kind: "album", browseId: "MPRE1" } }]);
  });

  test("plays a list of songs from the one tapped", async () => {
    const { sent, starter } = setup();
    await starter.playTracks([track("a"), track("b"), track("c")], { from: "Mine", startAt: "b" });
    await starter.playTracks([], { from: "Empty" });
    expect(sent).toEqual([{ title: "Mine", videoIds: ["b", "c"] }]);
  });

  test("shuffled keeps every item", () => {
    expect(shuffled([1, 2, 3, 4], Math.random).sort()).toEqual([1, 2, 3, 4]);
  });
});
