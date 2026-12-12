import { describe, expect, test } from "bun:test";
import { mergePlaylistResults, searchMusicPlaylists } from "./musicPlaylistSearch";
import type { MusicPlaylist } from "./youtubeMusicClient";

const playlist = (playlistId: string): MusicPlaylist => ({ playlistId, title: playlistId, subtitle: "", thumbnail: "" });
const many = (prefix: string, count: number) => Array.from({ length: count }, (_, i) => playlist(`${prefix}${i}`));
const ids = (list: MusicPlaylist[]) => list.map((item) => item.playlistId);

describe("mergePlaylistResults", () => {
  test("gives featured and community half the room each, featured first", () => {
    const merged = mergePlaylistResults(many("RDCLAK5uy_", 20), many("PL", 19));
    expect(ids(merged)).toEqual([...ids(many("RDCLAK5uy_", 6)), ...ids(many("PL", 6))]);
  });

  test("lets one side fill the room the other leaves", () => {
    expect(ids(mergePlaylistResults(many("RDCLAK5uy_", 3), many("PL", 19)))).toEqual([...ids(many("RDCLAK5uy_", 3)), ...ids(many("PL", 9))]);
    expect(ids(mergePlaylistResults(many("RDCLAK5uy_", 20), many("PL", 2)))).toEqual([...ids(many("RDCLAK5uy_", 10)), ...ids(many("PL", 2))]);
    expect(mergePlaylistResults([], [])).toEqual([]);
  });

  test("lists a playlist once, where it first appears", () => {
    const merged = mergePlaylistResults([playlist("PLshared"), playlist("PLshared")], [playlist("PLshared"), playlist("PLother")]);
    expect(ids(merged)).toEqual(["PLshared", "PLother"]);
  });
});

describe("searchMusicPlaylists", () => {
  test("asks both searches with the same query", async () => {
    const asked: string[] = [];
    const client = {
      searchPlaylists: async (_userId: number, query: string) => { asked.push(`featured:${query}`); return [playlist("RDCLAK5uy_a")]; },
      searchCommunityPlaylists: async (_userId: number, query: string) => { asked.push(`community:${query}`); return [playlist("PLb")]; },
    };
    expect(ids(await searchMusicPlaylists(client, 1, "lofi"))).toEqual(["RDCLAK5uy_a", "PLb"]);
    expect(asked.sort()).toEqual(["community:lofi", "featured:lofi"]);
  });

  test("keeps the side that answered when the other fails", async () => {
    const fail = async (): Promise<MusicPlaylist[]> => { throw new Error("blocked"); };
    expect(ids(await searchMusicPlaylists({ searchPlaylists: fail, searchCommunityPlaylists: async () => [playlist("PLb")] }, 1, "q"))).toEqual(["PLb"]);
    expect(ids(await searchMusicPlaylists({ searchPlaylists: async () => [playlist("RDCLAK5uy_a")], searchCommunityPlaylists: fail }, 1, "q"))).toEqual(["RDCLAK5uy_a"]);
    expect(await searchMusicPlaylists({ searchPlaylists: fail, searchCommunityPlaylists: fail }, 1, "q")).toEqual([]);
  });
});
