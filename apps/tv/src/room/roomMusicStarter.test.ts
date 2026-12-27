import { describe, expect, test } from "bun:test";
import type { MusicAlbumPage, MusicPlaylistPage, MusicTrack } from "../music/musicApi";
import type { RoomQueueRequest, RoomQueueSongs } from "./roomApi";
import { roomMusicStarter, shuffled, type RoomSongs } from "./roomMusicStarter";

const track = (videoId: string) => ({ videoId, title: videoId }) as MusicTrack;
const titles = { mix: "Your mix", liked: "Liked songs" };

function setup(album?: Partial<MusicAlbumPage>) {
  const sent: RoomQueueRequest[] = [];
  const offered: (RoomSongs | undefined)[] = [];
  const starter = roomMusicStarter({
    api: { album: async () => ({ tracks: [], ...album }) as MusicAlbumPage, playlist: async () => ({ tracks: [track("p1"), track("p2")] }) as unknown as MusicPlaylistPage },
    play: (request, songs) => { sent.push(request); offered.push(songs); }, titles, random: () => 0,
  });
  return { sent, offered, starter };
}

describe("room music starter", () => {
  test("sends an album's songs for play next or add to queue, in order", async () => {
    const queued: RoomQueueSongs[] = [];
    const fromMenu: boolean[] = [];
    const starter = roomMusicStarter({ api: { album: async () => ({ tracks: [] }) as unknown as MusicAlbumPage, playlist: async () => ({ tracks: [] }) as unknown as MusicPlaylistPage }, play: () => {}, enqueue: (songs, menu) => { queued.push(songs); fromMenu.push(menu); }, titles });
    expect(await starter.enqueueTracks!([track("a"), track("b")], "next", "Abbey Road")).toBe(false);
    await starter.enqueueTracks!([track("c")], "last", "Help!");
    expect(queued).toEqual([{ title: "Abbey Road", videoIds: ["a", "b"], placement: "next" }, { title: "Help!", videoIds: ["c"], placement: "last" }]);
    starter.enqueueFromMenu!(track("d"), "next");
    expect(queued[2]).toEqual({ title: "d", videoIds: ["d"], placement: "next" });
    expect(fromMenu).toEqual([false, false, true]);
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

  test("offers the songs a request could queue instead, and none for a station", async () => {
    const { offered, starter } = setup({ tracks: [track("a"), track("b")] });
    await starter.start({ kind: "track", videoId: "abc" });
    await starter.start({ kind: "album", browseId: "M" }, { from: "Album" });
    await starter.start({ kind: "playlist", playlistId: "P" }, { from: "List" });
    await starter.start({ kind: "playlist", playlistId: "P", startAt: "p2" }, { from: "List" });
    await starter.playTracks([track("a"), track("b")], { from: "Mine", startAt: "b" });
    await starter.playTracks([track("a"), track("b")], { from: "Mine" });
    expect(await Promise.all(offered.map((songs) => songs?.load()))).toEqual([["abc"], ["a", "b"], ["p1", "p2"], ["p2"], ["b"], ["a", "b"]]);
    expect(offered.map((songs) => songs?.title)).toEqual(["", "Album", "List", "", "b", "Mine"]);
    await starter.start({ kind: "mix" });
    await starter.start({ kind: "artist", artistId: "A" });
    expect(offered.slice(6)).toEqual([undefined, undefined]);
  });

  test("shuffled keeps every item", () => {
    expect(shuffled([1, 2, 3, 4], Math.random).sort()).toEqual([1, 2, 3, 4]);
  });
});
