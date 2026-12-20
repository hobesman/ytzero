import type { Translate } from "../i18n";
import type {
  RoomBook, RoomBookSummary, RoomLibrarySort, RoomPlexItem, RoomPlexRating, RoomPlexSort, RoomPlexSummary,
} from "../../../../shared/room/roomTypes";
import { fillRoom } from "./roomMessages";

/**
 * The Books and Plex tabs' wording and choices, as the web room page shows
 * them (ui/src/room/RoomBooksTab.tsx and RoomPlexTab.tsx), kept free of React.
 */

export const BOOK_SORTS: readonly RoomLibrarySort[] = ["newest", "random", "title"];
export const PLEX_SORTS: readonly RoomPlexSort[] = ["newest", "title"];
export const PLEX_RATINGS: readonly RoomPlexRating[] = ["g", "pg", "pg13", "r", "all"];
/** Without a choice, PG and TV-PG and under, as on the tablet. */
export const DEFAULT_PLEX_RATING: RoomPlexRating = "pg";

/** "10 h 4 min": a book's, movie's or episode's length. */
export function titleLength(seconds: number, t: Translate): string {
  const minutes = Math.round(seconds / 60);
  const hours = Math.floor(minutes / 60);
  return hours ? fillRoom(t("roomBookHoursMinutes"), { hours, minutes: minutes % 60 }) : fillRoom(t("roomBookMinutes"), { minutes });
}

/** How far through a book the profile is, 0 to 1; null when not started or finished. */
export function bookStarted(book: RoomBookSummary): number | null {
  return book.progress && !book.progress.isFinished && book.progress.progress > 0 ? Math.min(1, book.progress.progress) : null;
}

/** "Finished", "42%", or the author. */
export function bookDetail(book: RoomBookSummary, t: Translate): string {
  if (book.progress?.isFinished) return t("roomBookFinished");
  const progress = bookStarted(book);
  return progress !== null ? fillRoom(t("roomBookPercent"), { percent: Math.round(progress * 100) }) : book.author;
}

/** Where the book was left, in seconds, when it was started and not finished. */
export function bookSavedAt(book: Pick<RoomBook, "progress">): number | null {
  return book.progress && !book.progress.isFinished && book.progress.currentTime > 0 ? book.progress.currentTime : null;
}

/** The chapter to mark: the one the room plays, else the one holding the saved place; -1 for none. */
export function bookCurrentChapter(book: Pick<RoomBook, "chapters" | "progress">, playingChapter: number | null): number {
  if (playingChapter !== null) return playingChapter;
  const saved = bookSavedAt(book);
  return saved === null ? -1 : book.chapters.reduce((found, chapter, index) => chapter.start <= saved ? index : found, -1);
}

/** "S2 E5", or null for an episode Plex has no numbers for. */
export function episodeCode(item: Pick<RoomPlexItem, "season" | "episode">, t: Translate): string | null {
  return item.season !== null && item.episode !== null ? fillRoom(t("roomPlexEpisodeCode"), { season: item.season, episode: item.episode }) : null;
}

/** How far through a title the profile is, 0 to 1; null when not started or already watched. */
export function plexStarted(item: { duration: number; viewOffset: number; watched: boolean }): number | null {
  return !item.watched && item.viewOffset > 0 && item.duration > 0 ? Math.min(1, item.viewOffset / item.duration) : null;
}

/** A movie's, show's or episode's line under its title in a list. */
export function plexDetail(item: RoomPlexSummary | RoomPlexItem, t: Translate): string {
  const progress = plexStarted(item);
  if (progress !== null) return fillRoom(t("roomPlexPercent"), { percent: Math.round(progress * 100) });
  if (item.type === "show" && "leafCount" in item) {
    const left = item.leafCount - item.viewedLeafCount;
    return item.watched ? t("roomPlexWatched") : left < item.leafCount ? fillRoom(t("roomPlexUnwatched"), { count: left }) : fillRoom(t("roomPlexEpisodes"), { count: item.leafCount });
  }
  if (item.type === "episode") {
    const show = "show" in item ? item.show?.title : item.showTitle;
    return [show, "season" in item ? episodeCode(item, t) : null].filter(Boolean).join(" · ");
  }
  return item.watched ? t("roomPlexWatched") : item.year ? String(item.year) : "";
}

/** How each level reads in a movie library, a TV one, and a search across both. */
const RATING_NAMES: Record<Exclude<RoomPlexRating, "all">, { movie: string; show: string }> = {
  g: { movie: "G", show: "TV-G" }, pg: { movie: "PG", show: "TV-PG" }, pg13: { movie: "PG-13", show: "TV-14" }, r: { movie: "R", show: "TV-MA" },
};

export function plexRatingLabel(level: RoomPlexRating, kind: "movie" | "show" | null, t: Translate): string {
  if (level === "all") return t("roomPlexRatingAny");
  const names = RATING_NAMES[level];
  return fillRoom(t("roomPlexRatingUpTo"), { rating: kind ? names[kind] : `${names.movie} / ${names.show}` });
}

/** A season's name: "Season 2", or "Specials" for season 0. */
export function seasonLabel(number: number, t: Translate): string {
  return number === 0 ? t("roomPlexSpecials") : fillRoom(t("roomPlexSeason"), { number });
}

/** The list a page at a time, with a later page's items already shown left out (a shuffle reshuffles each page). */
export function withoutRepeats<T extends { id: string }>(items: readonly T[]): T[] {
  const seen = new Set<string>();
  return items.filter((item) => !seen.has(item.id) && Boolean(seen.add(item.id)));
}
