/**
 * Videos YouTube has just refused to play at all: withdrawn, private, or not
 * offered here. Kept in memory for a short while, so a player that would only
 * be refused again can move on, and a video that comes back is tried again.
 */
export interface UnavailableVideos {
  mark: (userId: number, videoId: string) => void;
  clear: (userId: number, videoId: string) => void;
  has: (userId: number, videoId: string) => boolean;
}

const UNAVAILABLE_TTL_MS = 10 * 60_000;
const UNAVAILABLE_LIMIT = 512;

/**
 * Whether yt-dlp's error says the video itself can't be played. YouTube words
 * its rate limit the same way ("Video unavailable. This content isn't
 * available, try again later"), and that says nothing about the video.
 */
export function isVideoUnavailableError(stderr: string): boolean {
  if (/try again later|rate.?limit/i.test(stderr)) return false;
  return /\b(?:video unavailable|this video is (?:not available|unavailable|private)|private video|video has been removed|not made this video available in your country)\b/i.test(stderr);
}

export function createUnavailableVideos(now: () => number = Date.now): UnavailableVideos {
  const until = new Map<string, number>();
  const key = (userId: number, videoId: string) => `${userId}:${videoId}`;
  return {
    mark: (userId, videoId) => {
      const id = key(userId, videoId);
      until.delete(id);
      until.set(id, now() + UNAVAILABLE_TTL_MS);
      while (until.size > UNAVAILABLE_LIMIT) until.delete(until.keys().next().value!);
    },
    clear: (userId, videoId) => { until.delete(key(userId, videoId)); },
    has: (userId, videoId) => {
      const id = key(userId, videoId);
      const end = until.get(id);
      if (end === undefined) return false;
      if (now() < end) return true;
      until.delete(id);
      return false;
    },
  };
}

/** The server's one record, written where audio is resolved and read by the players. */
export const unavailableVideos = createUnavailableVideos();
