import type { SearchCorrection } from "../../../shared/searchCorrection";
import { http } from "../apiHttp";

/** A song as the server's music routes return it. */
export type MusicTrack = {
  videoId: string;
  title: string;
  artist: string;
  artistId: string | null;
  album: string | null;
  duration: number | null;
  thumbnail: string | null;
  isTopic: boolean;
  rating: 1 | -1 | null;
  /** dB above YouTube's loudness target; absent until the server has asked YouTube. */
  loudnessDb?: number;
  /** False for a song an Echo played that has no YouTube Music track; its videoId is only a list key. */
  playable?: false;
};

export type MusicAlbum = {
  browseId: string; title: string; artist: string; artistId: string | null; year: string | null; thumbnail: string | null; kind: "album" | "single";
};
export type MusicArtist = { channelId: string; name: string; thumbnail: string | null };
export type MusicAlbumPage = MusicAlbum & { tracks: MusicTrack[]; saved: boolean };
export type MusicArtistPage = MusicArtist & { topSongs: MusicTrack[]; albums: MusicAlbum[]; singles: MusicAlbum[] };
/** A Moods & genres category; its name comes from YouTube Music, already translated. */
export type MusicGenre = { id: string; title: string; group: "mood" | "genre"; color: string | null };
export type MusicPlaylist = { playlistId: string; title: string; subtitle: string; thumbnail: string | null };
export type MusicGenrePage = { id: string; title: string; shelves: { title: string; playlists: MusicPlaylist[] }[] };
export type MusicPlaylistPage = MusicPlaylist & { tracks: MusicTrack[]; saved: boolean };
/** A playlist the profile made itself. */
export type MusicUserPlaylist = { id: string; title: string; trackCount: number; thumbnail: string; createdAt: string; updatedAt: string };
export type MusicUserPlaylistPage = MusicUserPlaylist & { tracks: MusicTrack[] };
export type MusicSearchResults = {
  tracks: MusicTrack[]; albums: MusicAlbum[]; artists: MusicArtist[]; playlists: MusicPlaylist[];
  correction?: SearchCorrection | null;
};
export type MusicLibrary = {
  liked: MusicTrack[]; recent: MusicTrack[]; albums: MusicAlbum[]; playlists: MusicUserPlaylist[]; savedPlaylists: MusicPlaylist[];
};

export type MusicSeed =
  | { kind: "track"; videoId: string }
  | { kind: "liked" }
  | { kind: "mix" }
  | { kind: "album"; browseId: string; startAt?: string }
  /** Only the artist's songs until they run out; `radio` mixes in similar artists from the start. */
  | { kind: "artist"; artistId: string; radio?: true }
  /** Shuffled; `inOrder` plays the playlist's own order from `startAt` first. */
  | { kind: "playlist"; playlistId: string; inOrder?: true; startAt?: string };

export type MusicEndReason = "completed" | "skipped" | "stopped";
export type MusicPlay = {
  videoId: string; startedAt: string; listenedSeconds: number; duration: number | null; endReason: MusicEndReason; stationSeed: string | null;
};

/** A song's lyrics: time-synced lines when known, else plain text. `source` is who to credit. */
export type MusicLyrics = {
  videoId: string; synced: { time: number; text: string }[] | null; plain: string | null; instrumental: boolean; source: string | null;
};

const json = (body: unknown): RequestInit => ({ method: "POST", body: JSON.stringify(body) });
const id = encodeURIComponent;

/**
 * Music mode's whole conversation with the server. It uses only `/api/music/*`,
 * so listening never touches video history, progress or subscriptions.
 */
export const musicApi = {
  search: (q: string, exact = false) => http<MusicSearchResults>(`/music/search?q=${id(q.trim())}${exact ? "&exact=1" : ""}`),
  library: () => http<MusicLibrary>("/music/library"),
  album: (browseId: string) => http<MusicAlbumPage>(`/music/albums/${id(browseId)}`),
  artist: (channelId: string) => http<MusicArtistPage>(`/music/artists/${id(channelId)}`),
  genres: async () => (await http<{ genres: MusicGenre[] }>("/music/genres")).genres,
  genre: (genreId: string) => http<MusicGenrePage>(`/music/genres/${id(genreId)}`),
  playlist: (playlistId: string) => http<MusicPlaylistPage>(`/music/playlists/${id(playlistId)}`),
  setAlbumSaved: (browseId: string, saved: boolean) =>
    http<{ ok: true; saved: boolean }>(`/music/albums/${id(browseId)}/saved`, { method: saved ? "PUT" : "DELETE" }),
  setPlaylistSaved: (playlistId: string, saved: boolean) =>
    http<{ ok: true; saved: boolean }>(`/music/playlists/${id(playlistId)}/saved`, { method: saved ? "PUT" : "DELETE" }),
  myPlaylists: async () => (await http<{ playlists: MusicUserPlaylist[] }>("/music/my-playlists")).playlists,
  myPlaylist: (playlistId: string) => http<MusicUserPlaylistPage>(`/music/my-playlists/${id(playlistId)}`),
  createPlaylist: async (title: string) => (await http<{ playlist: MusicUserPlaylist }>("/music/my-playlists", json({ title }))).playlist,
  renamePlaylist: (playlistId: string, title: string) =>
    http<{ ok: true; title: string }>(`/music/my-playlists/${id(playlistId)}`, { method: "PATCH", body: JSON.stringify({ title }) }),
  deletePlaylist: (playlistId: string) => http<{ ok: true }>(`/music/my-playlists/${id(playlistId)}`, { method: "DELETE" }),
  /** `added` is false when the song was already in the playlist. */
  addToPlaylist: (playlistId: string, videoId: string) => http<{ ok: true; added: boolean }>(`/music/my-playlists/${id(playlistId)}/tracks`, json({ videoId })),
  /** Several songs in order; songs already there, past the playlist's limit, or unknown to the server are counted, not added. */
  addManyToPlaylist: (playlistId: string, videoIds: string[]) =>
    http<{ ok: true; added: number; present: number; full: number; unknown: number }>(`/music/my-playlists/${id(playlistId)}/tracks`, json({ videoIds })),
  removeFromPlaylist: (playlistId: string, videoId: string) =>
    http<{ ok: true }>(`/music/my-playlists/${id(playlistId)}/tracks/${id(videoId)}`, { method: "DELETE" }),
  reorderPlaylist: (playlistId: string, videoIds: string[]) =>
    http<{ ok: true }>(`/music/my-playlists/${id(playlistId)}/order`, { method: "PUT", body: JSON.stringify({ videoIds }) }),
  station: (seed: MusicSeed, served: string[], skipped: string[], count = 10) =>
    http<{ seed: string; tracks: MusicTrack[] }>("/music/station", json({ seed, served, skipped, count })),
  recordPlay: (play: MusicPlay) => http<{ ok: true }>("/music/plays", json(play)),
  rate: (videoId: string, rating: 1 | 0 | -1) => http<{ ok: true }>(`/music/tracks/${id(videoId)}/rating`, { method: "PUT", body: JSON.stringify({ rating }) }),
  /** Has the server fetch the start of a song ahead of playing it; answers with the song's loudness. */
  /** The album a song is on, as a browse ID, or null when none is found. */
  trackAlbum: async (videoId: string) => (await http<{ browseId: string | null }>(`/music/tracks/${id(videoId)}/album`)).browseId,
  /** The album of a song by name (one an Echo plays from Amazon Music), matched to a YouTube Music track first. */
  songAlbum: async (song: { artist: string; title: string; duration: number | null }) =>
    (await http<{ browseId: string | null }>(`/music/songs/album?${new URLSearchParams({ artist: song.artist, title: song.title, ...(song.duration ? { duration: String(song.duration) } : {}) })}`)).browseId,
  prepare: (videoId: string) => http<{ ready: boolean; loudnessDb: number | null }>(`/music/tracks/${id(videoId)}/prepare`, json({})),
  lyrics: (videoId: string) => http<MusicLyrics>(`/music/tracks/${id(videoId)}/lyrics`),
  /** Lyrics for a song by name (one an Echo plays from Amazon Music): the catalogue's track if known, else LRCLIB. */
  songLyrics: (song: { artist: string; title: string; duration: number | null }) => http<MusicLyrics>(`/music/lyrics?${new URLSearchParams({ artist: song.artist, title: song.title, ...(song.duration ? { duration: String(song.duration) } : {}) })}`),
  audioUrl: (videoId: string) => `/api/music/tracks/${id(videoId)}/audio`,
};
