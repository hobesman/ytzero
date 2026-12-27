import { youtubeFetch } from "../youtubeFetch";
import { readYouTubeResponse, youtubeRefusalGate, isYouTubeRefusalError } from "../youtubeRateLimit";
import { resolveYouTubeLanguage, youtubeRequestHeaders } from "../youtubeRequestLanguage";
import { parseRadioResponse, parseSearchResponse, type MusicTrack } from "./youtubeMusicParsers";
import { ALBUM_ID, ARTIST_ID, parseAlbumPage, parseArtistPage, parseSearchShelves, type MusicAlbum, type MusicAlbumPage, type MusicArtist, type MusicArtistPage } from "./youtubeMusicBrowseParsers";
import {
  GENRE_ID, PLAYLIST_ID, parseGenrePage, parseMoodsAndGenres, parsePlaylistPage, parsePlaylistSearch,
  type MusicGenre, type MusicGenrePage, type MusicPlaylist, type MusicPlaylistPage,
} from "./youtubeMusicGenreParsers";
import { exactSpellingParams, searchCorrection } from "../youtubeSpelling";
import type { SearchCorrection } from "../../../shared/searchCorrection";
import { lyricsBrowseId, parseLyricsPage, type YouTubeMusicLyrics } from "./youtubeMusicLyricsParsers";

export type { MusicTrack, MusicAlbum, MusicAlbumPage, MusicArtist, MusicArtistPage, MusicGenre, MusicGenrePage, MusicPlaylist, MusicPlaylistPage, YouTubeMusicLyrics };

const MUSIC_ORIGIN = "https://music.youtube.com";
const FALLBACK_MUSIC_CLIENT_VERSION = "1.20241106.01.00";
const CLIENT_VERSION_TTL_MS = 12 * 3_600_000;
// YouTube Music's "Songs" search filter.
const SONGS_FILTER = "EgWKAQIIAWoKEAkQBRAKEAMQBA==";
// YouTube Music's "Featured playlists" search filter: playlists YouTube Music made.
const FEATURED_PLAYLISTS_FILTER = "EgeKAQQoADgBagwQDhAKEAMQBRAJEAQ=";
// YouTube Music's "Community playlists" search filter: playlists its users made.
const COMMUNITY_PLAYLISTS_FILTER = "EgeKAQQoAEABagwQDhAKEAMQBRAJEAQ=";
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

let clientVersion: { value: string; at: number } | null = null;

type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

export interface YouTubeMusicClientOptions {
  fetch?: Fetcher;
}

export function createYouTubeMusicClient(options: YouTubeMusicClientOptions = {}) {
  const request: Fetcher = options.fetch ?? youtubeFetch;

  // Music requests never carry the profile's YouTube cookies, so listening here
  // is not recorded in the user's real Google account either.
  function headers(userId: number, origin: string): Record<string, string> {
    const language = resolveYouTubeLanguage(userId);
    return { ...youtubeRequestHeaders(userId, language, false), "Content-Type": "application/json", Origin: origin, Referer: `${origin}/` };
  }

  async function musicClientVersion(userId: number): Promise<string> {
    if (clientVersion && Date.now() - clientVersion.at < CLIENT_VERSION_TTL_MS) return clientVersion.value;
    try {
      const response = await request(`${MUSIC_ORIGIN}/`, { headers: headers(userId, MUSIC_ORIGIN) });
      const html = await readYouTubeResponse(response, "YouTube Music page fetch failed");
      const value = html.match(/"INNERTUBE_CLIENT_VERSION":"([^"]+)"/)?.[1] ?? FALLBACK_MUSIC_CLIENT_VERSION;
      clientVersion = { value, at: Date.now() };
      return value;
    } catch (error) {
      if (isYouTubeRefusalError(error)) throw error;
      return FALLBACK_MUSIC_CLIENT_VERSION;
    }
  }

  async function innertube(userId: number, origin: string, endpoint: "next" | "search" | "browse", client: { clientName: string; clientVersion: string }, body: Record<string, unknown>): Promise<unknown> {
    youtubeRefusalGate.enter();
    try {
      const language = resolveYouTubeLanguage(userId);
      const response = await request(`${origin}/youtubei/v1/${endpoint}?prettyPrint=false`, {
        method: "POST",
        headers: headers(userId, origin),
        body: JSON.stringify({ context: { client: { ...client, hl: language.hl, gl: "US" } }, ...body }),
      });
      const text = await readYouTubeResponse(response, `YouTube Music ${endpoint} failed`);
      youtubeRefusalGate.answered();
      return JSON.parse(text);
    } catch (error) {
      if (isYouTubeRefusalError(error)) throw youtubeRefusalGate.refused(error);
      youtubeRefusalGate.releaseProbe();
      throw error;
    }
  }

  /** A search's response. `exact` turns off YouTube Music's spelling correction. */
  function searchPage(userId: number, query: string, params: string, exact: boolean): Promise<unknown> {
    const asked = exact ? exactSpellingParams(params) : params;
    return remix(userId, "search", { query, ...(asked ? { params: asked } : {}) });
  }

  async function searchSongs(userId: number, query: string): Promise<MusicTrack[]> {
    return (await searchSongsPage(userId, query)).tracks;
  }

  /** Songs matching a query, and the spelling they are for when YouTube Music corrected it. */
  async function searchSongsPage(userId: number, query: string, exact = false): Promise<{ tracks: MusicTrack[]; correction: SearchCorrection | null }> {
    const data = await searchPage(userId, query, SONGS_FILTER, exact);
    return { tracks: parseSearchResponse(data), correction: searchCorrection(data, query) };
  }

  /** YouTube Music's radio for a song, falling back to the regular YouTube Mix. */
  async function radio(userId: number, videoId: string): Promise<MusicTrack[]> {
    if (!VIDEO_ID.test(videoId)) return [];
    try {
      const version = await musicClientVersion(userId);
      const data = await innertube(userId, MUSIC_ORIGIN, "next", { clientName: "WEB_REMIX", clientVersion: version }, {
        videoId, playlistId: `RDAMVM${videoId}`, isAudioOnly: true,
      });
      const tracks = parseRadioResponse(data);
      if (tracks.length > 1) return tracks;
    } catch (error) {
      if (isYouTubeRefusalError(error)) throw error;
    }
    const data = await innertube(userId, "https://www.youtube.com", "next", { clientName: "WEB", clientVersion: "2.20241106.01.00" }, {
      videoId, playlistId: `RD${videoId}`,
    });
    return parseRadioResponse(data);
  }

  async function remix(userId: number, endpoint: "search" | "browse", body: Record<string, unknown>): Promise<unknown> {
    const version = await musicClientVersion(userId);
    return innertube(userId, MUSIC_ORIGIN, endpoint, { clientName: "WEB_REMIX", clientVersion: version }, body);
  }

  /** Albums and artists matching a query, from YouTube Music's unfiltered search. */
  async function searchAll(userId: number, query: string, exact = false): Promise<{ albums: MusicAlbum[]; artists: MusicArtist[] }> {
    return parseSearchShelves(await searchPage(userId, query, "", exact));
  }

  async function album(userId: number, browseId: string): Promise<MusicAlbumPage | null> {
    if (!ALBUM_ID.test(browseId)) return null;
    return parseAlbumPage(browseId, await remix(userId, "browse", { browseId }));
  }

  async function artist(userId: number, channelId: string): Promise<MusicArtistPage | null> {
    if (!ARTIST_ID.test(channelId)) return null;
    return parseArtistPage(channelId, await remix(userId, "browse", { browseId: channelId }));
  }

  /** The categories on YouTube Music's Moods & genres page. */
  async function genres(userId: number): Promise<MusicGenre[]> {
    return parseMoodsAndGenres(await remix(userId, "browse", { browseId: "FEmusic_moods_and_genres" }));
  }

  async function genre(userId: number, id: string): Promise<MusicGenrePage | null> {
    if (!GENRE_ID.test(id)) return null;
    return parseGenrePage(id, await remix(userId, "browse", { browseId: "FEmusic_moods_and_genres_category", params: id }));
  }

  async function playlist(userId: number, playlistId: string): Promise<MusicPlaylistPage | null> {
    if (!PLAYLIST_ID.test(playlistId)) return null;
    return parsePlaylistPage(playlistId, await remix(userId, "browse", { browseId: `VL${playlistId}` }));
  }

  /** Playlists YouTube Music made that match a query, the top result first. */
  async function searchPlaylists(userId: number, query: string, exact = false): Promise<MusicPlaylist[]> {
    return parsePlaylistSearch(await searchPage(userId, query, FEATURED_PLAYLISTS_FILTER, exact));
  }

  /** Playlists YouTube Music users made that match a query, the top result first. */
  async function searchCommunityPlaylists(userId: number, query: string, exact = false): Promise<MusicPlaylist[]> {
    return parsePlaylistSearch(await searchPage(userId, query, COMMUNITY_PLAYLISTS_FILTER, exact));
  }

  /** The song's lyrics from YouTube Music's Lyrics tab, or null when it has none. */
  async function lyrics(userId: number, videoId: string): Promise<YouTubeMusicLyrics | null> {
    if (!VIDEO_ID.test(videoId)) return null;
    const version = await musicClientVersion(userId);
    const next = await innertube(userId, MUSIC_ORIGIN, "next", { clientName: "WEB_REMIX", clientVersion: version }, { videoId, isAudioOnly: true });
    const browseId = lyricsBrowseId(next);
    return browseId ? parseLyricsPage(await remix(userId, "browse", { browseId })) : null;
  }

  return { searchSongs, searchSongsPage, searchAll, radio, album, artist, genres, genre, playlist, searchPlaylists, searchCommunityPlaylists, lyrics };
}

export type YouTubeMusicClient = ReturnType<typeof createYouTubeMusicClient>;
