import { Link } from "react-router-dom";
import { ListVideo } from "lucide-react";
import type { PlaylistSearchResult } from "../searchPlaylists";
import { useI18n } from "../i18n";
import { img } from "../img";
import { RevealList } from "./ui";
import "./SearchPlaylistResults.css";

/** YouTube playlists found by search. Each opens the followed-playlist page,
 * which imports the playlist on first visit. */
export default function SearchPlaylistResults({ query, playlists }: { query: string; playlists: PlaylistSearchResult[] }) {
  const { t } = useI18n();
  if (playlists.length === 0) return null;
  return (
    <div className="search-playlist-results">
      <div className="search-results-header">{t("playlists")}</div>
      <RevealList
        key={query}
        items={playlists}
        listClassName="yt-results-list"
        showMore={t("showMore")}
        showLess={t("showLess")}
        renderRow={(playlist) => (
          <Link key={playlist.playlistId} className="yt-result-row" to={`/playlist/${playlist.playlistId}`}>
            <div className="yt-result-thumb search-playlist-thumb">
              {playlist.thumbnail ? <img src={img(playlist.thumbnail)} alt="" loading="lazy" /> : <span className="search-playlist-thumb__empty"><ListVideo /></span>}
              {playlist.videoCount && <span className="yt-result-dur search-playlist-count"><ListVideo />{playlist.videoCount}</span>}
            </div>
            <div className="yt-result-info">
              <div className="yt-result-title">{playlist.title}</div>
              <div className="yt-result-meta">{playlist.channelTitle}</div>
            </div>
          </Link>
        )}
      />
    </div>
  );
}
