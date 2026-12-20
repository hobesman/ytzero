import { ApiError, type ImageSource } from "../api";
import type { MusicSeed } from "../music/musicApi";
import type {
  AlexaRooms, AlexaSkill, RoomAction, RoomHistoryItem, RoomTimers, RoomUpcoming,
} from "../../../../shared/room/roomTypes";

export type {
  AlexaRoom, AlexaRooms, AlexaSkill, RoomAction, RoomCurrent, RoomHistoryItem, RoomPendingPlay, RoomTimer, RoomTimers, RoomUpcoming,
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

  /** Asks the room's Echo to play a video, a channel or a playlist. */
  playVideo(name: string, request: RoomVideoRequest): Promise<{ via?: string; error?: string }> {
    return this.request(`${room(name)}/video`, { method: "POST", body: JSON.stringify(request) }, 30_000);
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
      source = { uri: resolved.uri, ...(resolved.signed && this.accessToken ? { headers: { Authorization: `Bearer ${this.accessToken}` } } : {}) };
      if (this.art.size > 200) this.art.clear();
      this.art.set(resolved.uri, source);
    }
    return source;
  }
}
