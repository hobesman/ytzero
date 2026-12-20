import { ListMinus, ListPlus, ListStart } from "lucide-react";
import type { MouseEvent } from "react";
import { api, type Video } from "../api";
import { emitToast } from "../events";
import { useI18n } from "../i18n";
import { addToSessionPlayQueue, playNextInSessionPlayQueue, removeFromSessionPlayQueue, useSessionPlayQueue } from "../sessionPlayQueue";
import Tooltip from "./Tooltip";

/** The play queue's toggle, and "Play next" beside it once the queue has something in it. */
export function SessionPlayQueueAction({ video, compact = false }: { video: Pick<Video, "video_id" | "title" | "thumbnail" | "channel_title">; compact?: boolean }) {
  const { t } = useI18n();
  const items = useSessionPlayQueue();
  const queued = items.some((item) => item.video_id === video.video_id);
  const toggle = (event: MouseEvent<HTMLButtonElement>) => {
    event.preventDefault(); event.stopPropagation();
    if (queued) { removeFromSessionPlayQueue(video.video_id); emitToast(t("sessionQueueRemoved")); return; }
    if (!addToSessionPlayQueue(video)) return;
    emitToast(t("sessionQueueAdded"));
    void api.importVideo(video.video_id).catch(() => { removeFromSessionPlayQueue(video.video_id); emitToast(t("sessionQueueImportFailed"), "danger"); });
  };
  const playNext = (event: MouseEvent<HTMLButtonElement>) => {
    event.preventDefault(); event.stopPropagation();
    if (!playNextInSessionPlayQueue(video)) return;
    emitToast(t("sessionQueuePlayingNext"));
    if (!queued) void api.importVideo(video.video_id).catch(() => { removeFromSessionPlayQueue(video.video_id); emitToast(t("sessionQueueImportFailed"), "danger"); });
  };
  const label = t(queued ? "sessionQueueRemove" : "sessionQueueAdd");
  const button = <button type="button" className={`action-btn${queued ? " active" : ""}`} aria-label={label} title={compact ? label : undefined} onClick={toggle}>{queued ? <ListMinus /> : <ListPlus />}</button>;
  // With an empty queue, "Play next" would only repeat "Add to play queue".
  const nextLabel = t("sessionQueuePlayNext");
  const next = items.length ? <button type="button" className="action-btn" aria-label={nextLabel} title={compact ? nextLabel : undefined} onClick={playNext}><ListStart /></button> : null;
  return compact ? <>{next}{button}</> : <>{next ? <Tooltip text={nextLabel}>{next}</Tooltip> : null}<Tooltip text={label}>{button}</Tooltip></>;
}
