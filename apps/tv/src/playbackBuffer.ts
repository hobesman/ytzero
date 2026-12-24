import type { BufferOptions, VideoPlayer, VideoSource } from "expo-video";
import type { YtZeroApi } from "./api";
import { resumePosition } from "./playback";
import { playableSpeed } from "./playbackSpeeds";
import type { PlaybackTicket, Video } from "./types";

type BufferApi = Pick<YtZeroApi, "playbackTicket" | "playbackSource" | "renewPlaybackTicket" | "releasePlaybackTicket">;
// A ticket this close to its expiry is treated as expired: a stream error then
// most likely means the server stopped accepting it.
const ticketMargin = 30_000;
const errorStatus = (error: unknown) => (error as { status?: unknown } | null)?.status;
// The server refused the video itself (restricted, removed, unavailable): renewing again cannot help.
const ticketRefused = (error: unknown) => [403, 404, 409].includes(errorStatus(error) as number);
type PlaybackControl = { play: (player: VideoPlayer) => Promise<void>; pause: (player: VideoPlayer) => Promise<void> };
export type BufferedPlayback = {
  video: Video;
  player: VideoPlayer;
  ready: Promise<void>;
  initialPosition: number;
  error: unknown;
  /** Reloads the source at the current position, e.g. after the stream quality changed. */
  reload: () => void;
  /**
   * Renews a ticket that lapsed while the app was away, before the viewer
   * presses Play: the paused player would otherwise buffer forever on refused
   * segments. Only a renewal the server refuses replaces the ticket and its stream.
   */
  refresh: () => void;
  /** Whether playback is held up, and whether the viewer paused it there. */
  waitState: () => PlaybackWait;
  onWaitChange: (listener: () => void) => () => void;
  /**
   * Stops this entry without releasing its native player, so another video can
   * load into it (see `PlaybackBuffer.handOver`). Returns the release of this
   * video's ticket, for once the player has moved on to its next source.
   */
  surrender: () => () => void;
  /** The viewer's pause: nothing starts playback again, not even a reconnect, until resume(). */
  hold: () => void;
  /** The viewer's play: resumes, trying the server at once if the stream was lost. */
  resume: () => void;
  dispose: () => void;
};
/**
 * "buffering": waiting for data; "reconnecting": the stream was lost and is
 * being loaded again; "switching": paused until a newly chosen stream plays.
 */
export type PlaybackWait = { waiting: "none" | "buffering" | "reconnecting" | "switching"; held: boolean };

/**
 * Fast start's stopgap stream (the server's "bridge") is served only for about
 * the first minute (61–68 s measured), so it is asked for only from near the
 * start, and playback waits for the chosen stream before running out of it.
 */
const BRIDGE_MAX_START_SECONDS = 30;
const BRIDGE_PLAYABLE_SECONDS = 50;

/** The server answered and refused the renewal (an expired or revoked ticket), rather than being unreachable. */
const renewalRefused = (error: unknown): boolean => {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === "number" && status >= 400 && status < 500 && status !== 408 && status !== 429;
};

/** No answer from the server at all (offline, between networks), or a gateway that lost it for a moment. */
const unreachable = (error: unknown): boolean => {
  const value = error as { status?: unknown; name?: unknown } | null;
  if (value?.name === "AbortError") return false;
  return typeof value?.status !== "number" || [408, 429, 502, 504].includes(value.status);
};

/** ExoPlayer names the HTTP status when the stream answered and refused, e.g. "Response code: 403". */
const streamRefused = (error: unknown): boolean =>
  /response code:\s*[45]\d\d/i.test(String((error as { message?: unknown } | null)?.message ?? ""));

/** Waits between attempts to reach the server again after the connection dropped mid-video. */
const RECONNECT_DELAYS = [1000, 2000, 3000, 5000];
/** Reloads of a playing video that may follow one another before the next failure is final. */
const MAX_RECOVERIES = 3;
/** Playing this long after a reload shows the stream is healthy again. */
const RECOVERY_SETTLE_MS = 60_000;
/** A next video's ticket still missing after this long is asked for again (see `warm`). */
const WARM_RETRY_MS = 20_000;

/** The video that follows the playing one, its start loaded ahead into the same native player. */
type WarmVideo = {
  id: string; player: VideoPlayer; position: number; quality: string;
  controller: AbortController; askedAt: number; ticket: PlaybackTicket | null; validUntil: number; failed: boolean;
};
/** Loads the start of a source into a player while it plays another; null forgets it. */
export type PreloadNext = (player: VideoPlayer, source: Exclude<VideoSource, string | number | null> | null, position: number) => void;

/** Memory-only native players. Preparing a neighbour never records a play. */
export class PlaybackBuffer {
  private entries = new Map<string, BufferedPlayback>();
  private protectedIds = new Map<string, number>();
  // null: no channel speed; the profile default is read when playback starts.
  private initialRates = new WeakMap<BufferedPlayback, number | null>();
  private activeEntry: BufferedPlayback | null = null;
  private playbackVersion = 0;
  constructor(
    private api: BufferApi,
    private createPlayer: () => VideoPlayer,
    private seek: (player: VideoPlayer, seconds: number) => Promise<void>,
    private onFailure: (entry: BufferedPlayback, error: unknown) => void,
    private unload: (player: VideoPlayer) => Promise<void> = async (player) => { await player.replaceAsync(null); },
    private control: PlaybackControl = { play: async (player) => { player.play(); }, pause: async (player) => { player.pause(); } },
    /** The profile's default speed, used when the video's channel has none. */
    private defaultSpeed: () => unknown = () => 1,
    /** The stream quality to ask for ("" for the server's choice, "fast" for the progressive stream). */
    private quality: () => string = () => "",
    /** The native buffer for a player: the playing one may buffer further ahead than its neighbours. */
    private bufferOptions?: (active: boolean) => BufferOptions,
    private now: () => number = Date.now,
    /**
     * Fast start: begin with the server's stopgap stream while the chosen one
     * gets ready, and keep playing through a quality change. Off, a quality
     * change pauses until the new stream plays.
     */
    private fastStart: () => boolean = () => false,
    /** Android phones: loads the next video's start ahead of time (see `warm`). */
    private preloadNext?: PreloadNext,
  ) {}
  private warmed: WarmVideo | null = null;
  /** Entries that took over a playing player and carry on without a pause (see `handOver`). */
  private carriedOn = new WeakSet<BufferedPlayback>();
  private appliedBuffers = new WeakMap<VideoPlayer, string>();

  private applyBuffer(entry: BufferedPlayback, active: boolean) {
    if (!this.bufferOptions) return;
    const options = this.bufferOptions(active);
    const key = JSON.stringify(options);
    // Each assignment crosses the native bridge: skip ones that change nothing.
    if (this.appliedBuffers.get(entry.player) === key) return;
    this.appliedBuffers.set(entry.player, key);
    entry.player.bufferOptions = options;
  }

  private sourceFor(video: Video, authorization: PlaybackTicket) {
    return { ...this.api.playbackSource(authorization), useCaching: false, metadata: { title: video.title, artist: video.channel_title } };
  }

  /**
   * Gets `video` ready to follow `from` in the same native player: its ticket, then
   * the start of its stream. Safe to call on every time update, which is what makes
   * it work with the screen off, when Android stops the app's timers: a request
   * still unanswered then is asked again.
   */
  warm(from: BufferedPlayback, video: Video) {
    if (!this.preloadNext || video.live_status === "live" || this.activeEntry !== from) return;
    const current = this.warmed;
    const quality = this.quality();
    if (current && current.id === video.video_id && current.player === from.player && current.quality === quality) {
      if (current.failed) return;
      if (current.ticket ? this.now() < current.validUntil - ticketMargin : this.now() - current.askedAt < WARM_RETRY_MS) return;
    }
    this.dropWarm();
    const warm: WarmVideo = {
      id: video.video_id, player: from.player, position: resumePosition(video.watch_position, video.watch_duration, video.watched), quality,
      controller: new AbortController(), askedAt: this.now(), ticket: null, validUntil: 0, failed: false,
    };
    this.warmed = warm;
    const prefer = quality === "fast" ? "progressive" as const : undefined;
    void this.api.playbackTicket(video.video_id, warm.controller.signal, prefer, prefer ? undefined : quality).then((authorization) => {
      if (this.warmed !== warm) { void this.api.releasePlaybackTicket(video.video_id, authorization.ticket).catch(() => {}); return; }
      warm.ticket = authorization;
      warm.validUntil = this.now() + authorization.expires_in * 1000;
      this.preloadNext?.(warm.player, this.sourceFor(video, authorization), warm.position);
    }).catch(() => {
      // It loads the ordinary way when its turn comes, and reports a failure then.
      warm.failed = true;
    });
  }

  private dropWarm() {
    const warm = this.warmed;
    if (!warm) return;
    this.warmed = null;
    warm.controller.abort();
    if (!warm.ticket) return;
    this.preloadNext?.(warm.player, null, 0);
    void this.api.releasePlaybackTicket(warm.id, warm.ticket.ticket).catch(() => {});
  }

  /** The warmed-up ticket for `video` in `player`, if it can still be used. */
  private takeWarm(video: Video, player: VideoPlayer): { ticket: PlaybackTicket; position: number } | undefined {
    const warm = this.warmed;
    if (warm?.ticket && warm.id === video.video_id && warm.player === player && warm.quality === this.quality() && this.now() < warm.validUntil - ticketMargin) {
      this.warmed = null;
      return { ticket: warm.ticket, position: warm.position };
    }
    this.dropWarm();
    return undefined;
  }

  prepare(video: Video, position = resumePosition(video.watch_position, video.watch_duration, video.watched), adopted?: VideoPlayer,
    takeover: { ticket?: PlaybackTicket; carryOn?: boolean } = {}): BufferedPlayback {
    const live = video.live_status === "live";
    if (live) position = 0;
    const existing = this.entries.get(video.video_id);
    if (existing && !existing.error && !adopted) return existing;
    existing?.dispose();
    const player = adopted ?? this.createPlayer();
    // Carrying on, the player keeps meaning to play, unmuted: a car must not see it stop.
    if (!takeover.carryOn) player.muted = true;
    const controller = new AbortController();
    let disposed = false;
    let loaded = false;
    let playable = false;
    let ticket: PlaybackTicket | null = null;
    let sourceUri = "";
    let fellBack = false;
    // After a fallback or reload the viewer is already watching: keep playing.
    let resume = takeover.carryOn === true;
    // The ticket preference of the source loaded now, reused to reload the same stream.
    let preference: "progressive" | undefined;
    // Became ready once: a later failure interrupts a video the viewer is watching.
    let started = false;
    // Whether the viewer last had it playing; a stall is not a pause.
    let wantsPlay = takeover.carryOn === true;
    let lastStatus = "idle";
    let lastTime = 0;
    let recoveries = 0;
    let reconnectAttempt = 0;
    let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
    let settleTimer: ReturnType<typeof setTimeout> | undefined;
    // The stream was lost and has not loaded again yet.
    let reconnecting = false;
    // The viewer paused while playback was held up. Loading carries on; playing waits for them.
    let held = false;
    let requesting = false;
    // The source playing is Fast start's stopgap; the chosen stream is on its way.
    let bridged = false;
    // A new stream is being fetched while the current one plays ("background"),
    // or with playback paused until it plays ("paused").
    let switching: "none" | "background" | "paused" = "none";
    let switchVersion = 0;
    let switchController: AbortController | null = null;
    // Whether playback carries on once a paused switch has its stream.
    let playAfterSwitch = false;
    const waitListeners = new Set<() => void>();
    const waitState = (): PlaybackWait => ({
      waiting: reconnecting ? "reconnecting" : switching === "paused" ? "switching" : started && lastStatus === "loading" ? "buffering" : "none", held,
    });
    const emitWait = () => waitListeners.forEach((listener) => listener());
    // Android stops the app's timers while it is in the background, so a long
    // pause or a screen-off session can outlive the ticket without a renewal.
    let ticketValidUntil = 0;
    let renewalFailed = false;
    // A lapsed ticket is being renewed: its stream, and the buffer, may stay.
    let reviving = false;
    const ticketStale = () => renewalFailed || this.now() >= ticketValidUntil - ticketMargin;
    let renewTimer: ReturnType<typeof setInterval> | undefined;
    let renewRetry: ReturnType<typeof setTimeout> | undefined;
    const stopRenewing = () => { clearInterval(renewTimer); clearTimeout(renewRetry); clearTimeout(reconnectTimer); clearTimeout(settleTimer); };
    let loading: Promise<void> = Promise.resolve();
    let resolveReady!: () => void;
    let rejectReady!: (reason: unknown) => void;
    const ready = new Promise<void>((resolve, reject) => { resolveReady = resolve; rejectReady = reject; });
    // A speculative neighbour may fail before the user chooses it.
    void ready.catch(() => {});
    const fail = (error: unknown) => {
      if (disposed || entry.error) return;
      entry.error = error;
      if (this.activeEntry === entry) { this.activeEntry = null; this.playbackVersion++; }
      void this.silence(player).catch(() => {});
      clearTimeout(timeout);
      stopRenewing();
      controller.abort();
      rejectReady(error);
      this.onFailure(entry, error);
    };
    let timeout = setTimeout(() => fail(new Error("Playback preparation timed out")), 10 * 60_000);
    const checkReady = () => {
      if (!disposed && !entry.error && loaded && playable) { clearTimeout(timeout); started = true; resolveReady(); }
    };
    // Loads the source again where the viewer was, with a fresh ticket. The
    // ticket request doubles as the test that the server is reachable again.
    const reloadAt = (prefer: "progressive" | undefined, keepPlaying: boolean) => {
      // A failed player can report 0: fall back to where it last played.
      if (!live) position = player.currentTime > 0 ? player.currentTime : lastTime || position;
      resume = keepPlaying;
      clearTimeout(timeout);
      // The old ticket is replaced: stop renewing it.
      stopRenewing();
      loaded = false;
      playable = false;
      sourceUri = "";
      loading = loadSource(prefer);
    };
    // Loads the same stream again with a new ticket, showing the reconnect until it plays.
    const reconnect = (keepPlaying: boolean) => {
      reconnecting = true;
      reloadAt(preference, keepPlaying && !held);
      emitWait();
    };
    // A video that was playing and lost its stream: reload it rather than end it.
    const recover = () => {
      recoveries++;
      reconnect(this.activeEntry === entry && wantsPlay);
    };
    const listeners = [
      player.addListener("timeUpdate", ({ currentTime }) => {
        if (loaded && currentTime > 0) lastTime = currentTime;
        // Nearly through the stopgap and the chosen stream is still on its way: wait for it.
        if (bridged && switching === "background" && currentTime >= BRIDGE_PLAYABLE_SECONDS) pauseForSwitch();
      }),
      player.addListener("playingChange", ({ isPlaying }) => {
        // Native controls or a late native command must never start a neighbour.
        if (isPlaying && this.activeEntry !== entry) void this.silence(player).catch(() => {});
        // Running out of buffer reports "loading" first; only a pause while ready is the viewer's.
        if (isPlaying) { wantsPlay = true; if (held) { held = false; emitWait(); } }
        else if (lastStatus === "readyToPlay") wantsPlay = false;
      }),
      player.addListener("statusChange", ({ status, error }) => {
        lastStatus = status;
        // A loaded stream that starts buffering after its ticket lapsed is
        // being refused segments; ExoPlayer can keep retrying them without failing.
        // While the ticket is being renewed, the player retries the refused segment instead.
        if (status === "loading" && sourceUri && loaded && !reviving && recoveries < MAX_RECOVERIES && ticketStale()) { recover(); return; }
        if (status === "error" && sourceUri && bridged) {
          // The stopgap ran out or was refused: wait for the chosen stream.
          if (switching === "background") pauseForSwitch();
          else if (switching === "none") startSwitch(undefined, true);
          return;
        }
        if (status === "error" && sourceUri) {
          // The connection dropped and the buffer ran out (the stream went
          // unanswered), or the ticket lapsed while paused or in the
          // background (the stream refused it). Either way, reload the same
          // stream at the same position with a new ticket, waiting for the
          // network to come back if need be.
          if (started && recoveries < MAX_RECOVERIES && (ticketStale() || !streamRefused(error))) { recover(); return; }
          // A full-quality stream YouTube stops serving mid-way fails the player.
          // Switch once to the single progressive stream at the same position
          // instead of ending playback.
          if (!fellBack && !live && /\/direct-hls\//.test(sourceUri)) {
            fellBack = true;
            reloadAt("progressive", !held);
            return;
          }
          fail(error ?? new Error("Native source failed"));
        }
        playable = status === "readyToPlay";
        checkReady();
        emitWait();
      }),
      player.addListener("sourceLoad", ({ videoSource, duration, availableSubtitleTracks }) => {
        const uri = typeof videoSource === "string" ? videoSource : typeof videoSource === "object" ? videoSource?.uri : null;
        if (disposed || !sourceUri || sourceUri !== uri) return;
        if (!live && (!Number.isFinite(duration) || duration <= 0)) { fail(new Error("Invalid playback duration")); return; }
        void (async () => {
          try {
            // A stream loaded ahead already starts there; seeking again would only interrupt it.
            const inPlace = takeover.ticket !== undefined && ticket === takeover.ticket && Math.abs(player.currentTime - position) < 2;
            if (position > 0 && !inPlace) await this.seek(player, Math.min(position, Math.max(0, duration - 1)));
            if (disposed || entry.error) return;
            if (video.channel_caption_mode === "off") player.subtitleTrack = null;
            else if (video.channel_caption_language) {
              const track = availableSubtitleTracks.find((item) => item.language === video.channel_caption_language);
              if (track) player.subtitleTrack = track;
            }
            loaded = true;
            checkReady();
            reconnectAttempt = 0;
            if (reconnecting) { reconnecting = false; emitWait(); }
            clearTimeout(settleTimer);
            if (recoveries > 0) settleTimer = setTimeout(() => { recoveries = 0; }, RECOVERY_SETTLE_MS);
            if (resume && !held && this.activeEntry === entry) await this.control.play(player);
          } catch (error) { fail(error); }
        })();
      }),
    ];
    // Stops everything this entry runs on its player; the player itself is left as it is.
    const stop = () => {
      disposed = true;
      if (this.activeEntry === entry) { this.activeEntry = null; this.playbackVersion++; }
      controller.abort();
      clearTimeout(timeout);
      stopRenewing();
      switchController?.abort();
      listeners.forEach((listener) => listener.remove());
      waitListeners.clear();
      rejectReady(new Error("Playback buffer released"));
    };
    const releaseTicket = (authorization: PlaybackTicket) => {
      void this.api.releasePlaybackTicket(video.video_id, authorization.ticket).catch(() => {});
    };
    const entry: BufferedPlayback = {
      video, player, ready, initialPosition: position, error: null,
      reload: () => {
        if (disposed || entry.error || live || !sourceUri) return;
        fellBack = false;
        const prefer = this.quality() === "fast" ? "progressive" : undefined;
        if (!started) { reloadAt(prefer, this.activeEntry === entry && player.playing); return; }
        // A quality change: with Fast start, keep playing until the new stream is
        // ready; without it, pause until then. Either way it continues from
        // where the video is when the new stream arrives.
        startSwitch(prefer, !this.fastStart());
      },
      refresh: () => {
        const lapsed = ticket;
        if (disposed || entry.error || !lapsed || !sourceUri || !loaded || reconnecting || reviving || !ticketStale()) return;
        // Renew the lapsed ticket first. A new ticket is a new source, and
        // loading it throws away what a paused video had buffered.
        reviving = true;
        void this.api.renewPlaybackTicket(video.video_id, lapsed.ticket).then((renewed) => {
          reviving = false;
          if (disposed || entry.error || ticket !== lapsed) return;
          ticketValidUntil = this.now() + renewed.expires_in * 1000;
          renewalFailed = false;
        }, (error) => {
          reviving = false;
          if (disposed || entry.error || ticket !== lapsed || reconnecting) return;
          if (ticketRefused(error)) { fail(error); return; }
          reconnect(this.activeEntry === entry && player.playing);
        });
      },
      waitState,
      onWaitChange: (listener) => { waitListeners.add(listener); return () => { waitListeners.delete(listener); }; },
      hold: () => {
        if (disposed || entry.error) return;
        held = true;
        wantsPlay = false;
        resume = false;
        playAfterSwitch = false;
        void this.control.pause(player).catch(() => {});
        emitWait();
      },
      resume: () => {
        if (disposed || entry.error) return;
        held = false;
        wantsPlay = true;
        resume = true;
        // Waiting for a new stream: play once it arrives, not the old one now.
        if (switching === "paused") { playAfterSwitch = true; emitWait(); return; }
        if (reconnecting && !sourceUri) {
          // Waiting between attempts: try now rather than at the next one.
          if (!requesting) { clearTimeout(reconnectTimer); reconnectAttempt = 0; loading = loadSource(preference); }
        } else if (this.activeEntry === entry) void this.control.play(player).catch(() => {});
        emitWait();
      },
      surrender: () => {
        const authorization = ticket;
        ticket = null;
        if (this.entries.get(video.video_id) === entry) this.entries.delete(video.video_id);
        stop();
        return () => { if (authorization) releaseTicket(authorization); };
      },
      dispose: () => {
        if (disposed) return;
        void this.silence(player).catch(() => {});
        stop();
        // Cancel source preparation now, then drain any replacement already
        // crossing the native bridge. Revoke authorization only after AVPlayer
        // has stopped using the asset; otherwise its last requests receive 401.
        void (async () => {
          await player.replaceAsync(null).catch(() => {});
          await loading.catch(() => {});
          await this.unload(player).catch(() => {});
          player.release();
        })().catch(() => {}).finally(() => {
          if (ticket) { releaseTicket(ticket); ticket = null; }
        });
      },
    };
    this.entries.set(video.video_id, entry);
    this.initialRates.set(entry, live ? 1 : playableSpeed(video.channel_playback_speed ?? null));
    // Loads a ticket's source into this player: first the server's choice,
    // then once, after a full-quality stream fails, the progressive stream.
    // `fast` asks for Fast start's stopgap when the chosen stream is not ready yet.
    const loadSource = async (prefer?: "progressive", fast = false) => {
      preference = prefer;
      requesting = true;
      try {
        const authorization = await this.api.playbackTicket(video.video_id, controller.signal, prefer, prefer || live ? undefined : this.quality(), fast ? { position } : undefined);
        requesting = false;
        if (disposed) { releaseTicket(authorization); return; }
        await install(authorization);
      } catch (error) {
        requesting = false;
        // Still offline: keep the video where it stopped and try again shortly.
        if (started && !disposed && !entry.error && unreachable(error)) {
          const delay = RECONNECT_DELAYS[Math.min(reconnectAttempt++, RECONNECT_DELAYS.length - 1)]!;
          reconnectTimer = setTimeout(() => { if (!disposed && !entry.error) loading = loadSource(prefer); }, delay);
          return;
        }
        fail(error);
      }
    };
    // Puts a ticket's stream into the player and keeps the ticket renewed.
    const install = async (authorization: PlaybackTicket) => {
        if (ticket) releaseTicket(ticket);
        stopRenewing();
        ticket = authorization;
        bridged = authorization.bridge === true;
        ticketValidUntil = this.now() + authorization.expires_in * 1000;
        renewalFailed = false;
        const source = this.sourceFor(video, authorization);
        sourceUri = source.uri;
        clearTimeout(timeout);
        timeout = setTimeout(() => fail(new Error("Native source timed out")), 60_000);
        const renew = () => {
          clearTimeout(renewRetry);
          // The timer stopped while the app was in the background: renew the lapsed ticket, or replace it.
          if (loaded && this.now() >= ticketValidUntil) { entry.refresh(); return; }
          void this.api.renewPlaybackTicket(video.video_id, authorization.ticket).then((renewed) => {
            if (ticket !== authorization) return;
            ticketValidUntil = this.now() + renewed.expires_in * 1000;
            renewalFailed = false;
          }, (error) => {
            if (disposed || entry.error || ticket !== authorization) return;
            // The server refused the video itself: a new ticket cannot help.
            if (ticketRefused(error)) { fail(error); return; }
            renewalFailed = true;
            // The ticket ran out, e.g. while the phone was offline for a long
            // time: a video already playing asks for a new one and carries on.
            if (renewalRefused(error)) {
              if (!started || recoveries >= MAX_RECOVERIES) fail(error);
              // An empty source means a reload is already asking for one.
              else if (sourceUri) recover();
              return;
            }
            // No connection for a moment, e.g. between wifi hotspots: the
            // ticket outlives several renewals, so keep playing from the
            // buffer and try again soon instead of ending playback.
            renewRetry = setTimeout(renew, Math.max(1000, Math.min(15_000, authorization.expires_in * 1000 / 6)));
          });
        };
        renewTimer = setInterval(renew, Math.max(10_000, authorization.expires_in * 1000 / 3));
        await player.replaceAsync(source);
        if (!disposed) { playable = player.status === "readyToPlay"; checkReady(); }
        // Playing the stopgap: fetch the chosen stream now and switch once it is ready.
        if (bridged && !disposed && switching === "none") startSwitch(undefined, false);
    };
    // A switch running in the background has run out of time: pause until it lands.
    const pauseForSwitch = () => {
      if (switching !== "background") return;
      playAfterSwitch = this.activeEntry === entry && (player.playing || wantsPlay) && !held;
      switching = "paused";
      void this.control.pause(player).catch(() => {});
      emitWait();
    };
    /**
     * Fetches a new stream (a new quality, or the chosen stream after the
     * stopgap) while the current one stays in the player, then swaps to it at
     * the position playback has reached by then. With `pauseWhileWaiting`, the
     * video pauses meanwhile and shows that it is switching.
     */
    const startSwitch = (prefer: "progressive" | undefined, pauseWhileWaiting: boolean) => {
      const version = ++switchVersion;
      switchController?.abort();
      const local = new AbortController();
      switchController = local;
      const abort = () => local.abort();
      controller.signal.addEventListener("abort", abort, { once: true });
      const wasPaused = switching === "paused";
      switching = "background";
      if (pauseWhileWaiting && !wasPaused) pauseForSwitch();
      else if (wasPaused) switching = "paused";
      emitWait();
      void (async () => {
        try {
          const authorization = await this.api.playbackTicket(video.video_id, local.signal, prefer, prefer || live ? undefined : this.quality());
          if (version !== switchVersion || disposed || entry.error) { releaseTicket(authorization); return; }
          const keepPlaying = switching === "paused" ? playAfterSwitch && !held : this.activeEntry === entry && (player.playing || wantsPlay) && !held;
          switching = "none";
          preference = prefer;
          fellBack = false;
          // Continue from where the video is now, not from where the switch began.
          if (!live) position = player.currentTime > 0 ? player.currentTime : lastTime || position;
          resume = keepPlaying;
          loaded = false;
          playable = false;
          emitWait();
          loading = install(authorization).catch((error) => fail(error));
        } catch {
          if (version !== switchVersion || disposed || entry.error) return;
          const paused = switching === "paused";
          switching = "none";
          emitWait();
          // The stopgap cannot carry on by itself: load the chosen stream the ordinary way.
          if (bridged) { reloadAt(prefer, paused ? playAfterSwitch && !held : this.activeEntry === entry && (player.playing || wantsPlay) && !held); return; }
          // The new quality failed: carry on with the stream already playing.
          if (paused && playAfterSwitch && !held && this.activeEntry === entry) void this.control.play(player).catch(() => {});
        } finally {
          controller.signal.removeEventListener("abort", abort);
          if (switchController === local) switchController = null;
        }
      })();
    };
    // "fast" (low-resource mode) goes straight to the progressive stream: no high-quality attempt to wait out.
    // Fast start asks for the stopgap, which covers only about the first minute, when starting near the beginning.
    const firstSource = () => {
      const prefer = !live && this.quality() === "fast" ? "progressive" : undefined;
      return loadSource(prefer, !live && !prefer && this.fastStart() && position <= BRIDGE_MAX_START_SECONDS);
    };
    if (takeover.carryOn) {
      this.activeEntry = entry;
      this.carriedOn.add(entry);
      this.applyInitialRate(entry);
    }
    if (takeover.ticket && this.quality() === "fast") preference = "progressive";
    loading = takeover.ticket ? install(takeover.ticket).catch((error) => fail(error)) : firstSource();
    return entry;
  }

  private async silence(player: VideoPlayer) {
    // Mute immediately, before waiting for a pause to cross the native bridge.
    player.muted = true;
    await this.control.pause(player);
  }

  /**
   * Loads `video` into the native player `from` was using, which the view keeps
   * showing: in picture in picture the floating window stays tied to that player
   * (see TvNativePlayer's `advance`). `from` stops, and its ticket is released
   * once the new video is ready or has failed.
   *
   * With `carryOn`, for a video that ended by itself, the player is never paused or
   * muted: the next video starts as soon as it can, before the app has drawn
   * anything, and the media session and audio focus stay as they are. A start
   * loaded ahead by `warm` is used either way.
   */
  handOver(from: BufferedPlayback, video: Video, carryOn = false): BufferedPlayback {
    const warm = this.takeWarm(video, from.player);
    const releaseTicket = from.surrender();
    const next = this.prepare(video, warm?.position, from.player, { ticket: warm?.ticket, carryOn });
    void next.ready.catch(() => {}).finally(releaseTicket);
    return next;
  }

  private applyInitialRate(entry: BufferedPlayback) {
    const initial = this.initialRates.get(entry);
    if (initial === undefined) return;
    // expo-video's Apple setter writes AVPlayer.rate, which starts playback: call
    // this only for the selected player, muted or already meant to play.
    entry.player.playbackRate = initial ?? playableSpeed(this.defaultSpeed()) ?? 1;
    this.initialRates.delete(entry);
  }

  /** Only the player attached to the visible view may acquire audio ownership. */
  async play(entry: BufferedPlayback): Promise<boolean> {
    const version = ++this.playbackVersion;
    // It is playing already, or the viewer paused it in the meantime: leave it be.
    if (this.carriedOn.delete(entry) && this.activeEntry === entry && !entry.error) return true;
    this.activeEntry = null;
    await Promise.all([...this.entries.values()].map((item) => this.silence(item.player)));
    const current = () => version === this.playbackVersion && this.entries.get(entry.video.video_id) === entry && !entry.error;
    if (!current()) return false;
    this.activeEntry = entry;
    // The playing video buffers as far ahead as this device asks; neighbours keep the short buffer.
    for (const item of this.entries.values()) this.applyBuffer(item, item === entry);
    try {
      this.applyInitialRate(entry);
      await this.control.play(entry.player);
      if (current()) { entry.player.muted = false; return true; }
    } catch (error) {
      if (current()) this.activeEntry = null;
      if (this.activeEntry !== entry) await this.silence(entry.player).catch(() => {});
      throw error;
    }
    if (this.activeEntry !== entry) await this.silence(entry.player).catch(() => {});
    return false;
  }

  /** Re-reads the buffer choice for every player, e.g. after the device setting changed mid-video. */
  refreshBuffers() {
    for (const item of this.entries.values()) this.applyBuffer(item, item === this.activeEntry);
  }

  async pause() {
    this.playbackVersion++;
    this.activeEntry = null;
    await Promise.all([...this.entries.values()].map((entry) => this.silence(entry.player)));
  }

  retain(ids: string[]) {
    const keep = new Set(ids);
    for (const [id, entry] of this.entries) if (!keep.has(id) && !this.protectedIds.has(id)) {
      this.entries.delete(id);
      entry.dispose();
    }
  }

  /** Protect both ends until the native view acknowledges a player swap. */
  protect(ids: string[]) {
    const unique = [...new Set(ids)];
    unique.forEach((id) => this.protectedIds.set(id, (this.protectedIds.get(id) ?? 0) + 1));
    let released = false;
    return () => {
      if (released) return;
      released = true;
      unique.forEach((id) => {
        const count = (this.protectedIds.get(id) ?? 0) - 1;
        if (count > 0) this.protectedIds.set(id, count); else this.protectedIds.delete(id);
      });
    };
  }

  dispose() { this.dropWarm(); this.playbackVersion++; this.activeEntry = null; this.protectedIds.clear(); this.retain([]); }
}
