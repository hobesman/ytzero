import { createHash } from "node:crypto";
import { database } from "./database";
import { downloadCookieAttempts, isAnonymousAddressRefusal, recordDownloadAttempt } from "./downloadStrategy";
import { fetchGoogleVideoResponse, safeGoogleVideoUrl } from "./audioUpstreamUrl";
import { log } from "./logger";
import { parseMediaSidx, type MediaSidxIndex } from "./mediaSidx";
import { ytdlpAttemptArgs } from "./downloadConfig";
import { parseYtdlpHttpHeaders, rangedYtdlpHeaders, type YtdlpHttpHeaders } from "./ytdlpHttpHeaders";
import { MediaRequestQueue } from "./mediaRequestQueue";
import { freshUrlDeadline, FRESH_URL_POLL_MS, parseAvailableAt, retryWhileFresh } from "./freshStreamUrl";
import {
  createVideoVodPresentation,
  DIRECT_VIDEO_HLS_MAX_RANGE_BYTES,
  multiVariantPlaylist,
  type VideoVodPresentation,
} from "./videoVodPlaylist";
import type { DlSettings } from "./downloader";

interface DownloadVideoDirectStreamingDependencies {
  YTDLP: string;
  dlSettings: (userId?: number) => Promise<Pick<DlSettings, "quality">>;
  downloadCookiesConfigured: (userId: number) => boolean;
  downloadCookiesFile: (userId: number) => string;
  /** Only the explicit play-while-downloading mode supplies this callback. */
  prioritizeDownload?: (userId: number, videoId: string) => Promise<boolean>;
  resourcePath?: "hls" | "direct-hls";
  ytdlpStatus: () => Promise<string | null>;
  fetchImpl?: typeof fetch;
  spawn?: typeof Bun.spawn;
  videoAvailable?: (videoId: string) => Promise<boolean>;
  now?: () => number;
  resolveTimeoutMs?: number;
  rangeTimeoutMs?: number;
  /** Time between retries of a refused just-issued address; tests shorten it. */
  freshUrlPollMs?: number;
}

interface YtdlpFormat {
  format_id?: unknown;
  url?: unknown;
  ext?: unknown;
  protocol?: unknown;
  vcodec?: unknown;
  acodec?: unknown;
  width?: unknown;
  height?: unknown;
  fps?: unknown;
  tbr?: unknown;
  vbr?: unknown;
  abr?: unknown;
  filesize?: unknown;
  filesize_approx?: unknown;
  audio_channels?: unknown;
  http_headers?: unknown;
  available_at?: unknown;
}

interface YtdlpSelection {
  duration?: unknown;
  formats?: unknown;
  requested_formats?: unknown;
  requested_downloads?: unknown;
  http_headers?: unknown;
}

export interface DirectVideoMediaSource {
  formatId: string;
  url: string;
  expiresAt: number;
  codec: string;
  width: number | null;
  height: number | null;
  fps: number | null;
  bitrate: number | null;
  channels: number | null;
  httpHeaders: YtdlpHttpHeaders;
  /** When yt-dlp returned the address. */
  issuedAt: number;
  /** When YouTube starts serving it, as yt-dlp reports; null when it says nothing. */
  availableAt: number | null;
}

interface DirectVideoSources {
  video: DirectVideoMediaSource;
  audio: DirectVideoMediaSource;
  durationSeconds: number;
  expiresAt: number;
  /** Resolved with the profile's YouTube cookies. */
  usedCookies?: boolean;
  /** Every usable video-only stream yt-dlp listed, worst first, as its own ranking orders them. */
  alternates?: DirectVideoMediaSource[];
  /** The AV1 DASH MP4 streams yt-dlp listed, worst first. Only 1440p/2160p requests use them. */
  av1Alternates?: DirectVideoMediaSource[];
}

type SourceResolutionResult =
  | { kind: "sources"; sources: DirectVideoSources }
  | { kind: "unsupported"; cacheable?: boolean }
  | { kind: "failed"; anonymousRefused?: boolean };

interface IndexedSource {
  fingerprint: string;
  index: MediaSidxIndex;
  source: DirectVideoMediaSource;
}

interface DirectVideoSession {
  userId: number;
  videoId: string;
  quality: string;
  sources: DirectVideoSources;
  video: IndexedSource;
  audio: IndexedSource;
  presentation: VideoVodPresentation;
  generation: string;
  refresh: SharedOperation<DirectVideoSession | null> | null;
  lastAccess: number;
}

interface SharedOperation<T> {
  controller: AbortController;
  promise: Promise<T>;
  settled: boolean;
  waiters: number;
}

type CachedResolution = { expiresAt: number; sources: DirectVideoSources };

export type DirectVideoPlaylistResult =
  | { kind: "playlist"; playlist: string }
  | { kind: "unsupported" }
  | { kind: "stale" }
  | { kind: "failed" };

export type DirectVideoResourceResult =
  | { kind: "response"; response: Response }
  | { kind: "not_found" }
  | { kind: "stale" }
  | { kind: "failed" };

type SessionBuildResult =
  | { kind: "ready"; session: DirectVideoSession }
  | { kind: "unsupported"; expiresAt: number }
  | { kind: "failed" };

const INITIAL_INDEX_BYTES = 64 * 1024;
const MAX_INDEX_BYTES = 2 * 1024 * 1024;
const DEFAULT_RESOLVE_TIMEOUT_MS = 30_000;
const DEFAULT_RANGE_TIMEOUT_MS = 45_000;
const SOURCE_EXPIRY_MARGIN_MS = 5 * 60_000;
const DIRECT_SESSION_IDLE_MS = 30 * 60_000;
const MAX_DIRECT_SESSIONS = 128;
const TRANSIENT_UNSUPPORTED_CACHE_MS = 10 * 60_000;
const MAX_BUFFERED_RANGE_REQUESTS_PER_PROFILE = 4;
// yt-dlp's FAQ documents YouTube throttling individual requests over 10 MB.
const MAX_UPSTREAM_RANGE_BYTES = 8 * 1024 * 1024;

/** Heights a client may ask for. Each is a cap, like the profile's own quality setting. */
export const DIRECT_STREAM_HEIGHTS = [2160, 1440, 1080, 720, 480, 360, 240, 144] as const;
/**
 * Heights above H.264's 1080p ceiling. A request for one of these prefers
 * YouTube's AV1 DASH MP4 (the only codec it serves that tall as byte-range
 * MP4) and falls back to H.264 when a video has none. Every other request,
 * including the native apps', stays H.264.
 */
const AV1_STREAM_HEIGHTS = [2160, 1440] as const;
const H264_MAX_HEIGHT = 1080;

/** Whether a requested quality may use AV1. */
export function directStreamAllowsAv1(quality: string): boolean {
  return (AV1_STREAM_HEIGHTS as readonly number[]).includes(Number(quality));
}

function isAv1(codec: unknown): boolean {
  return typeof codec === "string" && codec.startsWith("av01");
}

function isH264(codec: unknown): boolean {
  return typeof codec === "string" && codec.startsWith("avc1");
}

/** The lower renditions an "auto" stream offers beneath the profile's own quality. */
const AUTO_STREAM_HEIGHTS = [1080, 720, 480, 360] as const;

/**
 * A requested stream quality: "" streams the profile's own quality, "auto"
 * offers several renditions for the player to switch between, and a height
 * ("720") caps the stream there. Anything else is the profile's own quality.
 */
export function parseDirectStreamQuality(value: unknown): string {
  if (value === "auto") return "auto";
  if (typeof value !== "string" || !/^\d{3,4}$/.test(value)) return "";
  const height = Number(value);
  return (DIRECT_STREAM_HEIGHTS as readonly number[]).includes(height) ? String(height) : "";
}

function keyFor(userId: number, videoId: string, quality = ""): string {
  return quality ? `${userId}:${videoId}:${quality}` : `${userId}:${videoId}`;
}

function keyMatches(key: string, videoId: string, userId?: number): boolean {
  const [user, video] = key.split(":");
  return video === videoId && (userId == null || user === String(userId));
}

function numberOrNull(value: unknown): number | null {
  if (value == null || value === "") return null;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function signedUrlExpiry(url: string, now: number): number {
  try {
    const seconds = Number(new URL(url).searchParams.get("expire"));
    if (Number.isFinite(seconds) && seconds > 0) return Math.max(now, seconds * 1000 - SOURCE_EXPIRY_MARGIN_MS);
  } catch {}
  return now + 3 * 60 * 60_000;
}

function selectedSource(
  format: YtdlpFormat,
  kind: "audio" | "video",
  now: number,
  fallbackHeaders: unknown,
  allowAv1 = false,
): DirectVideoMediaSource | null {
  const formatId = typeof format.format_id === "string" ? format.format_id : "";
  const url = typeof format.url === "string" ? safeGoogleVideoUrl(format.url) : null;
  const extension = typeof format.ext === "string" ? format.ext : "";
  const protocol = typeof format.protocol === "string" ? format.protocol : "";
  const videoCodec = typeof format.vcodec === "string" ? format.vcodec : "";
  const audioCodec = typeof format.acodec === "string" ? format.acodec : "";
  const httpHeaders = parseYtdlpHttpHeaders(JSON.stringify(format.http_headers ?? fallbackHeaders ?? null));
  if (!formatId || !url || !httpHeaders || !/^https?$/.test(protocol)) return null;
  if (kind === "video") {
    if (extension !== "mp4" || !(isH264(videoCodec) || (allowAv1 && isAv1(videoCodec))) || (audioCodec && audioCodec !== "none")) return null;
  } else if ((extension !== "m4a" && extension !== "mp4")
    || !audioCodec.startsWith("mp4a") || (videoCodec && videoCodec !== "none")) return null;
  const bitrate = numberOrNull(kind === "video" ? (format.vbr ?? format.tbr) : (format.abr ?? format.tbr));
  const result = {
    formatId,
    url,
    expiresAt: signedUrlExpiry(url, now),
    codec: kind === "video" ? videoCodec : audioCodec,
    width: numberOrNull(format.width),
    height: numberOrNull(format.height),
    fps: numberOrNull(format.fps),
    bitrate: bitrate == null ? null : bitrate * 1000,
    channels: numberOrNull(format.audio_channels),
    httpHeaders,
    issuedAt: now,
    availableAt: parseAvailableAt(format.available_at),
  };
  if (kind === "video" && (result.width == null || result.width <= 0 || result.height == null || result.height <= 0
    || result.fps == null || result.fps <= 0 || result.bitrate == null || result.bitrate <= 0)) return null;
  if (kind === "audio" && (result.bitrate == null || result.bitrate <= 0)) return null;
  return result;
}

function parseSelection(stdout: string, now: number, allowAv1 = false): DirectVideoSources | null {
  const line = stdout.trim();
  if (!line) return null;
  let selection: YtdlpSelection;
  try {
    selection = JSON.parse(line) as YtdlpSelection;
  } catch {
    return null;
  }
  const requestedFormats = Array.isArray(selection.requested_formats)
    ? selection.requested_formats as YtdlpFormat[]
    : [];
  const requestedDownloads = Array.isArray(selection.requested_downloads)
    ? selection.requested_downloads as Array<YtdlpFormat & { requested_formats?: unknown }>
    : [];
  const nestedFormats = requestedDownloads.flatMap((download) => (
    Array.isArray(download.requested_formats) ? download.requested_formats as YtdlpFormat[] : [download]
  ));
  const formats = requestedFormats.length ? requestedFormats : nestedFormats;
  const videoFormat = formats.find((format) => typeof format.vcodec === "string" && format.vcodec !== "none");
  const audioFormat = formats.find((format) => typeof format.acodec === "string" && format.acodec !== "none"
    && (typeof format.vcodec !== "string" || format.vcodec === "none"));
  if (!videoFormat || !audioFormat) return null;
  const video = selectedSource(videoFormat, "video", now, selection.http_headers, allowAv1);
  const audio = selectedSource(audioFormat, "audio", now, selection.http_headers);
  const durationSeconds = numberOrNull(selection.duration);
  if (!video || !audio || durationSeconds == null || durationSeconds <= 0) return null;
  const listed = Array.isArray(selection.formats) ? selection.formats as YtdlpFormat[] : [];
  const alternates = listed
    .filter((format) => isH264(format.vcodec))
    .flatMap((format) => selectedSource(format, "video", now, selection.http_headers) ?? []);
  // Listed whatever was selected, so an H.264 lookup can later serve 1440p/2160p too.
  const av1Alternates = listed
    .filter((format) => isAv1(format.vcodec))
    .flatMap((format) => selectedSource(format, "video", now, selection.http_headers, true) ?? []);
  return {
    video, audio, durationSeconds, expiresAt: Math.min(video.expiresAt, audio.expiresAt), alternates, av1Alternates,
  };
}

function redactDiagnostic(value: string): string {
  return value.replace(/https?:\/\/\S+/gi, "<redacted-url>").slice(0, 400);
}

function requestSignal(parent: AbortSignal | undefined, timeoutMs: number, timeoutMessage: string) {
  const controller = new AbortController();
  const abort = () => controller.abort(parent?.reason);
  if (parent?.aborted) abort();
  else parent?.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(() => controller.abort(new Error(timeoutMessage)), timeoutMs);
  timer.unref?.();
  return {
    signal: controller.signal,
    dispose: () => {
      clearTimeout(timer);
      parent?.removeEventListener("abort", abort);
    },
  };
}

function waitFor<T>(operation: SharedOperation<T>, signal: AbortSignal | undefined, abortedValue: T, onEmpty: () => void): Promise<T> {
  if (signal?.aborted) return Promise.resolve(abortedValue);
  operation.waiters += 1;
  return new Promise((resolve) => {
    let finished = false;
    const finish = (value: T) => {
      if (finished) return;
      finished = true;
      signal?.removeEventListener("abort", onAbort);
      operation.waiters = Math.max(0, operation.waiters - 1);
      if (operation.waiters === 0 && !operation.settled) onEmpty();
      resolve(signal?.aborted ? abortedValue : value);
    };
    const onAbort = () => finish(abortedValue);
    signal?.addEventListener("abort", onAbort, { once: true });
    operation.promise.then(finish, () => finish(abortedValue));
  });
}

export function createDownloadVideoDirectStreaming(dependencies: DownloadVideoDirectStreamingDependencies) {
  const {
    YTDLP,
    dlSettings,
    downloadCookiesConfigured,
    downloadCookiesFile,
    prioritizeDownload,
    resourcePath = "hls",
    ytdlpStatus,
    fetchImpl = fetch,
    spawn = Bun.spawn,
    videoAvailable = async (videoId) => Boolean(await database.prepare(
      "SELECT 1 FROM videos WHERE video_id = ? AND is_private = 0 AND is_unavailable = 0",
    ).get(videoId)),
    now = Date.now,
    resolveTimeoutMs = DEFAULT_RESOLVE_TIMEOUT_MS,
    rangeTimeoutMs = DEFAULT_RANGE_TIMEOUT_MS,
    freshUrlPollMs = FRESH_URL_POLL_MS,
  } = dependencies;
  const sourceCache = new Map<string, CachedResolution>();
  const sourceResolutions = new Map<string, SharedOperation<SourceResolutionResult>>();
  const sessions = new Map<string, DirectVideoSession>();
  const sessionBuilds = new Map<string, SharedOperation<SessionBuildResult>>();
  const unsupported = new Map<string, number>();
  const rangeRequests = new MediaRequestQueue(MAX_BUFFERED_RANGE_REQUESTS_PER_PROFILE, 32);

  /** The tallest video a stream may use: the profile's quality setting, capped by the requested height. */
  async function heightCap(userId: number, quality: string): Promise<number | null> {
    const setting = await dlSettings(userId);
    const profileHeight = setting.quality === "best" ? null : Number(setting.quality);
    const requestedHeight = /^\d+$/.test(quality) ? Number(quality) : null;
    const parsedHeight = profileHeight != null && Number.isFinite(profileHeight) && profileHeight > 0
      ? Math.min(profileHeight, requestedHeight ?? profileHeight)
      : requestedHeight;
    return Number.isFinite(parsedHeight) && Number(parsedHeight) > 0 ? Math.floor(Number(parsedHeight)) : null;
  }

  async function formatSelector(userId: number, quality: string): Promise<string> {
    const height = await heightCap(userId, quality);
    const cap = height == null ? "" : `[height<=${height}]`;
    const h264 = `bestvideo[ext=mp4][vcodec^=avc1][protocol^=http]${cap}`;
    const audio = "bestaudio[ext=m4a][acodec^=mp4a][protocol^=http]";
    // AV1 only where it adds height H.264 lacks; a profile capped at 1080p stays H.264.
    if (!directStreamAllowsAv1(quality) || (height != null && height <= H264_MAX_HEIGHT)) return `${h264}+${audio}`;
    return `(bestvideo[ext=mp4][vcodec^=av01][protocol^=http][height>${H264_MAX_HEIGHT}]${cap}/${h264})+${audio}`;
  }

  /**
   * One yt-dlp listing names every height of a video, and all its addresses go
   * live together. Another quality of a video already looked up for this
   * profile therefore reuses that listing: no new lookup, and no new wait for
   * YouTube, so changing quality mid-video is quick.
   */
  async function sharedListing(userId: number, videoId: string, quality: string): Promise<DirectVideoSources | null> {
    const current = now();
    let listing: DirectVideoSources | null = null;
    for (const [key, cached] of sourceCache) {
      if (!keyMatches(key, videoId, userId) || cached.expiresAt <= current || !cached.sources.alternates?.length) continue;
      if (!listing || cached.sources.video.issuedAt > listing.video.issuedAt) listing = cached.sources;
    }
    if (!listing) return null;
    const cap = await heightCap(userId, quality);
    // What `bestvideo[height<=N]` picks: yt-dlp lists formats worst first.
    const fits = (alternate: DirectVideoMediaSource) => cap == null || (alternate.height ?? 0) <= cap;
    let pick: DirectVideoMediaSource | undefined;
    if (directStreamAllowsAv1(quality) && (cap == null || cap > H264_MAX_HEIGHT)) {
      for (const alternate of listing.av1Alternates ?? []) {
        if (fits(alternate) && (alternate.height ?? 0) > H264_MAX_HEIGHT) pick = alternate;
      }
    }
    if (!pick) for (const alternate of listing.alternates ?? []) if (fits(alternate)) pick = alternate;
    if (!pick) return null;
    return { ...listing, video: pick, expiresAt: Math.min(listing.audio.expiresAt, pick.expiresAt) };
  }

  async function resolveAttempt(
    userId: number,
    videoId: string,
    useCookies: boolean,
    quality: string,
    signal: AbortSignal,
  ): Promise<SourceResolutionResult> {
    if (signal.aborted) return { kind: "failed" };
    const selector = await formatSelector(userId, quality);
    const args = [
      `https://www.youtube.com/watch?v=${videoId}`,
      "--ignore-config", "--no-playlist",
      "-f", selector,
      "--skip-download", "--dump-single-json",
    ];
    if (signal.aborted) return { kind: "failed" };
    let process: ReturnType<typeof Bun.spawn>;
    try {
      process = spawn([YTDLP, ...ytdlpAttemptArgs(args, useCookies, useCookies ? downloadCookiesFile(userId) : null)], { stdout: "pipe", stderr: "pipe" });
    } catch {
      return { kind: "failed" };
    }
    const stop = () => { try { process.kill(); } catch {} };
    signal.addEventListener("abort", stop, { once: true });
    try {
      const [stdout, stderr, exitCode] = await Promise.all([
        new Response(process.stdout as ReadableStream<Uint8Array>).text(),
        new Response(process.stderr as ReadableStream<Uint8Array>).text(),
        process.exited,
      ]);
      if (signal.aborted) return { kind: "failed" };
      if (exitCode !== 0) {
        log.warn("downloads.direct_stream_source_attempt_failed", {
          userId, videoId, usedCookies: useCookies, exitCode, selector,
          stderr: stderr.split(/\r?\n/).filter(Boolean).slice(-6).map(redactDiagnostic),
        });
        return /requested format (?:is )?not available/i.test(stderr)
          ? { kind: "unsupported", cacheable: false }
          : { kind: "failed", anonymousRefused: !useCookies && isAnonymousAddressRefusal(stderr) };
      }
      if (!stdout.trim()) return { kind: "failed" };
      try {
        JSON.parse(stdout);
      } catch {
        return { kind: "failed" };
      }
      const sources = parseSelection(stdout, now(), directStreamAllowsAv1(quality));
      return sources ? { kind: "sources", sources: { ...sources, usedCookies: useCookies } } : { kind: "unsupported" };
    } catch {
      return { kind: "failed" };
    } finally {
      signal.removeEventListener("abort", stop);
    }
  }

  async function resolveFresh(userId: number, videoId: string, signal: AbortSignal, cookiesOnly: boolean, quality: string): Promise<SourceResolutionResult> {
    if (!(await ytdlpStatus()) || signal.aborted) return { kind: "failed" };
    const operation = requestSignal(signal, resolveTimeoutMs, "direct video source timeout");
    try {
      let failed = false;
      let anonymousRefused = false;
      let cacheable = true;
      const attempts = cookiesOnly ? [true] : downloadCookieAttempts(downloadCookiesConfigured(userId), userId);
      for (const useCookies of attempts) {
        let result = await resolveAttempt(userId, videoId, useCookies, quality, operation.signal);
        // An extraction/challenge hiccup can temporarily hide otherwise valid
        // formats. Retry once within the same deadline, then leave retries free
        // to resolve again rather than caching that refusal for ten minutes.
        if (result.kind === "unsupported" && result.cacheable === false && !operation.signal.aborted) {
          result = await resolveAttempt(userId, videoId, useCookies, quality, operation.signal);
        }
        if (result.kind === "unsupported" && result.cacheable === false) cacheable = false;
        anonymousRefused ||= result.kind === "failed" && Boolean(result.anonymousRefused);
        if (result.kind === "sources") {
          recordDownloadAttempt(userId, useCookies, true, anonymousRefused);
          return result;
        }
        if (result.kind === "failed") failed = true;
        if (operation.signal.aborted) return { kind: "failed" };
      }
      return failed ? { kind: "failed" } : { kind: "unsupported", cacheable };
    } finally {
      operation.dispose();
    }
  }

  async function resolveSources(
    userId: number,
    videoId: string,
    signal?: AbortSignal,
    force = false,
    cookiesOnly = false,
    quality = "",
  ): Promise<SourceResolutionResult> {
    const key = keyFor(userId, videoId, quality);
    if (force) sourceCache.delete(key);
    const cached = sourceCache.get(key);
    if (cached && cached.expiresAt > now()) return { kind: "sources", sources: cached.sources };
    if (cached) sourceCache.delete(key);
    // A refresh (force) wants new addresses; otherwise another quality's listing will do.
    const shared = force ? null : await sharedListing(userId, videoId, quality);
    if (shared && !signal?.aborted) {
      sourceCache.set(key, { expiresAt: shared.expiresAt, sources: shared });
      return { kind: "sources", sources: shared };
    }
    let operation = sourceResolutions.get(key);
    if (!operation || force) {
      if (force && operation) {
        sourceResolutions.delete(key);
        operation.controller.abort();
      }
      const controller = new AbortController();
      operation = { controller, promise: Promise.resolve({ kind: "failed" }), settled: false, waiters: 0 };
      const current = operation;
      current.promise = resolveFresh(userId, videoId, controller.signal, cookiesOnly, quality)
        .then((result) => {
          if (result.kind === "sources" && !controller.signal.aborted) {
            sourceCache.set(key, { expiresAt: result.sources.expiresAt, sources: result.sources });
          }
          return controller.signal.aborted ? { kind: "failed" as const } : result;
        })
        .catch(() => ({ kind: "failed" as const }))
        .finally(() => {
          current.settled = true;
          if (sourceResolutions.get(key) === current) sourceResolutions.delete(key);
        });
      sourceResolutions.set(key, current);
    }
    const current = operation;
    return waitFor(current, signal, { kind: "failed" }, () => {
      if (sourceResolutions.get(key) === current) sourceResolutions.delete(key);
      current.controller.abort();
    });
  }

  async function fetchRange(
    source: DirectVideoMediaSource,
    start: number,
    end: number,
    signal: AbortSignal,
  ): Promise<Response | null> {
    if (end - start + 1 > MAX_UPSTREAM_RANGE_BYTES) {
      let body: Uint8Array<ArrayBuffer> | null = null;
      let total = 0;
      for (let offset = start; offset <= end && (!total || offset < total); offset += MAX_UPSTREAM_RANGE_BYTES) {
        const partEnd = Math.min(end, offset + MAX_UPSTREAM_RANGE_BYTES - 1);
        const response = await fetchRange(source, offset, partEnd, signal);
        if (!response || response.status !== 206) return response;
        const range = validatedContentRange(response, offset, partEnd);
        if (!range || (total && total !== range.total)) {
          await response.body?.cancel().catch(() => {});
          return null;
        }
        const bytes = await response.arrayBuffer().catch(() => null);
        if (!bytes || bytes.byteLength !== range.length || signal.aborted) return null;
        total = range.total;
        body ??= new Uint8Array(Math.min(end, total - 1) - start + 1);
        body.set(new Uint8Array(bytes), offset - start);
      }
      if (!body) return null;
      return new Response(body, { status: 206, headers: {
        "Content-Length": String(body.byteLength),
        "Content-Range": `bytes ${start}-${start + body.byteLength - 1}/${total}`,
      } });
    }
    return fetchGoogleVideoResponse(fetchImpl, source.url, {
      headers: rangedYtdlpHeaders(source.httpHeaders, `bytes=${start}-${end}`),
      signal,
    });
  }

  function validatedContentRange(response: Response, start: number, end: number) {
    if (response.status !== 206 || !response.body) return null;
    const match = response.headers.get("content-range")?.match(/^bytes (\d+)-(\d+)\/(\d+)$/i);
    const contentLength = response.headers.get("content-length");
    if (!match || !contentLength || !/^\d+$/.test(contentLength)) return null;
    const actualStart = Number(match[1]);
    const actualEnd = Number(match[2]);
    const total = Number(match[3]);
    const length = Number(contentLength);
    if (![actualStart, actualEnd, total, length].every(Number.isSafeInteger)) return null;
    if (actualStart !== start || actualEnd !== Math.min(end, total - 1) || total <= actualEnd) return null;
    if (length !== actualEnd - actualStart + 1) return null;
    return { start: actualStart, end: actualEnd, total, length };
  }

  function upstreamRangeDiagnostic(response: Response | null, start: number, end: number) {
    return {
      status: response?.status ?? null,
      contentRange: response?.headers.get("content-range") ?? null,
      contentLength: response?.headers.get("content-length") ?? null,
      requestedStart: start,
      requestedEnd: end,
    };
  }

  async function readIndex(source: DirectVideoMediaSource, signal: AbortSignal): Promise<
    | { kind: "ok"; indexed: IndexedSource }
    | { kind: "unsupported" }
    | { kind: "failed"; reason: string }
  > {
    let requestedBytes = INITIAL_INDEX_BYTES;
    while (!signal.aborted && requestedBytes <= MAX_INDEX_BYTES) {
      const operation = requestSignal(signal, rangeTimeoutMs, "direct video index timeout");
      try {
        const response = await fetchRange(source, 0, requestedBytes - 1, operation.signal);
        if (!response || response.status === 403 || response.status === 404 || response.status === 410) {
          await response?.body?.cancel().catch(() => {});
          return { kind: "failed", reason: response ? `http_${response.status}` : "no_response" };
        }
        const range = validatedContentRange(response, 0, requestedBytes - 1);
        if (!range) {
          await response.body?.cancel().catch(() => {});
          return { kind: "failed", reason: `invalid_range_${response.status}` };
        }
        const buffer = await response.arrayBuffer().catch(() => null);
        if (operation.signal.aborted) return { kind: "failed", reason: "timeout" };
        if (!buffer || buffer.byteLength !== range.length) return { kind: "failed", reason: "short_body" };
        const bytes = new Uint8Array(buffer);
        const parsed = parseMediaSidx(bytes, range.total);
        if (parsed.kind === "need_more") {
          if (parsed.minimumBytes <= requestedBytes || parsed.minimumBytes > MAX_INDEX_BYTES) return { kind: "unsupported" };
          requestedBytes = parsed.minimumBytes;
          continue;
        }
        if (parsed.kind === "unsupported") return { kind: "unsupported" };
        const fingerprintLength = parsed.index.sidxOffset + parsed.index.sidxLength;
        const fingerprint = createHash("sha256").update(bytes.subarray(0, fingerprintLength)).digest("hex");
        return { kind: "ok", indexed: { fingerprint, index: parsed.index, source } };
      } finally {
        operation.dispose();
      }
    }
    return { kind: "failed", reason: signal.aborted ? "aborted" : "index_too_large" };
  }

  /**
   * readIndex, retried every couple of seconds while YouTube still refuses a
   * just-issued address (see freshStreamUrl.ts), instead of giving it up.
   */
  async function readLiveIndex(source: DirectVideoMediaSource, signal: AbortSignal, userId: number, videoId: string) {
    const { result, waitedMs } = await retryWhileFresh(
      () => readIndex(source, signal),
      (attempt) => attempt.kind === "failed" && attempt.reason === "http_403",
      freshUrlDeadline(source.issuedAt, source.availableAt),
      { now, pollMs: freshUrlPollMs, signal },
    );
    if (waitedMs > 0 && !signal.aborted) log.info("downloads.direct_stream_waited_for_fresh_url", {
      userId, videoId, formatId: source.formatId, waitedMs, live: result.kind !== "failed",
      availableInMs: source.availableAt == null ? null : source.availableAt - source.issuedAt,
    });
    return result;
  }

  function presentationFor(videoId: string, quality: string, sources: DirectVideoSources, video: IndexedSource, audio: IndexedSource) {
    const generation = createHash("sha256").update([
      video.fingerprint,
      audio.fingerprint,
      sources.video.formatId,
      sources.audio.formatId,
    ].join(":"), "utf8").digest("hex").slice(0, 24);
    return createVideoVodPresentation({
      videoId,
      resourcePath,
      resourceVersion: generation,
      quality,
      video: video.index,
      audio: audio.index,
      metadata: {
        videoCodec: sources.video.codec,
        audioCodec: sources.audio.codec,
        width: sources.video.width!,
        height: sources.video.height!,
        fps: sources.video.fps!,
        videoBitrate: sources.video.bitrate!,
        audioBitrate: sources.audio.bitrate!,
        audioChannels: sources.audio.channels,
      },
    });
  }

  async function buildSession(userId: number, videoId: string, quality: string, signal: AbortSignal): Promise<SessionBuildResult> {
    if (!await videoAvailable(videoId) || signal.aborted) return { kind: "failed" };
    const resolution = await resolveSources(userId, videoId, signal, false, false, quality);
    if (resolution.kind === "unsupported") return {
      kind: "unsupported",
      expiresAt: now() + (resolution.cacheable === false ? 0 : TRANSIENT_UNSUPPORTED_CACHE_MS),
    };
    if (resolution.kind === "failed" || signal.aborted) return { kind: "failed" };
    let sources = resolution.sources;
    let [video, audio] = await Promise.all([
      readLiveIndex(sources.video, signal, userId, videoId),
      readLiveIndex(sources.audio, signal, userId, videoId),
    ]);
    // YouTube can list the adaptive streams for an anonymous request and then
    // refuse to serve them even past their wait. With the profile's cookies the
    // same streams usually play, so resolve again with them; success makes
    // cookies first for a while.
    const refused = (result: typeof video) => result.kind === "failed" && result.reason === "http_403";
    if (!signal.aborted && !sources.usedCookies && (refused(video) || refused(audio)) && downloadCookiesConfigured(userId)) {
      log.info("downloads.direct_stream_cookie_retry", { userId, videoId });
      const retried = await resolveSources(userId, videoId, signal, true, true, quality);
      if (retried.kind === "sources" && !signal.aborted) {
        sources = retried.sources;
        [video, audio] = await Promise.all([
          readLiveIndex(sources.video, signal, userId, videoId),
          readLiveIndex(sources.audio, signal, userId, videoId),
        ]);
        if (video.kind !== "failed" && audio.kind !== "failed") recordDownloadAttempt(userId, true, true, true);
      }
    }
    if (signal.aborted || video.kind === "failed" || audio.kind === "failed") {
      if (!signal.aborted) log.warn("downloads.direct_stream_index_failed", {
        userId, videoId,
        videoFormatId: sources.video.formatId, audioFormatId: sources.audio.formatId,
        video: video.kind === "failed" ? video.reason : video.kind,
        audio: audio.kind === "failed" ? audio.reason : audio.kind,
      });
      // A refused signed URL must not poison every manifest retry for hours.
      const key = keyFor(userId, videoId, quality);
      if (sourceCache.get(key)?.sources === sources) sourceCache.delete(key);
      return { kind: "failed" };
    }
    if (video.kind === "unsupported" || audio.kind === "unsupported") return {
      kind: "unsupported",
      expiresAt: Math.min(sources.expiresAt, now() + TRANSIENT_UNSUPPORTED_CACHE_MS),
    };
    const presentationResult = presentationFor(videoId, quality, sources, video.indexed, audio.indexed);
    if (presentationResult.kind === "unsupported") {
      log.info("downloads.direct_stream_unavailable", {
        userId, videoId, reason: presentationResult.reason,
      });
      return { kind: "unsupported", expiresAt: Math.min(sources.expiresAt, now() + TRANSIENT_UNSUPPORTED_CACHE_MS) };
    }
    const presentation = presentationResult.presentation;
    const generation = createHash("sha256").update([
      video.indexed.fingerprint,
      audio.indexed.fingerprint,
      sources.video.formatId,
      sources.audio.formatId,
    ].join(":"), "utf8").digest("hex").slice(0, 24);
    try { await prioritizeDownload?.(userId, videoId); } catch {
      log.warn("downloads.direct_stream_download_priority_failed", { userId, videoId });
    }
    if (signal.aborted) return { kind: "failed" };
    const session: DirectVideoSession = {
      userId, videoId, quality, sources,
      video: video.indexed,
      audio: audio.indexed,
      presentation,
      generation,
      refresh: null,
      lastAccess: now(),
    };
    return { kind: "ready", session };
  }

  function sweep(): void {
    const current = now();
    for (const [key, cached] of sourceCache) {
      if (cached.expiresAt <= current) sourceCache.delete(key);
    }
    while (sourceCache.size > MAX_DIRECT_SESSIONS) sourceCache.delete(sourceCache.keys().next().value!);
    for (const [key, session] of sessions) {
      if (current - session.lastAccess > DIRECT_SESSION_IDLE_MS) sessions.delete(key);
    }
    for (const [key, expiresAt] of unsupported) {
      if (expiresAt <= current) unsupported.delete(key);
    }
    while (sessions.size > MAX_DIRECT_SESSIONS) {
      const oldest = [...sessions].sort((left, right) => left[1].lastAccess - right[1].lastAccess)[0]?.[0];
      if (!oldest) break;
      sessions.delete(oldest);
    }
  }

  async function getSession(userId: number, videoId: string, quality: string, signal?: AbortSignal): Promise<SessionBuildResult> {
    if (signal?.aborted) return { kind: "failed" };
    sweep();
    const key = keyFor(userId, videoId, quality);
    const existing = sessions.get(key);
    if (existing) {
      existing.lastAccess = now();
      return { kind: "ready", session: existing };
    }
    const unsupportedUntil = unsupported.get(key);
    if (unsupportedUntil && unsupportedUntil > now()) return { kind: "unsupported", expiresAt: unsupportedUntil };
    let operation = sessionBuilds.get(key);
    if (!operation) {
      const controller = new AbortController();
      operation = { controller, promise: Promise.resolve({ kind: "failed" }), settled: false, waiters: 0 };
      const current = operation;
      current.promise = buildSession(userId, videoId, quality, controller.signal)
        .then((result) => {
          if (result.kind === "ready" && !controller.signal.aborted) sessions.set(key, result.session);
          if (result.kind === "unsupported" && !controller.signal.aborted) unsupported.set(key, result.expiresAt);
          return controller.signal.aborted ? { kind: "failed" as const } : result;
        })
        .catch(() => ({ kind: "failed" as const }))
        .finally(() => {
          current.settled = true;
          if (sessionBuilds.get(key) === current) sessionBuilds.delete(key);
        });
      sessionBuilds.set(key, current);
    }
    // A build outlives the request that started it. A new address can take
    // half a minute to go live, longer than a player waits for one playlist
    // request, so its retry (or a prefetch) joins the build already under way
    // instead of starting over with a new lookup. Its own timeouts bound it.
    return waitFor(operation, signal, { kind: "failed" }, () => {});
  }

  /**
   * Prepares a video's stream in the background so that playing it later
   * starts at once; a later request for it joins this one.
   */
  function prepareDirectHls(userId: number, videoId: string, quality = ""): Promise<DirectVideoPlaylistResult["kind"]> {
    return getDirectHlsPlaylist(userId, videoId, "index.m3u8", undefined, null, quality).then((result) => result.kind);
  }

  async function refreshSession(session: DirectVideoSession, signal?: AbortSignal): Promise<DirectVideoSession | null> {
    if (signal?.aborted) return null;
    let operation = session.refresh;
    if (!operation) {
      const controller = new AbortController();
      operation = { controller, promise: Promise.resolve(null), settled: false, waiters: 0 };
      const current = operation;
      const staleVideoUrl = session.sources.video.url;
      const staleAudioUrl = session.sources.audio.url;
      current.promise = (async () => {
        for (let attempt = 1; attempt <= 2; attempt += 1) {
          const resolution = await resolveSources(session.userId, session.videoId, controller.signal, true, false, session.quality);
          if (resolution.kind !== "sources" || controller.signal.aborted) return null;
          const sources = resolution.sources;
          if (sources.video.formatId !== session.sources.video.formatId
            || sources.audio.formatId !== session.sources.audio.formatId) return null;
          // YouTube can hand back the same expired bearer URL briefly. Do not
          // issue the exact request that just failed; retry one fresh resolve.
          if (sources.video.url === staleVideoUrl && sources.audio.url === staleAudioUrl) {
            if (attempt === 1) {
              await Promise.resolve();
              continue;
            }
            return null;
          }
          const [video, audio] = await Promise.all([
            readLiveIndex(sources.video, controller.signal, session.userId, session.videoId),
            readLiveIndex(sources.audio, controller.signal, session.userId, session.videoId),
          ]);
          if (video.kind !== "ok" || audio.kind !== "ok") {
            if (attempt === 1 && !controller.signal.aborted) continue;
            return null;
          }
          if (video.indexed.fingerprint !== session.video.fingerprint
            || audio.indexed.fingerprint !== session.audio.fingerprint) return null;
          session.sources = sources;
          session.video = video.indexed;
          session.audio = audio.indexed;
          session.lastAccess = now();
          log.info("downloads.direct_stream_source_refreshed", {
            userId: session.userId,
            videoId: session.videoId,
            videoFormatId: sources.video.formatId,
            audioFormatId: sources.audio.formatId,
          });
          return session;
        }
        return null;
      })().catch(() => null).finally(() => {
        current.settled = true;
        if (session.refresh === current) session.refresh = null;
      });
      session.refresh = current;
    }
    const current = operation;
    return waitFor(current, signal, null, () => {
      if (session.refresh === current) session.refresh = null;
      current.controller.abort();
    });
  }

  /**
   * The profile's own stream plus lower renditions from the same yt-dlp
   * listing, each its own session (as if that height had been asked for), in
   * one master playlist. The player picks between them as bandwidth allows.
   */
  async function autoPlaylist(userId: number, videoId: string, signal?: AbortSignal): Promise<DirectVideoPlaylistResult> {
    const top = await getSession(userId, videoId, "", signal);
    if (top.kind !== "ready") return { kind: top.kind };
    const { sources } = top.session;
    const chosen = new Set([sources.video.formatId]);
    const heights: string[] = [];
    for (const height of AUTO_STREAM_HEIGHTS) {
      if (height >= (sources.video.height ?? 0)) continue;
      // What `bestvideo[height<=N]` picks: yt-dlp lists formats worst first.
      let pick: DirectVideoMediaSource | undefined;
      for (const alternate of sources.alternates ?? []) if ((alternate.height ?? 0) <= height) pick = alternate;
      if (!pick || chosen.has(pick.formatId)) continue;
      chosen.add(pick.formatId);
      const quality = String(height);
      heights.push(quality);
      // Seed the source so this rendition needs no yt-dlp run of its own.
      const key = keyFor(userId, videoId, quality);
      if (!sessions.has(key) && !sourceCache.has(key)) sourceCache.set(key, {
        expiresAt: Math.min(sources.expiresAt, pick.expiresAt),
        sources: { ...sources, video: pick, alternates: undefined, av1Alternates: undefined, expiresAt: Math.min(sources.expiresAt, pick.expiresAt) },
      });
    }
    const lower = await Promise.all(heights.map((quality) => getSession(userId, videoId, quality, signal)));
    if (signal?.aborted) return { kind: "failed" };
    // A rendition that cannot be indexed is left out; the others still play.
    const renditions = [top.session, ...lower.flatMap((result) => result.kind === "ready" ? [result.session] : [])];
    const now_ = now();
    for (const session of renditions) session.lastAccess = now_;
    return { kind: "playlist", playlist: multiVariantPlaylist(
      top.session.presentation.audioMedia,
      renditions.sort((left, right) => right.presentation.bandwidth - left.presentation.bandwidth)
        .map((session) => session.presentation.variant),
    ) };
  }

  async function getDirectHlsPlaylist(
    userId: number,
    videoId: string,
    file: "index.m3u8" | "video.m3u8" | "audio.m3u8",
    signal?: AbortSignal,
    generation?: string | null,
    quality = "",
  ): Promise<DirectVideoPlaylistResult> {
    if (quality === "auto") {
      if (file === "index.m3u8") return autoPlaylist(userId, videoId, signal);
      quality = "";
    }
    const result = await getSession(userId, videoId, quality, signal);
    if (result.kind !== "ready") return { kind: result.kind };
    result.session.lastAccess = now();
    if (file === "index.m3u8") return { kind: "playlist", playlist: result.session.presentation.masterPlaylist };
    if (!generation || generation !== result.session.generation) return { kind: "stale" };
    if (file === "video.m3u8") return { kind: "playlist", playlist: result.session.presentation.videoPlaylist };
    return { kind: "playlist", playlist: result.session.presentation.audioPlaylist };
  }

  function requestedRange(value: string | null): { start: number; end: number } | null {
    const match = value?.trim().match(/^bytes=(\d+)-(\d+)$/i);
    if (!match) return null;
    const start = Number(match[1]);
    const end = Number(match[2]);
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start) return null;
    if (end - start + 1 > DIRECT_VIDEO_HLS_MAX_RANGE_BYTES) return null;
    return { start, end };
  }

  async function proxyResource(
    session: DirectVideoSession,
    kind: "audio" | "video",
    rangeValue: string | null,
    signal?: AbortSignal,
  ): Promise<DirectVideoResourceResult> {
    const range = requestedRange(rangeValue);
    if (!range) return { kind: "response", response: new Response(null, {
      status: 416,
      headers: { "Accept-Ranges": "bytes", "Cache-Control": "no-store" },
    }) };
    // AVPlayer requests audio and video for the active item and its neighbours.
    // Queue that burst instead of returning 429 and permanently failing an item.
    const admission = requestSignal(signal, rangeTimeoutMs, "direct video queue timeout");
    const release = await rangeRequests.acquire(session.userId, admission.signal);
    const cancelled = admission.signal.aborted;
    admission.dispose();
    if (!release) return cancelled ? { kind: "failed" } : { kind: "response", response: new Response(null, {
      status: 429, headers: { "Cache-Control": "no-store", "Retry-After": "1" },
    }) };
    let active = session;
    try {
      if (active.sources.expiresAt <= now()) {
        const refreshed = await refreshSession(active, signal);
        if (!refreshed) {
          if (signal?.aborted) return { kind: "failed" };
          sessions.delete(keyFor(active.userId, active.videoId, active.quality));
          return { kind: "stale" };
        }
        active = refreshed;
      }
      const operation = requestSignal(signal, rangeTimeoutMs, "direct video range timeout");
      try {
        let source = active[kind].source;
        let response = await fetchRange(source, range.start, range.end, operation.signal);
        if (!response || response.status === 403 || response.status === 404 || response.status === 410) {
          await response?.body?.cancel().catch(() => {});
          const refreshed = await refreshSession(active, operation.signal);
          if (!refreshed) {
            if (operation.signal.aborted) return { kind: "failed" };
            sessions.delete(keyFor(active.userId, active.videoId, active.quality));
            return { kind: "stale" };
          }
          source = refreshed[kind].source;
          response = await fetchRange(source, range.start, range.end, operation.signal);
        }
        // Each failure says why: until now a failed media range was a silent 502.
        const rangeFailed = (reason: string, details: Record<string, unknown> = {}) => {
          if (!operation.signal.aborted) log.warn("downloads.direct_stream_range_failed", {
            userId: active.userId, videoId: active.videoId, media: kind, reason, start: range.start, end: range.end, ...details,
          });
          return { kind: "failed" as const };
        };
        if (!response) return rangeFailed("no_upstream_response");
        if (response.status === 416) {
          const total = response.headers.get("content-range")?.match(/^bytes \*\/(\d+)$/i)?.[1];
          await response.body?.cancel().catch(() => {});
          return { kind: "response", response: new Response(null, {
            status: 416,
            headers: {
              "Accept-Ranges": "bytes",
              "Cache-Control": "no-store",
              ...(total ? { "Content-Range": `bytes */${total}` } : {}),
            },
          }) };
        }
        const contentRange = validatedContentRange(response, range.start, range.end);
        if (!contentRange) {
          log.warn("downloads.direct_stream_range_rejected", {
            userId: active.userId,
            videoId: active.videoId,
            media: kind,
            ...upstreamRangeDiagnostic(response, range.start, range.end),
          });
          await response.body?.cancel().catch(() => {});
          return { kind: "failed" };
        }
        const body = await response.arrayBuffer().catch(() => null);
        if (operation.signal.aborted) return { kind: "failed" };
        if (!body || body.byteLength !== contentRange.length) {
          return rangeFailed(body ? "short_body" : "body_read_failed", { status: response.status, expected: contentRange.length, received: body?.byteLength ?? 0 });
        }
        active.lastAccess = now();
        return { kind: "response", response: new Response(body, {
          status: 206,
          headers: {
            "Accept-Ranges": "bytes",
            "Cache-Control": "no-store",
            "Content-Length": String(contentRange.length),
            "Content-Range": `bytes ${contentRange.start}-${contentRange.end}/${contentRange.total}`,
            "Content-Type": kind === "video" ? "video/mp4" : "audio/mp4",
          },
        }) };
      } finally {
        operation.dispose();
      }
    } finally {
      release();
    }
  }

  async function getDirectHlsResource(
    userId: number,
    videoId: string,
    file: "video.mp4" | "audio.mp4",
    range: string | null,
    signal?: AbortSignal,
    generation?: string | null,
    quality = "",
  ): Promise<DirectVideoResourceResult> {
    const result = await getSession(userId, videoId, quality === "auto" ? "" : quality, signal);
    if (result.kind === "unsupported") return { kind: "not_found" };
    if (result.kind === "failed") return { kind: "failed" };
    if (!generation || generation !== result.session.generation) return { kind: "stale" };
    return proxyResource(result.session, file === "video.mp4" ? "video" : "audio", range, signal);
  }

  /** Lightweight ownership check for child playlist/resource requests. */
  function hasDirectHlsSession(userId: number, videoId: string): boolean {
    const session = sessions.get(keyFor(userId, videoId));
    if (!session) return false;
    session.lastAccess = now();
    return true;
  }

  function invalidateDirectHlsSession(videoId: string, userId?: number): void {
    const invalidateKey = (key: string) => {
      sourceCache.delete(key);
      unsupported.delete(key);
      sessions.get(key)?.refresh?.controller.abort();
      sessions.delete(key);
      const resolution = sourceResolutions.get(key);
      if (resolution) {
        sourceResolutions.delete(key);
        resolution.controller.abort();
      }
      const build = sessionBuilds.get(key);
      if (build) {
        sessionBuilds.delete(key);
        build.controller.abort();
      }
    };
    // Every quality's session for the video, for one profile or all of them.
    for (const key of new Set([...sourceCache.keys(), ...sourceResolutions.keys(), ...sessions.keys(), ...sessionBuilds.keys(), ...unsupported.keys()])) {
      if (keyMatches(key, videoId, userId)) invalidateKey(key);
    }
  }

  function resetDirectHlsSessions(): void {
    for (const operation of sourceResolutions.values()) operation.controller.abort();
    for (const operation of sessionBuilds.values()) operation.controller.abort();
    sourceCache.clear();
    sourceResolutions.clear();
    sessions.clear();
    sessionBuilds.clear();
    unsupported.clear();
    rangeRequests.cancelPending();
  }

  function invalidateDirectHlsSources(userId: number): void {
    const prefix = `${userId}:`;
    for (const key of new Set([...sourceCache.keys(), ...sourceResolutions.keys(), ...sessions.keys(), ...sessionBuilds.keys(), ...unsupported.keys()])) {
      if (key.startsWith(prefix)) invalidateDirectHlsSession(key.slice(prefix.length).split(":")[0], userId);
    }
  }

  /** Whether the video's stream is ready, so playing it needs no lookup. */
  function directHlsReady(userId: number, videoId: string, quality = ""): boolean {
    return sessions.has(keyFor(userId, videoId, quality === "auto" ? "" : quality));
  }

  return {
    directHlsReady,
    getDirectHlsPlaylist,
    getDirectHlsResource,
    hasDirectHlsSession,
    prepareDirectHls,
    invalidateDirectHlsSession,
    invalidateDirectHlsSources,
    resetDirectHlsSessions,
  };
}
