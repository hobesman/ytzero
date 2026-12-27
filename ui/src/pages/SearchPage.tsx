import { useCallback, useEffect, useState } from "react";
import "./SearchPage.css";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Search, ShieldBan } from "lucide-react";
import { api, type Channel, type ChannelSearchResult, type SearchResult, type Video } from "../api";
import { useI18n } from "../i18n";
import { useDocumentTitle } from "../useDocumentTitle";
import { img } from "../img";
import VideoCard from "../components/VideoCard";
import { STATE_ONLY_FEEDBACK } from "../videoCardKeep";
import { VideoGridSkeleton } from "../components/LoadingState";
import { EmptyState, RevealList } from "../components/ui";
import { searchResultVideo } from "../searchResultVideo";
import SearchResultsHeading from "../components/SearchResultsHeading";
import SearchPlaylistResults from "../components/SearchPlaylistResults";
import SearchCorrectionNote from "../components/SearchCorrectionNote";
import type { SearchCorrection } from "../../../shared/searchCorrection";
import { searchPath } from "../searchMode";
import type { PlaylistSearchResult } from "../searchPlaylists";

function normalizeSearchText(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
}

export default function SearchPage({ onPlay, hideExternalSearch = false, musicAvailable = true }: { onPlay: (video: Video) => void; hideExternalSearch?: boolean; musicAvailable?: boolean }) {
  const { t } = useI18n();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const q = params.get("q")?.trim() ?? "";
  const exact = params.get("exact") === "1";
  useDocumentTitle(q || t("searchTitle"));
  const [videos, setVideos] = useState<Video[]>([]);
  const [localChannels, setLocalChannels] = useState<Channel[]>([]);
  const [ytResults, setYtResults] = useState<SearchResult[]>([]);
  const [ytChannels, setYtChannels] = useState<ChannelSearchResult[]>([]);
  const [ytPlaylists, setYtPlaylists] = useState<PlaylistSearchResult[]>([]);
  const [correction, setCorrection] = useState<SearchCorrection | null>(null);
  const [localLoading, setLocalLoading] = useState(false);
  const [localLoadingMore, setLocalLoadingMore] = useState(false);
  const [localResultsExpanded, setLocalResultsExpanded] = useState(false);
  const [ytLoading, setYtLoading] = useState(false);

  const reloadLocalVideos = useCallback(() => {
    if (!q) return;
    api.feed({ q, limit: localResultsExpanded ? 100 : 8, status: "all" })
      .then((feed) => setVideos(feed.videos))
      .catch(() => setVideos([]));
  }, [localResultsExpanded, q]);

  const toggleLocalResults = () => {
    if (localResultsExpanded) { setLocalResultsExpanded(false); return; }
    // Expanding may reveal more than the initial page held, so pull the rest.
    setLocalLoadingMore(true);
    api.feed({ q, limit: 100, status: "all" })
      .then((feed) => {
        setVideos(feed.videos);
        setLocalResultsExpanded(true);
      })
      .catch(() => {})
      .finally(() => setLocalLoadingMore(false));
  };

  useEffect(() => {
    if (!q) { setVideos([]); setLocalChannels([]); return; }
    let cancelled = false;
    setLocalResultsExpanded(false);
    setLocalLoading(true);
    Promise.all([
      api.feed({ q, limit: 8, status: "all" }),
      api.channels(),
    ]).then(([feed, channels]) => {
      if (cancelled) return;
      const needle = normalizeSearchText(q);
      setVideos(feed.videos);
      setLocalChannels(channels.channels.filter((channel) =>
        normalizeSearchText(channel.title).includes(needle)
        || normalizeSearchText(channel.channel_id).includes(needle)
        || normalizeSearchText(channel.handle ?? "").includes(needle)
        || normalizeSearchText(channel.description ?? "").includes(needle)));
    }).catch(() => {
      if (!cancelled) { setVideos([]); setLocalChannels([]); }
    }).finally(() => { if (!cancelled) setLocalLoading(false); });
    return () => { cancelled = true; };
  }, [q]);

  useEffect(() => {
    const show = (results: SearchResult[], channels: ChannelSearchResult[], playlists: PlaylistSearchResult[]) => {
      setYtResults(results); setYtChannels(channels); setYtPlaylists(playlists);
    };
    setCorrection(null);
    if (!q || hideExternalSearch) { show([], [], []); return; }
    let cancelled = false;
    setYtLoading(true);
    api.youtubeSearch(q, exact)
      .then((result) => {
        if (cancelled) return;
        show(result.results, result.channels, result.playlists ?? []);
        setCorrection(result.correction ?? null);
      })
      .catch(() => { if (!cancelled) show([], [], []); })
      .finally(() => { if (!cancelled) setYtLoading(false); });
    return () => { cancelled = true; };
  }, [q, exact, hideExternalSearch]);

  if (!q) {
    return <EmptyState icon={<Search />} title={t("searchPlaceholder")} />;
  }

  const localChannelIds = new Set(localChannels.map((channel) => channel.channel_id));
  const youtubeChannels = ytChannels.filter((channel) => !localChannelIds.has(channel.channelId));

  return (
    <div className="search-page">
      <SearchResultsHeading query={q} mode="videos" offerOther={musicAvailable} />

      {(localLoading || localChannels.length > 0 || videos.length > 0) && (
        <section className="search-results-section search-results-section--local">
          {(localLoading || localChannels.length > 0) && <>
          <div className="search-results-header">{t("localSearchChannels")}</div>
          {localLoading ? <div className="search-channel-loading" /> : (
            <RevealList
              key={q}
              items={localChannels}
              listClassName="yt-results-list yt-channel-results-list"
              showMore={t("showMore")}
              showLess={t("showLess")}
              renderRow={(channel) => (
                <Link key={channel.channel_id} className="yt-result-row" to={`/channel/${channel.channel_id}`}>
                  {channel.thumbnail ? <img className="yt-search-channel-avatar" src={img(channel.thumbnail)} alt="" loading="lazy" /> : <div className="yt-search-channel-avatar yt-search-channel-avatar--fallback">{channel.title.charAt(0).toUpperCase()}</div>}
                  <div className="yt-result-info">
                    <div className="yt-result-title">{channel.title}</div>
                    <div className="yt-result-meta">{[channel.subscriber_count && `${channel.subscriber_count} ${t("subscribers")}`, ...channel.tags.map((tag) => tag.name)].filter(Boolean).join(" · ")}</div>
                  </div>
                </Link>
              )}
            />
          )}
          </>}

          {(localLoading || videos.length > 0) && <div className="search-local-videos-section">
          <div className="search-results-header">{t("localSearchVideos")}</div>
          {localLoading ? <VideoGridSkeleton count={3} gridSize="sm" /> : (
            <RevealList
              items={videos}
              listClassName="search-local-video-list"
              showMore={t("showMore")}
              showLess={t("showLess")}
              expanded={localResultsExpanded}
              onToggle={toggleLocalResults}
              busy={localLoadingMore}
              renderRow={(video) => <VideoCard key={video.video_id} video={video} onPlay={onPlay} onChanged={reloadLocalVideos} keepAfter={STATE_ONLY_FEEDBACK} searchResultLayout />}
            />
          )}
          </div>}
        </section>
      )}

      {hideExternalSearch && (
        /* Without this the page just stops after the local results, which reads
           as a broken YouTube search rather than a profile restriction. */
        <section className="search-results-section">
          <EmptyState compact icon={<ShieldBan />} title={t("childSearchRestricted")} description={t("childSearchRestrictedHint")} />
        </section>
      )}

      {!hideExternalSearch && (
        <section className="search-results-section">
          <SearchCorrectionNote correction={correction} onExact={(asked) => navigate(searchPath("videos", asked, true))} />
          {youtubeChannels.length > 0 && (
            <>
              <div className="search-results-header">{t("channels")}</div>
              <RevealList
                key={q}
                items={youtubeChannels}
                listClassName="yt-results-list yt-channel-results-list"
                showMore={t("showMore")}
                showLess={t("showLess")}
                renderRow={(channel) => (
                  <Link key={channel.channelId} className="yt-result-row" to={`/channel/${channel.channelId}`}>
                    {channel.thumbnail ? <img className="yt-search-channel-avatar" src={img(channel.thumbnail)} alt="" loading="lazy" /> : <div className="yt-search-channel-avatar" />}
                    <div className="yt-result-info">
                      <div className="yt-result-title">{channel.title}</div>
                      <div className="yt-result-meta">{[channel.handle, channel.subscriberCount && `${channel.subscriberCount} ${t("subscribers")}`, channel.videoCount].filter(Boolean).join(" · ")}</div>
                    </div>
                  </Link>
                )}
              />
            </>
          )}
          <SearchPlaylistResults query={q} playlists={ytPlaylists} />
          <div className="search-results-header">{t("youtubeResults")}</div>
          {ytLoading ? <VideoGridSkeleton count={4} gridSize="sm" /> : ytResults.length === 0 ? null : (
            <div className="search-local-video-list">
              {ytResults.map((result) => (
                <VideoCard
                  key={result.videoId}
                  video={searchResultVideo(result)}
                  onPlay={onPlay}
                  onChanged={reloadLocalVideos}
                  searchResultLayout
                  allowReject={false}
                  allowMarkWatched={false}
                  processing={false}
                />
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
