import { useCallback, useEffect, useRef } from "react";
import { History, ListMusic, Radio } from "lucide-react";
import { useI18n } from "../i18n";
import { EmptyState, MenuLoading, SectionHeader } from "../components/ui";
import type { MusicTrack } from "../music/musicApi";
import { MusicNote, MusicTrackList, useMusicData, type MusicQueueSong } from "../music/MusicParts";
import { roomApi, type AlexaSkill, type RoomCurrent, type RoomHistoryItem } from "./roomApi";
import { roomSource } from "./roomState";

/**
 * Reloads a list a while after the room's song changes, keeping the old list
 * on screen until the new one arrives: the server learns of the change from
 * the Echo a moment after the room shows it.
 */
export function useReloadAfterSongChange(songKey: string | undefined, reload: () => void, delaysMs: readonly number[]) {
  const last = useRef(songKey);
  useEffect(() => {
    if (songKey === undefined || songKey === last.current) return;
    last.current = songKey;
    const timers = delaysMs.map((delay) => window.setTimeout(reload, delay));
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [songKey, reload, delaysMs]);
}

// Up next: once the Echo reports the new song started, and again once the station has picked the one after it.
const UP_NEXT_RELOADS_MS = [3_000, 10_000] as const;
// Recently played: a song joins it once the next one has started.
const RECENT_RELOADS_MS = [20_000] as const;

/** A song in a room list as the music page's track rows show it. */
function asTrack(song: { videoId: string; title: string; artist: string; art: string; durationMs: number | null }): MusicTrack {
  return {
    videoId: song.videoId, title: song.title, artist: song.artist, artistId: null, album: null,
    duration: song.durationMs ? Math.round(song.durationMs / 1000) : null, thumbnail: song.art || null, isTopic: false, rating: null,
  };
}

/**
 * What this room's Echo played lately: its own list, not the profile's whole
 * history, which mixes in every device. Tapping an item plays it here again.
 */
export function RoomRecentlyPlayed({ roomName, skill, playingId, songKey, onPlay, onQueue, children }: {
  roomName: string; skill: AlexaSkill; playingId: string | null;
  /** A song's Play next / Add to queue in the room. */
  onQueue?: MusicQueueSong;
  /** The room's song, to reload the list a while after it changes. */
  songKey?: string;
  onPlay?: (item: RoomHistoryItem, index: number, items: RoomHistoryItem[]) => void;
  /** Draws the items, for a skill whose rows aren't songs. */
  children?: (items: RoomHistoryItem[]) => React.ReactNode;
}) {
  const { t } = useI18n();
  const recent = useMusicData(useCallback(() => roomApi.history(roomName, skill), [roomName, skill]));
  useReloadAfterSongChange(songKey, recent.retry, RECENT_RELOADS_MS);
  return <section className="music-shelf">
    <SectionHeader title={t("roomRecentHere", { room: roomName })} level={2} />
    {recent.failed ? <MusicNote text={t("roomQueueLoadFailed")} onRetry={recent.retry} />
      : !recent.data ? <MenuLoading label={t("loading")} />
      : !recent.data.length ? <EmptyState compact icon={<History />} title={t("roomRecentEmpty", { room: roomName })} />
      : children ? children(recent.data)
      : <MusicTrackList menu={false} onQueue={onQueue} tracks={recent.data.map((item) => asTrack({ ...item, videoId: item.itemId, durationMs: null }))} playingId={playingId}
        onPlay={(_track, index) => onPlay?.(recent.data![index]!, index, recent.data!)} />}
  </section>;
}

/** The music tab's queue: what plays next in the room, and what played there lately. */
export function RoomMusicQueue({ roomName, playingId, current, onPlaySongs, onQueueSong }: {
  roomName: string; playingId: string | null;
  /** What the room's screen shows: when another app, such as Amazon Music, plays there, its queue isn't ours to show. */
  current?: RoomCurrent | null;
  /** Plays these songs in the room, from the first. */
  onPlaySongs: (tracks: MusicTrack[], from: number, title: string) => void;
  /** A played song's Play next / Add to queue, to hear it again. */
  onQueueSong?: MusicQueueSong;
}) {
  const { t } = useI18n();
  const upcoming = useMusicData(useCallback(() => roomApi.upcoming(roomName), [roomName]));
  const songKey = current ? `${current.title ?? ""}|${current.artist ?? ""}|${current.state}` : "";
  useReloadAfterSongChange(songKey, upcoming.retry, UP_NEXT_RELOADS_MS);
  const songs = upcoming.data?.songs.map(asTrack) ?? [];
  // What the Echo plays now wins over a song of ours it left behind, which may still read as playing.
  const elsewhere = current?.origin === "home-assistant" && current.state === "playing";
  const ours = Boolean(upcoming.data?.playing) && !elsewhere;
  const service = elsewhere && current ? roomSource(current.origin, current.source, current) : null;
  const named = service?.kind === "home-assistant" ? service.source : null;
  const idle = elsewhere
    ? named ? t("roomUpNextElsewhere", { room: roomName, source: named }) : t("roomUpNextElsewhereUnnamed", { room: roomName })
    : t("roomUpNextIdle", { room: roomName });
  return <>
    <section className="music-shelf">
      <SectionHeader title={t("roomUpNext")} level={2} description={ours ? undefined : idle} />
      {upcoming.failed ? <MusicNote text={t("roomQueueLoadFailed")} onRetry={upcoming.retry} />
        : !upcoming.data ? <MenuLoading label={t("loading")} />
        : ours && songs.length ? <MusicTrackList menu={false} tracks={songs} playingId={playingId} onPlay={(_track, index) => onPlaySongs(songs, index, t("roomUpNext"))} />
        : ours || elsewhere ? null : <EmptyState compact icon={<ListMusic />} title={t("roomUpNextNothing")} />}
      {ours && upcoming.data?.station
        ? <p className="room-music__hint room-queue__station"><Radio aria-hidden="true" />{t("roomUpNextStation")}</p> : null}
    </section>
    <RoomRecentlyPlayed roomName={roomName} skill="music" playingId={playingId} songKey={songKey} onQueue={onQueueSong}
      onPlay={(_item, index, items) => onPlaySongs(items.map((item) => asTrack({ ...item, videoId: item.itemId, durationMs: null })), index, t("roomRecentHere", { room: roomName }))} />
  </>;
}
