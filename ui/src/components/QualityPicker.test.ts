import { describe, expect, test } from "bun:test";
import { withStreamQuality } from "./QualityPicker";

describe("withStreamQuality", () => {
  test("leaves the profile's own quality unchanged", () => {
    expect(withStreamQuality("/api/videos/abc/direct-hls/index.m3u8", "")).toBe("/api/videos/abc/direct-hls/index.m3u8");
  });

  test("adds the quality the server reads as q", () => {
    expect(withStreamQuality("/api/videos/abc/direct-hls/index.m3u8", "720")).toBe("/api/videos/abc/direct-hls/index.m3u8?q=720");
    expect(withStreamQuality("/api/videos/abc/direct-hls/index.m3u8?t=1", "auto")).toBe("/api/videos/abc/direct-hls/index.m3u8?t=1&q=auto");
  });
});
