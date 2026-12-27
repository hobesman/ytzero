import type { SearchCorrection } from "../../../../shared/searchCorrection";
import type { MusicPlayerTrack } from "../musicPlayerTypes";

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
};

/** An album or single, as search, artist pages and the library list it. */
export type MusicAlbum = {
  browseId: string;
  title: string;
  artist: string;
  artistId: string | null;
  year: string | null;
  thumbnail: string | null;
  kind: "album" | "single";
};

export type MusicArtist = { channelId: string; name: string; thumbnail: string | null };
export type MusicAlbumPage = MusicAlbum & { tracks: MusicTrack[]; saved: boolean };
export type MusicArtistPage = MusicArtist & { topSongs: MusicTrack[]; albums: MusicAlbum[]; singles: MusicAlbum[] };
/** A Moods & genres category; its name comes from YouTube Music, already translated. */
export type MusicGenre = { id: string; title: string; group: "mood" | "genre"; color: string | null };
export type MusicPlaylist = { playlistId: string; title: string; subtitle: string; thumbnail: string | null };
export type MusicGenrePage = { id: string; title: string; shelves: { title: string; playlists: MusicPlaylist[] }[] };
export type MusicPlaylistPage = MusicPlaylist & { tracks: MusicTrack[]; saved?: boolean };
/** One of the profile's own playlists; its artwork is its first song's. */
export type MusicUserPlaylist = { id: string; title: string; trackCount: number; thumbnail: string; createdAt: string; updatedAt: string };
export type MusicUserPlaylistPage = MusicUserPlaylist & { tracks: MusicTrack[] };
export type MusicSearchResults = { tracks: MusicTrack[]; albums: MusicAlbum[]; artists: MusicArtist[]; playlists: MusicPlaylist[]; correction?: SearchCorrection };
export type MusicLibrary = {
  liked: MusicTrack[]; recent: MusicTrack[]; albums: MusicAlbum[];
  playlists: MusicUserPlaylist[]; savedPlaylists: MusicPlaylist[];
};

/** A song's lyrics: time-synced lines when known, else plain text. `source` is who to credit. */
export type MusicLyrics = {
  videoId: string; synced: { time: number; text: string }[] | null; plain: string | null; instrumental: boolean; source: string | null;
};

export type MusicSeed =
  | { kind: "track"; videoId: string }
  | { kind: "liked" }
  | { kind: "mix" }
  /** An album from `startAt` (its first track when absent); a station like it follows. */
  | { kind: "album"; browseId: string; startAt?: string }
  /** Only the artist's songs until they run out; `radio` mixes in similar artists from the start. */
  | { kind: "artist"; artistId: string; radio?: true }
  /**
   * A playlist's songs, shuffled by the server; a station like them follows. `inOrder`
   * plays them in the playlist's own order from `startAt` (its first song when absent) first.
   */
  | { kind: "playlist"; playlistId: string; inOrder?: true; startAt?: string };
export type MusicEndReason = "completed" | "skipped" | "stopped";
export type MusicPlay = {
  videoId: string;
  startedAt: string;
  listenedSeconds: number;
  duration: number;
  endReason: MusicEndReason;
  stationSeed?: string | null;
};

export class MusicApiError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

/**
 * Music mode's whole conversation with the server. It uses only `/music/*`,
 * so listening never touches video history, progress or subscriptions.
 */
type ArtworkSource = { uri: string; headers?: Record<string, string> };

export class MusicApi {
  private readonly artwork = new Map<string, ArtworkSource>();

  /** `headers` go on every request: room mode's room header runs its reads as the Alexa profile. */
  constructor(readonly instanceUrl: string, readonly accessToken?: string, private readonly headers: Record<string, string> = {}) {}

  private async request<T>(path: string, init: RequestInit = {}, timeout = 20000, root = "/api/music"): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      const response = await fetch(`${this.instanceUrl}${root}${path}`, {
        ...init,
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
          ...this.headers,
          ...(this.accessToken ? { Authorization: `Bearer ${this.accessToken}` } : {}),
        },
      });
      const text = await response.text();
      let body: any = {};
      try { body = text ? JSON.parse(text) : {}; } catch { body = {}; }
      if (!response.ok) throw new MusicApiError(typeof body.error === "string" ? body.error : `HTTP ${response.status}`, response.status);
      return body as T;
    } finally { clearTimeout(timer); }
  }

  async search(q: string, exact = false): Promise<MusicSearchResults> {
    const result = await this.request<Partial<MusicSearchResults>>(`/search?q=${encodeURIComponent(q.trim())}${exact ? "&exact=1" : ""}`, {}, 30000);
    return { tracks: result.tracks ?? [], albums: result.albums ?? [], artists: result.artists ?? [], playlists: result.playlists ?? [], correction: result.correction ?? undefined };
  }

  album(browseId: string): Promise<MusicAlbumPage> {
    return this.request(`/albums/${encodeURIComponent(browseId)}`, {}, 30000);
  }

  artist(channelId: string): Promise<MusicArtistPage> {
    return this.request(`/artists/${encodeURIComponent(channelId)}`, {}, 30000);
  }

  async genres(): Promise<MusicGenre[]> {
    return (await this.request<{ genres?: MusicGenre[] }>("/genres", {}, 30000)).genres ?? [];
  }

  genre(id: string): Promise<MusicGenrePage> {
    return this.request(`/genres/${encodeURIComponent(id)}`, {}, 30000);
  }

  playlist(playlistId: string): Promise<MusicPlaylistPage> {
    return this.request(`/playlists/${encodeURIComponent(playlistId)}`, {}, 30000);
  }

  setAlbumSaved(browseId: string, saved: boolean): Promise<{ ok: true; saved: boolean }> {
    return this.request(`/albums/${encodeURIComponent(browseId)}/saved`, { method: saved ? "PUT" : "DELETE", body: saved ? "{}" : undefined }, 20000);
  }

  station(seed: MusicSeed, served: string[], skipped: string[], count = 10): Promise<{ seed: string; tracks: MusicTrack[] }> {
    return this.request("/station", { method: "POST", body: JSON.stringify({ seed, served, skipped, count }) }, 30000);
  }

  /** Asks the server to fetch the start of a song so it begins without a wait; it answers with the song's loudness too. */
  async prepare(videoId: string): Promise<{ ready: boolean; loudnessDb: number | null }> {
    const result = await this.request<{ ready?: boolean; loudnessDb?: number | null }>(`/tracks/${encodeURIComponent(videoId)}/prepare`, { method: "POST", body: "{}" }, 30000);
    return { ready: result.ready === true, loudnessDb: typeof result.loudnessDb === "number" ? result.loudnessDb : null };
  }

  /** Whether the profile levels song volume: on unless turned off in its playback settings. */
  async levelling(): Promise<boolean> {
    const result = await this.request<{ settings?: { music_volume_leveling?: string } }>("/settings", {}, 15000, "/api");
    return result.settings?.music_volume_leveling !== "0";
  }

  recordPlay(play: MusicPlay): Promise<{ ok: true }> {
    return this.request("/plays", { method: "POST", body: JSON.stringify(play) }, 8000);
  }

  rate(videoId: string, rating: 1 | 0 | -1): Promise<{ ok: true }> {
    return this.request(`/tracks/${encodeURIComponent(videoId)}/rating`, { method: "PUT", body: JSON.stringify({ rating }) }, 8000);
  }

  async library(): Promise<MusicLibrary> {
    const result = await this.request<Partial<MusicLibrary>>("/library");
    return {
      liked: result.liked ?? [], recent: result.recent ?? [], albums: result.albums ?? [],
      playlists: result.playlists ?? [], savedPlaylists: result.savedPlaylists ?? [],
    };
  }

  setPlaylistSaved(playlistId: string, saved: boolean): Promise<{ ok: true; saved: boolean }> {
    return this.request(`/playlists/${encodeURIComponent(playlistId)}/saved`, { method: saved ? "PUT" : "DELETE", body: saved ? "{}" : undefined }, 30000);
  }

  async myPlaylists(): Promise<MusicUserPlaylist[]> {
    return (await this.request<{ playlists?: MusicUserPlaylist[] }>("/my-playlists")).playlists ?? [];
  }

  myPlaylist(id: string): Promise<MusicUserPlaylistPage> {
    return this.request(`/my-playlists/${encodeURIComponent(id)}`);
  }

  async createPlaylist(title: string): Promise<MusicUserPlaylist> {
    return (await this.request<{ playlist: MusicUserPlaylist }>("/my-playlists", { method: "POST", body: JSON.stringify({ title }) })).playlist;
  }

  renamePlaylist(id: string, title: string): Promise<{ ok: true; title: string }> {
    return this.request(`/my-playlists/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ title }) });
  }

  deletePlaylist(id: string): Promise<{ ok: true }> {
    return this.request(`/my-playlists/${encodeURIComponent(id)}`, { method: "DELETE" });
  }

  /** `added` is false when the song was already in the playlist. */
  addToPlaylist(id: string, videoId: string): Promise<{ ok: true; added: boolean }> {
    return this.request(`/my-playlists/${encodeURIComponent(id)}/tracks`, { method: "POST", body: JSON.stringify({ videoId }) });
  }

  /**
   * Adds several songs in order (an album or a playlist). Songs already there
   * (`present`), past the playlist's limit (`full`) or unknown to the server are counted, not added.
   */
  addManyToPlaylist(id: string, videoIds: string[]): Promise<{ ok: true; added: number; present: number; full: number; unknown: number }> {
    return this.request(`/my-playlists/${encodeURIComponent(id)}/tracks`, { method: "POST", body: JSON.stringify({ videoIds }) });
  }

  removeFromPlaylist(id: string, videoId: string): Promise<{ ok: true }> {
    return this.request(`/my-playlists/${encodeURIComponent(id)}/tracks/${encodeURIComponent(videoId)}`, { method: "DELETE" });
  }

  reorderPlaylist(id: string, videoIds: string[]): Promise<{ ok: true }> {
    return this.request(`/my-playlists/${encodeURIComponent(id)}/order`, { method: "PUT", body: JSON.stringify({ videoIds }) });
  }

  lyrics(videoId: string): Promise<MusicLyrics> {
    return this.request(`/tracks/${encodeURIComponent(videoId)}/lyrics`, {}, 30000);
  }

  /** A song's lyrics by its name, for a song the server has no track for (Amazon Music, through Home Assistant). */
  songLyrics(song: { artist: string; title: string; duration: number | null }): Promise<MusicLyrics> {
    const query = new URLSearchParams({ artist: song.artist, title: song.title, ...(song.duration ? { duration: String(song.duration) } : {}) });
    return this.request(`/lyrics?${query}`, {}, 30000);
  }

  audioUrl(videoId: string): string {
    return `${this.instanceUrl}/api/music/tracks/${encodeURIComponent(videoId)}/audio`;
  }

  /** Artwork through the instance's image proxy, for the app's own screens. */
  artworkSource(url: string | null | undefined): ArtworkSource | null {
    if (!url) return null;
    // One object per address, so lists do not reload their images on each render.
    let source = this.artwork.get(url);
    if (!source) {
      source = {
        uri: `${this.instanceUrl}/api/img?u=${encodeURIComponent(url)}`,
        ...(this.accessToken ? { headers: { Authorization: `Bearer ${this.accessToken}` } } : {}),
      };
      if (this.artwork.size > 500) this.artwork.clear();
      this.artwork.set(url, source);
    }
    return source;
  }

  playerTrack(track: MusicTrack): MusicPlayerTrack {
    // The notification loads artwork itself, without the app's sign-in, so it gets YouTube's address.
    return { videoId: track.videoId, url: this.audioUrl(track.videoId), title: track.title, artist: track.artist, album: track.album, artwork: track.thumbnail, loudnessDb: track.loudnessDb ?? null };
  }
}
