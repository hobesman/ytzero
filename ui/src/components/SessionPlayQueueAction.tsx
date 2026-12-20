import { ListMinus, ListPlus, ListStart } from "lucide-react";
import type { MouseEvent } from "react";
import { api, type Video } from "../api";
import { emitToast } from "../events";
import { useI18n } from "../i18n";
import { addToSessionPlayQueue, playNextInSessionPlayQueue, removeFromSessionPlayQueue, useSessionPlayQueue } from "../sessionPlayQueue";
import Tooltip from "./Tooltip";

/** The play queue's toggle. */
export function SessionPlayQueueAction({ video, compact = false }: { video: Pick<Video, "video_id" | "title" | "thumbnail" | "channel_title">; compact?: boolean }) {
  const { t } = useI18n();
  const queued = useSessionPlayQueue().some((item) => item.video_id === video.video_id);
  const toggle = (event: MouseEvent<HTMLButtonElement>) => {
    event.preventDefault(); event.stopPropagation();
    if (queued) { removeFromSessionPlayQueue(video.video_id); emitToast(t("sessionQueueRemoved")); return; }
    if (!addToSessionPlayQueue(video)) return;
    emitToast(t("sessionQueueAdded"));
    void api.importVideo(video.video_id).catch(() => { removeFromSessionPlayQueue(video.video_id); emitToast(t("sessionQueueImportFailed"), "danger"); });
  };
  const label = t(queued ? "sessionQueueRemove" : "sessionQueueAdd");
  const button = <button type="button" className={`action-btn${queued ? " active" : ""}`} aria-label={label} title={compact ? label : undefined} onClick={toggle}>{queued ? <ListMinus /> : <ListPlus />}</button>;
  return compact ? button : <Tooltip text={label}>{button}</Tooltip>;
}

/**
 * "Play next": the video goes right after the one open, or first in the play
 * queue. Shown once the queue has something in it; before that it would only
 * repeat "Add to play queue".
 */
export function SessionPlayNextAction({ video, compact = false }: { video: Pick<Video, "video_id" | "title" | "thumbnail" | "channel_title">; compact?: boolean }) {
  const { t } = useI18n();
  const items = useSessionPlayQueue();
  if (!items.length) return null;
  const queued = items.some((item) => item.video_id === video.video_id);
  const playNext = (event: MouseEvent<HTMLButtonElement>) => {
    event.preventDefault(); event.stopPropagation();
    if (!playNextInSessionPlayQueue(video)) return;
    emitToast(t("sessionQueuePlayingNext"));
    if (!queued) void api.importVideo(video.video_id).catch(() => { removeFromSessionPlayQueue(video.video_id); emitToast(t("sessionQueueImportFailed"), "danger"); });
  };
  const label = t("sessionQueuePlayNext");
  const button = <button type="button" className="action-btn" aria-label={label} title={compact ? label : undefined} onClick={playNext}><ListStart /></button>;
  return compact ? button : <Tooltip text={label}>{button}</Tooltip>;
}
