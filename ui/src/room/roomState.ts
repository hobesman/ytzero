import type { AlexaRoom } from "./roomApi";
import { img } from "../img";
import type { RoomDisplay } from "../../../shared/room/roomState";

/**
 * The room page's state logic, kept free of React so it can be tested. What
 * the phone app's room mode shares (live progress, which source to name,
 * whether a command has taken effect, how often to ask the server) lives in
 * shared/room/roomState.ts; this adds what only the web page needs.
 */
export * from "../../../shared/room/roomState";

/** The page dims to its idle screen after this long untouched with nothing playing. */
export const IDLE_AFTER_MS = 60_000;

export function isIdle(display: RoomDisplay, lastTouchAt: number, now: number, waiting: boolean): boolean {
  if (waiting || display.kind === "starting" || display.kind === "playing") return false;
  return now - lastTouchAt >= IDLE_AFTER_MS;
}

/** The tablet's own time zone: the kitchen's clock, whatever the server's clock is in. */
export function deviceTimeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
  } catch {
    return undefined;
  }
}

/** The room this tablet shows when none is in the address. */
export const ROOM_STORAGE_KEY = "ytzero_room_page_room";
/** Whether this tablet shows lyrics in place of the browser. */
export const ROOM_LYRICS_KEY = "ytzero_room_page_lyrics";

export function storedRoom(storage: Pick<Storage, "getItem"> | null): string | null {
  try {
    return storage?.getItem(ROOM_STORAGE_KEY)?.trim() || null;
  } catch {
    return null;
  }
}

/** The path for a room: `/room/Living%20Room`, with an optional tab. */
export function roomPath(name: string, tab?: string): string {
  return `/room/${encodeURIComponent(name)}${tab ? `/${tab}` : ""}`;
}

const PROXIED_ART_HOSTS = ["ytimg.com", "ggpht.com", "googleusercontent.com", "youtube.com"];

/**
 * Where to load a now-playing picture from. YT Zero's image proxy only
 * fetches YouTube's hosts, so other services' art (Amazon Music's, from Home
 * Assistant) loads straight from its own https address.
 */
export function roomArtSource(url: string | null | undefined): string | null {
  if (!url) return null;
  let parsed: URL;
  try { parsed = new URL(url, "http://local.invalid"); } catch { return null; }
  if (parsed.origin === "http://local.invalid") return url;
  if (parsed.protocol !== "https:") return null;
  const host = parsed.hostname.toLowerCase();
  return PROXIED_ART_HOSTS.some((allowed) => host === allowed || host.endsWith(`.${allowed}`)) ? img(url) : url;
}

/** Which song to show lyrics for: a Hoban Music track by its video, or a song by name (Amazon Music through Home Assistant). */
export type RoomLyricsSong =
  | { kind: "track"; videoId: string; key: string }
  | { kind: "song"; artist: string; title: string; duration: number | null; key: string }
  /** A Hoban Tube video: its subtitles stand in for lyrics. */
  | { kind: "video"; videoId: string; key: string }
  /** A Hoban Books book: its read-aloud EPUB's sentences, when it has one. */
  | { kind: "book"; bookId: string; key: string }
  | null;

export function roomLyricsSong(room: AlexaRoom | null): RoomLyricsSong {
  const current = room?.current;
  if (!current?.title || current.state === "finished") return null;
  if (current.origin === "books") return current.book?.bookId ? { kind: "book", bookId: current.book.bookId, key: `book:${current.book.bookId}` } : null;
  const videoId = current.origin === "home-assistant" ? null : room?.nowPlaying?.videoId;
  if (current.origin === "video") return videoId ? { kind: "video", videoId, key: `video:${videoId}` } : null;
  if (videoId) return { kind: "track", videoId, key: `track:${videoId}` };
  if (!current.artist) return null;
  const duration = current.durationMs ? Math.round(current.durationMs / 1000) : null;
  return { kind: "song", artist: current.artist, title: current.title, duration, key: `song:${current.artist}|${current.title}` };
}

/** A shuffled copy, for playing a playlist in a random order that the queue can still show. */
export function shuffledCopy<T>(items: readonly T[], random: () => number = Math.random): T[] {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index--) {
    const other = Math.floor(random() * (index + 1));
    [copy[index], copy[other]] = [copy[other]!, copy[index]!];
  }
  return copy;
}
