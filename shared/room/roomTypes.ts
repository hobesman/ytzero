/**
 * The Alexa rooms API's answers, as the web room page and the phone app's
 * room mode read them. Types only: each client has its own HTTP layer.
 */

/** Which skill, or Home Assistant, a room's screen is showing. */
export type RoomOrigin = "music" | "video" | "books" | "movies" | "home-assistant";
export type AlexaSkill = "music" | "video" | "books" | "movies";

/** Where a book is, for Hoban Books: its chapter and the whole book. Milliseconds, worked out when the response was sent. */
export type RoomBookProgress = {
  bookId: string; author: string; chapterTitle: string | null; chapterIndex: number | null; chapterCount: number;
  chapterPositionMs: number | null; chapterDurationMs: number | null; bookPositionMs: number; bookDurationMs: number;
};

/** What the room's screen should show, as `GET /api/alexa/rooms` works it out. */
export type RoomCurrent = {
  origin: RoomOrigin;
  /** Our skills: the song's or video's ID, or the book's Audiobookshelf ID. */
  videoId?: string | null;
  /** Our skills: playing, paused, stopped, finished, failed. Home Assistant: playing, paused. */
  state: string;
  title: string | null;
  artist: string | null;
  art: string | null;
  durationMs: number | null;
  /** Worked out when the response was sent. */
  positionMs: number | null;
  /** For a book, positionMs and durationMs are the chapter's; this has the whole book. */
  book?: RoomBookProgress | null;
  /** Home Assistant's input name (Local Speaker…); null for our skills. */
  source: string | null;
};

export type RoomNowPlaying = {
  skill: AlexaSkill; videoId: string; title: string; artist: string; art: string; durationMs: number | null;
  state: string; offsetMs: number; startedAt: string | null; positionMs: number; updatedAt: string; book?: RoomBookProgress | null;
};

/** A play sent to an Echo that it hasn't started yet. */
export type RoomPendingPlay = {
  skill: AlexaSkill; videoId: string; title: string; artist: string; art: string; durationMs: number | null; requestedAt: string;
};

export type RoomHomeAssistant = {
  entity: string;
  error: string | null;
  state?: string;
  title?: string | null;
  artist?: string | null;
  art?: string | null;
  /** 0 to 1. */
  volume?: number | null;
  muted?: boolean | null;
  changedAt?: string | null;
  /** The Echo lets Home Assistant move within what it plays. */
  canSeek?: boolean;
};

export type RoomDevice = {
  skill: AlexaSkill; deviceId: string; room: string | null; pairedAt: string | null; lastSeenAt: string;
  nowPlaying: RoomNowPlaying | null; pending: RoomPendingPlay | null;
};

export type AlexaRoom = {
  room: string;
  nowPlaying: RoomNowPlaying | null;
  pending: RoomPendingPlay | null;
  /** Chosen songs passed over in the last few minutes because YouTube wouldn't provide them. Absent from a server too old to say. */
  skipped?: { videoId: string; title: string; artist: string }[];
  homeAssistant: RoomHomeAssistant | null;
  current: RoomCurrent | null;
  devices: RoomDevice[];
};

export type AlexaRooms = {
  serverTime: string;
  rooms: AlexaRoom[];
  unpaired: RoomDevice[];
  pairing: { room: string; expiresAt: string; claimed: AlexaSkill[] } | null;
};

export type RoomAction = { action: "pause" } | { action: "resume" } | { action: "next" } | { action: "previous" } | { action: "volume"; volume: number }
  /** Seconds forward, or back when negative. */
  | { action: "skip"; seconds: number }
  /** A place to jump to, in seconds: in the song or video, or in the whole book. */
  | { action: "seek"; seconds: number };

/** A room's recent plays, newest first. */
export type RoomHistoryItem = { skill: AlexaSkill; itemId: string; title: string; artist: string; art: string; playedAt: string };
/** What the room's music plays next: a saved queue's songs, or the one song a station has picked. */
export type RoomUpcoming = { playing: boolean; station: boolean; songs: { videoId: string; title: string; artist: string; art: string; durationMs: number | null }[] };

/** The videos waiting after the one the room plays; `continues` is what goes on once they have played. */
export type RoomVideoQueue = {
  playing: boolean; continues: "playlist" | "shuffle" | null;
  videos: { videoId: string; title: string; channel: string; art: string; durationMs: number | null }[];
};

/** Counting down, held, or gone off in the last half hour. */
export type RoomTimerStatus = "running" | "paused" | "ended";

/**
 * One Alexa timer on the account, as `GET /api/alexa/timers` reports it, by way
 * of Home Assistant's Alexa Media Player.
 */
export type RoomTimer = {
  id: string;
  /** The Echo's entity, and the name Home Assistant gives it ("Kitchen Dot"). */
  entity: string | null;
  device: string | null;
  /** The room that owns the Echo, when one does. */
  room: string | null;
  /** The name it was set with ("Cookie"), or null when it was set without one. */
  label: string | null;
  status: RoomTimerStatus;
  /** What it was set for, so a screen can show how far through it is. */
  durationMs: number | null;
  /** When it fires, in epoch milliseconds: a screen counts down to this on its own clock. */
  triggerTime: number | null;
  /** What is left on a paused timer; null otherwise. */
  pausedMs: number | null;
  /** When it went off, for a timer that has. */
  endedAt: number | null;
};

export type RoomTimers = { enabled: boolean; reason?: string; serverTime?: string; timers: RoomTimer[] };

/** A book from Audiobookshelf in a list. Seconds. */
export type RoomBookSummary = {
  id: string; libraryId: string; title: string; author: string; seriesName: string | null; duration: number; numChapters: number;
  progress: { currentTime: number; progress: number; isFinished: boolean } | null;
};

/** The library's order: newest added, a shuffle, or by title. */
export type RoomLibrarySort = "newest" | "random" | "title";

export type RoomBookChapter = { index: number; start: number; end: number; title: string };

export type RoomBook = {
  id: string; libraryId: string; title: string; subtitle: string | null; author: string; narrator: string | null;
  /** The publisher's blurb as plain text; null when there is none, absent from a server too old to send it. */
  description?: string | null;
  series: { id: string; name: string; sequence: string | null }[]; duration: number; files: number; chapters: RoomBookChapter[];
  progress: { currentTime: number; progress: number; isFinished: boolean; lastUpdate: number } | null;
};

/** The book queued for a room, which "ask hoban books to play my book" plays. */
export type RoomQueuedBook = { room: string; bookId: string; title: string; startSeconds: number | null; savedAt: string };

/** Hoban Plex: Plex's movie and TV libraries, as the rooms API lists them. */
export type RoomPlexSort = "newest" | "title";
/** The highest age rating to list; each includes those below it, movie and TV alike ("pg" is G, PG, TV-Y to TV-PG). */
export type RoomPlexRating = "g" | "pg" | "pg13" | "r" | "all";
export interface RoomPlexLibrary { id: string; type: "movie" | "show"; title: string }
/** A movie, show or episode in a list. Times are seconds. */
export interface RoomPlexSummary {
  id: string; type: "movie" | "show" | "episode"; title: string; year: number | null; showTitle: string | null;
  duration: number; viewOffset: number; watched: boolean; leafCount: number; viewedLeafCount: number;
}
/** A movie or an episode, with where it would resume and its chapters. */
export interface RoomPlexItem {
  id: string; type: "movie" | "episode"; title: string; year: number | null; show: { id: string; title: string } | null;
  season: number | null; episode: number | null; duration: number; viewOffset: number; watched: boolean; resumeAt: number;
  chapters: { index: number; title: string; start: number; end: number }[]; overview?: string;
}
export interface RoomPlexShow extends RoomPlexSummary { overview: string; nextUpId: string | null; seasons: { season: number; episodes: RoomPlexItem[] }[] }
