import { log } from "../logger";
import { unavailableVideos } from "../unavailableVideos";
import { musicTrack, upsertMusicTracks, type StoredMusicTrack } from "../music/musicCatalog";
import type { MusicPlay } from "../music/musicPlays";
import { stationSeedKey, type MusicStations, type StationSeed } from "../music/musicStation";
import type { MusicPlaylist, YouTubeMusicClient } from "../music/youtubeMusicClient";
import {
  advancedState, decodePlaybackToken, encodePlaybackToken, playDirective, playResponse, retriedState, silent, speak, stopDirective,
  type AlexaPlaybackState, type AlexaQueueRef, type AlexaResponse,
} from "./alexaPlayback";
import { createAlexaNextPicks, type AlexaNextPick, type AlexaNextPicks } from "./alexaNextPicks";
import { nextInQueue, startRoomQueue, type AlexaQueueSource } from "./alexaQueue";
import { alexaSkippedSongs, type AlexaSkippedSongs } from "./alexaSkippedSongs";
import { isoDurationSeconds } from "./alexaVideoMatch";

/** The parts of an Alexa request envelope the skill reads. */
export interface AlexaEnvelope {
  context?: {
    /** device.deviceId is opaque, and different for each skill on the same Echo. */
    System?: { application?: { applicationId?: string }; device?: { deviceId?: string } };
    AudioPlayer?: { token?: string; offsetInMilliseconds?: number; playerActivity?: string };
  };
  session?: { application?: { applicationId?: string }; attributes?: Record<string, unknown> };
  request?: {
    type?: string;
    timestamp?: string;
    token?: string;
    offsetInMilliseconds?: number;
    intent?: { name?: string; slots?: Record<string, { value?: string }> };
    error?: { type?: string; message?: string };
    /** On PlaybackFailed: where the failed stream had got to. */
    currentPlaybackState?: { token?: string; offsetInMilliseconds?: number; playerActivity?: string };
  };
}

export function envelopeSkillId(envelope: AlexaEnvelope): string | undefined {
  return envelope.context?.System?.application?.applicationId ?? envelope.session?.application?.applicationId;
}

/** The Echo the request came from. Alexa sends it with every request, AudioPlayer events included. */
export function envelopeDeviceId(envelope: AlexaEnvelope): string | undefined {
  const id = envelope.context?.System?.device?.deviceId;
  return typeof id === "string" && id ? id.slice(0, 512) : undefined;
}

export interface AlexaSkillDependencies {
  client: Pick<YouTubeMusicClient, "searchSongs" | "searchAll">;
  stations: Pick<MusicStations, "next">;
  /** Starts fetching a song's audio before Alexa asks for it. A promise settles once that worked or failed. */
  prepare: (userId: number, videoId: string) => unknown;
  /** The song's audio; with a start, a playlist that begins at that place, since an Echo can't start part way into the plain file. */
  audioLink: (videoId: string, userId: number, startSeconds?: number) => string;
  /** Where a playlist started at a place really begins: the start of the segment holding it. */
  streamStart?: (userId: number, videoId: string, offsetSeconds: number) => Promise<number>;
  recordPlay: (userId: number, play: MusicPlay) => Promise<void>;
  findTrack?: (videoId: string) => Promise<StoredMusicTrack | null>;
  saveTracks?: typeof upsertMusicTracks;
  /** The YouTube Music playlist for a spoken genre, mood or decade, such as "80s" or "the latest pop". */
  findGenre?: (userId: number, spoken: string) => Promise<MusicPlaylist | null>;
  /** Whether YouTube has just refused to play the song at all; see unavailableVideos.ts. */
  isUnavailable?: (userId: number, videoId: string) => boolean;
  /** Chosen songs passed over as unavailable, for the room's screen to say so. */
  skippedSongs?: Pick<AlexaSkippedSongs, "add">;
  /** How long a request may wait to learn whether YouTube provides the song asked for. */
  availabilityWaitMs?: number;
  /** Rooms' saved queues, for "play my queue". */
  queues?: AlexaQueueSource;
  /** The song's album cover for the Echo's screen and the tablet, rather than a music video's frame; see musicAlbumArt.ts. */
  albumArt?: (userId: number, track: StoredMusicTrack) => Promise<string>;
  /** The song chosen to follow each stream, shared with the room tablet's "up next"; see alexaNextPicks.ts. */
  nextPicks?: AlexaNextPicks;
}

const MAX_FAILURES_IN_A_ROW = 3;
/** Unavailable songs passed over in a row before giving up: an album can have several, a station has no end. */
const MAX_UNAVAILABLE_IN_A_ROW = 10;
/**
 * YouTube refuses a song in about 2.6 s (3.1 s for nine in ten), and finding
 * one it provides takes about 5 s, so this catches most refusals without
 * waiting for every song.
 */
const AVAILABILITY_WAIT_MS = 3_500;
/** Alexa gives up on an answer after 8 s; the wait ends by this long after the request came, leaving time for the cover. */
const ANSWER_BY_MS = 6_000;
const LISTEN_LIMIT = 256;
const HELP = "You can say play a song, play songs by an artist, play an artist's radio, play the album, play eighties music, play my liked songs, play my mix, or play my queue. Ask what's playing to hear the song's name.";
const DEFAULT_SKIP_SECONDS = 30;
const ASK = "What would you like to hear?";
const UNREACHABLE = "Sorry, I couldn't reach YouTube Music right now. Please try again in a moment.";

const SEED_INTENTS = new Set(["PlaySongIntent", "PlayArtistIntent", "PlayArtistRadioIntent", "PlayAlbumIntent", "PlayLikedIntent", "PlayMixIntent", "PlayGenreIntent"]);
const STOP_INTENTS = new Set(["AMAZON.PauseIntent", "AMAZON.StopIntent", "AMAZON.CancelIntent"]);
const UNSUPPORTED_INTENTS = new Set([
  "AMAZON.LoopOnIntent", "AMAZON.LoopOffIntent", "AMAZON.ShuffleOnIntent",
  "AMAZON.ShuffleOffIntent", "AMAZON.RepeatIntent",
]);

export function createAlexaSkill(dependencies: AlexaSkillDependencies) {
  const findTrack = dependencies.findTrack ?? musicTrack;
  const saveTracks = dependencies.saveTracks ?? upsertMusicTracks;
  const picks = dependencies.nextPicks ?? createAlexaNextPicks();
  const isUnavailable = dependencies.isUnavailable ?? unavailableVideos.has;
  const skippedSongs = dependencies.skippedSongs ?? alexaSkippedSongs;
  // When each stream token began playing, so a pause and resume stay one listen.
  const listens = new Map<string, { startedAt: Date; skipped: boolean }>();

  function remember(token: string, startedAt: Date) {
    if (listens.has(token)) return;
    listens.set(token, { startedAt, skipped: false });
    while (listens.size > LISTEN_LIMIT) listens.delete(listens.keys().next().value!);
  }

  /** Settles once the song's audio is ready or couldn't be had; never rejects. */
  async function prepare(userId: number, videoId: string): Promise<void> {
    try { await dependencies.prepare(userId, videoId); } catch { /* The Echo's own request for it will tell. */ }
  }

  async function play(userId: number, state: AlexaPlaybackState, track: StoredMusicTrack, behavior: "REPLACE_ALL" | "ENQUEUE", extra: { speech?: string | null; offset?: number; previousToken?: string; seekTo?: number; prepared?: boolean } = {}) {
    if (!extra.prepared) void prepare(userId, track.videoId);
    // A seek plays a playlist that starts at the segment holding the place, and says that place is where it starts.
    const start = extra.seekTo && extra.seekTo > 0
      ? dependencies.streamStart ? await dependencies.streamStart(userId, track.videoId, extra.seekTo) : extra.seekTo
      : 0;
    const cover = dependencies.albumArt ? await dependencies.albumArt(userId, track) : track.thumbnail;
    const directive = playDirective({
      track: { ...track, thumbnail: cover },
      url: start > 0 ? dependencies.audioLink(track.videoId, userId, start) : dependencies.audioLink(track.videoId, userId),
      token: encodePlaybackToken(state),
      behavior,
      offsetInMilliseconds: start > 0 ? Math.round(start * 1000) : extra.offset,
      expectedPreviousToken: extra.previousToken,
    });
    return extra.speech === undefined ? silent([directive]) : playResponse(extra.speech, directive);
  }

  /**
   * Whether YouTube refuses the song asked for, if it says so in time. When it
   * doesn't, the song is started, and moves on if it then proves unavailable.
   */
  async function refused(userId: number, videoId: string, requestedAt: number): Promise<boolean> {
    if (isUnavailable(userId, videoId)) return true;
    const preparing = prepare(userId, videoId);
    const wait = Math.min(dependencies.availabilityWaitMs ?? AVAILABILITY_WAIT_MS, requestedAt + ANSWER_BY_MS - Date.now());
    if (wait <= 0) return false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      preparing,
      new Promise<void>((resolve) => { timer = setTimeout(resolve, wait); }),
    ]).finally(() => clearTimeout(timer));
    return isUnavailable(userId, videoId);
  }

  const notProvided = (track: StoredMusicTrack) => `YouTube won't provide ${track.title}${track.artist ? ` by ${track.artist}` : ""} right now.`;

  /** Tells the room's screen that a song someone chose was passed over; a station's own picks go quietly. */
  function noteSkipped(userId: number, deviceId: string | undefined, track: StoredMusicTrack, chosen: boolean): void {
    log.info("alexa.unavailable_song_skipped", { videoId: track.videoId, title: track.title, chosen });
    if (chosen && deviceId) skippedSongs.add(userId, deviceId, track);
  }

  /** The song after the current one: the queue's or album's next track, else the station's pick. */
  async function choose(userId: number, state: AlexaPlaybackState, skippingCurrent: boolean): Promise<AlexaNextPick | null> {
    const queued = dependencies.queues ? await nextInQueue(dependencies.queues, findTrack, userId, state) : null;
    if (queued) return { track: queued.track, queue: queued.ref };
    const track = await nextTrack(userId, state, skippingCurrent);
    return track ? { track } : null;
  }

  /**
   * Chooses the song after this stream as it starts, and fetches that song's
   * audio now: a fresh address can take longer to start serving than the
   * warning Alexa gives before the end.
   */
  function chooseAhead(userId: number, token: string, state: AlexaPlaybackState): void {
    if (picks.get(userId, token)) return;
    const pick = choose(userId, state, false).then((chosen) => {
      if (chosen) void prepare(userId, chosen.track.videoId);
      else picks.delete(userId, token);
      return chosen;
    }, (error) => {
      picks.delete(userId, token);
      log.warn("alexa.next_pick_failed", { error: error instanceof Error ? error.message : String(error) });
      return null;
    });
    picks.set(userId, token, pick);
  }

  /**
   * The song after the current one and the state that plays it. The song
   * chosen as the stream started is kept, so what plays is what the tablet
   * showed and its audio is ready; a room queue is read again, as it may have
   * changed since. Fetching a song's audio ahead can find that YouTube won't
   * play it; such a song is passed over here, before the Echo is given it.
   */
  async function following(userId: number, state: AlexaPlaybackState, skippingCurrent: boolean, failed = false, token?: string, deviceId?: string): Promise<{ track: StoredMusicTrack; state: AlexaPlaybackState } | null> {
    const ahead = token && !state.queue ? await picks.get(userId, token) : null;
    let chosen = ahead ?? await choose(userId, state, skippingCurrent);
    if (!chosen) return null;
    let next = advancedState(state, chosen.track.videoId, skippingCurrent, failed, chosen.queue);
    for (let passed = 0; isUnavailable(userId, chosen.track.videoId); passed += 1) {
      if (passed >= MAX_UNAVAILABLE_IN_A_ROW) return null;
      noteSkipped(userId, deviceId, chosen.track, Boolean(chosen.queue));
      chosen = await choose(userId, next, false);
      if (!chosen) return null;
      next = { ...advancedState(next, chosen.track.videoId, false, false, chosen.queue), failures: next.failures };
    }
    return { track: chosen.track, state: next };
  }

  /** The station's next song after the current one: the album's next track, else the station's pick. */
  async function nextTrack(userId: number, state: AlexaPlaybackState, skippingCurrent: boolean): Promise<StoredMusicTrack | null> {
    const served = [...state.served, state.videoId];
    if (state.seed.kind === "album") {
      const album = await dependencies.stations.next(userId, state.seed, [], [], 1);
      const index = album.findIndex((track) => track.videoId === state.videoId);
      const following = index >= 0 ? album[index + 1] : undefined;
      if (following && !served.includes(following.videoId)) return following;
    }
    const skipped = skippingCurrent ? [...state.skipped, state.videoId] : state.skipped;
    const [track] = await dependencies.stations.next(userId, state.seed, served, skipped, 1);
    return track ?? null;
  }

  async function seedFor(userId: number, intent: string, query: string): Promise<{ seed: StationSeed; intro: (track: StoredMusicTrack) => string } | string> {
    if (intent === "PlayLikedIntent") return { seed: { kind: "liked" }, intro: () => "Playing your liked songs." };
    if (intent === "PlayMixIntent") return { seed: { kind: "mix" }, intro: () => "Playing your mix." };
    if (!query) return "What should I play?";
    if (intent === "PlayGenreIntent") {
      const playlist = await dependencies.findGenre?.(userId, query);
      if (!playlist) return `I couldn't find a playlist for ${query}.`;
      return { seed: { kind: "playlist", playlistId: playlist.playlistId }, intro: () => `Playing ${playlist.title}.` };
    }
    if (intent === "PlaySongIntent") {
      const [song] = await saveTracks(await dependencies.client.searchSongs(userId, query));
      if (!song) return `I couldn't find a song called ${query}.`;
      return { seed: { kind: "track", videoId: song.videoId }, intro: (track) => `Playing ${track.title} by ${track.artist}.` };
    }
    const shelves = await dependencies.client.searchAll(userId, query);
    if (intent === "PlayArtistIntent" || intent === "PlayArtistRadioIntent") {
      const [artist] = shelves.artists;
      if (!artist) return `I couldn't find an artist called ${query}.`;
      // "Songs by" plays only that artist; "radio" mixes in similar artists from the start.
      if (intent === "PlayArtistRadioIntent") {
        return { seed: { kind: "artist", artistId: artist.channelId, radio: true }, intro: () => `Playing ${artist.name} radio.` };
      }
      return { seed: { kind: "artist", artistId: artist.channelId }, intro: () => `Playing songs by ${artist.name}.` };
    }
    const [album] = shelves.albums;
    if (!album) return `I couldn't find an album called ${query}.`;
    return { seed: { kind: "album", browseId: album.browseId }, intro: () => `Playing ${album.title} by ${album.artist}.` };
  }

  async function startStation(userId: number, intent: string, query: string): Promise<AlexaResponse> {
    const requestedAt = Date.now();
    const found = await seedFor(userId, intent, query);
    if (typeof found === "string") return speak(found, ASK);
    const [first] = await dependencies.stations.next(userId, found.seed, [], [], 1);
    if (!first) return speak(found.seed.kind === "liked" ? "You haven't liked any songs yet." : "I couldn't find anything to play for that.");
    // A song asked for by name: say so rather than announce it and play another.
    if (found.seed.kind === "track" && await refused(userId, first.videoId, requestedAt)) {
      log.info("alexa.unavailable_song_refused", { videoId: first.videoId, title: first.title });
      return speak(notProvided(first));
    }
    const state: AlexaPlaybackState = { seed: found.seed, videoId: first.videoId, served: [], skipped: [], failures: 0 };
    return play(userId, state, first, "REPLACE_ALL", { speech: found.intro(first), prepared: found.seed.kind === "track" });
  }

  async function resume(userId: number, envelope: AlexaEnvelope, fromStart: boolean): Promise<AlexaResponse> {
    const player = envelope.context?.AudioPlayer;
    const state = decodePlaybackToken(player?.token);
    const track = state ? await findTrack(state.videoId) : null;
    if (!state || !track) return speak(`There's nothing to resume. ${ASK}`, ASK);
    return play(userId, state, track, "REPLACE_ALL", { offset: fromStart ? 0 : player?.offsetInMilliseconds ?? 0 });
  }

  async function skip(userId: number, envelope: AlexaEnvelope, speech: boolean): Promise<AlexaResponse> {
    const token = envelope.context?.AudioPlayer?.token;
    const state = decodePlaybackToken(token);
    if (!state) return speech ? speak(`Nothing is playing. ${ASK}`, ASK) : silent();
    const listen = token ? listens.get(token) : undefined;
    if (listen) listen.skipped = true;
    const next = await following(userId, state, true, false, token, envelopeDeviceId(envelope));
    if (!next) return speech ? speak("That's the end of this station.") : silent([stopDirective]);
    return play(userId, next.state, next.track, "REPLACE_ALL");
  }

  /** Previous: the song before this one in the session, from its start; with none, this song starts over. */
  async function previous(userId: number, envelope: AlexaEnvelope, speech: boolean): Promise<AlexaResponse> {
    const token = envelope.context?.AudioPlayer?.token;
    const state = decodePlaybackToken(token);
    if (!state) return speech ? speak(`Nothing is playing. ${ASK}`, ASK) : silent();
    // Songs that couldn't be played are in the history too; going back to one would only bounce forward again.
    let back = 1;
    while (back < state.served.length && isUnavailable(userId, state.served.at(-back)!)) back += 1;
    const before = state.served.at(-back);
    const track = before ? await findTrack(before) : null;
    if (!before || !track) return resume(userId, envelope, true);
    const listen = token ? listens.get(token) : undefined;
    if (listen) listen.skipped = true;
    const queue = state.queue && state.queue.index >= back ? { id: state.queue.id, index: state.queue.index - back } : undefined;
    const earlier: AlexaPlaybackState = { seed: state.seed, videoId: before, served: state.served.slice(0, -back), skipped: state.skipped, failures: 0, ...(queue ? { queue } : {}) };
    return play(userId, earlier, track, "REPLACE_ALL");
  }

  /** Moves within the song playing: by a skip, or to a place ("jump to 2 minutes"). */
  async function seekSong(userId: number, envelope: AlexaEnvelope, target: (position: number) => number | null, noTarget: string): Promise<AlexaResponse> {
    const player = envelope.context?.AudioPlayer;
    const state = decodePlaybackToken(player?.token);
    const track = state ? await findTrack(state.videoId) : null;
    if (!state || !track) return speak(`Nothing is playing. ${ASK}`, ASK);
    const to = target(Math.max(0, (player?.offsetInMilliseconds ?? 0) / 1000));
    if (to === null) return speak(noTarget);
    const limit = track.duration ? Math.max(0, track.duration - 1) : Number.POSITIVE_INFINITY;
    const place = Math.min(Math.max(0, to), limit);
    return place > 0 ? play(userId, state, track, "REPLACE_ALL", { seekTo: place }) : play(userId, state, track, "REPLACE_ALL", { offset: 0 });
  }

  const skipAmount = (envelope: AlexaEnvelope) => isoDurationSeconds(envelope.request?.intent?.slots?.duration?.value) ?? DEFAULT_SKIP_SECONDS;

  async function finishListen(userId: number, envelope: AlexaEnvelope, endReason: "completed" | "stopped") {
    const token = envelope.request?.token;
    const state = decodePlaybackToken(token);
    if (!state || !token) return;
    const offset = Math.max(0, Number(envelope.request?.offsetInMilliseconds) || 0);
    const at = Date.parse(envelope.request?.timestamp ?? "") || Date.now();
    const listen = listens.get(token);
    // After a restart the start is lost; the position is the best estimate of it.
    const startedAt = listen?.startedAt ?? new Date(at - offset);
    const track = await findTrack(state.videoId);
    await dependencies.recordPlay(userId, {
      videoId: state.videoId,
      startedAt,
      listenedSeconds: Math.round(offset / 1000),
      duration: track?.duration ?? null,
      endReason: listen?.skipped ? "skipped" : endReason,
      stationSeed: stationSeedKey(state.seed),
    });
    if (endReason === "completed") listens.delete(token);
  }

  async function audioEvent(userId: number, envelope: AlexaEnvelope, type: string): Promise<AlexaResponse> {
    const token = envelope.request?.token;
    if (type === "AudioPlayer.PlaybackStarted") {
      if (token) remember(token, new Date(Date.parse(envelope.request?.timestamp ?? "") || Date.now()));
      const state = decodePlaybackToken(token);
      if (token && state) chooseAhead(userId, token, state);
      return silent();
    }
    if (type === "AudioPlayer.PlaybackFinished") return finishListen(userId, envelope, "completed").then(() => silent());
    if (type === "AudioPlayer.PlaybackStopped") return finishListen(userId, envelope, "stopped").then(() => silent());
    if (type === "AudioPlayer.PlaybackNearlyFinished") {
      const state = decodePlaybackToken(token);
      if (!state) return silent();
      const next = await following(userId, state, false, false, token, envelopeDeviceId(envelope));
      if (!next) return silent();
      return play(userId, next.state, next.track, "ENQUEUE", { previousToken: token });
    }
    if (type === "AudioPlayer.PlaybackFailed") {
      log.warn("alexa.playback_failed", { error: envelope.request?.error?.type, message: envelope.request?.error?.message });
      const state = decodePlaybackToken(token);
      // Starting an unavailable song again can't help, and it isn't a sign of a broken stream: straight on to the next.
      if (state && isUnavailable(userId, state.videoId)) {
        const unavailable = (state.unavailable ?? 0) + 1;
        const current = await findTrack(state.videoId);
        if (current) noteSkipped(userId, envelopeDeviceId(envelope), current, Boolean(state.queue) || (state.seed.kind === "track" && state.seed.videoId === state.videoId));
        const next = unavailable < MAX_UNAVAILABLE_IN_A_ROW ? await following(userId, state, false, false, token, envelopeDeviceId(envelope)) : null;
        if (!next) return silent([stopDirective]);
        return play(userId, { ...next.state, failures: state.failures, unavailable }, next.track, "REPLACE_ALL");
      }
      if (!state || state.failures + 1 >= MAX_FAILURES_IN_A_ROW) return silent([stopDirective]);
      // A song that broke off, say while Alexa answered a question, starts again
      // from where it stopped once; only a second failure moves on.
      if (!state.retried) {
        const current = await findTrack(state.videoId);
        const offset = Math.max(0, Number(envelope.request?.currentPlaybackState?.offsetInMilliseconds ?? envelope.context?.AudioPlayer?.offsetInMilliseconds) || 0);
        if (current) return play(userId, retriedState(state), current, "REPLACE_ALL", { offset });
      }
      const next = await following(userId, state, false, true, token, envelopeDeviceId(envelope));
      if (!next) return silent([stopDirective]);
      return play(userId, next.state, next.track, "REPLACE_ALL");
    }
    return silent();
  }

  async function controller(userId: number, envelope: AlexaEnvelope, type: string): Promise<AlexaResponse> {
    if (type === "PlaybackController.NextCommandIssued") return skip(userId, envelope, false);
    if (type === "PlaybackController.PreviousCommandIssued") return previous(userId, envelope, false);
    if (type === "PlaybackController.PauseCommandIssued") return silent([stopDirective]);
    if (type === "PlaybackController.PlayCommandIssued") {
      const response = await resume(userId, envelope, false);
      return "outputSpeech" in response.response ? silent() : response;
    }
    return silent();
  }

  /**
   * The song the skill handed the Echo for what's playing now. Alexa's own
   * "what song is this?" can go stale after a failed resume; this reads the
   * stream token, so it names the song actually sent. Speaking without a
   * directive lets the music carry on afterwards.
   */
  async function whatsPlaying(envelope: AlexaEnvelope): Promise<AlexaResponse> {
    const state = decodePlaybackToken(envelope.context?.AudioPlayer?.token);
    const track = state ? await findTrack(state.videoId) : null;
    if (!track) return speak("Nothing from YT Zero is playing right now.");
    return speak(track.artist ? `This is ${track.title} by ${track.artist}.` : `This is ${track.title}.`);
  }

  async function playQueue(userId: number, envelope: AlexaEnvelope): Promise<AlexaResponse> {
    const requestedAt = Date.now();
    if (!dependencies.queues) return speak("Queues aren't set up on this server.");
    const started = await startRoomQueue(dependencies.queues, { findTrack, stations: dependencies.stations }, userId, envelopeDeviceId(envelope));
    if (typeof started === "string") return speak(started);
    // A list's first song is one someone chose; on to the list's next, but not to a station nobody asked for.
    if (started.state.queue && await refused(userId, started.track.videoId, requestedAt)) {
      noteSkipped(userId, envelopeDeviceId(envelope), started.track, true);
      const next = await following(userId, started.state, false, false, undefined, envelopeDeviceId(envelope));
      if (!next?.state.queue) return speak(notProvided(started.track));
      const speech = `${notProvided(started.track)} Playing ${next.track.title}${next.track.artist ? ` by ${next.track.artist}` : ""}.`;
      return play(userId, next.state, next.track, "REPLACE_ALL", { speech });
    }
    return play(userId, started.state, started.track, "REPLACE_ALL", { speech: started.speech, prepared: Boolean(started.state.queue) });
  }

  async function intent(userId: number, envelope: AlexaEnvelope): Promise<AlexaResponse> {
    const name = envelope.request?.intent?.name ?? "";
    if (SEED_INTENTS.has(name)) {
      const query = envelope.request?.intent?.slots?.query?.value?.trim().slice(0, 200) ?? "";
      return startStation(userId, name, query);
    }
    if (STOP_INTENTS.has(name)) return silent([stopDirective]);
    if (name === "AMAZON.ResumeIntent") return resume(userId, envelope, false);
    if (name === "AMAZON.StartOverIntent") return resume(userId, envelope, true);
    if (name === "AMAZON.NextIntent") return skip(userId, envelope, true);
    if (name === "AMAZON.PreviousIntent") return previous(userId, envelope, true);
    if (name === "SkipForwardIntent") return seekSong(userId, envelope, (at) => at + skipAmount(envelope), "");
    if (name === "SkipBackIntent") return seekSong(userId, envelope, (at) => at - skipAmount(envelope), "");
    if (name === "SeekToIntent") {
      const to = isoDurationSeconds(envelope.request?.intent?.slots?.position?.value);
      return seekSong(userId, envelope, () => to, "Where in the song? Say, for example, jump to 2 minutes.");
    }
    if (name === "WhatsPlayingIntent") return whatsPlaying(envelope);
    if (name === "PlayQueueIntent") return playQueue(userId, envelope);
    if (UNSUPPORTED_INTENTS.has(name)) return speak("Sorry, YT Zero can't do that yet.");
    return speak(HELP, ASK);
  }

  async function handle(userId: number, envelope: AlexaEnvelope): Promise<AlexaResponse> {
    const type = envelope.request?.type ?? "";
    try {
      if (type === "LaunchRequest") return speak(ASK, HELP);
      if (type === "IntentRequest") return await intent(userId, envelope);
      if (type.startsWith("AudioPlayer.")) return await audioEvent(userId, envelope, type);
      if (type.startsWith("PlaybackController.")) return await controller(userId, envelope, type);
      if (type === "System.ExceptionEncountered") {
        log.warn("alexa.exception", { error: envelope.request?.error?.type, message: envelope.request?.error?.message });
      }
      return silent();
    } catch (error) {
      log.warn("alexa.request_failed", { type, error: error instanceof Error ? error.message : String(error) });
      return type === "IntentRequest" || type === "LaunchRequest" ? speak(UNREACHABLE) : silent();
    }
  }

  /**
   * Chooses the song after a stream that has no choice yet, such as one
   * playing across a restart, or whose choice was thrown away because songs
   * were queued after it. `queue` is the stream's place in a room's list.
   */
  function chooseFor(userId: number, token: string, queue?: AlexaQueueRef): void {
    const state = decodePlaybackToken(token);
    if (state) chooseAhead(userId, token, queue ? { ...state, queue } : state);
  }

  return { handle, chooseFor };
}

export type AlexaSkill = ReturnType<typeof createAlexaSkill>;
