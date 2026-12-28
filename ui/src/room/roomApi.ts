import { http } from "../apiHttp";
import type { MusicSeed } from "../music/musicApi";
import type {
  RoomVideoQueue, RoomOrigin, AlexaSkill, RoomBookProgress, RoomCurrent, RoomNowPlaying, RoomPendingPlay, RoomHomeAssistant, RoomDevice, AlexaRoom, AlexaRooms, RoomAction, RoomHistoryItem, RoomUpcoming, RoomTimerStatus, RoomTimer, RoomTimers,
  RoomBookSummary, RoomLibrarySort, RoomBookChapter, RoomBook, RoomQueuedBook, RoomPlexSort, RoomPlexRating, RoomPlexLibrary, RoomPlexSummary, RoomPlexItem, RoomPlexShow,
} from "../../../shared/room/roomTypes";

/** The rooms API's answers are shared with the phone app's room mode. */
export type {
  RoomVideoQueue, RoomOrigin, AlexaSkill, RoomBookProgress, RoomCurrent, RoomNowPlaying, RoomPendingPlay, RoomHomeAssistant, RoomDevice, AlexaRoom, AlexaRooms, RoomAction, RoomHistoryItem, RoomUpcoming, RoomTimerStatus, RoomTimer, RoomTimers,
  RoomBookSummary, RoomLibrarySort, RoomBookChapter, RoomBook, RoomQueuedBook, RoomPlexSort, RoomPlexRating, RoomPlexLibrary, RoomPlexSummary, RoomPlexItem, RoomPlexShow,
} from "../../../shared/room/roomTypes";

/** A station the music skill can start: what the music pages play, less a single track. */
export type RoomSeed = Exclude<MusicSeed, { kind: "track" }>;

export type RoomQueue = { queueId: string; room: string; title: string; seed: RoomSeed | null; videoIds: string[]; savedAt: string };

/** A video by id; one YT Zero doesn't have (a search result) also carries the title and channel to ask the Echo for. */
export type RoomVideoRequest = { kind: "video"; videoId: string; title?: string; channel?: string } | { kind: "latest" | "shuffle"; channelId: string }
  | { kind: "playlist"; playlistId: string };

export type HomeAssistantPlayers = {
  enabled: boolean;
  reason?: string;
  /** `group`: an Alexa speaker group rather than one Echo. Absent from a server too old to say. */
  mediaPlayers: { entity: string; name: string | null; state: string; alexa: boolean; group?: boolean }[];
};

export type RoomPairResult = { room: string; entity: string; paired: AlexaSkill[]; failed: { skill: AlexaSkill; reason: string }[] };

const room = (name: string) => `/alexa/rooms/${encodeURIComponent(name)}`;

/** The Books tab's conversation with the server: Audiobookshelf, through YT Zero. */
export const roomBooksApi = {
  status: () => http<{ enabled: boolean; reason?: string; libraries: { id: string; name: string }[] }>("/alexa/books"),
  continueListening: async () => (await http<{ books: RoomBookSummary[] }>("/alexa/books/continue")).books,
  library: (query: string, page: number, sort: RoomLibrarySort = "newest") => http<{ books: RoomBookSummary[]; total: number; page: number; pageSize: number }>(
    `/alexa/books/library?${new URLSearchParams(query ? { q: query } : { page: String(page), sort })}`),
  book: async (id: string) => (await http<{ book: RoomBook }>(`/alexa/books/items/${encodeURIComponent(id)}`)).book,
  coverUrl: (id: string) => `/api/alexa/books/items/${encodeURIComponent(id)}/cover`,
  /** The book's sentences, each at its second in the audiobook, from its read-aloud EPUB; [] when it has none. */
  readAlong: async (id: string) => (await http<{ lines: { time: number; text: string }[] }>(`/alexa/books/items/${encodeURIComponent(id)}/readalong`)).lines,
  queued: async (name: string) => (await http<{ book: RoomQueuedBook | null }>(`${room(name)}/book`)).book,
  /** Queues a book for the room, from a chapter or its saved place, and starts it on the room's Echo. */
  play: (name: string, request: { bookId: string; chapter?: number }) =>
    http<{ book: RoomQueuedBook; error?: string }>(`${room(name)}/book`, { method: "PUT", body: JSON.stringify({ ...request, play: true }) }),
};

/** Hoban Plex for the room: Plex's movie and TV libraries, and starting a title on the room's Echo. */
export const roomPlexApi = {
  status: () => http<{ enabled: boolean; reason?: string; libraries: RoomPlexLibrary[] }>("/alexa/plex"),
  onDeck: async (rating: RoomPlexRating) => (await http<{ items: RoomPlexItem[] }>(`/alexa/plex/deck?rating=${rating}`)).items,
  library: (request: ({ query: string } | { libraryId: string; page: number; sort: RoomPlexSort }) & { rating: RoomPlexRating }) => http<{ items: RoomPlexSummary[]; total: number; page: number; pageSize: number }>(
    `/alexa/plex/library?${new URLSearchParams({ rating: request.rating, ...("query" in request ? { q: request.query } : { libraryId: request.libraryId, page: String(request.page), sort: request.sort }) })}`),
  item: (id: string) => http<{ item: RoomPlexItem } | { show: RoomPlexShow }>(`/alexa/plex/items/${encodeURIComponent(id)}`),
  posterUrl: (id: string) => `/api/alexa/plex/items/${encodeURIComponent(id)}/poster`,
  /** Starts a movie or an episode on the room's Echo: from `startSeconds`, or else from its saved place. */
  play: (name: string, request: { itemId: string; startSeconds?: number }) =>
    http<{ via: string; error?: string }>(`${room(name)}/plex`, { method: "POST", body: JSON.stringify(request) }),
};
const send = (method: string, body?: unknown): RequestInit => ({ method, body: body === undefined ? undefined : JSON.stringify(body) });

/** The room page's conversation with the server: the Alexa rooms API, signed in as the profile the skills play as. */
export const roomApi = {
  rooms: () => http<AlexaRooms>("/alexa/rooms"),
  control: (name: string, action: RoomAction) => http<{ via: string }>(`${room(name)}/control`, send("POST", action)),
  queue: async (name: string) => (await http<{ queue: RoomQueue | null }>(`${room(name)}/queue`)).queue,
  /** Saves the room's queue and starts it on the room's Echo. */
  playQueue: (name: string, queue: { title: string } & ({ videoIds: string[] } | { seed: RoomSeed })) =>
    http<{ queue: RoomQueue; error?: string }>(`${room(name)}/queue`, send("PUT", { ...queue, play: true })),
  /** "Play next" / "Add to queue" into what the room's Echo plays; with no music playing there, they start as its queue. */
  queueSongs: (name: string, songs: { title: string; videoIds: string[]; placement: "next" | "last" }) =>
    http<{ queue: RoomQueue; inserted?: true; error?: string }>(`${room(name)}/queue/songs`, send("POST", songs)),
  history: async (name: string, skill: AlexaSkill) => (await http<{ items: RoomHistoryItem[] }>(`${room(name)}/history?skill=${skill}`)).items,
  upcoming: (name: string) => http<RoomUpcoming>(`${room(name)}/upcoming`),
  replayQueue: (name: string) => http<{ via: string }>(`${room(name)}/queue/play`, send("POST")),
  playVideo: (name: string, request: RoomVideoRequest) => http<{ via: string }>(`${room(name)}/video`, send("POST", request)),
  /** The videos waiting after the one the room plays. */
  videoQueue: (name: string) => http<RoomVideoQueue>(`${room(name)}/video/queue`),
  /** "Play next" / "Add to queue" for a video or a playlist; with no video playing there, it plays. */
  queueVideo: (name: string, request: RoomVideoRequest, placement: "next" | "last") =>
    http<{ inserted?: true }>(`${room(name)}/video/queue`, send("POST", { ...request, placement })),
  unqueueVideo: (name: string, videoId: string) => http<RoomVideoQueue>(`${room(name)}/video/queue/${encodeURIComponent(videoId)}`, send("DELETE")),
  homeAssistant: (all = false) => http<HomeAssistantPlayers>(`/alexa/home-assistant${all ? "?all=1" : ""}`),
  /** Every Alexa timer running on the account, each with the room it belongs to. */
  timers: () => http<RoomTimers>("/alexa/timers"),
  setEntity: (name: string, entity: string | null) => http<{ room: string; entity: string | null }>(`${room(name)}/entity`, send("PUT", { entity })),
  pair: (name: string) => http<RoomPairResult>(`${room(name)}/pair`, send("POST")),
  /** Keeps a wall tablet signed in: extends this browser's session by another full lifetime. */
  renewSession: () => http<{ ok: true; renewed: boolean }>("/auth/session/renew", send("POST"), { suppressAuthenticationNavigation: true }),
};
