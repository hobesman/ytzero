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
