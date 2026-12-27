import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Heart, ListEnd, ListMusic, ListStart, Play, Radio, RotateCcw, Shuffle, Sparkles } from "lucide-react";
import { formatSongCount, useI18n } from "../i18n";
import { parseAppTimestamp } from "../dateTime";
import { Alert, Button, SectionHeader } from "../components/ui";
import {
  musicApi, type MusicAlbum, type MusicAlbumPage, type MusicArtist, type MusicArtistPage, type MusicGenre, type MusicGenrePage, type MusicPlaylist,
  type MusicPlaylistPage, type MusicTrack, type MusicUserPlaylist, type MusicUserPlaylistPage,
} from "../music/musicApi";
import {
  MusicAlbumCard, MusicArtistCard, MusicDetailHeader, MusicGenreTile, MusicNote, MusicPlaylistCard, MusicShelf, MusicTrackList, MusicUserPlaylistCard,
  albumDetail, useMusicData,
} from "../music/MusicParts";
import { roomApi, type RoomCurrent, type RoomQueue, type RoomSeed } from "./roomApi";
import { deviceTimeZone, roomPath, shuffledCopy } from "./roomState";
import type { RoomAsk } from "./RoomReplaceSheet";
import type { RoomCommand } from "./useRoomState";
import { RoomSearchBox } from "./RoomSearchBox";
import SearchCorrectionNote from "../components/SearchCorrectionNote";
import { searchParams } from "../searchMode";
import { RoomMusicQueue } from "./RoomQueueView";
import "../pages/MusicPage.css";

type QueueRequest = { title: string } & ({ videoIds: string[] } | { seed: RoomSeed });
/** How long "Playing next" stays up. */
const NOTICE_MS = 4000;

/** Starting music in the room: saves the room's queue with play: true, shown as pending until the Echo takes it. */
function useRoomMusic(roomName: string, homeRoom: string, onCommand: RoomCommand, ask: RoomAsk, onQueued: () => void) {
  const navigate = useNavigate();
  const { t } = useI18n();
  const [failure, setFailure] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);
  const start = useCallback((queue: QueueRequest) => {
    setFailure(null);
    setNotice(null);
    void onCommand(roomName, "play", async () => {
      const saved = await roomApi.playQueue(roomName, queue);
      onQueued();
      if (saved.error) throw new Error(saved.error);
    }).then((error) => { if (error) setFailure(t("roomCommandFailed", { room: roomName, error })); });
  }, [onCommand, onQueued, roomName, t]);
  /**
   * "Play next" / "Add to queue": the songs go into what the room's Echo
   * plays, or start there when nothing does. Not a pending command: an
   * insert changes nothing on screen until the song comes up.
   */
  const insert = useCallback((tracks: MusicTrack[], placement: "next" | "last", title: string) => {
    setFailure(null);
    setNotice(null);
    roomApi.queueSongs(roomName, { title, videoIds: tracks.map((track) => track.videoId), placement }).then((saved) => {
      onQueued();
      if (saved.error) setFailure(t("roomCommandFailed", { room: roomName, error: saved.error }));
      else if (saved.inserted) setNotice(placement === "next" ? t("musicQueuedNext") : t("musicQueuedLast"));
    }, (error: unknown) => setFailure(t("roomCommandFailed", { room: roomName, error: error instanceof Error ? error.message : String(error) })));
  }, [onQueued, roomName, t]);
  /** Asks first when the room is already playing; `songs` are what "Play next" and "Add to queue" would add, for a request that has them. */
  const play = (queue: QueueRequest, songs?: MusicTrack[], title = queue.title) => ask({
    title, play: () => start(queue), ...(songs?.length ? { queue: (placement: "next" | "last") => insert(songs, placement, title) } : {}),
  });
  const enqueue = (tracks: MusicTrack[], placement: "next" | "last", title: string) => ask({
    title, queueing: placement, queue: (chosen) => insert(tracks, chosen, title),
    play: () => start({ title, videoIds: tracks.map((track) => track.videoId) }),
  });
  const playTracks = (tracks: MusicTrack[], title: string) => play({ title, videoIds: tracks.map((track) => track.videoId) }, tracks);
  const open = (path: string) => navigate(roomPath(homeRoom, `music/${path}`));
  return {
    t, play, enqueue, failure, notice,
    /** One song's Play next / Add to queue in the room, from its ⋮: two deliberate taps, so nothing is asked. */
    queueSong: (track: MusicTrack, placement: "next" | "last") => insert([track], placement, track.title),
    playTracks,
    /** One song, on its own. */
    playSong: (track: MusicTrack) => playTracks([track], track.title),
    /** A list from the song tapped in it; only that song goes into the queue when asked to. */
    playFrom: (tracks: MusicTrack[], from: number, title: string) =>
      play({ title, videoIds: tracks.slice(from).map((track) => track.videoId) }, tracks.slice(from, from + 1), tracks[from]?.title),
    openAlbum: (album: MusicAlbum) => open(`album/${encodeURIComponent(album.browseId)}`),
    openArtist: (artist: MusicArtist) => open(`artist/${encodeURIComponent(artist.channelId)}`),
    openGenre: (genre: MusicGenre) => open(`genre/${encodeURIComponent(genre.id)}`),
    openPlaylist: (playlist: MusicPlaylist) => open(`playlist/${encodeURIComponent(playlist.playlistId)}`),
    openMine: (playlist: MusicUserPlaylist) => open(`mine/${encodeURIComponent(playlist.id)}`),
    openQueue: () => open("queue"),
    search: (query: string, exact = false) => open(`search${searchParams(query, exact)}`),
  };
}
type RoomMusic = ReturnType<typeof useRoomMusic>;

function PlayInRoom({ roomName, onClick, icon = <Play />, label }: { roomName: string; onClick: () => void; icon?: ReactNode; label?: string }) {
  const { t } = useI18n();
  return <Button size="lg" variant="primary" leadingIcon={icon} onClick={onClick}>{label ?? t("roomPlayIn", { room: roomName })}</Button>;
}

/** An album's or playlist's songs, after the song playing in the room or after its other queued songs. */
function QueueInRoom({ music, tracks, title }: { music: RoomMusic; tracks: MusicTrack[]; title: string }) {
  if (!tracks.length) return null;
  return <>
    <Button size="lg" leadingIcon={<ListStart />} onClick={() => music.enqueue(tracks, "next", title)}>{music.t("musicPlayNext")}</Button>
    <Button size="lg" leadingIcon={<ListEnd />} onClick={() => music.enqueue(tracks, "last", title)}>{music.t("musicAddToQueue")}</Button>
  </>;
}

/** Plays a playlist's songs in the room in a random order, as its queue. */
function ShuffleInRoom({ roomName, tracks, title, onPlay }: { roomName: string; tracks: MusicTrack[]; title: string; onPlay: (tracks: MusicTrack[], title: string) => void }) {
  const { t } = useI18n();
  return <Button size="lg" leadingIcon={<Shuffle />} onClick={() => onPlay(shuffledCopy(tracks), title)}>{t("roomShuffleIn", { room: roomName })}</Button>;
}

function StationButton({ icon, title, hint, onPlay }: { icon: ReactNode; title: string; hint: string; onPlay: () => void }) {
  return <button type="button" className="music-station room-music__station" onClick={onPlay}>
    <span className="music-station__icon">{icon}</span>
    <span className="music-station__copy"><span className="music-station__title">{title}</span><span className="music-station__hint">{hint}</span></span>
    <Play className="music-station__play" aria-hidden="true" />
  </button>;
}

/** The room's saved queue: what "play my queue" plays there. Tapping it opens what plays next and what played there lately. */
function RoomQueueCard({ roomName, queue, onReplay, onOpen }: { roomName: string; queue: RoomQueue | null | undefined; onReplay: () => void; onOpen: () => void }) {
  const { t, locale, language } = useI18n();
  if (queue === undefined) return null;
  if (!queue) {
    return <button type="button" className="room-music__queue room-music__queue--empty room-music__queue-open" onClick={onOpen}>
      <span>{t("roomQueueEmpty", { room: roomName })}</span>
      <span className="room-music__queue-more">{t("roomQueueOpen")}</span>
    </button>;
  }
  const saved = new Intl.DateTimeFormat(locale, { weekday: "short", hour: "numeric", minute: "2-digit", timeZone: deviceTimeZone() })
    .format(parseAppTimestamp(queue.savedAt));
  const what = queue.seed ? t(`roomQueueSeed_${queue.seed.kind === "artist" && queue.seed.radio ? "radio" : queue.seed.kind}`) : formatSongCount(queue.videoIds.length, language);
  return <div className="room-music__queue">
    <button type="button" className="room-music__queue-open" onClick={onOpen} aria-label={t("roomQueueOpenNamed", { room: roomName })}>
      <ListMusic aria-hidden="true" />
      <span className="room-music__queue-copy">
        <span className="room-music__queue-label">{t("roomQueueTitle", { room: roomName })}</span>
        <span className="room-music__queue-title">{queue.title || what}</span>
        <span className="room-music__queue-detail">{[queue.title ? what : null, t("roomQueueSaved", { time: saved })].filter(Boolean).join(" · ")}</span>
      </span>
    </button>
    <Button size="lg" leadingIcon={<RotateCcw />} onClick={onReplay}>{t("roomPlayAgain")}</Button>
  </div>;
}

/**
 * A song played on the Echo (by Hoban Music, or by Amazon Music through Home
 * Assistant) joins the history once the next one starts, a few seconds after
 * the room shows the change. So Recently played reloads a little after the
 * room's song changes, keeping the old list on screen until the new one arrives.
 */
const HISTORY_SETTLE_MS = 20_000;

function useReloadAfterSongChange(playingKey: string, reload: () => void) {
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    const timer = window.setTimeout(reload, HISTORY_SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [playingKey, reload]);
}

function HomeView({ music, roomName, queue, onReplay, playingKey }: { music: RoomMusic; roomName: string; queue: RoomQueue | null | undefined; onReplay: () => void; playingKey: string }) {
  const { t } = music;
  const library = useMusicData(musicApi.library);
  useReloadAfterSongChange(playingKey, library.retry);
  const genres = useMusicData(musicApi.genres);
  if (library.failed && library.data === null) return <MusicNote text={t("musicLoadFailed")} onRetry={library.retry} />;
  const data = library.data;
  return <>
    <RoomQueueCard roomName={roomName} queue={queue} onReplay={onReplay} onOpen={music.openQueue} />
    <div className="music-stations">
      <StationButton icon={<Sparkles />} title={t("musicYourMix")} hint={t("roomPlayIn", { room: roomName })} onPlay={() => music.play({ title: t("musicYourMix"), seed: { kind: "mix" } })} />
      <StationButton icon={<Heart />} title={t("musicLikedSongs")} hint={t("roomPlayIn", { room: roomName })} onPlay={() => music.play({ title: t("musicLikedSongs"), seed: { kind: "liked" } })} />
    </div>
    {data ? <>
      <MusicShelf title={t("musicYourPlaylists")} count={data.playlists.length}>
        {data.playlists.map((playlist) => <MusicUserPlaylistCard key={playlist.id} playlist={playlist} onOpen={music.openMine} />)}
      </MusicShelf>
      <MusicShelf title={t("musicSavedPlaylists")} count={data.savedPlaylists.length}>
        {data.savedPlaylists.map((playlist) => <MusicPlaylistCard key={playlist.playlistId} playlist={playlist} onOpen={music.openPlaylist} />)}
      </MusicShelf>
      <MusicShelf title={t("musicSavedAlbums")} count={data.albums.length}>
        {data.albums.map((album) => <MusicAlbumCard key={album.browseId} album={album} withArtist onOpen={music.openAlbum} />)}
      </MusicShelf>
      {data.recent.length ? <section className="music-shelf">
        <SectionHeader title={t("musicRecent")} level={2} description={t("roomTapToPlay", { room: roomName })} />
        <MusicTrackList menu={false} onQueue={music.queueSong} tracks={data.recent.slice(0, 12)} playingId={null}
          onPlay={music.playSong} />
      </section> : null}
    </> : null}
    {genres.data?.length ? <section className="music-shelf">
      <SectionHeader title={t("musicGenres")} level={2} />
      <div className="music-genres">{genres.data.map((genre) => <MusicGenreTile key={genre.id} genre={genre} onOpen={music.openGenre} />)}</div>
    </section> : null}
  </>;
}

function SearchView({ music, query, exact, roomName }: { music: RoomMusic; query: string; exact: boolean; roomName: string }) {
  const { t } = music;
  const results = useMusicData(useCallback(() => musicApi.search(query, exact), [exact, query]));
  if (results.failed) return <MusicNote text={t("musicSearchFailed")} onRetry={results.retry} />;
  const found = results.data;
  if (!found) return null;
  const correction = <SearchCorrectionNote size="lg" correction={found.correction} onExact={(asked) => music.search(asked, true)} />;
  if (!found.tracks.length && !found.albums.length && !found.artists.length && !found.playlists.length) return <>{correction}<MusicNote text={t("musicNoResults")} /></>;
  return <>
    {correction}
    {found.tracks.length ? <section className="music-shelf">
      <SectionHeader title={t("musicSongs")} level={2} description={t("roomTapToPlay", { room: roomName })} />
      <MusicTrackList menu={false} onQueue={music.queueSong} tracks={found.tracks} playingId={null} onPlay={music.playSong} />
    </section> : null}
    <MusicShelf title={t("musicArtists")} count={found.artists.length}>
      {found.artists.map((artist) => <MusicArtistCard key={artist.channelId} artist={artist} onOpen={music.openArtist} />)}
    </MusicShelf>
    <MusicShelf title={t("musicAlbums")} count={found.albums.length}>
      {found.albums.map((album) => <MusicAlbumCard key={album.browseId} album={album} withArtist onOpen={music.openAlbum} />)}
    </MusicShelf>
    <MusicShelf title={t("musicPlaylists")} count={found.playlists.length}>
      {found.playlists.map((playlist) => <MusicPlaylistCard key={playlist.playlistId} playlist={playlist} onOpen={music.openPlaylist} />)}
    </MusicShelf>
  </>;
}

type MusicDetail =
  | { kind: "album"; page: MusicAlbumPage }
  | { kind: "artist"; page: MusicArtistPage }
  | { kind: "genre"; page: MusicGenrePage }
  | { kind: "mine"; page: MusicUserPlaylistPage }
  | { kind: "playlist"; page: MusicPlaylistPage };

function DetailView({ music, kind, id, roomName }: { music: RoomMusic; kind: string; id: string; roomName: string }) {
  const { t } = music;
  const load = useCallback((): Promise<MusicDetail> => {
    if (kind === "album") return musicApi.album(id).then((page) => ({ kind: "album", page }));
    if (kind === "artist") return musicApi.artist(id).then((page) => ({ kind: "artist", page }));
    if (kind === "genre") return musicApi.genre(id).then((page) => ({ kind: "genre", page }));
    if (kind === "mine") return musicApi.myPlaylist(id).then((page) => ({ kind: "mine", page }));
    return musicApi.playlist(id).then((page) => ({ kind: "playlist", page }));
  }, [id, kind]);
  const data = useMusicData(load);
  if (data.failed && !data.data) return <MusicNote text={t("musicPageFailed")} onRetry={data.retry} />;
  const loaded = data.data;
  if (!loaded) return null;
  const tap = (tracks: MusicTrack[], title: string) => <>
    <p className="room-music__hint">{t("roomTapToPlay", { room: roomName })}</p>
    <MusicTrackList menu={false} onQueue={music.queueSong} tracks={tracks} playingId={null} numbered={loaded.kind === "album"}
      albumArtist={loaded.kind === "album" ? loaded.page.artist : undefined} onPlay={(_track, index) => music.playFrom(tracks, index, title)} />
  </>;
  switch (loaded.kind) {
    case "album": {
      const album = loaded.page;
      return <>
        <MusicDetailHeader art={album.thumbnail} title={album.title} detail={[album.artist, albumDetail(album, t, false)].filter(Boolean).join(" · ")}>
          <PlayInRoom roomName={roomName} onClick={() => music.play({ title: album.title, seed: { kind: "album", browseId: album.browseId } }, album.tracks)} />
          <QueueInRoom music={music} tracks={album.tracks} title={album.title} />
        </MusicDetailHeader>
        {tap(album.tracks, album.title)}
      </>;
    }
    case "artist": {
      const artist = loaded.page;
      return <>
        <MusicDetailHeader art={artist.thumbnail} round title={artist.name}>
          <PlayInRoom roomName={roomName} onClick={() => music.play({ title: artist.name, seed: { kind: "artist", artistId: artist.channelId } })} />
          <PlayInRoom roomName={roomName} icon={<Radio />} label={t("roomRadioIn", { room: roomName })}
            onClick={() => music.play({ title: t("musicArtistRadio"), seed: { kind: "artist", artistId: artist.channelId, radio: true } })} />
        </MusicDetailHeader>
        {artist.topSongs.length ? tap(artist.topSongs, artist.name) : null}
        <MusicShelf title={t("musicAlbums")} count={artist.albums.length}>
          {artist.albums.map((album) => <MusicAlbumCard key={album.browseId} album={album} withArtist={false} onOpen={music.openAlbum} />)}
        </MusicShelf>
      </>;
    }
    case "genre":
      return <>
        <MusicDetailHeader title={loaded.page.title} />
        {loaded.page.shelves.map((shelf) => <MusicShelf key={shelf.title} title={shelf.title} count={shelf.playlists.length}>
          {shelf.playlists.map((playlist) => <MusicPlaylistCard key={playlist.playlistId} playlist={playlist} onOpen={music.openPlaylist} />)}
        </MusicShelf>)}
      </>;
    case "mine": {
      const playlist = loaded.page;
      return <>
        <MusicDetailHeader art={playlist.thumbnail || null} title={playlist.title}>
          {playlist.tracks.length ? <PlayInRoom roomName={roomName} onClick={() => music.playTracks(playlist.tracks, playlist.title)} /> : null}
          {playlist.tracks.length > 1 ? <ShuffleInRoom roomName={roomName} tracks={playlist.tracks} title={playlist.title} onPlay={music.playTracks} /> : null}
          <QueueInRoom music={music} tracks={playlist.tracks} title={playlist.title} />
        </MusicDetailHeader>
        {tap(playlist.tracks, playlist.title)}
      </>;
    }
    case "playlist": {
      const playlist = loaded.page;
      return <>
        <MusicDetailHeader art={playlist.thumbnail} title={playlist.title} detail={playlist.subtitle}>
          {/* Its songs as the room's queue, in order, so the queue shows what comes next; a station like it follows. */}
          <PlayInRoom roomName={roomName} onClick={() => playlist.tracks.length
            ? music.playTracks(playlist.tracks, playlist.title)
            : music.play({ title: playlist.title, seed: { kind: "playlist", playlistId: playlist.playlistId } })} />
          {playlist.tracks.length > 1 ? <ShuffleInRoom roomName={roomName} tracks={playlist.tracks} title={playlist.title} onPlay={music.playTracks} /> : null}
          <QueueInRoom music={music} tracks={playlist.tracks} title={playlist.title} />
        </MusicDetailHeader>
        {tap(playlist.tracks, playlist.title)}
      </>;
    }
  }
}

/**
 * Music mode's pages, playing in the room's Echo instead of this browser:
 * every song, album, playlist, artist and station starts there through the
 * room's queue. `path` is what follows `/room/<room>/music/`.
 */
export function RoomMusicTab({ roomName, homeRoom, path, onCommand, ask, playingKey, current }: { roomName: string; homeRoom: string; path: string[]; onCommand: RoomCommand; ask: RoomAsk; playingKey: string; current?: RoomCurrent | null }) {
  const location = useLocation();
  const [queue, setQueue] = useState<RoomQueue | null | undefined>(undefined);
  const loadQueue = useCallback(() => { roomApi.queue(roomName).then(setQueue, () => setQueue(undefined)); }, [roomName]);
  useEffect(loadQueue, [loadQueue]);
  const music = useRoomMusic(roomName, homeRoom, onCommand, ask, loadQueue);
  const params = new URLSearchParams(location.search);
  const query = path[0] === "search" ? params.get("q")?.trim() ?? "" : "";
  const replay = () => ask({ title: queue?.title, play: () => void onCommand(roomName, "play", () => roomApi.replayQueue(roomName)) });
  const [kind, id] = path;
  return <div className="room-music">
    <RoomSearchBox value={query} placeholder={music.t("musicSearchPlaceholder")} onSearch={(text) => music.search(text)} />
    {music.failure ? <Alert variant="danger" role="alert" className="room-tab__failure">{music.failure}</Alert> : null}
    {music.notice ? <Alert variant="success" className="room-tab__notice">{music.notice}</Alert> : null}
    {kind === "search" && query ? <SearchView music={music} query={query} exact={params.get("exact") === "1"} roomName={roomName} />
      : kind === "queue" ? <RoomMusicQueue roomName={roomName} playingId={null} current={current} onPlaySongs={music.playFrom} onQueueSong={music.queueSong} />
      : kind && id && ["album", "artist", "genre", "playlist", "mine"].includes(kind) ? <DetailView music={music} kind={kind} id={decodeURIComponent(id)} roomName={roomName} />
      : <HomeView music={music} roomName={roomName} queue={queue} onReplay={replay} playingKey={playingKey} />}
  </div>;
}
