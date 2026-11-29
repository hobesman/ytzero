import { describe, expect, test } from "bun:test";
import { av1QualityHeights, withStreamQuality } from "./QualityPicker";

describe("withStreamQuality", () => {
  test("leaves the profile's own quality unchanged", () => {
    expect(withStreamQuality("/api/videos/abc/direct-hls/index.m3u8", "")).toBe("/api/videos/abc/direct-hls/index.m3u8");
  });

  test("adds the quality the server reads as q", () => {
    expect(withStreamQuality("/api/videos/abc/direct-hls/index.m3u8", "720")).toBe("/api/videos/abc/direct-hls/index.m3u8?q=720");
    expect(withStreamQuality("/api/videos/abc/direct-hls/index.m3u8?t=1", "auto")).toBe("/api/videos/abc/direct-hls/index.m3u8?t=1&q=auto");
  });
});

describe("av1QualityHeights", () => {
  test("lists AV1 heights only up to what the browser decodes smoothly", () => {
    expect(av1QualityHeights(null)).toEqual([]);
    expect(av1QualityHeights(1440)).toEqual(["1440"]);
    expect(av1QualityHeights(2160)).toEqual(["2160", "1440"]);
  });
});
