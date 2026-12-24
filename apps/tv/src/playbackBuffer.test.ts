import { describe, expect, test } from "bun:test";
import type { VideoPlayer, VideoSource } from "expo-video";
import { PlaybackBuffer } from "./playbackBuffer";
import type { PlaybackTicket, Video } from "./types";

const video = (id: string) => ({ video_id: id, title: id, channel_title: "Channel", is_short: 1 } as Video);
const ticket = (id: string): PlaybackTicket => ({ ticket: id, url: "/media/" + id, content_type: "hls", expires_in: 60 });
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };

class FakePlayer {
  status = "idle";
  currentTime = 0;
  duration = 60;
  private speed = 1;
  playing = false;
  muted = false;
  get playbackRate() { return this.speed; }
  // expo-video on Apple sets AVPlayer.rate, even when assigning the same speed.
  set playbackRate(value: number) { this.speed = value; this.play(); }
  subtitleTrack: unknown = null;
  released = 0;
  autoReady = true;
  source: VideoSource | null = null;
  listeners = new Map<string, Set<(event: any) => void>>();
  addListener(name: string, fn: (event: any) => void) {
    if (!this.listeners.has(name)) this.listeners.set(name, new Set());
    this.listeners.get(name)!.add(fn);
    return { remove: () => { this.listeners.get(name)?.delete(fn); } };
  }
  emit(name: string, event: unknown) { this.listeners.get(name)?.forEach((fn) => fn(event)); }
  play() { this.playing = true; this.emit("playingChange", { isPlaying: true }); }
  pause() { this.playing = false; this.emit("playingChange", { isPlaying: false }); }
  tick(seconds: number) { if (this.playing) this.currentTime += seconds; }
  async replaceAsync(source: VideoSource | null) {
    this.source = source;
    if (!source) { this.status = "idle"; return; }
    // ExoPlayer buffers a newly set source before it is ready, whatever played before it.
    this.status = "loading";
    this.emit("sourceLoad", { videoSource: source, duration: this.duration, availableSubtitleTracks: [{ language: "pl", id: "polish" }] });
    if (this.autoReady) this.becomeReady();
  }
  becomeReady() { this.status = "readyToPlay"; this.emit("statusChange", { status: this.status }); }
  release() { this.released++; }
}

function harness(defaultSpeed?: () => unknown) {
  const players: FakePlayer[] = [];
  const issued: string[] = [];
  const released: string[] = [];
  const failures: string[] = [];
  const control = { play: async (player: VideoPlayer) => { player.play(); }, pause: async (player: VideoPlayer) => { player.pause(); } };
  const api = {
    playbackTicket: async (id: string, _signal?: AbortSignal) => { issued.push(id); return ticket(id); },
    playbackSource: (value: PlaybackTicket) => ({ uri: "http://test.local" + value.url, contentType: value.content_type }),
    renewPlaybackTicket: async () => ({ expires_in: 60 }),
    releasePlaybackTicket: async (id: string) => { released.push(id); return { ok: true as const }; },
  };
  const pool = new PlaybackBuffer(api, () => {
    const player = new FakePlayer(); players.push(player); return player as unknown as VideoPlayer;
  }, async (player, seconds) => { player.currentTime = seconds; }, (entry) => failures.push(entry.video.video_id), undefined, control, defaultSpeed);
  return { pool, players, issued, released, failures, api, control };
}

describe("Shorts playback buffer", () => {
  test("live HLS accepts an indefinite duration and starts at the live edge instead of saved progress", async () => {
    for (const duration of [0, Number.NaN, Number.POSITIVE_INFINITY]) {
      const h = harness();
      try {
        const entry = h.pool.prepare({ ...video("live"), is_short: 0, live_status: "live", watch_position: 120, watch_duration: 600 }, 120);
        h.players[0]!.duration = duration;
        await entry.ready;
        expect(entry.initialPosition).toBe(0);
        expect(h.players[0]!.currentTime).toBe(0);
        expect(h.failures).toEqual([]);
        expect(await h.pool.play(entry)).toBe(true);
      } finally { h.pool.dispose(); await flush(); }
    }
  });

  test("on-demand HLS still rejects a missing duration", async () => {
    const h = harness();
    try {
      const entry = h.pool.prepare(video("vod"));
      h.players[0]!.duration = 0;
      await expect(entry.ready).rejects.toThrow("Invalid playback duration");
    } finally { h.pool.dispose(); await flush(); }
  });

  test("preparing three Shorts never starts audio or advances their playback positions", async () => {
    const h = harness();
    try {
      const entries = ["previous", "current", "next"].map((id) => h.pool.prepare({ ...video(id), channel_playback_speed: "1.5" }));
      await Promise.all(entries.map((entry) => entry.ready));
      h.players.forEach((player) => player.tick(5));
      expect(h.players.map((player) => player.playing)).toEqual([false, false, false]);
      expect(h.players.map((player) => player.muted)).toEqual([true, true, true]);
      expect(h.players.map((player) => player.currentTime)).toEqual([0, 0, 0]);
    } finally { h.pool.dispose(); await flush(); }
  });

  test("only the visible Short plays across repeated switches, including late native starts", async () => {
    const h = harness();
    try {
      const entries = ["previous", "current", "next"].map((id) => h.pool.prepare(video(id)));
      await Promise.all(entries.map((entry) => entry.ready));
      for (const index of [1, 2, 1, 0, 1, 2, 0, 2, 1]) {
        expect(await h.pool.play(entries[index]!)).toBe(true);
        const neighbour = (index + 1) % entries.length;
        h.players[neighbour]!.play();
        await flush();
        expect(h.players.map((player) => player.playing)).toEqual(entries.map((_, i) => i === index));
        expect(h.players.map((player) => player.muted)).toEqual(entries.map((_, i) => i !== index));
      }
      h.pool.dispose();
      expect(h.players.every((player) => player.muted && !player.playing)).toBe(true);
    } finally { h.pool.dispose(); await flush(); }
  });

  test("closing while a native play command is in flight cannot bring back its audio", async () => {
    const h = harness();
    let completePlay!: () => void;
    h.control.play = async (player) => {
      await new Promise<void>((resolve) => { completePlay = resolve; });
      player.play();
    };
    try {
      const entry = h.pool.prepare(video("a"));
      await entry.ready;
      const starting = h.pool.play(entry);
      await flush();
      await h.pool.pause();
      completePlay();
      expect(await starting).toBe(false);
      expect(h.players[0]!.playing).toBe(false);
      expect(h.players[0]!.muted).toBe(true);
    } finally { h.pool.dispose(); await flush(); }
  });

  test("a superseded native start never overlaps the newer selected Short", async () => {
    const h = harness();
    let completeFirst!: () => void;
    h.control.play = async (player) => {
      if (player === h.players[0] as unknown as VideoPlayer) await new Promise<void>((resolve) => { completeFirst = resolve; });
      player.play();
    };
    try {
      const a = h.pool.prepare(video("a"));
      const b = h.pool.prepare(video("b"));
      await Promise.all([a.ready, b.ready]);
      const oldStart = h.pool.play(a);
      await flush();
      expect(await h.pool.play(b)).toBe(true);
      completeFirst();
      expect(await oldStart).toBe(false);
      expect(h.players.map((player) => player.playing)).toEqual([false, true]);
      expect(h.players.map((player) => player.muted)).toEqual([true, false]);
    } finally { h.pool.dispose(); await flush(); }
  });

  test("preserves the native failure for diagnostics instead of replacing it with a generic error", async () => {
    const h = harness();
    try {
      const entry = h.pool.prepare(video("a"));
      h.players[0]!.autoReady = false;
      await flush();
      const error = { message: "Network connection lost", code: "native-error" };
      h.players[0]!.emit("statusChange", { status: "error", error });
      await expect(entry.ready).rejects.toEqual(error);
      expect(entry.error).toBe(error);
      expect(h.failures).toEqual(["a"]);
    } finally { h.pool.dispose(); await flush(); }
  });

  test("reuses already buffered neighbours without issuing another ticket or enabling disk cache", async () => {
    const h = harness();
    try {
      const a = h.pool.prepare(video("a"));
      const b = h.pool.prepare(video("b"));
      await Promise.all([a.ready, b.ready]);
      expect(h.pool.prepare(video("b"))).toBe(b);
      expect(h.issued).toEqual(["a", "b"]);
      expect(h.players[1]!.source).toMatchObject({ contentType: "hls", useCaching: false });
      expect(h.players[1]!.currentTime).toBe(0);
    } finally { h.pool.dispose(); await flush(); }
  });

  test("source metadata alone is insufficient: waits until the native player is ready", async () => {
    const h = harness();
    try {
      const entry = h.pool.prepare(video("a"));
      h.players[0]!.autoReady = false;
      let ready = false;
      void entry.ready.then(() => { ready = true; });
      await flush();
      expect(ready).toBe(false);
      h.players[0]!.becomeReady();
      await entry.ready;
      expect(ready).toBe(true);
    } finally { h.pool.dispose(); await flush(); }
  });

  test("retains only the active player and neighbours, releasing tickets and native players once", async () => {
    const h = harness();
    const entries = ["a", "b", "c"].map((id) => h.pool.prepare(video(id)));
    await Promise.all(entries.map((entry) => entry.ready));
    h.pool.retain(["b", "c"]);
    await flush();
    expect(h.released).toEqual(["a"]);
    expect(h.players.map((player) => player.released)).toEqual([1, 0, 0]);
    h.pool.dispose(); h.pool.dispose();
    await flush();
    expect(h.released).toEqual(["a", "b", "c"]);
    expect(h.players.map((player) => player.released)).toEqual([1, 1, 1]);
    expect(h.players.every((player) => [...player.listeners.values()].every((listeners) => !listeners.size))).toBe(true);
  });

  test("closing during ticket preparation aborts the request and releases a late authorization", async () => {
    const h = harness();
    let resolve!: (ticket: PlaybackTicket) => void;
    let signal: AbortSignal | undefined;
    h.api.playbackTicket = (_id, received) => { signal = received; return new Promise((done) => { resolve = done; }); };
    const entry = h.pool.prepare(video("late"));
    h.pool.dispose();
    expect(signal!.aborted).toBe(true);
    resolve(ticket("late"));
    await expect(entry.ready).rejects.toThrow("released");
    await flush();
    expect(h.released).toEqual(["late"]);
    expect(h.players[0]!.source).toBeNull();
    expect(h.players[0]!.released).toBe(1);
    expect(h.failures).toEqual([]);
  });

  test("a failed speculative neighbour can be retried without replacing the current player", async () => {
    const h = harness();
    try {
      const current = h.pool.prepare(video("a"));
      await current.ready;
      const failed = h.pool.prepare(video("b"));
      h.players[1]!.duration = 0;
      await expect(failed.ready).rejects.toThrow("duration");
      const retry = h.pool.prepare(video("b"));
      await retry.ready;
      expect(retry).not.toBe(failed);
      expect(h.pool.prepare(video("a"))).toBe(current);
      expect(h.failures).toEqual(["b"]);
      expect(h.issued).toEqual(["a", "b", "b"]);
    } finally { h.pool.dispose(); await flush(); }
  });

  test("preloads at the resume position with channel speed and captions", async () => {
    const h = harness();
    try {
      const entry = h.pool.prepare({ ...video("a"), watch_position: 20, watch_duration: 60, channel_playback_speed: "1.5", channel_caption_language: "pl" });
      await entry.ready;
      expect(entry.player.currentTime).toBe(20);
      expect(entry.player.playing).toBe(false);
      await h.pool.play(entry);
      expect(entry.player.playbackRate).toBe(1.5);
      expect(entry.player.subtitleTrack).toMatchObject({ language: "pl" });
      // A speed chosen in AVKit is retained when returning to this buffer.
      entry.player.playbackRate = 2;
      await h.pool.pause();
      await h.pool.play(entry);
      expect(entry.player.playbackRate).toBe(2);
    } finally { h.pool.dispose(); await flush(); }
  });

  test("uses the profile's default speed, read at playback, unless the channel has its own", async () => {
    let profileSpeed: unknown = "1.25";
    const h = harness(() => profileSpeed);
    try {
      const plain = h.pool.prepare(video("a"));
      const channel = h.pool.prepare({ ...video("b"), channel_playback_speed: "2" });
      const live = h.pool.prepare({ ...video("c"), is_short: 0, live_status: "live" });
      await Promise.all([plain.ready, channel.ready, live.ready]);
      profileSpeed = "1.75";
      await h.pool.play(plain);
      expect(plain.player.playbackRate).toBe(1.75);
      await h.pool.play(channel);
      expect(channel.player.playbackRate).toBe(2);
      await h.pool.play(live);
      expect(live.player.playbackRate).toBe(1);
      profileSpeed = "fast";
      const invalid = h.pool.prepare(video("d"));
      await invalid.ready;
      await h.pool.play(invalid);
      expect(invalid.player.playbackRate).toBe(1);
    } finally { h.pool.dispose(); await flush(); }
  });

  test("does not release a native player in the middle of replacing its source", async () => {
    const h = harness();
    let finishReplacement!: () => void;
    const entry = h.pool.prepare(video("a"));
    h.players[0]!.replaceAsync = (source) => source ? new Promise<void>((done) => { finishReplacement = done; }) : Promise.resolve();
    await flush();
    h.pool.dispose();
    await flush();
    expect(h.players[0]!.released).toBe(0);
    expect(h.released).toEqual([]);
    finishReplacement();
    await expect(entry.ready).rejects.toThrow("released");
    await flush();
    expect(h.players[0]!.released).toBe(1);
    expect(h.released).toEqual(["a"]);
  });

  test("a stale adjacency update cannot dispose either end of a pending swap", async () => {
    const h = harness();
    const a = h.pool.prepare(video("a"));
    const b = h.pool.prepare(video("b"));
    await Promise.all([a.ready, b.ready]);
    const unprotect = h.pool.protect(["a", "b"]);
    h.pool.retain(["a", "c"]);
    h.pool.retain(["b", "d"]);
    await flush();
    expect(h.released).toEqual([]);
    expect(h.pool.prepare(video("b"))).toBe(b);
    unprotect(); unprotect();
    h.pool.retain(["b"]);
    await flush();
    expect(h.released).toEqual(["a"]);
    h.pool.dispose(); await flush();
    expect(h.released).toEqual(["a", "b"]);
  });

  test("repeated forward/back swaps drain all players and revoke only detached sources", async () => {
    const h = harness();
    const releaseTicket = h.api.releasePlaybackTicket;
    h.api.releasePlaybackTicket = async (id) => {
      expect(h.players.filter((player) => player.released === 0).every((player) => player.source === null || (player.source as { uri: string }).uri !== "http://test.local/media/" + id)).toBe(true);
      return releaseTicket(id);
    };
    for (let i = 0; i < 20; i++) {
      const a = h.pool.prepare(video(String(i)));
      const b = h.pool.prepare(video(String(i + 1)));
      await Promise.all([a.ready, b.ready]);
      const unprotect = h.pool.protect([String(i), String(i + 1)]);
      h.pool.retain([]);
      unprotect();
      h.pool.retain([String(i + 1)]);
      await flush();
    }
    h.pool.dispose(); await flush();
    expect(h.released).toHaveLength(21);
    expect(h.players.every((player) => player.released === 1)).toBe(true);
  });
});

describe("full-quality stream fallback", () => {
  test("a failed direct HLS stream switches once to the progressive stream at the same position", async () => {
    const h = harness();
    const prefers: Array<string | undefined> = [];
    h.api.playbackTicket = async (id: string, _signal?: AbortSignal, prefer?: "progressive") => {
      prefers.push(prefer);
      return prefer
        ? { ticket: `${id}-progressive`, url: `/api/videos/${id}/direct-stream`, content_type: "progressive", expires_in: 60 }
        : { ticket: id, url: `/api/videos/${id}/direct-hls/index.m3u8`, content_type: "hls", expires_in: 60 };
    };
    try {
      const entry = h.pool.prepare({ ...video("hq"), is_short: 0 }, 0);
      await entry.ready;
      expect(await h.pool.play(entry)).toBe(true);
      const player = h.players[0]!;
      player.currentTime = 42;
      player.emit("statusChange", { status: "error", error: new Error("Source error Response code: 502") });
      await flush(); await flush();
      expect(prefers).toEqual([undefined, "progressive"]);
      expect(String((player.source as { uri: string }).uri)).toContain("/direct-stream");
      expect(player.currentTime).toBe(42);
      expect(player.playing).toBe(true);
      expect(h.failures).toEqual([]);
      expect(h.released).toContain("hq");
      // A second refusal, on the progressive stream, is a real failure.
      player.emit("statusChange", { status: "error", error: new Error("Source error Response code: 403") });
      await flush();
      expect(h.failures).toEqual(["hq"]);
    } finally { h.pool.dispose(); await flush(); }
  });
});

describe("stream quality", () => {
  test("asks for the chosen quality and reloads at the same position when it changes", async () => {
    const h = harness();
    let quality = "auto";
    const requested: Array<string | undefined> = [];
    h.api.playbackTicket = async (id: string, _signal?: AbortSignal, _prefer?: "progressive", asked?: string) => {
      requested.push(asked);
      return { ticket: `${id}-${requested.length}`, url: `/api/videos/${id}/direct-hls/index.m3u8?q=${asked}`, content_type: "hls", expires_in: 60 };
    };
    const pool = new PlaybackBuffer(h.api, () => {
      const player = new FakePlayer(); h.players.push(player); return player as unknown as VideoPlayer;
    }, async (player, seconds) => { player.currentTime = seconds; }, (entry) => h.failures.push(entry.video.video_id), undefined, h.control, undefined, () => quality);
    try {
      const entry = pool.prepare({ ...video("q"), is_short: 0 }, 0);
      await entry.ready;
      expect(await pool.play(entry)).toBe(true);
      const player = h.players[0]!;
      player.currentTime = 30;
      quality = "480";
      entry.reload();
      await flush(); await flush();
      expect(requested).toEqual(["auto", "480"]);
      expect(String((player.source as { uri: string }).uri)).toContain("q=480");
      expect(player.currentTime).toBe(30);
      expect(player.playing).toBe(true);
      // The first stream's ticket is released once the new one is in place.
      expect(h.released).toEqual(["q"]);
      expect(h.failures).toEqual([]);
    } finally { pool.dispose(); await flush(); }
  });

  test("the low-resource \"fast\" quality asks for the progressive stream first, and switching away reloads the full-quality one", async () => {
    const h = harness();
    let quality = "fast";
    const asked: Array<[string | undefined, string | undefined]> = [];
    h.api.playbackTicket = async (id: string, _signal?: AbortSignal, prefer?: "progressive", requested?: string) => {
      asked.push([prefer, requested]);
      return prefer
        ? { ticket: `${id}-${asked.length}`, url: `/api/videos/${id}/direct-stream`, content_type: "progressive", expires_in: 60 }
        : { ticket: `${id}-${asked.length}`, url: `/api/videos/${id}/direct-hls/index.m3u8?q=${requested}`, content_type: "hls", expires_in: 60 };
    };
    const pool = new PlaybackBuffer(h.api, () => {
      const player = new FakePlayer(); h.players.push(player); return player as unknown as VideoPlayer;
    }, async (player, seconds) => { player.currentTime = seconds; }, (entry) => h.failures.push(entry.video.video_id), undefined, h.control, undefined, () => quality);
    try {
      const entry = pool.prepare({ ...video("f"), is_short: 0 }, 0);
      await entry.ready;
      expect(asked).toEqual([["progressive", undefined]]);
      const player = h.players[0]!;
      expect(String((player.source as { uri: string }).uri)).toContain("/direct-stream");
      quality = "auto";
      entry.reload();
      await flush(); await flush();
      expect(asked).toEqual([["progressive", undefined], [undefined, "auto"]]);
      expect(String((player.source as { uri: string }).uri)).toContain("/direct-hls/");
      expect(h.failures).toEqual([]);
    } finally { pool.dispose(); await flush(); }
  });

  test("the \"fast\" quality leaves a live stream on its own source", async () => {
    const h = harness();
    const prefers: Array<string | undefined> = [];
    h.api.playbackTicket = async (id: string, _signal?: AbortSignal, prefer?: "progressive") => {
      prefers.push(prefer);
      return { ticket: id, url: `/api/videos/${id}/live-hls/index.m3u8`, content_type: "hls", expires_in: 60 };
    };
    const pool = new PlaybackBuffer(h.api, () => {
      const player = new FakePlayer(); h.players.push(player); return player as unknown as VideoPlayer;
    }, async (player, seconds) => { player.currentTime = seconds; }, (entry) => h.failures.push(entry.video.video_id), undefined, h.control, undefined, () => "fast");
    try {
      pool.prepare({ ...video("live"), live_status: "live" }, 0);
      await flush(); await flush();
      expect(prefers).toEqual([undefined]);
    } finally { pool.dispose(); await flush(); }
  });
});

describe("fast start", () => {
  type Request = { prefer?: "progressive"; quality?: string; fastStart?: { position: number }; settle: (value: PlaybackTicket | Error) => void };
  // Tickets the test hands out itself, so it can hold the chosen stream back.
  function setup(fastStart: boolean, startAt = 0) {
    const h = harness();
    let quality = "auto";
    let fast = fastStart;
    const requests: Request[] = [];
    h.api.playbackTicket = ((id: string, _signal?: AbortSignal, prefer?: "progressive", asked?: string, start?: { position: number }) =>
      new Promise<PlaybackTicket>((resolve, reject) => {
        requests.push({ prefer, quality: asked, fastStart: start, settle: (value) => value instanceof Error ? reject(value) : resolve(value) });
      })) as typeof h.api.playbackTicket;
    const pool = new PlaybackBuffer(h.api, () => {
      const player = new FakePlayer(); h.players.push(player); return player as unknown as VideoPlayer;
    }, async (player, seconds) => { player.currentTime = seconds; }, (entry) => h.failures.push(entry.video.video_id), undefined, h.control, undefined,
    () => quality, undefined, undefined, () => fast);
    const entry = pool.prepare({ ...video("v"), is_short: 0 }, startAt);
    h.players[0]!.duration = 600;
    const bridge = (n: number): PlaybackTicket => ({ ticket: `bridge-${n}`, url: "/api/videos/v/bridge-stream", content_type: "progressive", expires_in: 60, bridge: true });
    const chosen = (n: number, q = quality): PlaybackTicket => ({ ticket: `hls-${n}`, url: `/api/videos/v/direct-hls/index.m3u8?q=${q}`, content_type: "hls", expires_in: 60 });
    const uri = () => String((h.players[0]!.source as { uri: string } | null)?.uri ?? "");
    return { h, pool, entry, requests, bridge, chosen, uri, setQuality: (value: string) => { quality = value; }, setFast: (value: boolean) => { fast = value; } };
  }

  test("starts on the stopgap, then switches to the chosen stream where playback has reached", async () => {
    const s = setup(true);
    try {
      await flush();
      expect(s.requests.map((r) => r.fastStart)).toEqual([{ position: 0 }]);
      s.requests[0]!.settle(s.bridge(1));
      await s.entry.ready;
      expect(s.uri()).toContain("/bridge-stream");
      expect(await s.pool.play(s.entry)).toBe(true);
      // The chosen stream is asked for at once, without the stopgap.
      expect(s.requests).toHaveLength(2);
      expect(s.requests[1]!.fastStart).toBeUndefined();
      expect(s.requests[1]!.quality).toBe("auto");
      const player = s.h.players[0]!;
      player.currentTime = 12;
      expect(s.entry.waitState().waiting).toBe("none");
      s.requests[1]!.settle(s.chosen(2));
      await flush(); await flush();
      expect(s.uri()).toContain("/direct-hls/");
      expect(player.currentTime).toBe(12);
      expect(player.playing).toBe(true);
      expect(s.h.released).toEqual(["v"]);
      expect(s.h.failures).toEqual([]);
    } finally { s.pool.dispose(); await flush(); }
  });

  test("near the end of the stopgap, pauses as switching until the chosen stream arrives", async () => {
    const s = setup(true);
    try {
      await flush();
      s.requests[0]!.settle(s.bridge(1));
      await s.entry.ready;
      await s.pool.play(s.entry);
      const player = s.h.players[0]!;
      player.currentTime = 50;
      player.emit("timeUpdate", { currentTime: 50 });
      await flush();
      expect(player.playing).toBe(false);
      expect(s.entry.waitState().waiting).toBe("switching");
      s.requests[1]!.settle(s.chosen(2));
      await flush(); await flush();
      expect(s.uri()).toContain("/direct-hls/");
      expect(player.currentTime).toBe(50);
      expect(player.playing).toBe(true);
      expect(s.entry.waitState().waiting).toBe("none");
    } finally { s.pool.dispose(); await flush(); }
  });

  test("a viewer's pause while switching holds the new stream paused", async () => {
    const s = setup(true);
    try {
      await flush();
      s.requests[0]!.settle(s.bridge(1));
      await s.entry.ready;
      await s.pool.play(s.entry);
      s.h.players[0]!.emit("statusChange", { status: "error", error: { message: "403" } });
      await flush();
      expect(s.entry.waitState().waiting).toBe("switching");
      s.entry.hold();
      s.requests[1]!.settle(s.chosen(2));
      await flush(); await flush();
      expect(s.uri()).toContain("/direct-hls/");
      expect(s.h.players[0]!.playing).toBe(false);
      expect(s.h.failures).toEqual([]);
    } finally { s.pool.dispose(); await flush(); }
  });

  test("starting past the stopgap's reach asks for the chosen stream only", async () => {
    const s = setup(true, 120);
    try {
      await flush();
      expect(s.requests).toHaveLength(1);
      expect(s.requests[0]!.fastStart).toBeUndefined();
    } finally { s.pool.dispose(); await flush(); }
  });

  test("off, never asks for the stopgap", async () => {
    const s = setup(false);
    try {
      await flush();
      expect(s.requests[0]!.fastStart).toBeUndefined();
    } finally { s.pool.dispose(); await flush(); }
  });

  test("on, a quality change keeps the current stream playing until the new one is ready", async () => {
    const s = setup(true, 120);
    try {
      await flush();
      s.requests[0]!.settle(s.chosen(1));
      await s.entry.ready;
      await s.pool.play(s.entry);
      const player = s.h.players[0]!;
      s.setQuality("480");
      s.entry.reload();
      await flush();
      expect(player.playing).toBe(true);
      expect(s.entry.waitState().waiting).toBe("none");
      expect(s.uri()).toContain("q=auto");
      player.currentTime = 140;
      s.requests[1]!.settle(s.chosen(2, "480"));
      await flush(); await flush();
      expect(s.uri()).toContain("q=480");
      expect(player.currentTime).toBe(140);
      expect(player.playing).toBe(true);
    } finally { s.pool.dispose(); await flush(); }
  });

  test("off, a quality change pauses as switching, then plays the new stream", async () => {
    const s = setup(false, 120);
    try {
      await flush();
      s.requests[0]!.settle(s.chosen(1));
      await s.entry.ready;
      await s.pool.play(s.entry);
      const player = s.h.players[0]!;
      s.setQuality("480");
      s.entry.reload();
      await flush();
      expect(player.playing).toBe(false);
      expect(s.entry.waitState().waiting).toBe("switching");
      s.requests[1]!.settle(s.chosen(2, "480"));
      await flush(); await flush();
      expect(s.uri()).toContain("q=480");
      expect(player.playing).toBe(true);
      expect(s.entry.waitState().waiting).toBe("none");
    } finally { s.pool.dispose(); await flush(); }
  });

  test("a quality change that fails carries on with the stream already playing", async () => {
    const s = setup(false, 120);
    try {
      await flush();
      s.requests[0]!.settle(s.chosen(1));
      await s.entry.ready;
      await s.pool.play(s.entry);
      s.setQuality("480");
      s.entry.reload();
      await flush();
      s.requests[1]!.settle(new Error("unavailable"));
      await flush(); await flush();
      expect(s.uri()).toContain("q=auto");
      expect(s.h.players[0]!.playing).toBe(true);
      expect(s.entry.waitState().waiting).toBe("none");
      expect(s.h.failures).toEqual([]);
    } finally { s.pool.dispose(); await flush(); }
  });
});

describe("forward buffer", () => {
  test("only the playing video gets the long buffer, and it moves with the selection", async () => {
    const h = harness();
    let seconds = 120;
    const pool = new PlaybackBuffer(h.api, () => {
      const player = new FakePlayer(); h.players.push(player); return player as unknown as VideoPlayer;
    }, async (player, value) => { player.currentTime = value; }, (entry) => h.failures.push(entry.video.video_id), undefined, h.control, undefined, undefined,
    (active) => ({ preferredForwardBufferDuration: active ? seconds : 5 }));
    const buffered = () => h.players.map((player) => (player as unknown as { bufferOptions?: { preferredForwardBufferDuration?: number } }).bufferOptions?.preferredForwardBufferDuration);
    try {
      const entries = ["a", "b", "c"].map((id) => pool.prepare(video(id)));
      await Promise.all(entries.map((entry) => entry.ready));
      await pool.play(entries[1]!);
      expect(buffered()).toEqual([5, 120, 5]);
      await pool.play(entries[2]!);
      expect(buffered()).toEqual([5, 5, 120]);
      seconds = 30;
      pool.refreshBuffers();
      expect(buffered()).toEqual([5, 5, 30]);
    } finally { pool.dispose(); await flush(); }
  });
});

describe("playback ticket renewal", () => {
  // Captures the buffer's timers so the test fires them on demand.
  const realTimers = { setInterval: globalThis.setInterval, setTimeout: globalThis.setTimeout };
  const intervals: Array<() => void> = [];
  const timeouts: Array<{ fn: () => void; ms: number }> = [];
  const capture = () => {
    intervals.length = 0;
    timeouts.length = 0;
    globalThis.setInterval = ((fn: () => void) => { intervals.push(fn); return 0; }) as unknown as typeof setInterval;
    globalThis.setTimeout = ((fn: () => void, ms: number) => { timeouts.push({ fn, ms }); return 0; }) as unknown as typeof setTimeout;
  };
  const restore = () => Object.assign(globalThis, realTimers);

  test("a playing video that runs out of buffer offline reloads the same stream where it stopped once the network returns", async () => {
    const h = harness();
    const prefers: Array<string | undefined> = [];
    let online = true;
    h.api.playbackTicket = async (id: string, _signal?: AbortSignal, prefer?: "progressive") => {
      prefers.push(prefer);
      if (!online) throw new TypeError("Network request failed");
      return { ticket: `${id}-${prefers.length}`, url: `/api/videos/${id}/direct-hls/index.m3u8`, content_type: "hls", expires_in: 60 };
    };
    capture();
    try {
      const entry = h.pool.prepare({ ...video("tunnel"), is_short: 0 }, 0);
      await entry.ready;
      expect(await h.pool.play(entry)).toBe(true);
      const player = h.players[0]!;
      player.currentTime = 45;
      online = false;
      // ExoPlayer stalls, then gives up on the unanswered segment requests.
      player.status = "loading";
      player.emit("statusChange", { status: "loading" });
      player.playing = false;
      player.emit("playingChange", { isPlaying: false });
      player.emit("timeUpdate", { currentTime: 45 });
      // A failed player may forget its position; the reload still starts where it stopped.
      player.currentTime = 0;
      player.emit("statusChange", { status: "error", error: new Error("A playback exception has occurred: Source error Unable to connect") });
      await flush();
      expect(h.failures).toEqual([]);
      // Still offline: it keeps trying, a little less often each time.
      timeouts.at(-1)!.fn();
      await flush();
      expect(timeouts.at(-1)!.ms).toBe(2000);
      expect(h.failures).toEqual([]);
      online = true;
      timeouts.at(-1)!.fn();
      await flush(); await flush();
      // The same full-quality stream, not the progressive fallback.
      expect(prefers).toEqual([undefined, undefined, undefined, undefined]);
      expect(String((player.source as { uri: string }).uri)).toContain("/direct-hls/");
      expect(player.currentTime).toBe(45);
      expect(player.playing).toBe(true);
      expect(h.failures).toEqual([]);
      expect(h.released).toEqual(["tunnel"]);
    } finally { restore(); h.pool.dispose(); await flush(); }
  });

  test("pausing while it reconnects keeps loading but never resumes playback; play resumes and tries at once", async () => {
    const h = harness();
    let online = true;
    const answer = h.api.playbackTicket;
    h.api.playbackTicket = async (id: string, signal?: AbortSignal) => {
      if (!online) throw new TypeError("Network request failed");
      return answer(id, signal);
    };
    capture();
    try {
      const entry = h.pool.prepare(video("hold"));
      await entry.ready;
      expect(await h.pool.play(entry)).toBe(true);
      const player = h.players[0]!;
      player.currentTime = 20;
      online = false;
      player.playing = false;
      player.emit("statusChange", { status: "error", error: new Error("Source error Unable to connect") });
      await flush();
      expect(entry.waitState()).toEqual({ waiting: "reconnecting", held: false });
      entry.hold();
      expect(entry.waitState()).toEqual({ waiting: "reconnecting", held: true });
      // The connection returns while paused: the stream loads, and stays paused.
      online = true;
      timeouts.at(-1)!.fn();
      await flush(); await flush();
      expect(String((player.source as { uri: string }).uri)).toContain("/media/hold");
      expect(player.currentTime).toBe(20);
      expect(player.playing).toBe(false);
      expect(entry.waitState()).toEqual({ waiting: "none", held: true });
      entry.resume();
      await flush();
      expect(player.playing).toBe(true);
      expect(entry.waitState().held).toBe(false);
      // Lost again, and play pressed between attempts: it tries now, not at the next timer.
      online = false;
      player.playing = false;
      player.emit("statusChange", { status: "error", error: new Error("Source error Unable to connect") });
      await flush();
      const issued = h.issued.length;
      online = true;
      entry.resume();
      await flush(); await flush();
      expect(h.issued.length).toBe(issued + 1);
      expect(player.playing).toBe(true);
      expect(entry.waitState()).toEqual({ waiting: "none", held: false });
      expect(h.failures).toEqual([]);
    } finally { restore(); h.pool.dispose(); await flush(); }
  });

  test("a video the viewer paused reloads after a dropped connection without starting by itself", async () => {
    const h = harness();
    capture();
    try {
      const entry = h.pool.prepare(video("paused"));
      await entry.ready;
      expect(await h.pool.play(entry)).toBe(true);
      const player = h.players[0]!;
      player.currentTime = 30;
      player.pause();
      player.emit("statusChange", { status: "error", error: new Error("Source error Unable to connect") });
      await flush(); await flush();
      expect(h.issued).toEqual(["paused", "paused"]);
      expect(player.currentTime).toBe(30);
      expect(player.playing).toBe(false);
      expect(h.failures).toEqual([]);
    } finally { restore(); h.pool.dispose(); await flush(); }
  });

  test("a dropped connection keeps playing and retries; a refused renewal asks for a new ticket, and a refused ticket ends playback", async () => {
    const h = harness();
    const renewals: string[] = [];
    let answer: () => Promise<{ expires_in: number }> = () => Promise.reject(new TypeError("Network request failed"));
    h.api.renewPlaybackTicket = async (_id?: string, value?: string) => { renewals.push(String(value)); return answer(); };
    capture();
    try {
      const entry = h.pool.prepare(video("wifi"));
      await entry.ready;
      expect(intervals.length).toBe(1);
      intervals[0]!();
      await flush();
      expect(h.failures).toEqual([]);
      const retry = timeouts.at(-1)!;
      expect(retry.ms).toBe(10_000);
      retry.fn();
      await flush();
      expect(renewals).toEqual(["wifi", "wifi"]);
      expect(h.failures).toEqual([]);
      answer = () => Promise.reject(Object.assign(new Error("expired media ticket"), { status: 401 }));
      timeouts.at(-1)!.fn();
      await flush(); await flush();
      expect(h.issued).toEqual(["wifi", "wifi"]);
      expect(h.failures).toEqual([]);
      // The new ticket's renewal is refused too, and so is the next ticket: the session is over.
      h.api.playbackTicket = async () => { throw Object.assign(new Error("signed out"), { status: 401 }); };
      intervals.at(-1)!();
      await flush(); await flush();
      expect(h.failures).toEqual(["wifi"]);
    } finally { restore(); h.pool.dispose(); await flush(); }
  });
});

describe("expired playback tickets", () => {
  // Captures the renewal timer so a test can fire it.
  function captureIntervals() {
    const original = globalThis.setInterval;
    const callbacks: Array<() => void> = [];
    globalThis.setInterval = ((fn: () => void) => { callbacks.push(fn); return 0; }) as unknown as typeof setInterval;
    return { callbacks, restore: () => { globalThis.setInterval = original; } };
  }

  test("a renewal the server refuses as expired reloads a fresh ticket at the same position and keeps playing", async () => {
    const timers = captureIntervals();
    const h = harness();
    let renewals = 0;
    h.api.renewPlaybackTicket = async () => { renewals++; throw Object.assign(new Error("expired media ticket"), { status: 401 }); };
    try {
      const entry = h.pool.prepare({ ...video("long"), is_short: 0 }, 0);
      await entry.ready;
      expect(await h.pool.play(entry)).toBe(true);
      const player = h.players[0]!;
      player.currentTime = 45;
      timers.callbacks.at(-1)!();
      await flush(); await flush();
      expect(renewals).toBe(1);
      expect(h.issued).toEqual(["long", "long"]);
      expect(player.currentTime).toBe(45);
      expect(player.playing).toBe(true);
      expect(h.failures).toEqual([]);
    } finally { timers.restore(); h.pool.dispose(); await flush(); }
  });

  test("a paused player stays paused when its ticket is replaced", async () => {
    const timers = captureIntervals();
    const h = harness();
    h.api.renewPlaybackTicket = async () => { throw Object.assign(new Error("expired media ticket"), { status: 401 }); };
    try {
      const entry = h.pool.prepare({ ...video("paused"), is_short: 0 }, 0);
      await entry.ready;
      await h.pool.play(entry);
      const player = h.players[0]!;
      player.currentTime = 30;
      player.pause();
      timers.callbacks.at(-1)!();
      await flush(); await flush();
      expect(h.issued).toEqual(["paused", "paused"]);
      expect(player.currentTime).toBe(30);
      expect(player.playing).toBe(false);
      expect(h.failures).toEqual([]);
    } finally { timers.restore(); h.pool.dispose(); await flush(); }
  });

  test("a renewal lost to the network is retried later; a refused video still fails", async () => {
    const timers = captureIntervals();
    const h = harness();
    let refuse = false;
    h.api.renewPlaybackTicket = async () => { throw refuse ? Object.assign(new Error("restricted"), { status: 403 }) : new Error("Network request failed"); };
    try {
      const entry = h.pool.prepare({ ...video("net"), is_short: 0 }, 0);
      await entry.ready;
      await h.pool.play(entry);
      timers.callbacks.at(-1)!();
      await flush();
      expect(h.failures).toEqual([]);
      expect(h.issued).toEqual(["net"]);
      refuse = true;
      timers.callbacks.at(-1)!();
      await flush();
      expect(h.failures).toEqual(["net"]);
    } finally { timers.restore(); h.pool.dispose(); await flush(); }
  });

  // A buffer with a controllable clock, as after a long stay in the background.
  function clockedHarness() {
    const clock = { time: 0 };
    const players: FakePlayer[] = [];
    const failures: string[] = [];
    const issued: string[] = [];
    const renewals: string[] = [];
    const api = {
      playbackTicket: async (id: string) => {
        issued.push(id);
        return { ticket: `${id}-${issued.length}`, url: `/api/videos/${id}/direct-hls/index.m3u8`, content_type: "hls" as const, expires_in: 900 };
      },
      playbackSource: (value: PlaybackTicket) => ({ uri: "http://test.local" + value.url, contentType: value.content_type }),
      renewPlaybackTicket: async (_id: string, ticket: string) => { renewals.push(ticket); return { expires_in: 900 }; },
      releasePlaybackTicket: async () => ({ ok: true as const }),
    };
    const control = { play: async (player: VideoPlayer) => { player.play(); }, pause: async (player: VideoPlayer) => { player.pause(); } };
    const pool = new PlaybackBuffer(api, () => { const player = new FakePlayer(); players.push(player); return player as unknown as VideoPlayer; },
      async (player, seconds) => { player.currentTime = seconds; }, (entry) => failures.push(entry.video.video_id), undefined, control, undefined, undefined, undefined, () => clock.time);
    return { clock, players, failures, issued, renewals, pool, api };
  }

  test("returning after the ticket lapsed renews it before Play, keeping the loaded stream and its buffer", async () => {
    const h = clockedHarness();
    try {
      const entry = h.pool.prepare({ ...video("away"), is_short: 0 }, 0);
      await entry.ready;
      await h.pool.play(entry);
      const player = h.players[0]!;
      player.currentTime = 45;
      player.pause();
      const source = player.source;
      // A fresh ticket is left alone.
      entry.refresh();
      await flush();
      expect(h.renewals).toEqual([]);
      h.clock.time += 17 * 60_000;
      entry.refresh();
      await flush(); await flush();
      expect(h.renewals).toEqual(["away-1"]);
      expect(h.issued).toEqual(["away"]);
      expect(player.source).toBe(source);
      expect(player.currentTime).toBe(45);
      expect(player.playing).toBe(false);
      // Renewed, the ticket is fresh again: buffering is ordinary buffering.
      player.emit("statusChange", { status: "loading" });
      await flush();
      expect(h.issued).toEqual(["away"]);
      expect(h.failures).toEqual([]);
    } finally { h.pool.dispose(); await flush(); }
  });

  test("a lapsed ticket the server will not renew is replaced, still paused where the viewer was", async () => {
    const h = clockedHarness();
    try {
      const entry = h.pool.prepare({ ...video("gone"), is_short: 0 }, 0);
      await entry.ready;
      await h.pool.play(entry);
      const player = h.players[0]!;
      player.currentTime = 45;
      player.pause();
      h.clock.time += 7 * 60 * 60_000;
      (h.api as { renewPlaybackTicket: unknown }).renewPlaybackTicket = async () => { throw Object.assign(new Error("expired media ticket"), { status: 401 }); };
      entry.refresh();
      // Refused segments while the renewal is on its way do not start a second reload.
      player.emit("statusChange", { status: "loading" });
      await flush(); await flush(); await flush();
      expect(h.issued).toEqual(["gone", "gone"]);
      expect(player.currentTime).toBe(45);
      expect(player.playing).toBe(false);
      expect(h.failures).toEqual([]);
    } finally { h.pool.dispose(); await flush(); }
  });

  test("a renewal timer that fires late renews the lapsed ticket and plays on", async () => {
    const timers = captureIntervals();
    const h = clockedHarness();
    try {
      const entry = h.pool.prepare({ ...video("late"), is_short: 0 }, 0);
      await entry.ready;
      await h.pool.play(entry);
      h.players[0]!.currentTime = 60;
      h.clock.time += 20 * 60_000;
      timers.callbacks.at(-1)!();
      await flush(); await flush();
      expect(h.renewals).toEqual(["late-1"]);
      expect(h.issued).toEqual(["late"]);
      expect(h.players[0]!.playing).toBe(true);
    } finally { timers.restore(); h.pool.dispose(); await flush(); }
  });

  test("a stale stream that starts buffering reloads at the same position and plays on", async () => {
    const h = clockedHarness();
    try {
      const entry = h.pool.prepare({ ...video("stall"), is_short: 0 }, 0);
      await entry.ready;
      await h.pool.play(entry);
      const player = h.players[0]!;
      player.currentTime = 40;
      // Buffering with a valid ticket is ordinary buffering.
      player.emit("statusChange", { status: "loading" });
      await flush();
      expect(h.issued).toEqual(["stall"]);
      player.emit("statusChange", { status: "readyToPlay" });
      h.clock.time += 16 * 60_000;
      player.emit("statusChange", { status: "loading" });
      await flush(); await flush();
      expect(h.issued).toEqual(["stall", "stall"]);
      expect(player.currentTime).toBe(40);
      expect(player.playing).toBe(true);
      expect(h.failures).toEqual([]);
    } finally { h.pool.dispose(); await flush(); }
  });

  test("a stream error after the ticket lapsed reloads it at the same position instead of failing", async () => {
    let time = 0;
    const players: FakePlayer[] = [];
    const failures: string[] = [];
    const prefers: Array<string | undefined> = [];
    const api = {
      playbackTicket: async (id: string, _signal?: AbortSignal, prefer?: "progressive") => {
        prefers.push(prefer);
        return { ticket: `${id}-${prefers.length}`, url: `/api/videos/${id}/direct-hls/index.m3u8`, content_type: "hls" as const, expires_in: 900 };
      },
      playbackSource: (value: PlaybackTicket) => ({ uri: "http://test.local" + value.url, contentType: value.content_type }),
      renewPlaybackTicket: async () => ({ expires_in: 900 }),
      releasePlaybackTicket: async () => ({ ok: true as const }),
    };
    const control = { play: async (player: VideoPlayer) => { player.play(); }, pause: async (player: VideoPlayer) => { player.pause(); } };
    const pool = new PlaybackBuffer(api, () => { const player = new FakePlayer(); players.push(player); return player as unknown as VideoPlayer; },
      async (player, seconds) => { player.currentTime = seconds; }, (entry) => failures.push(entry.video.video_id), undefined, control, undefined, undefined, undefined, () => time);
    try {
      const entry = pool.prepare({ ...video("lapsed"), is_short: 0 }, 0);
      await entry.ready;
      await pool.play(entry);
      const player = players[0]!;
      player.currentTime = 50;
      // Twenty minutes in the background with no renewal.
      time += 20 * 60_000;
      player.emit("statusChange", { status: "error", error: new Error("Response code: 401") });
      await flush(); await flush();
      // Same quality again, not the progressive fallback.
      expect(prefers).toEqual([undefined, undefined]);
      expect(player.currentTime).toBe(50);
      expect(player.playing).toBe(true);
      expect(failures).toEqual([]);
    } finally { pool.dispose(); await flush(); }
  });
});

describe("handing a player over to the next video", () => {
  test("the next video loads into the same native player, and the first one's ticket goes once it is ready", async () => {
    const h = harness();
    try {
      const first = h.pool.prepare({ ...video("first"), is_short: 0 });
      await first.ready;
      expect(await h.pool.play(first)).toBe(true);
      const player = h.players[0]!;
      player.currentTime = 59;
      h.players[0]!.autoReady = false;
      const next = h.pool.handOver(first, { ...video("next"), is_short: 0 });
      expect(next.player).toBe(first.player);
      expect(h.players.length).toBe(1);
      await flush();
      // The first video's ticket outlives the switch until the new source is ready.
      expect(h.released).toEqual([]);
      player.becomeReady();
      await next.ready;
      await flush();
      expect(h.released).toEqual(["first"]);
      expect(h.issued).toEqual(["first", "next"]);
      expect(await h.pool.play(next)).toBe(true);
      expect(player.playing).toBe(true);
      expect(player.muted).toBe(false);
      expect(player.released).toBe(0);
      // The first video no longer reacts to the shared player.
      player.emit("statusChange", { status: "error", error: new Error("Response code: 403") });
      expect(h.failures).toEqual(["next"]);
    } finally { h.pool.dispose(); await flush(); }
    // The player is released once, by the video that holds it now.
    expect(h.players[0]!.released).toBe(1);
  });

  test("a player handed on from a failed video carries the next one", async () => {
    const h = harness();
    try {
      const first = h.pool.prepare({ ...video("first"), is_short: 0 });
      h.players[0]!.duration = 0;
      await expect(first.ready).rejects.toThrow();
      h.players[0]!.duration = 60;
      const next = h.pool.handOver(first, { ...video("next"), is_short: 0 });
      await next.ready;
      expect(next.player).toBe(first.player);
      expect(h.players[0]!.released).toBe(0);
    } finally { h.pool.dispose(); await flush(); }
  });
});

describe("carrying on to the next video", () => {
  const regular = (id: string, extra: Partial<Video> = {}) => ({ ...video(id), is_short: 0, ...extra }) as Video;
  function carrying(quality: () => string = () => "") {
    const h = harness();
    const preloads: Array<{ uri: string | null; position: number }> = [];
    const asked: Array<{ id: string; prefer?: string; signal?: AbortSignal }> = [];
    const clock = { now: 1_000_000 };
    const answer = { value: async (id: string): Promise<PlaybackTicket> => ({ ...ticket(id), expires_in: 900 }) };
    const api = { ...h.api, playbackTicket: async (id: string, signal?: AbortSignal, prefer?: "progressive") => { asked.push({ id, prefer, signal }); return answer.value(id); } };
    const pool = new PlaybackBuffer(api, () => { const player = new FakePlayer(); h.players.push(player); return player as unknown as VideoPlayer; },
      async (player, seconds) => { player.currentTime = seconds; }, (entry) => h.failures.push(entry.video.video_id), undefined, h.control, () => "1.25", quality, undefined, () => clock.now, undefined,
      (_player, source, position) => { preloads.push({ uri: source?.uri as string ?? null, position }); });
    const start = async () => {
      const first = pool.prepare(regular("first"));
      await first.ready;
      await pool.play(first);
      return first;
    };
    return { ...h, pool, preloads, asked, clock, answer, start };
  }

  test("the next video's ticket and start are fetched once while the current one plays on", async () => {
    const h = carrying();
    try {
      const first = await h.start();
      for (let i = 0; i < 5; i++) { h.pool.warm(first, regular("next", { watch_position: 40, watch_duration: 600 })); await flush(); }
      expect(h.asked.map((item) => item.id)).toEqual(["first", "next"]);
      expect(h.preloads).toEqual([{ uri: "http://test.local/media/next", position: 40 }]);
      expect(h.players.length).toBe(1);
      expect(h.players[0]!.playing).toBe(true);
      expect((h.players[0]!.source as { uri: string }).uri).toBe("http://test.local/media/first");
    } finally { h.pool.dispose(); await flush(); }
  });

  test("the player goes on without a pause or a mute, using the ticket it already has", async () => {
    const h = carrying();
    try {
      const first = await h.start();
      h.pool.warm(first, regular("next"));
      await flush();
      const player = h.players[0]!;
      let pauses = 0; const pause = player.pause.bind(player); player.pause = () => { pauses++; pause(); };
      let mutes = 0; let muted = false;
      Object.defineProperty(player, "muted", { get: () => muted, set: (value: boolean) => { if (value) mutes++; muted = value; } });
      const next = h.pool.handOver(first, regular("next"), true);
      await next.ready;
      await flush();
      // Playing before the screen asks for it, at the profile's speed.
      expect(player.playing).toBe(true);
      expect(player.playbackRate).toBe(1.25);
      expect(await h.pool.play(next)).toBe(true);
      expect(pauses).toBe(0);
      expect(mutes).toBe(0);
      expect(h.asked.map((item) => item.id)).toEqual(["first", "next"]);
      expect(h.released).toEqual(["first"]);
    } finally { h.pool.dispose(); await flush(); }
    expect(h.released).toEqual(["first", "next"]);
  });

  test("a pause while the next video starts is kept", async () => {
    const h = carrying();
    try {
      const first = await h.start();
      h.players[0]!.autoReady = false;
      const next = h.pool.handOver(first, regular("next"), true);
      await flush();
      next.hold();
      h.players[0]!.becomeReady();
      await next.ready;
      await h.pool.play(next);
      expect(h.players[0]!.playing).toBe(false);
    } finally { h.pool.dispose(); await flush(); }
  });

  test("a different next video, or a lapsed ticket, replaces what was loaded ahead", async () => {
    const h = carrying();
    try {
      const first = await h.start();
      h.pool.warm(first, regular("a")); await flush();
      h.pool.warm(first, regular("b")); await flush();
      expect(h.released).toEqual(["a"]);
      expect(h.preloads.map((item) => item.uri)).toEqual(["http://test.local/media/a", null, "http://test.local/media/b"]);
      h.clock.now += 20 * 60_000;
      const next = h.pool.handOver(first, regular("b"), true);
      await next.ready;
      await flush();
      expect(h.asked.map((item) => item.id)).toEqual(["first", "a", "b", "b"]);
      expect(h.players[0]!.playing).toBe(true);
    } finally { h.pool.dispose(); await flush(); }
  });

  test("a request that hangs is asked again; one that fails leaves the video to load in its turn", async () => {
    const h = carrying();
    try {
      const first = await h.start();
      h.answer.value = () => new Promise<PlaybackTicket>(() => {});
      h.pool.warm(first, regular("next"));
      h.clock.now += 10_000; h.pool.warm(first, regular("next"));
      expect(h.asked.length).toBe(2);
      h.answer.value = async () => { throw new Error("offline"); };
      h.clock.now += 11_000; h.pool.warm(first, regular("next")); await flush();
      expect(h.asked.length).toBe(3);
      expect(h.asked[1]!.signal!.aborted).toBe(true);
      h.pool.warm(first, regular("next"));
      expect(h.asked.length).toBe(3);
      expect(h.failures).toEqual([]);
      h.answer.value = async (id) => ticket(id);
      const next = h.pool.handOver(first, regular("next"), true);
      await next.ready;
      await flush();
      expect(h.players[0]!.playing).toBe(true);
    } finally { h.pool.dispose(); await flush(); }
  });

  test("the \"fast\" quality warms the progressive stream, and closing releases what was never played", async () => {
    const h = carrying(() => "fast");
    try {
      const first = await h.start();
      h.pool.warm(first, regular("next")); await flush();
      expect(h.asked[1]!.prefer).toBe("progressive");
    } finally { h.pool.dispose(); await flush(); }
    expect(h.released.sort()).toEqual(["first", "next"]);
    expect(h.preloads.at(-1)!.uri).toBe(null);
  });
});
