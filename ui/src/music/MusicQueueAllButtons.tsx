import { ListEnd, ListStart } from "lucide-react";
import { emitToast } from "../events";
import { useI18n } from "../i18n";
import { Button } from "../components/ui";
import type { MusicTrack } from "./musicApi";
import { musicPlayer } from "./musicPlayer";

/**
 * An album's or playlist's "Play next" and "Add to queue": all its songs, in
 * order, into what is playing, as the song menu does for one. With nothing
 * playing, they simply play.
 */
export function MusicQueueAllButtons({ tracks, from }: { tracks: readonly MusicTrack[]; from: string }) {
  const { t } = useI18n();
  const queue = (placement: "next" | "last") => () => {
    if (musicPlayer.snapshot().queue) emitToast(placement === "next" ? t("musicQueuedNext") : t("musicQueuedLast"));
    musicPlayer.enqueueTracks(tracks, placement, from);
  };
  return <>
    <Button leadingIcon={<ListStart />} disabled={!tracks.length} onClick={queue("next")}>{t("musicPlayNext")}</Button>
    <Button leadingIcon={<ListEnd />} disabled={!tracks.length} onClick={queue("last")}>{t("musicAddToQueue")}</Button>
  </>;
}
