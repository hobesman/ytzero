import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Shuffle, Tv } from "lucide-react";
import { api, type Channel, type Video } from "../api";
import { useI18n } from "../i18n";
import { img } from "../img";
import { Button, EmptyState, MenuLoading, SectionHeader } from "../components/ui";
import { MusicDetailHeader, MusicNote, useMusicData } from "../music/MusicParts";
import { channelName } from "./roomChannels";

/** How many of a channel's videos arrive at a time; the server caps a page at 100. */
const PAGE_SIZE = 40;

/** The channel's own line under its name: its handle and how many videos the room can play. */
function channelDetail(channel: Channel, t: ReturnType<typeof useI18n>["t"]): string {
  return [channel.handle, channel.subscriber_count, channel.video_count ? t("roomChannelVideoCount", { count: channel.video_count }) : null]
    .filter(Boolean).join(" · ");
}

/**
 * One channel's videos in the room, newest first. The list is the channel's
 * whole run of videos rather than the feed's unwatched ones, so a video
 * watched last year is still here to play again; "More videos" adds the next
 * page to what is shown rather than replacing it, so a long scroll keeps its
 * place.
 */
function ChannelVideos({ channelId, playable, children }: {
  channelId: string; playable: (video: Video) => boolean; children: (videos: Video[]) => ReactNode;
}) {
  const { t } = useI18n();
  const first = useMusicData(useCallback(() => api.feed({ channel: channelId, status: "all", shorts: false, page: 0, limit: PAGE_SIZE }), [channelId]));
  const [more, setMore] = useState<{ pages: number; videos: Video[]; loading: boolean; failed: boolean; end: boolean }>(
    { pages: 1, videos: [], loading: false, failed: false, end: false });
  useEffect(() => setMore({ pages: 1, videos: [], loading: false, failed: false, end: false }), [channelId]);
  const showMore = () => {
    setMore((state) => ({ ...state, loading: true, failed: false }));
    api.feed({ channel: channelId, status: "all", shorts: false, page: more.pages, limit: PAGE_SIZE }).then(
      (page) => setMore((state) => ({ ...state, pages: state.pages + 1, videos: [...state.videos, ...page.videos], loading: false, end: page.videos.length < PAGE_SIZE })),
      () => setMore((state) => ({ ...state, loading: false, failed: true })));
  };
  if (first.failed) return <MusicNote text={t("roomChannelLoadFailed")} onRetry={first.retry} />;
  if (!first.data) return <MenuLoading label={t("loading")} />;
  // The server pages by every video it has; filtering the unplayable ones out here
  // can empty a page, so "More videos" stays until a short page says there are none left.
  const seen = new Set<string>();
  const videos = [...first.data.videos, ...more.videos]
    .filter((video) => playable(video) && !seen.has(video.video_id) && Boolean(seen.add(video.video_id)));
  const hasMore = !more.end && first.data.videos.length >= PAGE_SIZE;
  return <>
    {!videos.length ? <EmptyState compact icon={<Tv />} title={t("roomChannelNoVideos")} /> : children(videos)}
    {more.failed ? <MusicNote text={t("roomChannelLoadFailed")} onRetry={showMore} /> : null}
    {hasMore ? <Button size="lg" className="room-videos__more" busy={more.loading} onClick={showMore}>{t("roomChannelMore")}</Button> : null}
  </>;
}

/**
 * A subscribed channel opened from the room's Tube tab: its avatar and name,
 * a shuffle of everything it has, and its videos newest first, each of which
 * plays on the room's Echo the way any video in the tab does.
 */
export function RoomChannelView({ channelId, roomName, playable, onBack, onShuffle, children }: {
  channelId: string; roomName: string; playable: (video: Video) => boolean; onBack: () => void;
  onShuffle: () => void; children: (videos: Video[]) => ReactNode;
}) {
  const { t } = useI18n();
  const channel = useMusicData(useCallback(() => api.channel(channelId).then((answer) => answer.channel), [channelId]));
  const name = channel.data ? channelName(channel.data) : "";
  return <>
    {channel.failed ? <MusicNote text={t("roomChannelLoadFailed")} onRetry={channel.retry} />
      : <MusicDetailHeader art={channel.data ? img(channel.data.thumbnail) : null} round title={name || t("roomVideosChannels")}
        detail={channel.data ? channelDetail(channel.data, t) : undefined} onBack={onBack}>
        <Button size="lg" variant="primary" leadingIcon={<Shuffle />} onClick={onShuffle}>{t("roomChannelShuffleIn", { room: roomName })}</Button>
      </MusicDetailHeader>}
    <section className="music-shelf">
      <SectionHeader title={t("roomChannelVideos")} level={2} description={t("roomChannelVideosHint", { room: roomName })} />
      <ChannelVideos channelId={channelId} playable={playable}>{children}</ChannelVideos>
    </section>
  </>;
}
