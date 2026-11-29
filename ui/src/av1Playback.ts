/**
 * Whether this browser can play the AV1 streams the server sends for 1440p
 * and 2160p direct-stream requests. YouTube serves those heights as AV1 DASH
 * MP4 only, so a browser without a smooth AV1 decoder is not offered them.
 */

/** The codec YouTube's SDR AV1 streams at 1440p and 2160p report. */
export const AV1_PROBE_CODEC = "av01.0.12M.08";

export type Av1Height = 2160 | 1440;

interface DecodingInfo { supported: boolean; smooth: boolean }

export interface Av1PlaybackEnvironment {
  isTypeSupported?: (type: string) => boolean;
  decodingInfo?: (configuration: {
    type: "media-source";
    video: { contentType: string; width: number; height: number; bitrate: number; framerate: number };
  }) => Promise<DecodingInfo>;
}

// Roughly the bitrates YouTube's AV1 uses at each height, at 30 fps.
const PROBES: ReadonlyArray<{ height: Av1Height; width: number; bitrate: number }> = [
  { height: 2160, width: 3840, bitrate: 20_000_000 },
  { height: 1440, width: 2560, bitrate: 10_000_000 },
];

/** The tallest AV1 height this environment decodes smoothly, or null for none. */
export async function detectAv1Height(environment: Av1PlaybackEnvironment): Promise<Av1Height | null> {
  const contentType = `video/mp4; codecs="${AV1_PROBE_CODEC}"`;
  let typeSupported = false;
  try { typeSupported = Boolean(environment.isTypeSupported?.(contentType)); } catch {}
  if (!typeSupported) return null;
  if (!environment.decodingInfo) return 2160;
  for (const probe of PROBES) {
    try {
      const info = await environment.decodingInfo({
        type: "media-source",
        video: { contentType, width: probe.width, height: probe.height, bitrate: probe.bitrate, framerate: 30 },
      });
      if (info.supported && info.smooth) return probe.height;
    } catch {
      // A browser that cannot answer the question still said it plays the type.
      return 2160;
    }
  }
  return null;
}

function browserEnvironment(): Av1PlaybackEnvironment {
  if (typeof window === "undefined") return {};
  const scope = window as unknown as {
    MediaSource?: { isTypeSupported(type: string): boolean };
    ManagedMediaSource?: { isTypeSupported(type: string): boolean };
  };
  const source = scope.MediaSource ?? scope.ManagedMediaSource;
  const capabilities = typeof navigator !== "undefined" ? navigator.mediaCapabilities : undefined;
  return {
    isTypeSupported: source ? (type) => source.isTypeSupported(type) : undefined,
    decodingInfo: capabilities?.decodingInfo
      ? (configuration) => capabilities.decodingInfo(configuration) as Promise<DecodingInfo>
      : undefined,
  };
}

let cachedAv1Height: Promise<Av1Height | null> | null = null;

/** This browser's answer, asked once per page load. */
export function browserAv1Height(): Promise<Av1Height | null> {
  cachedAv1Height ??= detectAv1Height(browserEnvironment()).catch(() => null);
  return cachedAv1Height;
}
