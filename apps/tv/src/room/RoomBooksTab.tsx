import { useCallback, useEffect, useState, type ReactElement } from "react";
import { FlatList, StyleSheet, View } from "react-native";
import type { Translate } from "../i18n";
import { PhoneChip } from "../phone/PhoneChip";
import { PhoneChoiceSheet } from "../phone/PhoneChoiceSheet";
import { CONTINUE_AFTER_STOP_MS, CONTINUE_REFRESH_MS, withPlayingBook } from "../../../../shared/room/roomBooksLive";
import { clockDuration } from "../../../../shared/room/roomState";
import type { RoomApi, RoomBook, RoomBookSummary, RoomCurrent, RoomLibrarySort } from "./roomApi";
import { BOOK_SORTS, bookCurrentChapter, bookDetail, bookSavedAt, bookStarted, titleLength, withoutRepeats } from "./roomLibrary";
import {
  RoomChips, RoomCoverRow, RoomCoverTile, RoomDetailHead, RoomHeading, RoomHint, RoomLoading, RoomNote, RoomPageBar, RoomParagraph, RoomSearchField, RoomShelf, useLoad,
} from "./RoomLibraryParts";
import { fillRoom } from "./roomMessages";

/** A book's page, kept by RoomApp so that Back closes it. */
export type RoomBooksPage = { kind: "book"; id: string; title: string };

type Props = {
  api: RoomApi; roomName: string; t: Translate; visible: boolean;
  /** What the room plays now. */
  current: RoomCurrent | null;
  pages: RoomBooksPage[]; onOpen: (page: RoomBooksPage) => void; onBack: () => void;
  onPlay: (book: { id: string; title: string }, chapter?: number) => void;
};

const list = (rows: ReactElement[]) => <FlatList data={rows} keyExtractor={(row) => String(row.key)} renderItem={({ item }) => item}
  keyboardShouldPersistTaps="handled" contentContainerStyle={styles.list} initialNumToRender={8} windowSize={7} />;

/**
 * Room mode's Books tab, like the web room page's: the Alexa profile's books
 * in progress, the Audiobookshelf library with search, and a book's chapters.
 * A tap starts the book, or a chapter, on the room's Echo.
 */
export function RoomBooksTab({ api, roomName, t, visible, current, pages, onOpen, onBack, onPlay }: Props) {
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<RoomLibrarySort>("newest");
  const [sorting, setSorting] = useState(false);
  const [seen, setSeen] = useState(visible);
  if (visible && !seen) setSeen(true);
  const continuing = useLoad(useCallback(() => api.booksContinue(), [api]), seen);

  // Fetched again every so often while a book plays, and once its place is saved after it stops.
  const bookState = current?.origin === "books" ? `${current.book?.bookId ?? ""}:${current.state}` : "";
  const refresh = continuing.retry;
  useEffect(() => {
    if (!bookState || !seen) return;
    if (bookState.endsWith(":playing")) {
      const timer = setInterval(refresh, CONTINUE_REFRESH_MS);
      return () => clearInterval(timer);
    }
    const timer = setTimeout(refresh, CONTINUE_AFTER_STOP_MS);
    return () => clearTimeout(timer);
  }, [bookState, refresh, seen]);

  const playing = current?.origin === "books" && current.book && current.state !== "finished" ? current : null;
  const open = (book: { id: string; title: string }) => onOpen({ kind: "book", id: book.id, title: book.title });

  const top = pages.at(-1) ?? null;
  if (top) return <View style={styles.screen}>
    <RoomPageBar title={top.title} onBack={onBack} t={t} />
    <BookPage key={top.id} api={api} bookId={top.id} roomName={roomName} t={t} onPlay={onPlay}
      playingChapter={playing?.book?.bookId === top.id ? playing.book.chapterIndex : null} />
  </View>;

  const rows: ReactElement[] = [<RoomHint key="hint" text={fillRoom(t("roomBooksHint"), { room: roomName })} />];
  if (playing?.book) {
    const book = playing.book;
    const chapter = book.chapterIndex !== null
      ? fillRoom(t("roomBookChapterOf"), { chapter: book.chapterTitle || String(book.chapterIndex + 1), number: book.chapterIndex + 1, count: book.chapterCount }) : null;
    rows.push(<RoomCoverRow key="playing" icon="book" source={api.bookCover(book.bookId)} current
      title={`${fillRoom(t("roomBookPlayingIn"), { room: roomName })}: ${playing.title ?? ""}`}
      detail={[chapter, t("roomBookChaptersJump")].filter(Boolean).join(" · ")} onPress={() => open({ id: book.bookId, title: playing.title ?? "" })} />);
  }
  if (!query && continuing.data) {
    const books = withPlayingBook(continuing.data, current);
    rows.push(<RoomShelf key="continue" title={t("roomVideosContinue")}>
      {books.map((book) => <RoomCoverTile key={book.id} icon="book" source={api.bookCover(book.id)} title={book.title}
        detail={bookDetail(book, t)} progress={bookStarted(book)} onPress={() => open(book)} />)}
    </RoomShelf>);
  }
  rows.push(<Library key={`library:${query}:${sort}`} api={api} query={query} sort={sort} t={t} enabled={seen}
    onSort={() => setSorting(true)} onOpen={open} />);

  return <View style={styles.screen}>
    <RoomSearchField placeholder={t("roomBooksSearchPlaceholder")} query={query} onSearch={setQuery} t={t} />
    {list(rows)}
    {sorting ? <PhoneChoiceSheet<RoomLibrarySort> title={t("roomBooksSort")} t={t} value={sort}
      options={BOOK_SORTS.map((value) => ({ value, label: t(`roomBooksSort_${value}`) }))}
      onSelect={(value) => { setSort(value); setSorting(false); }} onClose={() => setSorting(false)} /> : null}
  </View>;
}

/**
 * The library a page at a time ("More" adds the next), or what a search finds.
 * Each page of a shuffle is shuffled afresh, so a book already shown is left out.
 */
function Library({ api, query, sort, t, enabled, onSort, onOpen }: {
  api: RoomApi; query: string; sort: RoomLibrarySort; t: Translate; enabled: boolean; onSort: () => void; onOpen: (book: RoomBookSummary) => void;
}) {
  const first = useLoad(useCallback(() => api.booksLibrary(query, 0, sort), [api, query, sort]), enabled);
  const [more, setMore] = useState<{ pages: number; books: RoomBookSummary[]; loading: boolean; failed: boolean }>({ pages: 1, books: [], loading: false, failed: false });
  const showMore = () => {
    setMore((state) => ({ ...state, loading: true, failed: false }));
    api.booksLibrary("", more.pages, sort).then(
      (page) => setMore((state) => ({ pages: state.pages + 1, books: [...state.books, ...page.books], loading: false, failed: false })),
      () => setMore((state) => ({ ...state, loading: false, failed: true })));
  };
  const heading = <RoomHeading title={query ? fillRoom(t("roomVideoResults"), { query }) : t("roomBooksLibrary")}
    trailing={query ? undefined : <PhoneChip label={t(`roomBooksSort_${sort}`)} onPress={onSort} />} />;
  if (first.failed) return <View>{heading}<RoomNote text={t("roomBooksLoadFailed")} onRetry={first.retry} t={t} /></View>;
  if (!first.data) return <View>{heading}<RoomLoading /></View>;
  const books = withoutRepeats([...first.data.books, ...(query ? [] : more.books)]);
  const hasMore = !query && more.pages * first.data.pageSize < first.data.total;
  return <View>
    {heading}
    {!books.length ? <RoomNote text={query ? t("roomBooksNoResults") : t("roomBooksEmpty")} t={t} /> : null}
    {books.map((book) => <RoomCoverRow key={book.id} icon="book" source={api.bookCover(book.id)} title={book.title}
      detail={[book.progress?.isFinished || bookStarted(book) !== null ? bookDetail(book, t) : null, book.author, titleLength(book.duration, t)].filter(Boolean).join(" · ")}
      progress={bookStarted(book)} onPress={() => onOpen(book)} />)}
    {more.failed ? <RoomNote text={t("roomBooksLoadFailed")} onRetry={showMore} t={t} /> : null}
    {more.loading ? <RoomLoading /> : hasMore ? <RoomChips chips={[{ label: t("roomBooksMore"), onPress: showMore }]} /> : null}
  </View>;
}

/** A book: play it (from where it was left), or one of its chapters. */
function BookPage({ api, bookId, roomName, t, onPlay, playingChapter }: {
  api: RoomApi; bookId: string; roomName: string; t: Translate; onPlay: (book: { id: string; title: string }, chapter?: number) => void;
  /** The chapter the room's Echo is playing, when it plays this book. */
  playingChapter: number | null;
}) {
  const found = useLoad(useCallback(() => api.book(bookId), [api, bookId]));
  if (found.failed) return <RoomNote text={t("roomBooksLoadFailed")} onRetry={found.retry} t={t} />;
  if (!found.data) return <RoomLoading />;
  const book: RoomBook = found.data;
  const saved = bookSavedAt(book);
  const series = book.series.map((item) => item.sequence ? `${item.name} #${item.sequence}` : item.name).join(", ");
  const marked = bookCurrentChapter(book, playingChapter);
  const rows: ReactElement[] = [
    <RoomDetailHead key="head" icon="book" source={api.bookCover(book.id)} title={book.title}
      detail={[book.author, series, titleLength(book.duration, t)].filter(Boolean).join(" · ")}>
      <RoomChips chips={[{ primary: true, onPress: () => onPlay(book),
        label: saved === null ? fillRoom(t("roomPlayIn"), { room: roomName }) : fillRoom(t("roomBookResumeIn"), { room: roomName, time: clockDuration(saved * 1000) }) }]} />
    </RoomDetailHead>,
  ];
  if (book.description) rows.push(<RoomParagraph key="description" text={book.description} />);
  if (book.chapters.length) {
    rows.push(<RoomHeading key="chapters" title={t("roomBookChapters")} hint={fillRoom(t("roomBookChaptersHint"), { room: roomName })} />);
    book.chapters.forEach((chapter) => rows.push(<RoomCoverRow key={`chapter:${chapter.index}`} icon="book" current={chapter.index === marked}
      title={chapter.title || fillRoom(t("roomBookChapterNumber"), { number: chapter.index + 1 })}
      detail={[clockDuration(chapter.start * 1000), titleLength(chapter.end - chapter.start, t), chapter.index === marked ? t("roomBookYouAreHere") : null].filter(Boolean).join(" · ")}
      onPress={() => onPlay(book, chapter.index)} />));
  }
  return list(rows);
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  list: { paddingBottom: 24 },
});
