import { describe, expect, test } from "bun:test";
import { parseRoomVideoRequest, roomVideoCommand, type RoomVideoLookup } from "./alexaRoomVideo";
import type { AlexaEnvelope } from "./alexaSkill";
import type { AlexaVideo } from "./alexaVideoCatalog";
import { decodePlaylistToken, encodePlaylistToken, playlistNeighbour, playlistStart, type AlexaVideoPlaylist } from "./alexaVideoPlaylist";
import { createAlexaVideoSkill, decodeVideoToken, type AlexaVideoSkillDependencies } from "./alexaVideoSkill";

const PLAYLIST = "PLabcdefghijklmnopqrstuvwxyz012345";
const id = (n: number) => `vid${String(n).padStart(8, "0")}`;
const video = (n: number, extra: Partial<AlexaVideo> = {}): AlexaVideo => ({
  videoId: id(n), title: `Video ${n}`, channelId: "UC_kids", channelTitle: "Kids Songs", thumbnail: "https://i.ytimg.com/x.jpg",
  duration: 600, resumeAt: null, playable: true, isShort: false, ...extra,
});
// In the profile's order for the playlist: one watched, one that can't play, one left part-way.
const VIDEOS = [video(1, { watched: true }), video(2), video(3, { playable: false }), video(4, { resumeAt: 120 })];

function harness(videos = VIDEOS, extra: Partial<AlexaVideoSkillDependencies> = {}) {
  const searched: string[] = [];
  const playlist = (): AlexaVideoPlaylist => ({ playlistId: PLAYLIST, title: "Bedtime Stories", videos });
  const skill = createAlexaVideoSkill({
    followedChannels: async () => [],
    channelVideos: async () => [],
    findVideo: async (_userId, videoId) => videos.find((item) => item.videoId === videoId) ?? null,
    search: async () => [],
    importVideo: async () => {},
    audioLink: (videoId) => `https://yt.example.com/alexa/video-audio/${videoId}`,
    prepare: () => {},
    recordStarted: async () => {},
    recordProgress: async () => {},
    recordFinished: async () => {},
    playlists: {
      videos: async (_userId, playlistId) => playlistId === PLAYLIST ? playlist() : null,
      followed: async () => [{ playlistId: PLAYLIST, title: "Bedtime Stories" }],
      search: async (_userId, query) => { searched.push(query); return query === "christmas songs" ? [{ playlistId: PLAYLIST, title: "Bedtime Stories" }] : []; },
    },
    ...extra,
  });
  return { skill, searched };
}

const say = (name: string, query?: string, token?: string): AlexaEnvelope => ({
  context: token ? { AudioPlayer: { token, offsetInMilliseconds: 30_000 } } : undefined,
  request: { type: "IntentRequest", intent: { name, slots: query ? { query: { value: query } } : {} } },
});
type Play = { playBehavior: string; audioItem: { stream: { token: string; offsetInMilliseconds: number; expectedPreviousToken?: string } } };
const directive = (response: { response: Record<string, unknown> }) => (response.response.directives as Play[] | undefined)?.[0];
const speech = (response: { response: Record<string, unknown> }) => (response.response.outputSpeech as { text: string } | undefined)?.text;
const tokenOf = (response: { response: Record<string, unknown> }) => directive(response)!.audioItem.stream.token;

describe("playing a video playlist", () => {
  test("tokens carry the playlist and the video playing", () => {
    const token = encodePlaylistToken({ playlistId: PLAYLIST, videoId: id(2) });
    expect(decodePlaylistToken(token)).toEqual({ playlistId: PLAYLIST, videoId: id(2) });
    expect(decodeVideoToken(token)).toBe(id(2));
    expect(decodePlaylistToken(`yvs.UC_kids.${id(2)}.`)).toBeNull();
    expect(decodePlaylistToken("yvp.PL.short")).toBeNull();
  });

  test("starts at the first unfinished video and steps over ones that can't play", () => {
    expect(playlistStart(VIDEOS)?.videoId).toBe(id(2));
    expect(playlistStart(VIDEOS.map((item) => ({ ...item, watched: true })))?.videoId).toBe(id(1));
    expect(playlistNeighbour(VIDEOS, id(2))?.videoId).toBe(id(4));
    expect(playlistNeighbour(VIDEOS, id(4), -1)?.videoId).toBe(id(2));
    expect(playlistNeighbour(VIDEOS, id(4))).toBeNull();
    expect(playlistNeighbour(VIDEOS, "gone0000000")).toBeNull();
  });

  test("plays a followed playlist by name, then queues each next video in order", async () => {
    const { skill, searched } = harness();
    const started = await skill.handle(7, say("PlayPlaylistIntent", "my bedtime stories playlist"));
    expect(speech(started)).toBe("Playing the playlist Bedtime Stories, starting with Video 2.");
    expect(decodePlaylistToken(tokenOf(started))).toEqual({ playlistId: PLAYLIST, videoId: id(2) });
    expect(searched).toEqual([]);

    const queued = directive(await skill.handle(7, { request: { type: "AudioPlayer.PlaybackNearlyFinished", token: tokenOf(started) } }))!;
    expect(queued.playBehavior).toBe("ENQUEUE");
    expect(queued.audioItem.stream.expectedPreviousToken).toBe(tokenOf(started));
    expect(decodePlaylistToken(queued.audioItem.stream.token)?.videoId).toBe(id(4));
    // The next video resumes where the profile left it.
    expect(queued.audioItem.stream.offsetInMilliseconds).toBe(120_000);

    // The last video has nothing after it.
    expect(directive(await skill.handle(7, { request: { type: "AudioPlayer.PlaybackNearlyFinished", token: queued.audioItem.stream.token } }))).toBeUndefined();
    expect(speech(await skill.handle(7, say("AMAZON.NextIntent", undefined, queued.audioItem.stream.token)))).toBe("That's the end of the playlist.");
  });

  test("next and previous move through the playlist", async () => {
    const { skill } = harness();
    const at2 = encodePlaylistToken({ playlistId: PLAYLIST, videoId: id(2) });
    const next = await skill.handle(7, say("AMAZON.NextIntent", undefined, at2));
    expect(decodePlaylistToken(tokenOf(next))?.videoId).toBe(id(4));
    const back = await skill.handle(7, say("AMAZON.PreviousIntent", undefined, tokenOf(next)));
    expect(decodePlaylistToken(tokenOf(back))?.videoId).toBe(id(2));
    expect(directive(back)!.audioItem.stream.offsetInMilliseconds).toBe(0);
    // At the first video, previous starts it over.
    const first = encodePlaylistToken({ playlistId: PLAYLIST, videoId: id(1) });
    expect(decodePlaylistToken(tokenOf(await skill.handle(7, say("AMAZON.PreviousIntent", undefined, first))))?.videoId).toBe(id(1));
  });

  test("searches YouTube for a playlist the profile doesn't follow, and says when there's none", async () => {
    const { skill, searched } = harness();
    expect(speech(await skill.handle(7, say("PlayPlaylistIntent", "christmas songs")))).toStartWith("Playing the playlist Bedtime Stories");
    expect(speech(await skill.handle(7, say("PlayPlaylistIntent", "the playlist nothing like it")))).toBe("I couldn't find a playlist called nothing like it.");
    expect(searched).toEqual(["christmas songs", "nothing like it"]);
    expect(speech(await harness([video(1, { playable: false })]).skill.handle(7, say("PlayPlaylistIntent", "bedtime stories"))))
      .toBe("Nothing in the playlist Bedtime Stories can be played right now.");
    expect(speech(await harness(VIDEOS, { playlists: undefined }).skill.handle(7, say("PlayPlaylistIntent", "bedtime stories"))))
      .toBe("Sorry, playlists aren't available yet.");
  });

  test("plays the exact playlist a room's screen asked for", async () => {
    const picks: string[] = [];
    const { skill, searched } = harness(VIDEOS, {
      roomPick: async (_userId, _deviceId, heard, kind) => { picks.push(`${kind}:${heard}`); return kind === "playlist" ? PLAYLIST : null; },
    });
    const envelope = { ...say("PlayPlaylistIntent", "the playlist sleepy time"), context: { System: { device: { deviceId: "echo-1" } } } } as AlexaEnvelope;
    expect(speech(await skill.handle(7, envelope))).toStartWith("Playing the playlist Bedtime Stories");
    expect(picks).toEqual(["playlist:sleepy time"]);
    expect(searched).toEqual([]);
  });
});

describe("a playlist from a room's screen", () => {
  const lookup: RoomVideoLookup = {
    video: async () => null,
    followed: async () => [],
    playlist: async (playlistId) => playlistId === PLAYLIST ? { title: "Bedtime Stories & Songs!", playable: true }
      : playlistId === "PLnothingplays" ? { title: "Gone", playable: false } : null,
  };

  test("is typed as the playlist's title", async () => {
    expect(parseRoomVideoRequest({ kind: "playlist", playlistId: PLAYLIST })).toEqual({ kind: "playlist", playlistId: PLAYLIST });
    expect(parseRoomVideoRequest({ kind: "playlist", playlistId: "not a playlist!" })).toBeNull();
    expect(await roomVideoCommand("hoban tube", { kind: "playlist", playlistId: PLAYLIST }, lookup)).toBe("ask hoban tube to play the playlist bedtime stories and songs");
    await expect(roomVideoCommand("hoban tube", { kind: "playlist", playlistId: "PLnothingplays" }, lookup)).rejects.toThrow("Nothing in that playlist");
    await expect(roomVideoCommand("hoban tube", { kind: "playlist", playlistId: "PLunknown" }, lookup)).rejects.toThrow("couldn't find");
  });
});
