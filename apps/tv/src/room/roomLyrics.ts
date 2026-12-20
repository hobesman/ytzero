import { ApiError } from "../api";
import type { MusicLyrics } from "../music/musicApi";
import { captionLines, pickCaptions, type CaptionLine, type CaptionTrack } from "../../../../shared/room/roomCaptions";
import type { RoomLyricsSong } from "../../../../shared/room/roomState";

/** Where room mode's lyrics view gets its lines: the song's lyrics, the video's subtitles or the book's text. */
export type RoomLyricsSources = {
  trackLyrics: (videoId: string) => Promise<MusicLyrics>;
  songLyrics: (song: { artist: string; title: string; duration: number | null }) => Promise<MusicLyrics>;
  subtitles: (videoId: string) => Promise<{ subtitles: CaptionTrack[] }>;
  subtitleText: (url: string) => Promise<string>;
  readAlong: (bookId: string) => Promise<CaptionLine[] | null>;
};

/** `captions`: the subtitle language's name, when the lines are a video's subtitles. */
export type RoomLyricsResult = { lyrics: MusicLyrics | null; captions?: string };

const synced = (videoId: string, lines: CaptionLine[]): MusicLyrics | null =>
  lines.length ? { videoId, synced: lines, plain: null, instrumental: false, source: null } : null;

/** The lines for what the room plays, in `locale` where a video has subtitles in it. A failure throws. */
export async function loadRoomLyrics(song: NonNullable<RoomLyricsSong>, sources: RoomLyricsSources, locale: string): Promise<RoomLyricsResult> {
  if (song.kind === "track") return { lyrics: await sources.trackLyrics(song.videoId) };
  if (song.kind === "song") return { lyrics: await sources.songLyrics(song) };
  if (song.kind === "book") return { lyrics: synced("", (await sources.readAlong(song.bookId)) ?? []) };
  let listed: { subtitles: CaptionTrack[] };
  try {
    listed = await sources.subtitles(song.videoId);
  } catch (error) {
    // A search result YT Zero doesn't have is a 404: no subtitles to show, not a failure.
    if (error instanceof ApiError && error.status === 404) return { lyrics: null };
    throw error;
  }
  const track = pickCaptions(listed.subtitles, locale);
  if (!track) return { lyrics: null };
  return { lyrics: synced(song.videoId, captionLines(await sources.subtitleText(track.url))), captions: track.label ?? track.lang };
}
