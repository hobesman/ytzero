import { describe, expect, test } from "bun:test";
import { ApiError } from "../api";
import type { MusicLyrics } from "../music/musicApi";
import { loadRoomLyrics, type RoomLyricsSources } from "./roomLyrics";

const lyrics: MusicLyrics = { videoId: "v", synced: null, plain: "la la", instrumental: false, source: "LRCLIB" };
const vtt = "WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nHello\n\n00:00:04.000 --> 00:00:06.000\nWorld\n";

function sources(overrides: Partial<RoomLyricsSources> = {}): RoomLyricsSources {
  return {
    trackLyrics: async () => lyrics,
    songLyrics: async () => ({ ...lyrics, plain: "by name" }),
    subtitles: async () => ({ subtitles: [{ lang: "en", url: "/en.vtt", label: "English" }, { lang: "de", url: "/de.vtt", label: "Deutsch" }] }),
    subtitleText: async (url) => url === "/de.vtt" ? vtt : "WEBVTT\n",
    readAlong: async () => [{ time: 0, text: "Chapter one." }],
    ...overrides,
  };
}

describe("loadRoomLyrics", () => {
  test("a track's and a named song's lyrics", async () => {
    expect((await loadRoomLyrics({ kind: "track", videoId: "v", key: "t" }, sources(), "en")).lyrics?.plain).toBe("la la");
    expect((await loadRoomLyrics({ kind: "song", artist: "A", title: "B", duration: null, key: "s" }, sources(), "en")).lyrics?.plain).toBe("by name");
  });

  test("a video's subtitles in the screen's language, as synced lines", async () => {
    const result = await loadRoomLyrics({ kind: "video", videoId: "v", key: "v" }, sources(), "de");
    expect(result.captions).toBe("Deutsch");
    expect(result.lyrics?.synced).toEqual([{ time: 1, text: "Hello" }, { time: 4, text: "World" }]);
  });

  test("a video the server doesn't have has no subtitles; another error is a failure", async () => {
    const missing = sources({ subtitles: async () => { throw new ApiError("not found", 404); } });
    expect(await loadRoomLyrics({ kind: "video", videoId: "v", key: "v" }, missing, "en")).toEqual({ lyrics: null });
    const broken = sources({ subtitles: async () => { throw new ApiError("boom", 500); } });
    await expect(loadRoomLyrics({ kind: "video", videoId: "v", key: "v" }, broken, "en")).rejects.toThrow("boom");
  });

  test("a book's read-along text, and none when it has none", async () => {
    expect((await loadRoomLyrics({ kind: "book", bookId: "b", key: "b" }, sources(), "en")).lyrics?.synced).toEqual([{ time: 0, text: "Chapter one." }]);
    expect((await loadRoomLyrics({ kind: "book", bookId: "b", key: "b" }, sources({ readAlong: async () => null }), "en")).lyrics).toBeNull();
  });
});
