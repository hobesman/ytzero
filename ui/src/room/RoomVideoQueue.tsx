import { useCallback, useEffect } from "react";
import { ListStart, X } from "lucide-react";
import { IconButton, List, ListRow, SectionHeader } from "../components/ui";
import { useI18n } from "../i18n";
import { useMusicData } from "../music/MusicParts";
import { roomApi } from "./roomApi";
import { useReloadAfterSongChange } from "./RoomQueueView";
import { roomArtSource } from "./roomState";
import "./RoomVideoQueue.css";

// The server learns that a video started a moment after the room shows it.
const RELOADS_MS = [3_000, 10_000] as const;

/** The videos waiting in the room's queue, each to move first or take out. Nothing at all while none waits. */
export function RoomVideoQueue({ roomName, playingKey, changed, onFailed }: {
  roomName: string;
  /** What the room plays, to load the list again when it changes. */
  playingKey: string;
  /** Goes up when a video was queued from this screen. */
  changed: number;
  onFailed: (error: string) => void;
}) {
  const { t } = useI18n();
  const queue = useMusicData(useCallback(() => roomApi.videoQueue(roomName), [roomName]));
  const reload = queue.retry;
  useReloadAfterSongChange(playingKey, reload, RELOADS_MS);
  useEffect(() => { if (changed) reload(); }, [changed, reload]);
  const videos = queue.data?.videos ?? [];
  if (!videos.length) return null;
  const act = (run: () => Promise<unknown>) => () => { run().then(reload, (error: unknown) => onFailed(error instanceof Error ? error.message : String(error))); };
  return <section className="music-shelf">
    <SectionHeader title={t("roomUpNext")} level={2}
      description={queue.data?.continues === "playlist" ? t("roomVideoThenPlaylist") : queue.data?.continues === "shuffle" ? t("roomVideoThenShuffle") : undefined} />
    <List className="room-videos__list">
      {videos.map((video, index) => <ListRow key={video.videoId} className="room-videos__row room-videos__row--queued"
        media={<img className="room-videos__thumb" src={roomArtSource(video.art) ?? ""} alt="" loading="lazy" />}
        title={video.title} description={video.channel}
        actions={<>
          {index > 0 ? <IconButton size="lg" variant="ghost" icon={<ListStart />} label={`${t("musicPlayNext")}: ${video.title}`}
            onClick={act(() => roomApi.queueVideo(roomName, { kind: "video", videoId: video.videoId }, "next"))} /> : null}
          <IconButton size="lg" variant="ghost" icon={<X />} label={`${t("musicRemoveFromQueue")}: ${video.title}`} onClick={act(() => roomApi.unqueueVideo(roomName, video.videoId))} />
        </>} />)}
    </List>
  </section>;
}
