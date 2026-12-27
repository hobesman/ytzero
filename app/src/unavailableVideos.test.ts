import { describe, expect, test } from "bun:test";
import { createAudioSourceResolver } from "./audioSourceResolver";
import { createUnavailableVideos, isVideoUnavailableError } from "./unavailableVideos";

const REFUSED = "ERROR: [youtube] OxCifFs3h0E: Video unavailable. This video is not available";

describe("unavailable videos", () => {
  test("tells an unplayable video from trouble reaching YouTube", () => {
    expect(isVideoUnavailableError(REFUSED)).toBe(true);
    expect(isVideoUnavailableError("ERROR: [youtube] x: Private video. Sign in if you've been granted access")).toBe(true);
    expect(isVideoUnavailableError("ERROR: [youtube] x: Video unavailable. This content isn't available, try again later. Your account has been rate-limited by YouTube")).toBe(false);
    expect(isVideoUnavailableError("ERROR: [youtube] x: Sign in to confirm you're not a bot")).toBe(false);
    expect(isVideoUnavailableError("ERROR: unable to download webpage: timed out")).toBe(false);
  });

  test("remembers a refusal for one profile and only for a while", () => {
    let now = 0;
    const videos = createUnavailableVideos(() => now);
    videos.mark(1, "a");
    expect(videos.has(1, "a")).toBe(true);
    expect(videos.has(2, "a")).toBe(false);
    now = 11 * 60_000;
    expect(videos.has(1, "a")).toBe(false);
  });

  const resolve = async (stderr: string) => {
    const unavailable = createUnavailableVideos();
    const resolver = createAudioSourceResolver({
      YTDLP: "yt-dlp",
      downloadCookiesConfigured: () => false,
      downloadCookiesFile: () => "",
      ytdlpStatus: async () => "1",
      audioDiagnostic: () => {},
      unavailable,
      spawn: (() => ({ stdout: new Response("").body, stderr: new Response(stderr).body, exited: Promise.resolve(1), kill() {} })) as unknown as typeof Bun.spawn,
    });
    expect(await resolver.resolveAudioSource(1, "OxCifFs3h0E")).toBeNull();
    return unavailable.has(1, "OxCifFs3h0E");
  };

  test("the audio resolver records a refusal, and not a passing failure", async () => {
    expect(await resolve(REFUSED)).toBe(true);
    expect(await resolve("ERROR: unable to download webpage: timed out")).toBe(false);
  });
});
