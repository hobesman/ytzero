import { useSyncExternalStore } from "react";
import { musicPlayer, type MusicPlayerProgress, type MusicPlayerState, type MusicTrackChange } from "../musicPlayer";
import { onSleepTimerChange, setSleepTimer, sleepTimer } from "../sleepTimer";
import type { MusicApi, MusicPlay, MusicSeed, MusicTrack } from "./musicApi";
import { nonMusicSegments } from "./musicNonMusic";
import {
  appendTracks, applyTrackChange, createQueue, current, endReason, moveUpcoming, needsMore, playFor, queueTrack, queueTracks, rateTrack, removeTrack, served, takenElsewhere,
  shuffleTracks, type QueueChange,
  type MusicQueue,
} from "./musicQueue";

export type MusicSessionState = {
  queue: MusicQueue | null;
  player: MusicPlayerState | null;
  /** A station is being fetched. */
  starting: boolean;
  error: string | null;
};

const EMPTY: MusicSessionState = { queue: null, player: null, starting: false, error: null };

/** How long a station fetched ahead of a tap stays usable; the server keeps its first song's start as long. */
const WARM_TTL_MS = 3 * 60_000;

type StationResult = { seed: string; tracks: MusicTrack[] };

/**
 * The station playing now, shared by every music screen: it keeps the native
 * player's queue a few songs ahead, has the server ready the next song, and
 * records each song's play when it ends.
 */
export class MusicSession {
  private state: MusicSessionState = EMPTY;
  private readonly listeners = new Set<() => void>();
  private readonly unsubscribe: (() => void)[] = [];
  private refilling = false;
  private generation = 0;
  private warmed: { key: string; at: number; station: Promise<StationResult> } | null = null;
  /** Incognito mode on this device: listens aren't recorded, so they don't shape the mix or stations. Ratings still are. */
  private incognito = false;

  constructor(private readonly api: MusicApi) {
    void musicPlayer.setAuthorization(api.accessToken ?? null);
    this.unsubscribe.push(
      musicPlayer.onTrackChange((change) => this.trackChanged(change)),
      musicPlayer.onStateChange((player) => this.update({ player })),
      musicPlayer.onError((error) => console.warn("music playback", error.videoId, error.message)),
      musicPlayer.onSleep(() => setSleepTimer("off")),
      onSleepTimerChange(() => this.syncSleepTimer()),
    );
    this.syncSleepTimer();
    // Levelling stays on (the player's default) when the setting can't be read.
    api.levelling().then((enabled) => musicPlayer.setLevelling(enabled)).catch(() => {});
    // Music left playing from before the app's screens were rebuilt.
    void musicPlayer.getState().then((player) => { if (player) this.update({ player }); });
  }

  snapshot = () => this.state;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  private update(patch: Partial<MusicSessionState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((listener) => listener());
  }

  private syncSleepTimer() {
    const timer = sleepTimer();
    void musicPlayer.setSleepTimer(timer.kind === "time" ? timer.deadline : 0, timer.kind === "end");
  }

  /**
   * Fetches a station the listener is likely to start, such as the mix on Home
   * or the album on screen. Starting a station has the server prepare its first
   * song, so a later `start` with the same seed plays without waiting for the
   * station or that song's audio.
   */
  warm(seed: MusicSeed) {
    const key = JSON.stringify(seed);
    if (this.warmed?.key === key && Date.now() - this.warmed.at < WARM_TTL_MS) return;
    const station = this.api.station(seed, [], [], 10);
    const entry = { key, at: Date.now(), station };
    station.catch(() => { if (this.warmed === entry) this.warmed = null; });
    this.warmed = entry;
  }

  /** The warmed station for this seed, once; a failed one falls back to a fresh request. */
  private stationFor(seed: MusicSeed): Promise<StationResult> {
    const fresh = () => this.api.station(seed, [], [], 10);
    const entry = this.warmed;
    if (!entry || entry.key !== JSON.stringify(seed) || Date.now() - entry.at >= WARM_TTL_MS) return fresh();
    this.warmed = null;
    return entry.station.catch(fresh);
  }

  /**
   * Starts a station, replacing whatever was playing. An album seed plays the
   * album first (shuffled on request, titled `from`); its station follows.
   */
  async start(seed: MusicSeed, options: { shuffle?: boolean; from?: string } = {}) {
    const generation = ++this.generation;
    this.update({ starting: true, error: null });
    try {
      const station = await this.stationFor(seed);
      if (generation !== this.generation) return;
      if (!station.tracks.length) { this.update({ starting: false, error: "empty" }); return; }
      await this.recordReplaced();
      const tracks = options.shuffle ? shuffleTracks(station.tracks) : station.tracks;
      const queue = createQueue(seed, station.seed, tracks, new Date(), seed.kind === "album" || seed.kind === "playlist" ? options.from ?? null : null);
      this.update({ queue, starting: false });
      await musicPlayer.setQueue(queue.tracks.map((track) => this.api.playerTrack(track)), 0, true);
      this.prepareFirst(queue.tracks[0]);
      this.prepare(queue.tracks[1]?.videoId ?? null);
      this.loadSkips(queue.tracks);
    } catch (error) {
      if (generation === this.generation) this.update({ starting: false, error: error instanceof Error ? error.message : String(error) });
    }
  }

  /**
   * Plays a list of songs the app already has, such as one of the profile's
   * playlists, from `startAt` (the first song when absent); a station like the
   * first song played follows.
   */
  async playTracks(tracks: MusicTrack[], options: { from: string; shuffle?: boolean; startAt?: string }) {
    if (!tracks.length) return;
    ++this.generation;
    const ordered = options.shuffle ? shuffleTracks(tracks) : tracks;
    const start = options.startAt ? Math.max(0, ordered.findIndex((track) => track.videoId === options.startAt)) : 0;
    const list = ordered.slice(start);
    try {
      await this.recordReplaced();
      const queue = createQueue({ kind: "track", videoId: list[0]!.videoId }, null, list, new Date(), options.from);
      this.update({ queue, starting: false, error: null });
      await musicPlayer.setQueue(queue.tracks.map((track) => this.api.playerTrack(track)), 0, true);
      this.prepareFirst(queue.tracks[0]);
      this.prepare(queue.tracks[1]?.videoId ?? null);
      this.loadSkips(queue.tracks);
    } catch (error) {
      this.update({ starting: false, error: error instanceof Error ? error.message : String(error) });
    }
  }

  private trackChanged(change: MusicTrackChange) {
    const queue = this.state.queue;
    if (!queue) return;
    if (takenElsewhere(queue, change)) {
      // The car started music: its native station records and refills from here, so this one lets go.
      this.generation++;
      this.recordLast(queue, change.previous ?? null);
      this.update({ queue: null });
      return;
    }
    const result = applyTrackChange(queue, change, new Date());
    this.update({ queue: result.queue });
    if (result.play) this.record(result.play);
    this.prepare(result.prepare);
    if (needsMore(result.queue)) void this.refill();
  }

  /** Has the player jump over the non-music parts of music videos; fetched in the background. */
  private loadSkips(tracks: readonly MusicTrack[]) {
    for (const track of tracks) {
      nonMusicSegments(track).then((segments) => {
        if (segments.length) return musicPlayer.setSkips(track.videoId, segments);
      }).catch(() => {});
    }
  }

  /** Has the server ready the next song, and levels it with the loudness the server answers with. */
  private prepare(videoId: string | null) {
    if (!videoId) return;
    this.api.prepare(videoId)
      .then(({ loudnessDb }) => { if (loudnessDb !== null) return musicPlayer.setLoudness(videoId, loudnessDb); })
      .catch(() => {});
  }

  /** The first song starts at once; when its loudness wasn't known yet, the player levels it as soon as it is. */
  private prepareFirst(track: MusicTrack | undefined) {
    if (track && track.loudnessDb === undefined) this.prepare(track.videoId);
  }

  private async refill() {
    if (this.refilling) return;
    const queue = this.state.queue;
    if (!queue) return;
    this.refilling = true;
    const generation = this.generation;
    try {
      const station = await this.api.station(queue.seed, served(queue), queue.skipped, 10);
      const latest = this.state.queue;
      if (generation !== this.generation || !latest) return;
      const { queue: next, added } = appendTracks(latest, station.tracks);
      if (!added.length) return;
      this.update({ queue: next });
      await musicPlayer.append(added.map((track) => this.api.playerTrack(track)));
      this.loadSkips(added);
      // The song after the current one may have just arrived.
      if (next.index + 1 === latest.tracks.length) this.prepare(added[0]?.videoId ?? null);
    } catch {
      // The next song change asks again.
    } finally { this.refilling = false; }
  }

  togglePlay() {
    if (this.state.player?.playing) void musicPlayer.pause();
    else void musicPlayer.play();
  }

  next() { void musicPlayer.next(); }
  previous() { void musicPlayer.previous(); }
  seekTo(seconds: number) { void musicPlayer.seekTo(seconds); }

  skipTo(videoId: string) {
    const index = this.state.queue?.tracks.findIndex((track) => track.videoId === videoId) ?? -1;
    if (index >= 0) void musicPlayer.skipTo(index);
  }

  /** "Play next" / "Add to queue". With nothing playing, the song starts its own station. */
  async enqueue(track: MusicTrack, placement: "next" | "last") {
    const queue = this.state.queue;
    if (!queue) { await this.start({ kind: "track", videoId: track.videoId }); return; }
    const { queue: edited, change } = queueTrack(queue, track, placement);
    await this.applyEdit(edited, change ? [change] : []);
  }

  /**
   * "Play next" / "Add to queue" for an album's or playlist's songs. With
   * nothing playing, they play; false then, as there is nothing to announce.
   */
  async enqueueTracks(tracks: MusicTrack[], placement: "next" | "last", from: string): Promise<boolean> {
    const queue = this.state.queue;
    if (!queue) { await this.playTracks(tracks, { from }); return false; }
    const { queue: edited, changes } = queueTracks(queue, tracks, placement);
    await this.applyEdit(edited, changes);
    return true;
  }

  /** A song dragged in Up next, by queue index. */
  async moveUpcoming(from: number, to: number) {
    const queue = this.state.queue;
    if (!queue) return;
    const { queue: edited, change } = moveUpcoming(queue, from, to);
    await this.applyEdit(edited, change ? [change] : []);
  }

  /** A song taken out of Up next, by queue index. */
  async removeUpcoming(index: number) {
    const queue = this.state.queue;
    if (!queue || index <= queue.index || index >= queue.tracks.length) return;
    const next = removeTrack(queue, index);
    this.update({ queue: next });
    await musicPlayer.removeAt(index);
    if (index === queue.index + 1) this.prepare(next.tracks[next.index + 1]?.videoId ?? null);
    if (needsMore(next)) void this.refill();
  }

  private async applyEdit(queue: MusicQueue, changes: QueueChange[]) {
    const before = this.state.queue;
    this.update({ queue });
    if (!changes.length) return;
    for (const change of changes) {
      if (change.kind === "insert") await musicPlayer.insertAt(change.index, [this.api.playerTrack(change.track)]);
      else await musicPlayer.move(change.from, change.to);
    }
    this.loadSkips(changes.flatMap((change) => change.kind === "insert" ? [change.track] : []));
    // The song after the playing one may have changed; have the server ready it.
    const after = queue.tracks[queue.index + 1]?.videoId ?? null;
    if (after && after !== before?.tracks[(before?.index ?? 0) + 1]?.videoId) this.prepare(after);
  }

  async like(track: MusicTrack, liked: boolean) {
    this.setRating(track.videoId, liked ? 1 : null);
    try { await this.api.rate(track.videoId, liked ? 1 : 0); }
    catch { this.setRating(track.videoId, track.rating); }
  }

  /** "Not this one": the song is never picked again and leaves the queue now. */
  async dislike(track: MusicTrack) {
    this.api.rate(track.videoId, -1).catch(() => {});
    const queue = this.state.queue;
    if (!queue) return;
    const index = queue.tracks.findIndex((entry) => entry.videoId === track.videoId);
    if (index === queue.index) {
      this.update({ queue: rateTrack(queue, track.videoId, -1) });
      await musicPlayer.next();
    } else if (index > queue.index) {
      await musicPlayer.removeAt(index);
      const next = removeTrack(queue, index);
      this.update({ queue: next });
      if (needsMore(next)) void this.refill();
    }
  }

  private setRating(videoId: string, rating: 1 | -1 | null) {
    if (this.state.queue) this.update({ queue: rateTrack(this.state.queue, videoId, rating) });
  }

  current(): MusicTrack | null { return current(this.state.queue); }

  private recordLast(queue: MusicQueue | null, last: MusicPlayerProgress | null) {
    if (!queue || !last) return;
    const play = playFor(queue, last, endReason({ reason: "playlist" }, last), queue.startedAt);
    if (play) this.record(play);
  }

  setIncognito(value: boolean) {
    this.incognito = value;
    // Stations started from the car record listens natively; they follow the same switch.
    void musicPlayer.setIncognito(value);
  }

  private record(play: MusicPlay) {
    if (!this.incognito) this.api.recordPlay(play).catch(() => {});
  }

  /** A new station is replacing the one playing: record how far its song got. */
  private async recordReplaced() {
    const queue = this.state.queue;
    const state = await musicPlayer.getState();
    if (state?.videoId) this.recordLast(queue, { videoId: state.videoId, position: state.position, duration: state.duration ?? 0 });
  }

  /** Records how far the last song got, then forgets the station. */
  private async recordStop() {
    const queue = this.state.queue;
    this.recordLast(queue, await musicPlayer.stop());
    this.update({ queue: null, player: null });
  }

  /** Ends music: leaving music mode, switching profile, signing out. */
  async stop() {
    this.generation++;
    await this.recordStop();
  }

  dispose() {
    this.unsubscribe.forEach((stop) => stop());
    this.listeners.clear();
  }
}

export function useMusicSession(session: MusicSession): MusicSessionState {
  return useSyncExternalStore(session.subscribe, session.snapshot);
}
