import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useI18n } from "../i18n";
import { musicApi } from "../music/musicApi";
import type { RoomCurrent } from "./roomApi";
import { roomPath } from "./roomState";

export type OpenPlayingTarget =
  | { kind: "book"; id: string }
  | { kind: "plex"; id: string }
  | { kind: "song"; videoId: string }
  /** A song an Echo plays from another service (Amazon Music) that isn't matched to a track yet: matched on the tap. */
  | { kind: "echo"; artist: string; title: string; duration: number | null };

/** Where tapping now playing's cover leads: a book's or a Plex title's page, or a song's album (looked up first). */
export function openPlayingTarget(current: RoomCurrent | null): OpenPlayingTarget | null {
  if (!current) return null;
  if (current.origin === "books" && current.book?.bookId) return { kind: "book", id: current.book.bookId };
  if (current.origin === "movies" && current.videoId) return { kind: "plex", id: current.videoId };
  if (current.origin === "music" && current.videoId) return { kind: "song", videoId: current.videoId };
  if (current.origin === "home-assistant") {
    // The server names the track once the Echo watcher (or an earlier tap) matched the song.
    if (current.videoId) return { kind: "song", videoId: current.videoId };
    if (current.artist && current.title) {
      return { kind: "echo", artist: current.artist, title: current.title, duration: current.durationMs ? Math.round(current.durationMs / 1000) : null };
    }
  }
  return null;
}

const targetKey = (target: OpenPlayingTarget | null) => !target ? ""
  : target.kind === "song" ? target.videoId
  : target.kind === "echo" ? `${target.artist}|${target.title}`
  : target.id;

/**
 * The cover's action for the room page, and a note when a song's album can't
 * be found. Opening shows the page in the browse panel below, out of lyrics.
 */
export function useOpenPlaying(homeRoom: string | null, current: RoomCurrent | null, beforeOpen: () => void) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [notice, setNotice] = useState<string | null>(null);
  const target = openPlayingTarget(current);
  const key = targetKey(target);
  useEffect(() => setNotice(null), [key]);
  if (!homeRoom || !target) return { action: undefined, notice };
  const title = current?.title ?? "";
  const go = (path: string) => { beforeOpen(); navigate(roomPath(homeRoom, path)); };
  if (target.kind === "plex") return { action: { label: t("roomOpenPlex", { title }), open: () => go(`plex/item/${encodeURIComponent(target.id)}`) }, notice };
  if (target.kind === "book") return { action: { label: t("roomOpenBook", { title }), open: () => go(`books/book/${encodeURIComponent(target.id)}`) }, notice };
  const album = target.kind === "song" ? () => musicApi.trackAlbum(target.videoId) : () => musicApi.songAlbum(target);
  const action = {
    label: t("roomOpenAlbum", { title }),
    open: () => {
      setNotice(null);
      album().then(
        (browseId) => browseId ? go(`music/album/${encodeURIComponent(browseId)}`) : setNotice(t("roomAlbumNotFound")),
        () => setNotice(t("roomAlbumNotFound")),
      );
    },
  };
  return { action, notice };
}
