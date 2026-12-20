import { describe, expect, test } from "bun:test";
import { translator } from "../i18n";
import type { RoomBookSummary, RoomPlexItem, RoomPlexSummary } from "../../../../shared/room/roomTypes";
import {
  bookCurrentChapter, bookDetail, episodeCode, plexDetail, plexRatingLabel, seasonLabel, titleLength, withoutRepeats,
} from "./roomLibrary";

const t = translator("en");
const book = (progress: RoomBookSummary["progress"]): RoomBookSummary => ({
  id: "b", libraryId: "l", title: "Book", author: "Author", seriesName: null, duration: 3600, numChapters: 3, progress,
});
const chapters = [{ index: 0, start: 0, end: 100, title: "One" }, { index: 1, start: 100, end: 200, title: "Two" }, { index: 2, start: 200, end: 300, title: "Three" }];

describe("room library wording", () => {
  test("lengths", () => {
    expect(titleLength(36_240, t)).toBe("10 h 4 min");
    expect(titleLength(1_500, t)).toBe("25 min");
  });

  test("a book's line: finished, how far, or its author", () => {
    expect(bookDetail(book(null), t)).toBe("Author");
    expect(bookDetail(book({ currentTime: 900, progress: 0.25, isFinished: false }), t)).toBe("25% listened");
    expect(bookDetail(book({ currentTime: 3600, progress: 1, isFinished: true }), t)).toBe(t("roomBookFinished"));
  });

  test("the chapter to mark: the one playing, else the saved place's", () => {
    const saved = { chapters, progress: { currentTime: 150, progress: 0.5, isFinished: false, lastUpdate: 0 } };
    expect(bookCurrentChapter(saved, null)).toBe(1);
    expect(bookCurrentChapter(saved, 2)).toBe(2);
    expect(bookCurrentChapter({ chapters, progress: null }, null)).toBe(-1);
  });

  test("Plex lines", () => {
    const show: RoomPlexSummary = { id: "s", type: "show", title: "Show", year: 2020, showTitle: null, duration: 0, viewOffset: 0, watched: false, leafCount: 10, viewedLeafCount: 4 };
    expect(plexDetail(show, t)).toBe("Unwatched: 6");
    expect(plexDetail({ ...show, viewedLeafCount: 0 }, t)).toBe("Episodes: 10");
    const episode: RoomPlexItem = { id: "e", type: "episode", title: "Pilot", year: null, show: { id: "s", title: "Show" }, season: 1, episode: 2,
      duration: 1000, viewOffset: 0, watched: false, resumeAt: 0, chapters: [] };
    expect(plexDetail(episode, t)).toBe("Show · S1 E2");
    expect(plexDetail({ ...episode, viewOffset: 500 }, t)).toBe("50% watched");
    expect(episodeCode({ season: null, episode: 3 }, t)).toBeNull();
    expect(seasonLabel(0, t)).toBe(t("roomPlexSpecials"));
  });

  test("ratings read as the library's kind", () => {
    expect(plexRatingLabel("pg", "movie", t)).toContain("PG");
    expect(plexRatingLabel("pg13", "show", t)).toContain("TV-14");
    expect(plexRatingLabel("r", null, t)).toContain("R / TV-MA");
  });

  test("a later page's repeats are left out", () => {
    expect(withoutRepeats([{ id: "a" }, { id: "b" }, { id: "a" }]).map((item) => item.id)).toEqual(["a", "b"]);
  });
});
