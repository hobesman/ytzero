import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Hono } from "hono";
import { AsyncDatabaseClient } from "../databaseClient";
import { registerAlexaRoomVideoQueueRoutes } from "../routes/alexaRoomVideoQueueRoutes";
import type { NowPlaying } from "./alexaNowPlaying";
import type { RoomControlDependencies } from "./alexaRoomControl";
import type { AlexaRoomSettings } from "./alexaRoomSettings";
import type { AlexaRoomStore } from "./alexaRooms";
import type { AlexaEnvelope } from "./alexaSkill";
import { withStreamStart } from "./alexaStreamTokens";
import type { AlexaVideo } from "./alexaVideoCatalog";
import { encodePlaylistToken } from "./alexaVideoPlaylist";
import { createAlexaVideoQueue, decodeVideoQueueToken, encodeVideoQueueToken, type AlexaVideoQueue } from "./alexaVideoQueue";
import { SHUFFLE_PLAYED_LIMIT, encodeShuffleToken } from "./alexaVideoShuffle";
import { createAlexaVideoSkill, decodeVideoToken, encodeVideoToken } from "./alexaVideoSkill";

const PLAYLIST = "PLabcdefghijklmnopqrstuvwxyz012345";
const id = (n: number) => `vid${String(n).padStart(8, "0")}`;
const video = (n: number, extra: Partial<AlexaVideo> = {}): AlexaVideo => ({
  videoId: id(n), title: `Video ${n}`, channelId: "UC_kids", channelTitle: "Kids Songs", thumbnail: "", duration: 600, resumeAt: null, playable: true, isShort: false, ...extra,
});
// 9 can't play on an Echo.
const VIDEOS = [1, 2, 3, 4, 5, 6].map((n) => video(n)).concat(video(9, { playable: false }));
const find = async (_userId: number, videoId: string) => VIDEOS.find((item) => item.videoId === videoId) ?? null;

let db: AsyncDatabaseClient;
beforeAll(async () => {
  db = new AsyncDatabaseClient("sqlite", ":memory:");
  await db.exec("CREATE TABLE alexa_room_video_queues (user_id INTEGER NOT NULL, room_key TEXT NOT NULL, video_ids TEXT NOT NULL DEFAULT '', saved_at TEXT NOT NULL, PRIMARY KEY (user_id, room_key))");
});
afterAll(() => db.close());

let users = 100;
/** The skill on one Echo in the Kitchen, with a queue of its own. */
function echo(waiting: number[] = []) {
  const userId = users++;
  const queue = createAlexaVideoQueue(db);
  const late: string[] = [];
  const skill = createAlexaVideoSkill({
    followedChannels: async () => [], channelVideos: async () => VIDEOS, findVideo: find, search: async () => [{ videoId: id(6), duration: "10:00" } as never],
    importVideo: async () => {}, audioLink: (videoId) => `https://yt.example.com/alexa/video-audio/${videoId}`, prepare: () => {},
    recordStarted: async () => {}, recordProgress: async () => {}, recordFinished: async () => {},
    playlists: { videos: async () => ({ playlistId: PLAYLIST, title: "Stories", videos: VIDEOS.slice(0, 3) }), followed: async () => [], search: async () => [] },
    roomQueue: {
      list: (user) => queue.list(user, "Kitchen"), remove: async (user, _device, videoId) => { await queue.remove(user, "Kitchen", videoId); },
      clear: (user) => queue.clear(user, "Kitchen"), start: async (_user, _device, videoId) => { late.push(videoId); },
    },
    roomPick: async (_user, _device, heard) => heard === "from the screen" ? id(5) : null,
  });
  const send = async (envelope: AlexaEnvelope) => {
    const answer = await skill.handle(userId, { ...envelope, context: { ...envelope.context, System: { device: { deviceId: "echo-1" } } } } as AlexaEnvelope);
    const play = (answer.response.directives as { playBehavior: string; audioItem: { stream: { token: string } } }[] | undefined)?.[0];
    return { token: play?.audioItem?.stream.token, behavior: play?.playBehavior };
  };
  const event = (type: string, token: string, seconds = 600) => send({ request: { type: `AudioPlayer.${type}`, token, offsetInMilliseconds: seconds * 1000 } });
  const say = (name: string, query?: string, token?: string) => send({
    context: token ? { AudioPlayer: { token, offsetInMilliseconds: 1000 } } : undefined,
    request: { type: "IntentRequest", intent: { name, slots: query ? { query: { value: query } } : {} } },
  });
  return {
    userId, queue, late, event, say, waiting: () => queue.list(userId, "Kitchen"),
    ready: async () => { if (waiting.length) await queue.add(userId, "Kitchen", waiting.map(id), "last"); },
  };
}

describe("the video queue's list", () => {
  test("adds first or last, moves a video already waiting, and keeps rooms apart", async () => {
    const queue = createAlexaVideoQueue(db);
    await queue.add(1, "Kitchen", [id(1), id(2)], "last");
    expect(await queue.add(1, "kitchen", [id(3)], "next")).toEqual([id(3), id(1), id(2)]);
    expect(await queue.add(1, "Kitchen", [id(3), id(4)], "last")).toEqual([id(1), id(2), id(3), id(4)]);
    expect(await queue.list(1, "Den")).toEqual([]);
    expect(await queue.list(2, "Kitchen")).toEqual([]);
    expect(await queue.remove(1, "Kitchen", id(2))).toEqual([id(1), id(3), id(4)]);
    await queue.clear(1, "KITCHEN");
    expect(await queue.list(1, "Kitchen")).toEqual([]);
  });

  test("a token names the video and what carries on after it, within Alexa's limit", () => {
    const after = encodePlaylistToken({ playlistId: PLAYLIST, videoId: id(1) });
    const token = encodeVideoQueueToken({ videoId: id(2), after });
    expect(decodeVideoQueueToken(withStreamStart(token, 60_000))).toEqual({ videoId: id(2), after });
    expect(decodeVideoToken(token)).toBe(id(2));
    expect(decodeVideoQueueToken(encodeVideoQueueToken({ videoId: id(2), after: null }))).toEqual({ videoId: id(2), after: null });
    for (const bad of [null, "yvq.short", `yvq.${id(1)}x`, encodeVideoToken(id(1))]) expect(decodeVideoQueueToken(bad)).toBeNull();
    const shuffle = encodeShuffleToken({ channelId: "U".repeat(24), videoId: id(1), played: Array.from({ length: SHUFFLE_PLAYED_LIMIT }, (_, n) => id(n)) });
    expect(withStreamStart(encodeVideoQueueToken({ videoId: id(2), after: shuffle }), 9e9).length).toBeLessThan(1024);
  });
});

describe("an Echo playing through the queue", () => {
  test("waiting videos follow in order, each leaving the list as it starts, skipping one that can't play", async () => {
    const kitchen = echo([2, 9, 3]);
    await kitchen.ready();
    const second = await kitchen.event("PlaybackNearlyFinished", encodeVideoToken(id(1)));
    expect(second.behavior).toBe("ENQUEUE");
    expect(decodeVideoToken(second.token)).toBe(id(2));
    expect(await kitchen.waiting()).toEqual([id(2), id(9), id(3)]);
    await kitchen.event("PlaybackStarted", second.token!, 0);
    const third = await kitchen.event("PlaybackNearlyFinished", second.token!);
    expect(decodeVideoToken(third.token)).toBe(id(3));
    await kitchen.event("PlaybackStarted", third.token!, 0);
    expect(await kitchen.waiting()).toEqual([]);
    expect((await kitchen.event("PlaybackNearlyFinished", third.token!)).token).toBeUndefined();
  });

  test("a playlist carries on where it was once the queue is empty", async () => {
    const kitchen = echo([5]);
    await kitchen.ready();
    const queued = await kitchen.event("PlaybackNearlyFinished", encodePlaylistToken({ playlistId: PLAYLIST, videoId: id(1) }));
    expect(decodeVideoToken(queued.token)).toBe(id(5));
    await kitchen.event("PlaybackStarted", queued.token!, 0);
    expect((await kitchen.event("PlaybackNearlyFinished", queued.token!)).token).toBe(encodePlaylistToken({ playlistId: PLAYLIST, videoId: id(2) }));
  });

  test("next plays the first waiting video", async () => {
    const kitchen = echo([4]);
    await kitchen.ready();
    const next = await kitchen.say("AMAZON.NextIntent", undefined, encodeVideoToken(id(1)));
    expect(next.behavior).toBe("REPLACE_ALL");
    expect(decodeVideoToken(next.token)).toBe(id(4));
  });

  test("asking aloud for something new replaces the queue; a screen's request leaves that to the screen", async () => {
    const kitchen = echo([2, 3]);
    await kitchen.ready();
    expect(decodeVideoToken((await kitchen.say("PlayVideoIntent", "from the screen")).token)).toBe(id(5));
    expect(await kitchen.waiting()).toEqual([id(2), id(3)]);
    expect(decodeVideoToken((await kitchen.say("PlayVideoIntent", "something else")).token)).toBe(id(6));
    expect(await kitchen.waiting()).toEqual([]);
  });

  test("a video queued after Alexa asked what's next is started once this one ends", async () => {
    const kitchen = echo();
    const token = encodeVideoToken(id(1));
    expect((await kitchen.event("PlaybackNearlyFinished", token, 590)).token).toBeUndefined();
    await kitchen.queue.add(kitchen.userId, "Kitchen", [id(2)], "last");
    await kitchen.event("PlaybackFinished", token);
    expect(kitchen.late).toEqual([id(2)]);
    // One that already follows by itself isn't started a second time.
    const punctual = echo([2]);
    await punctual.ready();
    await punctual.event("PlaybackNearlyFinished", token, 590);
    await punctual.event("PlaybackFinished", token);
    expect(punctual.late).toEqual([]);
  });
});

describe("the room's video queue over the API", () => {
  function room(state: Partial<NowPlaying> | null) {
    const userId = users++;
    const queue: AlexaVideoQueue = createAlexaVideoQueue(db);
    const typed: string[] = [];
    const imported: string[] = [];
    const found = new Map(VIDEOS.map((item) => [item.videoId, item]));
    const at = new Date().toISOString();
    const nowPlaying = state && { token: encodeVideoToken(id(1)), videoId: id(1), title: "Video 1", artist: "", art: "", durationMs: 600_000, state: "playing", offsetMs: 0, startedAt: at, nextToken: null, updatedAt: at, ...state };
    const rooms = { devices: async () => [{ skill: "video", deviceId: "echo-1", room: "Kitchen", nowPlaying }] } as unknown as AlexaRoomStore;
    const settings = { entity: async () => "media_player.kitchen", spelling: async () => null } as unknown as AlexaRoomSettings;
    const api = new Hono<{ Variables: { userId: number } }>();
    registerAlexaRoomVideoQueueRoutes(api, {
      currentUserId: () => userId, rooms, settings, now: Date.now, queue, findVideo: async (_user, videoId) => found.get(videoId) ?? null,
      importVideo: async (_user, videoId) => { imported.push(videoId); if (videoId === id(7)) found.set(videoId, video(7)); },
      playlist: async (_user, playlistId) => playlistId === PLAYLIST ? [video(1, { watched: true }), video(2), video(9, { playable: false }), video(3)] : null,
      videoLookup: () => ({ video: async (videoId) => found.get(videoId) ?? null, followed: async () => [] }),
      controls: () => ({
        homeAssistant: { typeCommand: async (_entity: string, command: string) => { typed.push(command); } }, invocations: { video: "hoban tube" }, rooms, settings, skills: { video: true }, now: Date.now,
      }) as unknown as RoomControlDependencies,
    });
    const call = async (method: string, path = "", body?: unknown) => {
      const answer = await api.request(`/alexa/rooms/kitchen/video/queue${path}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
      return { status: answer.status, body: await answer.json() as { videos: { videoId: string }[]; [key: string]: unknown } };
    };
    return { call, typed, imported, add: (videoId: string, placement: string) => call("POST", "", { kind: "video", videoId, placement }), ids: async () => (await call("GET")).body.videos.map((item) => item.videoId) };
  }

  test("adds, lists and removes while a video plays, bringing in one YT Zero doesn't have", async () => {
    const kitchen = room({});
    expect((await kitchen.add(id(2), "last")).body).toMatchObject({ inserted: true, added: 1 });
    await kitchen.add(id(7), "next");
    expect(kitchen.imported).toEqual([id(7)]);
    expect(await kitchen.ids()).toEqual([id(7), id(2)]);
    // The one playing isn't queued behind itself.
    expect((await kitchen.add(id(1), "next")).body).toMatchObject({ inserted: true, added: 0 });
    expect((await kitchen.call("DELETE", `/${id(7)}`)).body.videos.map((item) => item.videoId)).toEqual([id(2)]);
    expect(kitchen.typed).toEqual([]);
  });

  test("a playlist goes in from its first unfinished video", async () => {
    const kitchen = room({ token: encodePlaylistToken({ playlistId: "PLother", videoId: id(6) }), videoId: id(6) });
    await kitchen.call("POST", "", { kind: "playlist", playlistId: PLAYLIST, placement: "last" });
    expect((await kitchen.call("GET")).body).toMatchObject({ playing: true, continues: "playlist", videos: [{ videoId: id(2) }, { videoId: id(3) }] });
  });

  test("with no video playing, it plays at once", async () => {
    for (const state of [null, { state: "finished" as const }, { state: "stopped" as const }]) {
      const kitchen = room(state);
      expect((await kitchen.add(id(2), "next")).body.started).toBeTruthy();
      expect(kitchen.typed).toEqual(["ask hoban tube to play the video video 2 from kids songs"]);
      expect(await kitchen.ids()).toEqual([]);
    }
  });

  test("says why something can't be queued", async () => {
    const kitchen = room({});
    expect((await kitchen.add(id(9), "next")).status).toBe(400);
    expect((await kitchen.add(id(8), "next")).status).toBe(404);
    expect((await kitchen.add(id(2), "soon")).status).toBe(400);
    expect((await kitchen.call("POST", "", { kind: "latest", channelId: `UC${"a".repeat(22)}`, placement: "next" })).status).toBe(400);
  });
});
