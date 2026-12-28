import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Play, X } from "lucide-react";
import { api, type ChannelSearchResult, type SearchResult, type Video } from "../api";
import { useI18n } from "../i18n";
import { videoThumbnail } from "../img";
import { Alert, Button, EmptyState, List, ListRow, MenuLoading, SectionHeader } from "../components/ui";
import { useMusicData } from "../music/MusicParts";
import { roomApi, type RoomVideoRequest } from "./roomApi";
import type { RoomAsk } from "./RoomReplaceSheet";
import type { RoomCommand } from "./useRoomState";
import { RoomSearchBox } from "./RoomSearchBox";
import SearchCorrectionNote from "../components/SearchCorrectionNote";
import { searchParams } from "../searchMode";
import { RoomRecentlyPlayed } from "./RoomQueueView";
import { RoomVideoQueue } from "./RoomVideoQueue";
import { roomArtSource, roomPath } from "./roomState";
import { RoomPlaylistShelf, RoomPlaylistVideos } from "./RoomPlaylists";
import { RoomChannelResults, RoomChannelShelf } from "./RoomChannelShelf";
import { RoomChannelView } from "./RoomChannelView";
import { followedChannels, roomChannelResults, roomChannelTab } from "./roomChannels";

/** How many of the room's recent videos the tab lists. */
const RECENT_HERE = 8;

/** How many subscribed channels the tab's own list offers before a search is needed. */
const CHANNELS_HERE = 24;

/** How long "Playing next" stays up. */
const NOTICE_MS = 4000;

/** Audio can't be served for live, upcoming, private, unavailable or members-only videos, nor Shorts. */
const playable = (video: Video) => video.is_short !== 1 && !video.is_private && !video.is_unavailable && !video.members_only
  && (video.live_status === "none" || video.live_status === "was_live");

function VideoRows({ videos, roomName, onPlay }: { videos: Video[]; roomName: string; onPlay: (video: Video) => void }) {
  const { t } = useI18n();
  return <List className="room-videos__list">
    {videos.map((video) => <ListRow key={video.video_id} className="room-videos__row"
      media={<img className="room-videos__thumb" src={videoThumbnail(video.thumbnail)} alt="" loading="lazy" />}
      title={video.title} description={video.channel_title}
      actions={<Button size="lg" variant="primary" leadingIcon={<Play />} onClick={() => onPlay(video)}>{t("roomPlayIn", { room: roomName })}</Button>} />)}
  </List>;
}

/** A search result that has audio: live streams and premieres come back without a length. */
const searchPlayable = (result: SearchResult) => /\d/.test(result.duration ?? "");

/**
 * YouTube search, through YT Zero. A result from a followed channel plays as
 * any library video does; one YT Zero doesn't have is asked for by its title
 * and channel, which the skill finds with its own YouTube search.
 */
function VideoSearchResults({ query, exact, onExact, roomName, onPlay, onClear, onOpenPlaylist, onPlayPlaylist, channels }: {
  query: string; exact: boolean; onExact: (asked: string) => void; roomName: string; onPlay: (result: SearchResult) => void; onClear: () => void;
  onOpenPlaylist: (playlistId: string) => void; onPlayPlaylist: (playlistId: string) => void;
  /** The channels above the videos, given YouTube's channel results once they arrive (null until then). */
  channels: (youtube: ChannelSearchResult[] | null) => ReactNode;
}) {
  const { t } = useI18n();
  const answer = useMusicData(useCallback(() => api.youtubeSearch(query, exact), [exact, query]));
  const results = { ...answer, data: answer.data ? answer.data.results.filter(searchPlayable).slice(0, 20) : null };
  return <>
  <SearchCorrectionNote size="lg" correction={answer.data?.correction} onExact={onExact} />
  {channels(answer.data?.channels ?? null)}
  <section className="music-shelf">
    <SectionHeader title={t("roomVideoResults", { query })} level={2}
      actions={<Button size="lg" variant="ghost" leadingIcon={<X />} onClick={onClear}>{t("roomSearchClear")}</Button>} />
    {results.failed ? <EmptyState compact icon={<Play />} title={t("roomVideoSearchFailed")} action={<Button size="lg" onClick={results.retry}>{t("musicRetry")}</Button>} />
      : !results.data ? <MenuLoading label={t("loading")} />
      : !results.data.length ? <EmptyState compact icon={<Play />} title={t("roomVideoNoResults")} />
      : <List className="room-videos__list">
        {results.data.map((result) => <ListRow key={result.videoId} className="room-videos__row"
          media={<img className="room-videos__thumb" src={videoThumbnail(result.thumbnail)} alt="" loading="lazy" />}
          title={result.title} description={[result.channelTitle, result.duration].filter(Boolean).join(" · ")}
          actions={<Button size="lg" variant="primary" leadingIcon={<Play />} onClick={() => onPlay(result)}>{t("roomPlayIn", { room: roomName })}</Button>} />)}
      </List>}
  </section>
  <RoomPlaylistShelf playlists={answer.data?.playlists ?? []} roomName={roomName} onOpen={onOpenPlaylist} onPlay={onPlayPlaylist} />
  </>;
}

/**
 * Hoban Tube for the room: the video skill has no queue, so each button types
 * the Echo a request ("ask hoban tube to play the video … from …"), the way
 * someone would say it. Videos resume where the profile left off.
 */
export function RoomVideoTab({ roomName, homeRoom, path, onCommand, ask, playingKey }: { roomName: string; homeRoom: string; path: string[]; onCommand: RoomCommand; ask: RoomAsk; playingKey: string }) {
  const { t } = useI18n();
  const location = useLocation();
  const navigate = useNavigate();
  const params = new URLSearchParams(location.search);
  const query = params.get("q")?.trim() ?? "";
  const exact = params.get("exact") === "1";
  const playlistId = params.get("playlist") ?? "";
  // The tab's own address, which a channel view is opened from and goes back to: the
  // search stays in the address so leaving a channel lands back on its results.
  const tabPath = roomPath(homeRoom, "videos");
  const withQuery = (base: string) => `${base}${query ? searchParams(query, exact) : ""}`;
  const search = (text: string, asTyped = false) => navigate(`${tabPath}${text ? searchParams(text, asTyped) : ""}`);
  const openPlaylist = (id: string) => navigate(`${tabPath}${searchParams(query, exact)}&playlist=${encodeURIComponent(id)}`);
  const openChannel = (channelId: string) => navigate(withQuery(roomPath(homeRoom, roomChannelTab(channelId))));
  const [failure, setFailure] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [queued, setQueued] = useState(0);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);
  const inProgress = useMusicData(useCallback(() => api.inProgress().then((result) => result.videos.filter(playable).slice(0, 8)), []));
  const recent = useMusicData(useCallback(() => api.feed({ limit: 24, shorts: false }).then((result) => result.videos.filter(playable).slice(0, 16)), []));
  const channels = useMusicData(useCallback(() => api.channels().then((result) => followedChannels(result.channels)), []));

  const start = (request: RoomVideoRequest) => {
    setFailure(null);
    setNotice(null);
    void onCommand(roomName, "play", () => roomApi.playVideo(roomName, request))
      .then((error) => { if (error) setFailure(t("roomCommandFailed", { room: roomName, error })); });
  };
  const failed = (error: string) => setFailure(t("roomCommandFailed", { room: roomName, error }));
  /** Not a pending command: the screen changes only once the video's turn comes. */
  const enqueue = (request: RoomVideoRequest, placement: "next" | "last") => {
    setFailure(null);
    setNotice(null);
    roomApi.queueVideo(roomName, request, placement).then((answer) => {
      setQueued((count) => count + 1);
      if (answer.inserted) setNotice(t(placement === "next" ? "musicQueuedNext" : "musicQueuedLast"));
    }, (error: unknown) => failed(error instanceof Error ? error.message : String(error)));
  };
  /** Asks first when the room is already playing. A channel's latest or shuffle can't wait in the queue: it is chosen as it starts. */
  const play = (request: RoomVideoRequest, title?: string) => ask({
    title: title ?? (request.kind === "video" ? request.title : null), play: () => start(request), queues: "video",
    ...(request.kind === "video" || request.kind === "playlist" ? { queue: (placement: "next" | "last") => enqueue(request, placement) } : {}),
  });
  // The title and channel go too: a channel the profile doesn't follow can have a video the Echo's skill finds only by name.
  const playVideo = (video: Video) => play({ kind: "video", videoId: video.video_id, title: video.title, channel: video.channel_title });
  const playPlaylist = (id: string) => play({ kind: "playlist", playlistId: id });
  const channelActions = {
    onOpen: openChannel,
    onLatest: (channelId: string) => play({ kind: "latest", channelId }),
    onShuffle: (channelId: string) => play({ kind: "shuffle", channelId }),
  };

  const nothing = inProgress.data?.length === 0 && recent.data?.length === 0 && channels.data?.length === 0;
  const header = <>
    <RoomSearchBox value={query} placeholder={t("roomVideoSearchPlaceholder")} onSearch={(text) => search(text)} />
    <p className="room-music__hint">{t("roomVideosHint")}</p>
    {failure ? <Alert variant="danger" role="alert" className="room-tab__failure">{failure}</Alert> : null}
    {notice ? <Alert variant="success" className="room-tab__notice">{notice}</Alert> : null}
  </>;
  // RoomPage has already decoded each part of the address.
  const channelId = path[0] === "channel" ? path[1] ?? "" : "";
  if (channelId) return <div className="room-videos">
    {header}
    <RoomChannelView channelId={channelId} roomName={roomName} playable={playable} onBack={() => navigate(withQuery(tabPath))}
      onShuffle={() => play({ kind: "shuffle", channelId })}>
      {(videos) => <VideoRows videos={videos} roomName={roomName} onPlay={playVideo} />}
    </RoomChannelView>
  </div>;
  if (query && playlistId) return <div className="room-videos">
    {header}
    <RoomPlaylistVideos playlistId={playlistId} roomName={roomName} playable={playable} onBack={() => search(query, exact)} onPlayAll={() => playPlaylist(playlistId)}>
      {(videos) => <VideoRows videos={videos} roomName={roomName} onPlay={playVideo} />}
    </RoomPlaylistVideos>
  </div>;
  if (query) return <div className="room-videos">
    {header}
    <VideoSearchResults query={query} exact={exact} onExact={(asked) => search(asked, true)} roomName={roomName} onClear={() => navigate(tabPath)} onOpenPlaylist={openPlaylist} onPlayPlaylist={playPlaylist}
      channels={(youtube) => <RoomChannelResults channels={roomChannelResults(channels.data ?? [], query, youtube)} {...channelActions} />}
      onPlay={(result) => play({ kind: "video", videoId: result.videoId, title: result.title, channel: result.channelTitle })} />
  </div>;
  return <div className="room-videos">
    {header}
    <RoomVideoQueue roomName={roomName} playingKey={playingKey} changed={queued} onFailed={failed} />
    {inProgress.data?.length ? <section className="music-shelf">
      <SectionHeader title={t("roomVideosContinue")} level={2} />
      <VideoRows videos={inProgress.data} roomName={roomName} onPlay={playVideo} />
    </section> : null}
    <RoomRecentlyPlayed roomName={roomName} skill="video" playingId={null}>
      {(items) => <List className="room-videos__list">
        {items.slice(0, RECENT_HERE).map((item) => <ListRow key={item.itemId} className="room-videos__row"
          media={<img className="room-videos__thumb" src={roomArtSource(item.art) ?? ""} alt="" loading="lazy" />}
          title={item.title} description={item.artist}
          actions={<Button size="lg" variant="primary" leadingIcon={<Play />} onClick={() => play({ kind: "video", videoId: item.itemId }, item.title)}>{t("roomPlayIn", { room: roomName })}</Button>} />)}
      </List>}
    </RoomRecentlyPlayed>
    <RoomChannelShelf channels={(channels.data ?? []).slice(0, CHANNELS_HERE)} {...channelActions} />
    {recent.data?.length ? <section className="music-shelf">
      <SectionHeader title={t("roomVideosRecent")} level={2} />
      <VideoRows videos={recent.data} roomName={roomName} onPlay={playVideo} />
    </section> : null}
    {nothing ? <EmptyState compact icon={<Play />} title={t("roomVideosEmpty")} /> : null}
  </div>;
}
