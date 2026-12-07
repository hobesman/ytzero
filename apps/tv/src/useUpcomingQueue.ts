import { useCallback, useEffect, useMemo, useState } from "react";
import type { YtZeroApi } from "./api";
import type { PlaybackQueueContext } from "./playbackQueue";
import { useSessionQueueItems } from "./SessionQueue";
import type { Video } from "./types";
import { canRevealMoreUpcoming, nextUpcomingLimit, sessionIdsAhead, upcomingFromSession } from "./upcomingQueue";

/**
 * The run of videos a details page will play after this one, revealed a few at
 * a time. Nothing is requested until the viewer asks for more than the single
 * next video `usePlaybackSequence` already resolved.
 */
export function useUpcomingQueue({ api, video, context, direction, next, enabled }: {
  api: YtZeroApi; video: Video; context: PlaybackQueueContext | null;
  direction: "oldest" | "newest"; next: Video | null; enabled: boolean;
}) {
  const items = useSessionQueueItems();
  const [requested, setRequested] = useState(0);
  const [loaded, setLoaded] = useState<{ key: string; videos: Video[]; requested: number } | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const key = useMemo(() => JSON.stringify([video.video_id, context, direction]), [context, direction, video.video_id]);
  // The session queue lives on the device, so its run ahead needs no request.
  const sessionIds = useMemo(() => sessionIdsAhead(context, video.video_id), [context, video.video_id]);
  const isSession = context?.kind === "session";

  useEffect(() => {
    setRequested(0);
    setLoaded(null);
    setLoading(false);
    setFailed(false);
  }, [key]);

  useEffect(() => {
    if (!enabled || isSession || !context || requested === 0 || loaded?.requested === requested) return;
    let active = true;
    setLoading(true);
    setFailed(false);
    api.playbackUpcoming(video.video_id, direction, context, requested)
      .then((result) => { if (active) setLoaded({ key, videos: result.videos, requested }); })
      .catch(() => { if (active) setFailed(true); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [api, context, direction, enabled, isSession, key, loaded?.requested, requested, video.video_id]);

  const videos = useMemo(() => {
    if (isSession) return upcomingFromSession(sessionIds, [...items, ...(next ? [next] : [])], requested);
    return loaded?.key === key ? loaded.videos : [];
  }, [isSession, items, key, loaded, next, requested, sessionIds]);

  const canShowMore = isSession
    ? requested < sessionIds.length
    : canRevealMoreUpcoming({ requested: loaded?.key === key ? loaded.requested : 0, received: loaded?.key === key ? loaded.videos.length : 0, hasNext: Boolean(next) });

  const showMore = useCallback(() => setRequested((current) => nextUpcomingLimit(current)), []);
  return { videos, loading, failed, canShowMore: enabled && canShowMore, showMore };
}
