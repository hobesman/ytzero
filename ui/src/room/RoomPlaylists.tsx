import { useCallback, type ReactNode } from "react";
import { ArrowLeft, ListVideo } from "lucide-react";
import { api, type Video } from "../api";
import { useI18n } from "../i18n";
import { img } from "../img";
import type { PlaylistSearchResult } from "../searchPlaylists";
import { Button, EmptyState, List, ListRow, MenuLoading, SectionHeader } from "../components/ui";
import { useMusicData } from "../music/MusicParts";

/** Playlists a YouTube search found. The video skill plays one video at a time, so a playlist opens to its videos. */
export function RoomPlaylistShelf({ playlists, onOpen }: { playlists: PlaylistSearchResult[]; onOpen: (playlistId: string) => void }) {
  const { t } = useI18n();
  if (!playlists.length) return null;
  return <section className="music-shelf">
    <SectionHeader title={t("playlists")} level={2} />
    <List className="room-videos__list">
      {playlists.map((playlist) => <ListRow key={playlist.playlistId} className="room-videos__row"
        media={<img className="room-videos__thumb" src={img(playlist.thumbnail)} alt="" loading="lazy" />}
        title={playlist.title} description={[playlist.channelTitle, playlist.videoCount].filter(Boolean).join(" · ")}
        actions={<Button size="lg" leadingIcon={<ListVideo />} onClick={() => onOpen(playlist.playlistId)}>{t("roomPlaylistOpen")}</Button>} />)}
    </List>
  </section>;
}

/** One playlist's videos, each played on its own. Opening it imports the playlist into YT Zero. */
export function RoomPlaylistVideos({ playlistId, playable, onBack, children }: {
  playlistId: string; playable: (video: Video) => boolean; onBack: () => void; children: (videos: Video[]) => ReactNode;
}) {
  const { t } = useI18n();
  const page = useMusicData(useCallback(() => Promise.all([api.channelPlaylist(playlistId), api.channelPlaylistVideos(playlistId)])
    .then(([details, contents]) => ({ title: details.playlist.title, videos: contents.videos.filter(playable) })), [playable, playlistId]));
  return <section className="music-shelf">
    <SectionHeader title={page.data?.title ?? t("playlists")} level={2}
      actions={<Button size="lg" variant="ghost" leadingIcon={<ArrowLeft />} onClick={onBack}>{t("roomPlaylistBack")}</Button>} />
    {page.failed ? <EmptyState compact icon={<ListVideo />} title={t("roomPlaylistFailed")} action={<Button size="lg" onClick={page.retry}>{t("musicRetry")}</Button>} />
      : !page.data ? <MenuLoading label={t("loading")} />
      : !page.data.videos.length ? <EmptyState compact icon={<ListVideo />} title={t("roomPlaylistEmpty")} />
      : children(page.data.videos)}
  </section>;
}
