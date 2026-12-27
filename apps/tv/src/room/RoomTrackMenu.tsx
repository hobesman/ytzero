import { useCallback, useMemo, useState, type ReactNode } from "react";
import type { Translate } from "../i18n";
import type { MusicApi, MusicTrack } from "../music/musicApi";
import { MusicTrackSheet } from "../music/MusicTrackMenu";
import { MusicTrackMenuContext } from "../music/musicTrackMenuContext";
import type { RoomMusicStarter } from "./roomMusicStarter";

/**
 * Room mode's song menu: Play next and Add to queue, into what the room's
 * Echo plays (through `starter`). The music screens open it from a song's ⋮
 * or a long press, as in music mode; the room says how it went.
 */
export function RoomTrackMenuProvider({ api, starter, t, children }: { api: MusicApi; starter: RoomMusicStarter; t: Translate; children: ReactNode }) {
  const [track, setTrack] = useState<MusicTrack | null>(null);
  const open = useCallback((chosen: MusicTrack) => setTrack(chosen), []);
  const enqueue = starter.enqueueFromMenu;
  const menu = useMemo(() => enqueue ? { open, label: t("musicMoreOptions") } : null, [enqueue, open, t]);
  const queue = (placement: "next" | "last") => () => {
    if (track) enqueue?.(track, placement);
  };
  return <MusicTrackMenuContext.Provider value={menu}>
    {children}
    {track ? <MusicTrackSheet api={api} t={t} track={track} onClose={() => setTrack(null)} rows={[
      { key: "next", icon: "queueNext", label: t("musicPlayNext"), run: queue("next") },
      { key: "last", icon: "queueAdd", label: t("musicAddToQueue"), run: queue("last") },
    ]} /> : null}
  </MusicTrackMenuContext.Provider>;
}
