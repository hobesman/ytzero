import { describe, expect, test } from "bun:test";
import { roomReplaceQuestion } from "../../../shared/room/roomReplace";
import type { AlexaRoom, RoomCurrent, RoomOrigin } from "./roomApi";

const playing = (origin: RoomOrigin, state = "playing", title: string | null = "Harvest Moon"): RoomCurrent =>
  ({ origin, state, title, artist: null, art: null, durationMs: null, positionMs: null, source: null });
const room = (current: RoomCurrent | null, pending: AlexaRoom["pending"] = null): AlexaRoom =>
  ({ room: "Kitchen", nowPlaying: null, pending, homeAssistant: null, current, devices: [] });
const starting = (skill: "music" | "books") => ({ skill, videoId: "x", title: "Dune", artist: "", art: "", durationMs: null, requestedAt: "2030-06-01T12:00:05Z" });

describe("asking before a tap replaces what a room plays", () => {
  test("songs over music can play now or join the queue", () => {
    expect(roomReplaceQuestion(room(playing("music")), { queue: "music" })).toEqual({ playing: "Harvest Moon", starting: false, canQueue: true });
  });

  test("a video, a book or a station over music can only replace it", () => {
    expect(roomReplaceQuestion(room(playing("music")), {})?.canQueue).toBe(false);
  });

  test("songs over a video, a book, Plex or another app can only replace it", () => {
    for (const origin of ["video", "books", "movies", "home-assistant"] as const) {
      expect(roomReplaceQuestion(room(playing(origin)), { queue: "music" })).toEqual({ playing: "Harvest Moon", starting: false, canQueue: false });
    }
  });

  test("a video can join the queue behind a video, but not behind music, and a song not behind a video", () => {
    expect(roomReplaceQuestion(room(playing("video")), { queue: "video" })?.canQueue).toBe(true);
    expect(roomReplaceQuestion(room(playing("music")), { queue: "video" })?.canQueue).toBe(false);
    expect(roomReplaceQuestion(room(playing("video")), { queue: "music" })?.canQueue).toBe(false);
  });

  test("nothing is asked in a room that is quiet, paused or unknown", () => {
    expect(roomReplaceQuestion(null, { queue: "music" })).toBe(null);
    expect(roomReplaceQuestion(room(null), { queue: "music" })).toBe(null);
    for (const state of ["paused", "stopped", "finished"]) expect(roomReplaceQuestion(room(playing("music", state)), { queue: "music" })).toBe(null);
  });

  test("something still starting is asked about, without a queue to join yet", () => {
    expect(roomReplaceQuestion(room(null, starting("music")), { queue: "music" })).toEqual({ playing: "Dune", starting: true, canQueue: false });
  });

  test("play next asks only where it would cut something off", () => {
    expect(roomReplaceQuestion(room(playing("music")), { queue: "music", queueing: true })).toBe(null);
    expect(roomReplaceQuestion(room(playing("books")), { queue: "music", queueing: true })).toEqual({ playing: "Harvest Moon", starting: false, canQueue: false });
    expect(roomReplaceQuestion(room(null), { queue: "music", queueing: true })).toBe(null);
  });

  test("an app that names no title still gets the question", () => {
    expect(roomReplaceQuestion(room(playing("home-assistant", "playing", null)), { queue: "music" })?.playing).toBe(null);
  });
});
