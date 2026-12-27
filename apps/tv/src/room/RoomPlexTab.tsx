import { useCallback, useEffect, useState, type ReactElement } from "react";
import { FlatList, StyleSheet, View } from "react-native";
import type { Translate } from "../i18n";
import { PhoneChip } from "../phone/PhoneChip";
import { PhoneChoiceSheet } from "../phone/PhoneChoiceSheet";
import { clockDuration } from "../../../../shared/room/roomState";
import type { RoomApi, RoomCurrent, RoomPlexItem, RoomPlexLibrary, RoomPlexRating, RoomPlexShow, RoomPlexSort, RoomPlexSummary } from "./roomApi";
import {
  DEFAULT_PLEX_RATING, PLEX_RATINGS, PLEX_SORTS, episodeCode, plexDetail, plexRatingLabel, plexStarted, seasonLabel, titleLength, withoutRepeats,
} from "./roomLibrary";
import {
  RoomChips, RoomCoverRow, RoomCoverTile, RoomDetailHead, RoomHeading, RoomHint, RoomLoading, RoomNote, RoomPageBar, RoomParagraph, RoomSearchField, RoomShelf, useLoad,
} from "./RoomLibraryParts";
import { fillRoom } from "./roomMessages";

/** A movie's or a show's page, kept by RoomApp so that Back closes it. */
export type RoomPlexPage = { kind: "item"; id: string; title: string };

type Play = (item: { id: string; title: string }, startSeconds?: number) => void;

type Props = {
  api: RoomApi; roomName: string; t: Translate; visible: boolean;
  libraries: RoomPlexLibrary[];
  /** What the room plays now. */
  current: RoomCurrent | null;
  pages: RoomPlexPage[]; onOpen: (page: RoomPlexPage) => void; onBack: () => void;
  onPlay: Play;
};

const list = (rows: ReactElement[]) => <FlatList data={rows} keyExtractor={(row) => String(row.key)} renderItem={({ item }) => item}
  keyboardShouldPersistTaps="handled" contentContainerStyle={styles.list} initialNumToRender={8} windowSize={7} />;

type Picking = "library" | "rating" | "sort" | null;

/**
 * Room mode's Plex tab, like the web room page's: what Plex has on deck for
 * the Alexa profile, the movie and TV libraries with search, a movie's
 * chapters and a show's seasons. A tap starts a title on the room's Echo.
 */
export function RoomPlexTab({ api, roomName, t, visible, libraries, current, pages, onOpen, onBack, onPlay }: Props) {
  const [query, setQuery] = useState("");
  const [rating, setRating] = useState<RoomPlexRating>(DEFAULT_PLEX_RATING);
  const [sort, setSort] = useState<RoomPlexSort>("newest");
  const [chosenLibrary, setLibrary] = useState<string | null>(null);
  const [picking, setPicking] = useState<Picking>(null);
  const [seen, setSeen] = useState(visible);
  if (visible && !seen) setSeen(true);
  const deck = useLoad(useCallback(() => api.plexOnDeck(rating), [api, rating]), seen);
  // Plex moves a title along On Deck once its place is saved: fetched again when the room starts or stops one.
  const playingId = current?.origin === "movies" && current.state !== "finished" ? current.videoId ?? null : null;
  const deckKey = current?.origin === "movies" ? `${current.videoId ?? ""}:${current.state}` : "";
  const refreshDeck = deck.retry;
  useEffect(() => { if (deckKey && seen) refreshDeck(); }, [deckKey, refreshDeck, seen]);

  const libraryId = libraries.find((library) => library.id === chosenLibrary)?.id ?? libraries[0]?.id ?? "";
  const kind = query ? null : libraries.find((library) => library.id === libraryId)?.type ?? null;
  const open = (item: { id: string; title: string }) => onOpen({ kind: "item", id: item.id, title: item.title });

  const top = pages.at(-1) ?? null;
  if (top) return <View style={styles.screen}>
    <RoomPageBar title={top.title} onBack={onBack} t={t} />
    <ItemPage key={top.id} api={api} itemId={top.id} roomName={roomName} t={t} onPlay={onPlay} playingId={playingId} />
  </View>;

  const rows: ReactElement[] = [<RoomHint key="hint" text={fillRoom(t("roomPlexHint"), { room: roomName })} />];
  if (!query && deck.data?.length) rows.push(<RoomShelf key="deck" title={t("roomPlexOnDeck")}>
    {deck.data.map((item) => <RoomCoverTile key={item.id} icon="film" poster source={api.plexPoster(item.id)} title={item.title}
      detail={plexDetail(item, t)} progress={plexStarted(item)} onPress={() => open(item)} />)}
  </RoomShelf>);
  const pickers = [
    ...(!query && libraries.length > 1 ? [{ label: libraries.find((library) => library.id === libraryId)?.title ?? t("roomPlexLibrary"), onPress: () => setPicking("library") }] : []),
    { label: plexRatingLabel(rating, kind, t), onPress: () => setPicking("rating") },
    ...(!query ? [{ label: t(`roomPlexSort_${sort}`), onPress: () => setPicking("sort") }] : []),
  ];
  if (libraryId || query) rows.push(<Library key={`library:${query}:${libraryId}:${sort}:${rating}`} api={api} query={query} libraryId={libraryId} sort={sort}
    rating={rating} t={t} enabled={seen} title={query ? fillRoom(t("roomVideoResults"), { query }) : libraries.find((library) => library.id === libraryId)?.title ?? t("roomPlexLibrary")}
    pickers={pickers} onOpen={open} />);

  return <View style={styles.screen}>
    <RoomSearchField placeholder={t("roomPlexSearchPlaceholder")} query={query} onSearch={setQuery} t={t} />
    {list(rows)}
    {picking === "library" ? <PhoneChoiceSheet<string> title={t("roomPlexLibrary")} t={t} value={libraryId}
      options={libraries.map((library) => ({ value: library.id, label: library.title }))}
      onSelect={(value) => { setLibrary(value); setPicking(null); }} onClose={() => setPicking(null)} /> : null}
    {picking === "rating" ? <PhoneChoiceSheet<RoomPlexRating> title={t("roomPlexRating")} t={t} value={rating}
      options={PLEX_RATINGS.map((value) => ({ value, label: plexRatingLabel(value, kind, t) }))}
      onSelect={(value) => { setRating(value); setPicking(null); }} onClose={() => setPicking(null)} /> : null}
    {picking === "sort" ? <PhoneChoiceSheet<RoomPlexSort> title={t("roomPlexSort")} t={t} value={sort}
      options={PLEX_SORTS.map((value) => ({ value, label: t(`roomPlexSort_${value}`) }))}
      onSelect={(value) => { setSort(value); setPicking(null); }} onClose={() => setPicking(null)} /> : null}
  </View>;
}

/** One library a page at a time ("More" adds the next), or what a search finds across every library. */
function Library({ api, query, libraryId, sort, rating, t, enabled, title, pickers, onOpen }: {
  api: RoomApi; query: string; libraryId: string; sort: RoomPlexSort; rating: RoomPlexRating; t: Translate; enabled: boolean;
  title: string; pickers: { label: string; onPress: () => void }[]; onOpen: (item: RoomPlexSummary) => void;
}) {
  const first = useLoad(useCallback(() => api.plexLibrary(query ? { query, rating } : { libraryId, page: 0, sort, rating }), [api, libraryId, query, rating, sort]), enabled);
  const [more, setMore] = useState<{ pages: number; items: RoomPlexSummary[]; loading: boolean; failed: boolean }>({ pages: 1, items: [], loading: false, failed: false });
  const showMore = () => {
    setMore((state) => ({ ...state, loading: true, failed: false }));
    api.plexLibrary({ libraryId, page: more.pages, sort, rating }).then(
      (page) => setMore((state) => ({ pages: state.pages + 1, items: [...state.items, ...page.items], loading: false, failed: false })),
      () => setMore((state) => ({ ...state, loading: false, failed: true })));
  };
  const heading = <View>
    <RoomHeading title={title} />
    <RoomChips chips={pickers} />
  </View>;
  if (first.failed) return <View>{heading}<RoomNote text={t("roomPlexLoadFailed")} onRetry={first.retry} t={t} /></View>;
  if (!first.data) return <View>{heading}<RoomLoading /></View>;
  const items = withoutRepeats([...first.data.items, ...(query ? [] : more.items)]);
  const hasMore = !query && more.pages * first.data.pageSize < first.data.total;
  return <View>
    {heading}
    {!items.length ? <RoomNote text={query ? t("roomPlexNoResults") : t("roomPlexEmpty")} t={t} /> : null}
    {items.map((item) => <RoomCoverRow key={item.id} icon="film" poster source={api.plexPoster(item.id)} title={item.title}
      detail={plexDetail(item, t)} progress={plexStarted(item)} onPress={() => onOpen(item)} />)}
    {more.failed ? <RoomNote text={t("roomPlexLoadFailed")} onRetry={showMore} t={t} /> : null}
    {more.loading ? <RoomLoading /> : hasMore ? <RoomChips chips={[{ label: t("roomBooksMore"), onPress: showMore }]} /> : null}
  </View>;
}

/** Play (or resume from its place) and, once started, from the start. */
function playChips(item: RoomPlexItem, roomName: string, t: Translate, onPlay: Play) {
  const resume = item.resumeAt > 0 ? item.resumeAt : null;
  return [
    { primary: true, onPress: () => onPlay(item),
      label: resume === null ? fillRoom(t("roomPlayIn"), { room: roomName }) : fillRoom(t("roomPlexResumeIn"), { room: roomName, time: clockDuration(resume * 1000) }) },
    ...(resume !== null ? [{ label: t("roomPlexStartOver"), onPress: () => onPlay(item, 0) }] : []),
  ];
}

function ItemPage({ api, itemId, roomName, t, onPlay, playingId }: { api: RoomApi; itemId: string; roomName: string; t: Translate; onPlay: Play; playingId: string | null }) {
  const found = useLoad(useCallback(() => api.plexItem(itemId), [api, itemId]));
  if (found.failed) return <RoomNote text={t("roomPlexLoadFailed")} onRetry={found.retry} t={t} />;
  if (!found.data) return <RoomLoading />;
  return "show" in found.data
    ? <ShowPage api={api} show={found.data.show} roomName={roomName} t={t} onPlay={onPlay} playingId={playingId} />
    : <MoviePage api={api} item={found.data.item} roomName={roomName} t={t} onPlay={onPlay} playing={playingId === itemId} />;
}

/** A movie, or an episode opened on its own: play it, or from one of its chapters. */
function MoviePage({ api, item, roomName, t, onPlay, playing }: { api: RoomApi; item: RoomPlexItem; roomName: string; t: Translate; onPlay: Play; playing: boolean }) {
  const detail = [item.show?.title, episodeCode(item, t), item.year, titleLength(item.duration, t), item.watched ? t("roomPlexWatched") : null, playing ? t("roomPlexPlayingHere") : null];
  const at = item.resumeAt;
  const marked = item.chapters.reduce((found, chapter) => chapter.start <= at ? chapter.index : found, -1);
  const rows: ReactElement[] = [
    <RoomDetailHead key="head" icon="film" poster source={api.plexPoster(item.id)} title={item.title} detail={detail.filter(Boolean).join(" · ")}>
      <RoomChips chips={playChips(item, roomName, t, onPlay)} />
    </RoomDetailHead>,
  ];
  if (item.overview) rows.push(<RoomParagraph key="overview" text={item.overview} />);
  if (item.chapters.length > 1) {
    rows.push(<RoomHeading key="chapters" title={t("roomPlexChapters")} hint={fillRoom(t("roomPlexChaptersHint"), { room: roomName })} />);
    item.chapters.forEach((chapter) => rows.push(<RoomCoverRow key={`chapter:${chapter.index}`} icon="film" current={at > 0 && chapter.index === marked}
      title={chapter.title || fillRoom(t("roomPlexChapterNumber"), { number: chapter.index + 1 })}
      detail={[clockDuration(chapter.start * 1000), titleLength(chapter.end - chapter.start, t)].join(" · ")}
      onPress={() => onPlay(item, chapter.start)} />));
  }
  return list(rows);
}

/** A show: its next episode, and a season's episodes, each of which plays (or resumes) in the room. */
function ShowPage({ api, show, roomName, t, onPlay, playingId }: { api: RoomApi; show: RoomPlexShow; roomName: string; t: Translate; onPlay: Play; playingId: string | null }) {
  const episodes = show.seasons.flatMap((season) => season.episodes);
  const next = episodes.find((episode) => episode.id === show.nextUpId) ?? null;
  const [season, setSeason] = useState(() => next?.season ?? show.seasons.find((entry) => entry.season > 0)?.season ?? show.seasons[0]?.season ?? 0);
  const [picking, setPicking] = useState(false);
  const shown = show.seasons.find((entry) => entry.season === season) ?? show.seasons[0];
  const detail = [show.year, fillRoom(t("roomPlexEpisodes"), { count: show.leafCount }), show.watched ? t("roomPlexWatched") : null];
  const rows: ReactElement[] = [
    <RoomDetailHead key="head" icon="film" poster source={api.plexPoster(show.id)} title={show.title} detail={detail.filter(Boolean).join(" · ")}>
      {next ? <RoomChips chips={[{ primary: true, onPress: () => onPlay(next),
        label: fillRoom(t("roomPlexPlayNext"), { episode: episodeCode(next, t) ?? next.title, room: roomName }) }]} /> : null}
    </RoomDetailHead>,
  ];
  if (show.overview) rows.push(<RoomParagraph key="overview" text={show.overview} />);
  if (shown) {
    rows.push(<RoomHeading key="season" title={seasonLabel(shown.season, t)}
      trailing={show.seasons.length > 1 ? <PhoneChip label={t("roomPlexSeasonPick")} onPress={() => setPicking(true)} /> : undefined} />);
    shown.episodes.forEach((episode) => {
      const progress = plexStarted(episode);
      const marks = [episode.id === playingId ? t("roomPlexPlayingHere") : episode.id === next?.id ? t("roomPlexUpNext") : null,
        episode.watched ? t("roomPlexWatched") : progress !== null ? fillRoom(t("roomPlexPercent"), { percent: Math.round(progress * 100) }) : null];
      // A tap resumes an episode started; Start over plays it from the beginning.
      rows.push(<RoomCoverRow key={episode.id} icon="film" current={episode.id === (playingId ?? next?.id)}
        title={[episodeCode(episode, t), episode.title].filter(Boolean).join(" · ")}
        detail={[titleLength(episode.duration, t), ...marks].filter(Boolean).join(" · ")} progress={progress}
        trailing={episode.resumeAt > 0 ? <PhoneChip label={t("roomPlexStartOver")} onPress={() => onPlay(episode, 0)} /> : undefined}
        onPress={() => onPlay(episode)} />);
    });
  }
  return <View style={styles.screen}>
    {list(rows)}
    {picking ? <PhoneChoiceSheet<string> title={t("roomPlexSeasonPick")} t={t} value={String(shown?.season ?? season)}
      options={show.seasons.map((entry) => ({ value: String(entry.season), label: seasonLabel(entry.season, t) }))}
      onSelect={(value) => { setSeason(Number(value)); setPicking(false); }} onClose={() => setPicking(false)} /> : null}
  </View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  list: { paddingBottom: 24 },
});
