import { ApiError, type ImageSource } from "../api";
import type { MusicSeed } from "../music/musicApi";
import type {
  AlexaRooms, AlexaSkill, RoomAction, RoomBook, RoomBookSummary, RoomHistoryItem, RoomLibrarySort, RoomPlexItem, RoomPlexLibrary,
  RoomPlexRating, RoomPlexShow, RoomPlexSort, RoomPlexSummary, RoomQueuedBook, RoomTimers, RoomUpcoming, RoomVideoQueue,
} from "../../../../shared/room/roomTypes";

export type {
  AlexaRoom, AlexaRooms, AlexaSkill, RoomAction, RoomBook, RoomBookChapter, RoomBookSummary, RoomCurrent, RoomHistoryItem, RoomLibrarySort,
  RoomPendingPlay, RoomPlexItem, RoomPlexLibrary, RoomPlexRating, RoomPlexShow, RoomPlexSort, RoomPlexSummary, RoomQueuedBook, RoomTimer, RoomTimers, RoomUpcoming, RoomVideoQueue,
} from "../../../../shared/room/roomTypes";

/**
 * The header that runs a request as the Alexa profile: the rooms, their
 * queues and library belong to it, and any signed-in adult profile may
 * control them without signing in as it (see the server's alexaRoomRemote.ts).
 */
/**
 * A video for the room's Echo, through the Hoban Tube skill: one video (its
 * title and channel let the skill find one YT Zero doesn't have), a followed
 * channel's latest or a shuffle of it, or a YouTube playlist.
 */
export type RoomVideoRequest = { kind: "video"; videoId: string; title?: string; channel?: string }
  | { kind: "latest" | "shuffle"; channelId: string } | { kind: "playlist"; playlistId: string };

/** What the room plays: songs in order, or a station from a seed. */
export type RoomQueueRequest = { title: string } & ({ videoIds: string[] } | { seed: MusicSeed });
/** Songs for "Play next" ("next") or "Add to queue" ("last"). */
export type RoomQueueSongs = { title: string; videoIds: string[]; placement: "next" | "last" };

export const ROOM_REMOTE_HEADER = "X-YTZero-Room";

/** The skills' spoken names, from YTZERO_ALEXA_*_INVOCATION, written as names ("hoban music" is "Hoban Music"). */
export type SkillNames = { music: string | null; video: string | null; books: string | null; movies: string | null };

export function skillName(invocation: string | null | undefined): string | null {
  if (!invocation) return null;
  return invocation.replace(/(^|\s)(\p{Ll})/gu, (_, space: string, letter: string) => space + letter.toUpperCase());
}

const PROXIED_ART_HOSTS = ["ytimg.com", "ggpht.com", "googleusercontent.com", "youtube.com"];

/**
 * Where to load a now-playing picture from. YouTube's pictures go through the
 * instance's image proxy, signed in; the server's own (a book's cover) are
 * signed in too; other services' art (Amazon Music's, from Home Assistant)
 * loads straight from its own https address, without the sign-in, which must
 * never go to another host.
 */
export function roomArtUri(instanceUrl: string, url: string | null | undefined): { uri: string; signed: boolean } | null {
  if (!url) return null;
  if (url.startsWith("/")) return { uri: `${instanceUrl}${url}`, signed: true };
  const match = /^https:\/\/([^/?#:]+)/i.exec(url);
  if (!match) return null;
  const host = match[1]!.toLowerCase();
  const youtube = PROXIED_ART_HOSTS.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
  return youtube ? { uri: `${instanceUrl}/api/img?u=${encodeURIComponent(url)}`, signed: true } : { uri: url, signed: false };
}

const room = (name: string) => `/alexa/rooms/${encodeURIComponent(name)}`;

/** Room mode's conversation with the server: the Alexa rooms API, every request run as the Alexa profile. */
export class RoomApi {
  private readonly art = new Map<string, ImageSource>();

  constructor(readonly instanceUrl: string, readonly accessToken?: string) {}

  private async request<T>(path: string, init: RequestInit = {}, timeout = 10_000): Promise<T> {
    // React Native's AbortSignal polyfill has no static timeout().
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      const response = await fetch(`${this.instanceUrl}/api${path}`, {
        ...init,
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
          [ROOM_REMOTE_HEADER]: "1",
          ...(this.accessToken ? { Authorization: `Bearer ${this.accessToken}` } : {}),
        },
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new ApiError(typeof body.error === "string" ? body.error : `HTTP ${response.status}`, response.status);
      return body as T;
    } finally {
      clearTimeout(timer);
    }
  }

  rooms(): Promise<AlexaRooms> {
    return this.request("/alexa/rooms");
  }

  /** Commands are typed to the Echo, which can take a while to answer. */
  control(name: string, action: RoomAction): Promise<{ via: string }> {
    return this.request(`${room(name)}/control`, { method: "POST", body: JSON.stringify(action) }, 30_000);
  }

  upcoming(name: string): Promise<RoomUpcoming> {
    return this.request(`${room(name)}/upcoming`);
  }

  async history(name: string, skill: AlexaSkill): Promise<RoomHistoryItem[]> {
    return (await this.request<{ items: RoomHistoryItem[] }>(`${room(name)}/history?skill=${skill}`)).items;
  }

  /** Saves these songs as the room's queue and starts it on the room's Echo, from the first. */
  playSongs(name: string, title: string, videoIds: string[]): Promise<{ error?: string }> {
    return this.playQueue(name, { title, videoIds });
  }

  /** Saves the room's queue (songs, or a station seed such as an album) and starts it on the room's Echo. */
  playQueue(name: string, queue: RoomQueueRequest): Promise<{ error?: string }> {
    return this.request(`${room(name)}/queue`, { method: "PUT", body: JSON.stringify({ ...queue, play: true }) }, 30_000);
  }

  /**
   * "Play next" / "Add to queue" into what the room's Echo plays. `inserted`
   * when they went in; with no music playing there, they start as its queue.
   */
  queueSongs(name: string, songs: RoomQueueSongs): Promise<{ inserted?: true; error?: string }> {
    return this.request(`${room(name)}/queue/songs`, { method: "POST", body: JSON.stringify(songs) }, 30_000);
  }

  /** Asks the room's Echo to play a video, a channel or a playlist. */
  playVideo(name: string, request: RoomVideoRequest): Promise<{ via?: string; error?: string }> {
    return this.request(`${room(name)}/video`, { method: "POST", body: JSON.stringify(request) }, 30_000);
  }

  /** The videos waiting after the one the room plays. */
  videoQueue(name: string): Promise<RoomVideoQueue> {
    return this.request(`${room(name)}/video/queue`);
  }

  /** "Play next" / "Add to queue" for a video or a playlist; with no video playing there, it plays. */
  queueVideo(name: string, request: RoomVideoRequest, placement: "next" | "last"): Promise<{ inserted?: true }> {
    return this.request(`${room(name)}/video/queue`, { method: "POST", body: JSON.stringify({ ...request, placement }) }, 30_000);
  }

  unqueueVideo(name: string, videoId: string): Promise<RoomVideoQueue> {
    return this.request(`${room(name)}/video/queue/${encodeURIComponent(videoId)}`, { method: "DELETE" });
  }

  /**
   * A book's sentences timed in the whole audiobook, from its read-aloud
   * EPUB; null when it has none. The server reads the EPUB the first time,
   * which can take half a minute.
   */
  async readAlong(bookId: string): Promise<{ time: number; text: string }[] | null> {
    try {
      return (await this.request<{ lines: { time: number; text: string }[] }>(`/alexa/books/items/${encodeURIComponent(bookId)}/readalong`, {}, 90_000)).lines;
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) return null;
      throw error;
    }
  }

  /** Whether Audiobookshelf is set up for Hoban Books. */
  booksStatus(): Promise<{ enabled: boolean; reason?: string }> {
    return this.request("/alexa/books");
  }

  async booksContinue(): Promise<RoomBookSummary[]> {
    return (await this.request<{ books: RoomBookSummary[] }>("/alexa/books/continue", {}, 20_000)).books;
  }

  /** A search across the book libraries, or one page of the library in `sort` order. */
  booksLibrary(query: string, page: number, sort: RoomLibrarySort): Promise<{ books: RoomBookSummary[]; total: number; page: number; pageSize: number }> {
    const params = new URLSearchParams(query ? { q: query } : { page: String(page), sort });
    return this.request(`/alexa/books/library?${params}`, {}, 20_000);
  }

  async book(id: string): Promise<RoomBook> {
    return (await this.request<{ book: RoomBook }>(`/alexa/books/items/${encodeURIComponent(id)}`, {}, 20_000)).book;
  }

  bookCover(id: string): ImageSource | null {
    return this.artSource(`/api/alexa/books/items/${encodeURIComponent(id)}/cover`);
  }

  /** Queues a book for the room, from a chapter or its saved place, and starts it on the room's Echo. */
  playBook(name: string, request: { bookId: string; chapter?: number }): Promise<{ book: RoomQueuedBook; error?: string }> {
    return this.request(`${room(name)}/book`, { method: "PUT", body: JSON.stringify({ ...request, play: true }) }, 30_000);
  }

  /** Whether Plex is set up for Hoban Plex, and its movie and TV libraries. */
  plexStatus(): Promise<{ enabled: boolean; reason?: string; libraries: RoomPlexLibrary[] }> {
    return this.request("/alexa/plex");
  }

  async plexOnDeck(rating: RoomPlexRating): Promise<RoomPlexItem[]> {
    return (await this.request<{ items: RoomPlexItem[] }>(`/alexa/plex/deck?rating=${rating}`, {}, 20_000)).items;
  }

  /** A search across the libraries, or one page of a library. */
  plexLibrary(request: ({ query: string } | { libraryId: string; page: number; sort: RoomPlexSort }) & { rating: RoomPlexRating }): Promise<{ items: RoomPlexSummary[]; total: number; page: number; pageSize: number }> {
    const params = new URLSearchParams({ rating: request.rating, ...("query" in request ? { q: request.query } : { libraryId: request.libraryId, page: String(request.page), sort: request.sort }) });
    return this.request(`/alexa/plex/library?${params}`, {}, 20_000);
  }

  plexItem(id: string): Promise<{ item: RoomPlexItem } | { show: RoomPlexShow }> {
    return this.request(`/alexa/plex/items/${encodeURIComponent(id)}`, {}, 20_000);
  }

  plexPoster(id: string): ImageSource | null {
    return this.artSource(`/api/alexa/plex/items/${encodeURIComponent(id)}/poster`);
  }

  /** Starts a movie or an episode on the room's Echo: from `startSeconds`, or else from its saved place. */
  playPlex(name: string, request: { itemId: string; startSeconds?: number }): Promise<{ via: string; error?: string }> {
    return this.request(`${room(name)}/plex`, { method: "POST", body: JSON.stringify(request) }, 30_000);
  }

  /** Every Alexa timer on the account, each with the room it belongs to. */
  timers(): Promise<RoomTimers> {
    return this.request("/alexa/timers");
  }

  /** The skills' spoken names, for the badge naming what plays; none when the server doesn't say. */
  async skillNames(): Promise<SkillNames> {
    const answer = await this.request<{ invocations?: Partial<Record<AlexaSkill, string | null>> }>("/alexa/home-assistant");
    const said = answer.invocations ?? {};
    return { music: skillName(said.music), video: skillName(said.video), books: skillName(said.books), movies: skillName(said.movies) };
  }

  artSource(url: string | null | undefined): ImageSource | null {
    const resolved = roomArtUri(this.instanceUrl, url);
    if (!resolved) return null;
    let source = this.art.get(resolved.uri);
    if (!source) {
      source = { uri: resolved.uri, ...(resolved.signed && this.accessToken ? { headers: { Authorization: `Bearer ${this.accessToken}`, [ROOM_REMOTE_HEADER]: "1" } } : {}) };
      if (this.art.size > 200) this.art.clear();
      this.art.set(resolved.uri, source);
    }
    return source;
  }
}
