import type { AlexaVideo } from "./alexaVideoCatalog";
import { withoutStreamStart } from "./alexaStreamTokens";

/**
 * A YouTube playlist played in order. Like a channel shuffle, the place
 * travels in the stream token Alexa hands back with every event: the playlist
 * and the video playing, so nothing is kept on the server. The video, not an
 * index, marks the place, so a playlist that changes while it plays (a
 * refresh adds a video, the profile changes its sort) carries on from the
 * same video.
 */
export interface VideoPlaylistPlace {
  playlistId: string;
  videoId: string;
}

/** A playlist as the skill plays it: its videos in the profile's order for it. */
export interface AlexaVideoPlaylist {
  playlistId: string;
  title: string;
  videos: AlexaVideo[];
}

const PREFIX = "yvp.";
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
export const PLAYLIST_ID = /^[A-Za-z0-9_-]{2,64}$/;

export const encodePlaylistToken = (place: VideoPlaylistPlace) => `${PREFIX}${place.playlistId}.${place.videoId}`;

export function decodePlaylistToken(given: unknown): VideoPlaylistPlace | null {
  const token = typeof given === "string" ? withoutStreamStart(given) : given;
  if (typeof token !== "string" || !token.startsWith(PREFIX)) return null;
  const [playlistId, videoId, ...extra] = token.slice(PREFIX.length).split(".");
  if (extra.length || !PLAYLIST_ID.test(playlistId ?? "") || !VIDEO_ID.test(videoId ?? "")) return null;
  return { playlistId, videoId };
}

/**
 * Where a playlist starts: the first video the profile hasn't finished, so
 * asking again carries on through it. Once every video is watched, it starts
 * over from the top.
 */
export function playlistStart(videos: readonly AlexaVideo[]): AlexaVideo | null {
  const playable = videos.filter((video) => video.playable);
  return playable.find((video) => !video.watched) ?? playable[0] ?? null;
}

/** The playable video after (or, with `step` -1, before) `videoId`; null at either end or when it's gone. */
export function playlistNeighbour(videos: readonly AlexaVideo[], videoId: string, step: 1 | -1 = 1): AlexaVideo | null {
  const at = videos.findIndex((video) => video.videoId === videoId);
  if (at < 0) return null;
  for (let index = at + step; index >= 0 && index < videos.length; index += step) {
    if (videos[index].playable) return videos[index];
  }
  return null;
}
