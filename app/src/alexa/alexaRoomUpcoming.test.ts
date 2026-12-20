import { describe, expect, test } from "bun:test";
import { Hono } from "hono";
import type { StoredMusicTrack } from "../music/musicCatalog";
import { registerAlexaRoomHistoryRoutes } from "../routes/alexaRoomHistoryRoutes";
import { createAlexaNextPicks } from "./alexaNextPicks";
import type { NowPlaying } from "./alexaNowPlaying";
import { encodePlaybackToken } from "./alexaPlayback";
import type { AlexaRoomStore } from "./alexaRooms";
import type { AlexaRoomSettings } from "./alexaRoomSettings";

const id = (n: number) => `vid${String(n).padStart(8, "0")}`;
const track = (n: number) => ({ videoId: id(n), title: `Song ${n}`, artist: "Artist", thumbnail: "", duration: 200 }) as StoredMusicTrack;

function upcomingApi(record: Partial<NowPlaying>, list: string[] | null = null) {
  const nextPicks = createAlexaNextPicks();
  const api = new Hono<{ Variables: { userId: number } }>();
  const nowPlaying = { videoId: id(1), title: "Song 1", artist: "Artist", art: "", durationMs: 200_000, state: "playing", offsetMs: 0,
    startedAt: new Date().toISOString(), nextToken: null, updatedAt: new Date().toISOString(), ...record } as NowPlaying;
  const rooms = { devices: async () => [{ skill: "music", deviceId: "echo", room: "Kitchen", nowPlaying }] } as unknown as AlexaRoomStore;
  const settings = {
    queueById: async (_userId: number, queueId: string) => list && queueId === "list0001" ? { queueId, room: "Kitchen", title: "", seed: null, videoIds: list, savedAt: "" } : null,
  } as unknown as AlexaRoomSettings;
  registerAlexaRoomHistoryRoutes(api, {
    currentUserId: () => 7, rooms, settings, nextPicks,
    findTracks: async (ids) => new Map(ids.map((videoId) => [videoId, track(Number(videoId.slice(3)))])),
  });
  return { nextPicks, upcoming: async () => (await api.request("/alexa/rooms/kitchen/upcoming")).json() as Promise<{ playing: boolean; songs: { videoId: string }[]; station: boolean }> };
}

describe("room up next", () => {
  test("shows the song a station chose as this one started, before Alexa queues it", async () => {
    const token = encodePlaybackToken({ seed: { kind: "track", videoId: id(1) }, videoId: id(1), served: [], skipped: [], failures: 0 });
    const { nextPicks, upcoming } = upcomingApi({ token });
    expect((await upcoming()).songs).toEqual([]);
    const chosen = Promise.resolve({ track: track(2) });
    nextPicks.set(7, token, chosen);
    await chosen;
    expect(await upcoming()).toMatchObject({ songs: [{ videoId: id(2) }], station: true });
  });

  test("a song Alexa never reported ending counts as finished once well past its end", async () => {
    const token = encodePlaybackToken({ seed: { kind: "track", videoId: id(1) }, videoId: id(1), served: [], skipped: [], failures: 0 });
    const { upcoming } = upcomingApi({ token, startedAt: new Date(Date.now() - 3_600_000).toISOString() });
    expect(await upcoming()).toMatchObject({ playing: false, songs: [] });
  });

  test("a song that never got a choice, such as one playing across a restart, gets one when up next is asked", async () => {
    const token = encodePlaybackToken({ seed: { kind: "track", videoId: id(1) }, videoId: id(1), served: [], skipped: [], failures: 0 });
    const { nextPicks, upcoming } = upcomingApi({ token });
    const asked: number[] = [];
    nextPicks.setChooser((userId, chosenFor) => { asked.push(userId); nextPicks.set(userId, chosenFor, Promise.resolve({ track: track(4) })); });
    expect((await upcoming()).songs.map((song) => song.videoId)).toEqual([id(4)]);
    expect((await upcoming()).songs.map((song) => song.videoId)).toEqual([id(4)]);
    expect(asked).toEqual([7]);
  });

  test("once Alexa has queued a song, that one is shown", async () => {
    const state = { seed: { kind: "track" as const, videoId: id(1) }, served: [] as string[], skipped: [] as string[], failures: 0 };
    const token = encodePlaybackToken({ ...state, videoId: id(1) });
    const { nextPicks, upcoming } = upcomingApi({ token, nextToken: encodePlaybackToken({ ...state, videoId: id(3) }) });
    const chosen = Promise.resolve({ track: track(2) });
    nextPicks.set(7, token, chosen);
    await chosen;
    expect((await upcoming()).songs.map((song) => song.videoId)).toEqual([id(3)]);
  });

  test("songs queued after a station's song show as its list", async () => {
    const token = encodePlaybackToken({ seed: { kind: "mix" }, videoId: id(1), served: [], skipped: [], failures: 0 });
    const { nextPicks, upcoming } = upcomingApi({ token }, [id(1), id(5), id(6)]);
    nextPicks.set(7, token, Promise.resolve({ track: track(5), queue: { id: "list0001", index: 1 } }));
    expect((await upcoming()).songs.map((song) => song.videoId)).toEqual([id(5), id(6)]);
  });

  test("songs queued after the song Alexa lined up show after it", async () => {
    const state = { seed: { kind: "mix" as const }, served: [] as string[], skipped: [] as string[], failures: 0 };
    const token = encodePlaybackToken({ ...state, videoId: id(1) });
    const nextToken = encodePlaybackToken({ ...state, videoId: id(2) });
    const { nextPicks, upcoming } = upcomingApi({ token, nextToken }, [id(2), id(5)]);
    nextPicks.set(7, nextToken, Promise.resolve({ track: track(5), queue: { id: "list0001", index: 1 } }));
    expect((await upcoming()).songs.map((song) => song.videoId)).toEqual([id(2), id(5)]);
  });
});
