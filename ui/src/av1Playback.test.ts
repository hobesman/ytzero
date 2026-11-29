import { describe, expect, test } from "bun:test";
import { AV1_PROBE_CODEC, detectAv1Height, type Av1PlaybackEnvironment } from "./av1Playback";

const supportsAv1 = (type: string) => type === `video/mp4; codecs="${AV1_PROBE_CODEC}"`;

function smoothUpTo(height: number): Av1PlaybackEnvironment["decodingInfo"] {
  return async ({ video }) => ({ supported: true, smooth: video.height <= height });
}

describe("detectAv1Height", () => {
  test("offers nothing when MSE cannot play AV1 MP4", async () => {
    expect(await detectAv1Height({})).toBe(null);
    expect(await detectAv1Height({ isTypeSupported: () => false, decodingInfo: smoothUpTo(2160) })).toBe(null);
    expect(await detectAv1Height({ isTypeSupported: () => { throw new Error("no"); } })).toBe(null);
  });

  test("uses the tallest height the decoder reports smooth", async () => {
    expect(await detectAv1Height({ isTypeSupported: supportsAv1, decodingInfo: smoothUpTo(2160) })).toBe(2160);
    expect(await detectAv1Height({ isTypeSupported: supportsAv1, decodingInfo: smoothUpTo(1440) })).toBe(1440);
    expect(await detectAv1Height({ isTypeSupported: supportsAv1, decodingInfo: smoothUpTo(1080) })).toBe(null);
  });

  test("trusts the type check when the browser cannot rate smoothness", async () => {
    expect(await detectAv1Height({ isTypeSupported: supportsAv1 })).toBe(2160);
    expect(await detectAv1Height({ isTypeSupported: supportsAv1, decodingInfo: async () => { throw new Error("x"); } })).toBe(2160);
  });
});
