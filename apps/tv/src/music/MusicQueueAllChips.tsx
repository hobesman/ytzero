import type { Translate } from "../i18n";
import { PhoneChip } from "../phone/PhoneChip";
import type { MusicTrack } from "./musicApi";
import type { MusicStarter } from "./musicRemote";
import { useMusicTrackMenu } from "./musicTrackMenuContext";

/**
 * An album's or playlist's "Play next" and "Add to queue": all its songs, in
 * order, into what is playing, as the song menu does for one. Left out where
 * songs can't be added to what plays.
 */
export function MusicQueueAllChips({ t, session, tracks, from }: { t: Translate; session: MusicStarter; tracks: MusicTrack[]; from: string }) {
  const notice = useMusicTrackMenu()?.notice;
  const enqueue = session.enqueueTracks;
  if (!enqueue) return null;
  const queue = (placement: "next" | "last") => () => {
    void enqueue.call(session, tracks, placement, from).then((queued) => {
      // With nothing playing the songs simply start, so there is nothing to announce.
      if (queued) notice?.(placement === "next" ? t("musicQueuedNext") : t("musicQueuedLast"));
    }, () => {});
  };
  return <>
    <PhoneChip label={t("musicPlayNext")} disabled={!tracks.length} onPress={queue("next")} />
    <PhoneChip label={t("musicAddToQueue")} disabled={!tracks.length} onPress={queue("last")} />
  </>;
}
