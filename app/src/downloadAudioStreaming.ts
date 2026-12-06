import {
  audioRangeHeader,
  parseAudioRange,
  parseAudioUnsatisfiedTotal,
  validateAudioRangeResponse,
  type AudioByteRange,
} from "./audioRange";
import { defaultAudioDiagnostic, type AudioDiagnostic } from "./audioDiagnostics";
import { createAudioSourceResolver, type AudioSource } from "./audioSourceResolver";
import { googleVideoHost, safeGoogleVideoUrl } from "./audioUpstreamUrl";
import { createDownloadAudioVodStreaming } from "./downloadAudioVodStreaming";
import { FRESH_URL_POLL_MS, freshUrlDeadline } from "./freshStreamUrl";
import { rangedYtdlpHeaders } from "./ytdlpHttpHeaders";

interface DownloadAudioStreamingDependencies {
  YTDLP: string;
  downloadCookiesConfigured: (userId: number) => boolean;
  downloadCookiesFile: (userId: number) => string;
  ytdlpStatus: () => Promise<string | null>;
  audioDiagnostic?: AudioDiagnostic;
  fetchImpl?: typeof fetch;
  spawn?: typeof Bun.spawn;
  /** Waits between retries of a just-issued address that was refused; tests shorten them. */
  freshUrlRetryDelaysMs?: number[];
}

const AUDIO_REQUEST_TIMEOUT_MS = 45_000;
const AUDIO_REDIRECT_LIMIT = 4;
const AUDIO_REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const FRESH_URL_WINDOW_MS = 5_000;
/**
 * Googlevideo refuses a just-issued audio address for its first few seconds
 * (403), then serves it for its whole life. On the live server addresses
 * started working about 3 s after yt-dlp returned them, so waiting up to 7 s
 * beats a 4–5 s yt-dlp lookup whose new address starts out refused too. When
 * yt-dlp says when the address goes live (`available_at`), the retries go on
 * until then, the way the video path waits (see freshStreamUrl.ts): that wait
 * reached 2–29 s, and a new address only starts a new one.
 */
const FRESH_URL_RETRY_DELAYS_MS = [500, 1_000, 1_500, 2_000, 2_000];

export function createDownloadAudioStreaming(dependencies: DownloadAudioStreamingDependencies) {
  const { audioDiagnostic = defaultAudioDiagnostic, fetchImpl = fetch, freshUrlRetryDelaysMs = FRESH_URL_RETRY_DELAYS_MS } = dependencies;
  const {
    discardAudioSource,
    invalidateAudioSources: invalidateResolvedAudioSources,
    refreshAudioSource,
    resolveAudioSource,
    retryAudioSource: retryResolvedAudioSource,
  } = createAudioSourceResolver(dependencies);

  function rangeNotSatisfiable(total?: number): Response {
    const headers = new Headers({ "Accept-Ranges": "bytes", "Cache-Control": "no-store" });
    if (total != null) headers.set("Content-Range", `bytes */${total}`);
    return new Response(null, { status: 416, headers });
  }

  function requestAbortSignal(parent?: AbortSignal): { signal: AbortSignal; dispose: () => void } {
    const controller = new AbortController();
    const abort = () => controller.abort(parent?.reason);
    if (parent?.aborted) abort();
    else parent?.addEventListener("abort", abort, { once: true });
    const timer = setTimeout(() => controller.abort(new Error("audio proxy timeout")), AUDIO_REQUEST_TIMEOUT_MS);
    return {
      signal: controller.signal,
      dispose: () => {
        clearTimeout(timer);
        parent?.removeEventListener("abort", abort);
      },
    };
  }

  interface ValidatedAudioUpstream {
    source: AudioSource;
    response: Response;
    contentRange: { start: number; end: number; total: number };
    contentLength: number;
  }

  type AudioUpstreamResult =
    | { kind: "ok"; value: ValidatedAudioUpstream }
    | { kind: "response"; value: Response }
    | null;

  async function fetchAudioUpstream(
    userId: number,
    videoId: string,
    source: AudioSource,
    range: AudioByteRange,
    signal: AbortSignal,
  ): Promise<Response | null> {
    let currentUrl = source.url;
    for (let hop = 0; hop <= AUDIO_REDIRECT_LIMIT; hop++) {
      let response: Response;
      try {
        response = await fetchImpl(currentUrl, {
          headers: rangedYtdlpHeaders(source.httpHeaders, audioRangeHeader(range)),
          redirect: "manual",
          signal,
        });
      } catch {
        if (!signal.aborted) audioDiagnostic("warn", "audio.upstream_failed", {
          userId, videoId, reason: "network_error", rangeStart: range.start, rangeEnd: range.end,
        });
        return null;
      }

      if (!AUDIO_REDIRECT_STATUSES.has(response.status)) return response;
      const location = response.headers.get("location");
      await response.body?.cancel().catch(() => {});
      if (hop === AUDIO_REDIRECT_LIMIT) {
        audioDiagnostic("warn", "audio.upstream_failed", {
          userId, videoId, reason: "redirect_limit", status: response.status, redirects: hop + 1,
        });
        return null;
      }
      const nextUrl = location ? safeGoogleVideoUrl(location, currentUrl) : null;
      if (!nextUrl) {
        audioDiagnostic("warn", "audio.upstream_failed", {
          userId, videoId, reason: "redirect_rejected", status: response.status, redirects: hop + 1,
        });
        return null;
      }
      audioDiagnostic("info", "audio.upstream_redirect", {
        userId,
        videoId,
        status: response.status,
        redirects: hop + 1,
        fromHost: googleVideoHost(currentUrl),
        toHost: googleVideoHost(nextUrl),
      });
      currentUrl = nextUrl;
    }
    return null;
  }

  async function waitForFreshUrlRetry(delay: number, signal: AbortSignal): Promise<boolean> {
    if (signal.aborted) return false;
    return await new Promise((resolve) => {
      const timer = setTimeout(() => finish(true), delay);
      const abort = () => finish(false);
      const finish = (value: boolean) => {
        clearTimeout(timer);
        signal.removeEventListener("abort", abort);
        resolve(value);
      };
      signal.addEventListener("abort", abort, { once: true });
    });
  }

  async function retryFreshForbidden(
    userId: number, videoId: string, source: AudioSource, range: AudioByteRange, signal: AbortSignal,
  ): Promise<Response | null> {
    if (!source.issuedAt) return null;
    // Past yt-dlp's available_at (plus grace) a 403 is a real refusal; without it, only a just-issued address is waited on.
    const deadline = source.availableAt != null ? freshUrlDeadline(source.issuedAt, source.availableAt) : null;
    if (deadline == null ? Date.now() - source.issuedAt > FRESH_URL_WINDOW_MS : Date.now() >= deadline) return null;
    // The usual schedule first, then, while available_at is still ahead, a retry every poll interval, as many as that allows.
    const extra = deadline == null ? 0 : Math.ceil(Math.max(0, deadline - Date.now()) / FRESH_URL_POLL_MS);
    const delays = [...freshUrlRetryDelaysMs, ...Array<number>(extra).fill(freshUrlRetryDelaysMs.at(-1) ?? FRESH_URL_POLL_MS)];
    for (const [index, delay] of delays.entries()) {
      if (index >= freshUrlRetryDelaysMs.length && deadline != null && Date.now() >= deadline) break;
      if (!await waitForFreshUrlRetry(delay, signal)) return null;
      const retry = await fetchAudioUpstream(userId, videoId, source, range, signal);
      if (!retry || retry.status !== 403) return retry;
      await retry.body?.cancel().catch(() => {});
    }
    return null;
  }

  async function validatedAudioUpstream(
    userId: number,
    videoId: string,
    range: AudioByteRange,
    signal: AbortSignal,
  ): Promise<AudioUpstreamResult> {
    let source = await resolveAudioSource(userId, videoId, signal);
    if (!source) return null;

    let upstream = await fetchAudioUpstream(userId, videoId, source, range, signal);
    if (upstream?.status === 403) {
      await upstream.body?.cancel().catch(() => {});
      upstream = await retryFreshForbidden(userId, videoId, source, range, signal) ?? new Response(null, { status: 403 });
    }
    if (upstream && (upstream.status === 403 || upstream.status === 410)) {
      audioDiagnostic("info", "audio.source_refresh", {
        userId, videoId, reason: "upstream_status", status: upstream.status,
      });
      await upstream.body?.cancel().catch(() => {});
      source = await refreshAudioSource(userId, videoId, source.url, signal);
      if (!source) return null;
      upstream = await fetchAudioUpstream(userId, videoId, source, range, signal);
      // The replacement is just as new, so it gets the same wait.
      if (upstream?.status === 403) {
        await upstream.body?.cancel().catch(() => {});
        upstream = await retryFreshForbidden(userId, videoId, source, range, signal) ?? new Response(null, { status: 403 });
      }
    }
    if (!upstream) {
      if (!signal.aborted) discardAudioSource(userId, videoId, source.url);
      return null;
    }

    if (upstream.status === 416) {
      const total = parseAudioUnsatisfiedTotal(upstream.headers.get("content-range"));
      await upstream.body?.cancel().catch(() => {});
      return { kind: "response", value: rangeNotSatisfiable(total ?? undefined) };
    }
    if (upstream.status !== 206 || !upstream.body) {
      audioDiagnostic("warn", "audio.upstream_failed", {
        userId,
        videoId,
        reason: upstream.body ? "unexpected_status" : "missing_body",
        status: upstream.status,
        rangeStart: range.start,
        rangeEnd: range.end,
      });
      await upstream.body?.cancel().catch(() => {});
      if (!signal.aborted) discardAudioSource(userId, videoId, source.url);
      return null;
    }

    const contentRange = validateAudioRangeResponse(
      upstream.status,
      upstream.headers.get("content-range"),
      upstream.headers.get("content-length"),
      range,
    );
    if (!contentRange) {
      audioDiagnostic("warn", "audio.upstream_failed", {
        userId,
        videoId,
        reason: "invalid_range_headers",
        status: upstream.status,
        contentRange: upstream.headers.get("content-range"),
        contentLength: upstream.headers.get("content-length"),
        rangeStart: range.start,
        rangeEnd: range.end,
      });
      await upstream.body.cancel().catch(() => {});
      if (!signal.aborted) discardAudioSource(userId, videoId, source.url);
      return null;
    }
    const expectedLength = contentRange.end - contentRange.start + 1;
    return { kind: "ok", value: { source, response: upstream, contentRange, contentLength: expectedLength } };
  }

  /** Proxy one verified, bounded audio chunk with an explicit Content-Length. */
  async function getAudioResponse(
    userId: number,
    videoId: string,
    range: string | null,
    signal?: AbortSignal,
  ): Promise<Response | null> {
    const parsed = parseAudioRange(range);
    if (!parsed) return rangeNotSatisfiable();
    const operation = requestAbortSignal(signal);
    try {
      const result = await validatedAudioUpstream(userId, videoId, parsed, operation.signal);
      if (!result) return null;
      if (result.kind === "response") return result.value;
      const { source, response, contentRange, contentLength } = result.value;
      const body = await response.arrayBuffer().catch(() => null);
      if (!body || body.byteLength !== contentLength || operation.signal.aborted) {
        if (!operation.signal.aborted) {
          audioDiagnostic("warn", "audio.upstream_failed", {
            userId,
            videoId,
            reason: body ? "body_length_mismatch" : "body_read_failed",
            expectedLength: contentLength,
            receivedLength: body?.byteLength,
          });
          discardAudioSource(userId, videoId, source.url);
        }
        return null;
      }
      return new Response(body, {
        status: 206,
        headers: {
          "Content-Type": source.mime,
          "Accept-Ranges": "bytes",
          "Cache-Control": "no-store",
          "Content-Length": String(contentLength),
          "Content-Range": `bytes ${contentRange.start}-${contentRange.end}/${contentRange.total}`,
        },
      });
    } finally {
      operation.dispose();
    }
  }

  async function readAudioPrefix(
    userId: number,
    videoId: string,
    bytes: number,
    signal: AbortSignal,
  ): Promise<{ bytes: Uint8Array; source: AudioSource; total: number } | null> {
    if (!Number.isSafeInteger(bytes) || bytes <= 0) return null;
    const operation = requestAbortSignal(signal);
    try {
      const range: AudioByteRange = { start: 0, end: bytes - 1, requested: true };
      const result = await validatedAudioUpstream(userId, videoId, range, operation.signal);
      if (!result || result.kind === "response") return null;
      const { source, response, contentRange, contentLength } = result.value;
      const body = await response.arrayBuffer().catch(() => null);
      if (!body || body.byteLength !== contentLength || operation.signal.aborted) {
        if (!operation.signal.aborted) {
          audioDiagnostic("warn", "audio.upstream_failed", {
            userId,
            videoId,
            reason: body ? "index_body_length_mismatch" : "index_body_read_failed",
            expectedLength: contentLength,
            receivedLength: body?.byteLength,
          });
          discardAudioSource(userId, videoId, source.url);
        }
        return null;
      }
      return { bytes: new Uint8Array(body), source, total: contentRange.total };
    } finally {
      operation.dispose();
    }
  }

  /** Probe one byte to obtain full-resource metadata without buffering media. */
  async function getAudioHeadResponse(
    userId: number,
    videoId: string,
    range: string | null,
    signal?: AbortSignal,
  ): Promise<Response | null> {
    const requested = parseAudioRange(range);
    if (!requested) return rangeNotSatisfiable();
    const operation = requestAbortSignal(signal);
    try {
      const probe: AudioByteRange = { start: 0, end: 0, requested: true };
      const result = await validatedAudioUpstream(userId, videoId, probe, operation.signal);
      if (!result) return null;
      if (result.kind === "response") return result.value;
      const { source, response, contentRange } = result.value;
      await response.body?.cancel().catch(() => {});
      if (range != null && requested.start >= contentRange.total) {
        return rangeNotSatisfiable(contentRange.total);
      }
      return new Response(null, {
        status: 200,
        headers: {
          "Content-Type": source.mime,
          "Accept-Ranges": "bytes",
          "Cache-Control": "no-store",
          "Content-Length": String(contentRange.total),
        },
      });
    } finally {
      operation.dispose();
    }
  }

  const audioVod = createDownloadAudioVodStreaming({
    audioDiagnostic,
    readPrefix: readAudioPrefix,
    resolveAudioSource,
  });

  function invalidateAudioSources(userId: number): void {
    audioVod.invalidateAudioVodSources(userId);
    invalidateResolvedAudioSources(userId);
  }

  async function retryAudioSource(userId: number, videoId: string, signal?: AbortSignal): Promise<boolean> {
    audioVod.invalidateAudioVodSource(userId, videoId);
    return retryResolvedAudioSource(userId, videoId, signal);
  }

  return { getAudioHeadResponse, getAudioResponse, ...audioVod, invalidateAudioSources, retryAudioSource };
}
