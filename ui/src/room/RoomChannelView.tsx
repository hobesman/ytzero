import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Shuffle, Tv } from "lucide-react";
import { api, type Video } from "../api";
import { useI18n } from "../i18n";
import { img } from "../img";
import { Button, EmptyState, MenuLoading, SectionHeader } from "../components/ui";
import { MusicDetailHeader, MusicNote, useMusicData } from "../music/MusicParts";
import { channelName } from "./roomChannels";
import { useRoomChannelSync } from "./useRoomChannelSync";

/** How many of a channel's videos arrive at a time; the server caps a page at 100. */
const PAGE_SIZE = 40;

/** What the channel view's heading shows, and whether the profile follows the channel. */
type ChannelHeading = { subscribed: boolean; name: string; avatar: string; handle?: string | null; subscribers?: string | null; videoCount?: number };

/**
 * The heading for a channel: the profile's own record of one it follows, and
 * YouTube's about page for one it doesn't (which YT Zero may never have seen).
 */
async function channelHeading(channelId: string): Promise<ChannelHeading> {
  const known = await api.channel(channelId).then((answer) => answer.channel, () => null);
  if (known && known.followed !== 0) {
    return { subscribed: true, name: channelName(known), avatar: known.thumbnail, handle: known.handle, subscribers: known.subscriber_count, videoCount: known.video_count };
  }
  const about = await api.channelAbout(channelId);
  return { subscribed: false, name: about.title || (known ? channelName(known) : ""), avatar: about.avatar || known?.thumbnail || "", handle: about.handle, subscribers: about.subscriberCount };
}

/**
 * One channel's videos in the room, newest first. The list is the channel's
 * whole run of videos rather than the feed's unwatched ones, so a video
 * watched last year is still here to play again; "More videos" adds the next
 * page to what is shown rather than replacing it, so a long scroll keeps its
 * place. `version` loads it all again, once a sync has brought new videos.
 */
function ChannelVideos({ channelId, version, checks, syncing, playable, children }: {
  channelId: string; version: number; checks: number; syncing: boolean; playable: (video: Video) => boolean; children: (videos: Video[]) => ReactNode;
}) {
  const { t } = useI18n();
  const first = useMusicData(useCallback(() => api.feed({ channel: channelId, status: "all", shorts: false, page: 0, limit: PAGE_SIZE }), [channelId, version]));
  // While a sync runs and nothing has arrived yet, look again each time it is checked on:
  // only a check starts a look, not the list arriving or the sync ending (which `version` handles).
  const empty = Boolean(first.data && !first.data.videos.length);
  const reload = first.retry;
  useEffect(() => { if (syncing && empty && checks) reload(); }, [checks]);
  const [more, setMore] = useState<{ pages: number; videos: Video[]; loading: boolean; failed: boolean; end: boolean }>(
    { pages: 1, videos: [], loading: false, failed: false, end: false });
  useEffect(() => setMore({ pages: 1, videos: [], loading: false, failed: false, end: false }), [channelId, version]);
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
    {!videos.length ? syncing ? <MenuLoading label={t("roomChannelFetching")} /> : <EmptyState compact icon={<Tv />} title={t("roomChannelNoVideos")} />
      : children(videos)}
    {more.failed ? <MusicNote text={t("roomChannelLoadFailed")} onRetry={showMore} /> : null}
    {hasMore ? <Button size="lg" className="room-videos__more" busy={more.loading} onClick={showMore}>{t("roomChannelMore")}</Button> : null}
  </>;
}

/**
 * A channel opened in the room, from the Tube tab or a search: its avatar and
 * name, and its videos newest first, each of which plays on the room's Echo
 * the way any video in the tab does. A followed channel can also be shuffled
 * on the Echo by name. One the profile doesn't follow is fetched from YouTube
 * as it opens, without following it; the Echo can't be asked for it by name,
 * so only its videos play.
 */
export function RoomChannelView({ channelId, roomName, playable, onBack, onShuffle, children }: {
  channelId: string; roomName: string; playable: (video: Video) => boolean; onBack: () => void;
  onShuffle: () => void; children: (videos: Video[]) => ReactNode;
}) {
  const { t } = useI18n();
  const heading = useMusicData(useCallback(() => channelHeading(channelId), [channelId]));
  const unfollowed = heading.data ? !heading.data.subscribed : false;
  const sync = useRoomChannelSync(channelId, unfollowed);
  const data = heading.data;
  const detail = data ? [data.handle, data.subscribers ? `${data.subscribers} ${t("subscribers")}` : null,
    data.videoCount ? t("roomChannelVideoCount", { count: data.videoCount }) : null, unfollowed ? t("roomChannelNotFollowed") : null].filter(Boolean).join(" · ") : undefined;
  return <>
    {heading.failed ? <MusicNote text={t("roomChannelLoadFailed")} onRetry={heading.retry} />
      : <MusicDetailHeader art={heading.data ? img(heading.data.avatar) : null} round title={heading.data?.name || t("roomVideosChannels")}
        detail={detail} onBack={onBack}>
        {heading.data?.subscribed ? <Button size="lg" variant="primary" leadingIcon={<Shuffle />} onClick={onShuffle}>{t("roomChannelShuffleIn", { room: roomName })}</Button> : null}
      </MusicDetailHeader>}
    <section className="music-shelf">
      <SectionHeader title={t("roomChannelVideos")} level={2}
        description={unfollowed ? t("roomChannelUnfollowedHint", { room: roomName }) : t("roomChannelVideosHint", { room: roomName })} />
      {heading.data ? <ChannelVideos channelId={channelId} version={sync.version} checks={sync.checks} syncing={sync.syncing} playable={playable}>{children}</ChannelVideos>
        : heading.failed ? null : <MenuLoading label={t("loading")} />}
    </section>
  </>;
}
