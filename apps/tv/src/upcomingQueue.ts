import type { PlaybackQueueContext } from "./playbackQueue";
import type { Video } from "./types";

/** The server's own ceiling on one upcoming request (app/src/playbackAdjacent.ts). */
export const UPCOMING_LIMIT = 50;
/** How many more videos one tap of Show more reveals. */
export const UPCOMING_PAGE = 4;

/** The limit to ask for after another tap of Show more. */
export function nextUpcomingLimit(requested: number): number {
  return Math.min(UPCOMING_LIMIT, Math.max(UPCOMING_PAGE, requested + UPCOMING_PAGE));
}

/**
 * The ids ahead of the current video in a session play queue, which the device
 * already holds in full: paging through it needs no request.
 */
export function sessionIdsAhead(context: PlaybackQueueContext | null, currentVideoId: string): string[] {
  if (context?.kind !== "session") return [];
  const index = context.ids.indexOf(currentVideoId);
  return index < 0 ? [] : context.ids.slice(index + 1);
}

/** Those ids as videos, as far as the device knows them, up to the revealed limit. */
export function upcomingFromSession(ids: readonly string[], known: Video[], limit: number): Video[] {
  if (limit <= 0) return [];
  const byId = new Map(known.map((video) => [video.video_id, video]));
  return ids.slice(0, limit).flatMap((id) => byId.get(id) ? [byId.get(id)!] : []);
}

/**
 * Whether Show more can still reveal anything.
 *
 * Before the first tap only the resolved next video is on screen, and whether
 * a second one follows is unknown until asked — so the button is offered
 * whenever there is a next video at all. After a tap, a response shorter than
 * the limit it asked for means the run has ended.
 */
export function canRevealMoreUpcoming({ requested, received, hasNext }: { requested: number; received: number; hasNext: boolean }): boolean {
  if (requested === 0) return hasNext;
  if (requested >= UPCOMING_LIMIT) return false;
  return received >= requested;
}

/** The videos to list under Up next: the resolved next video until the run is loaded. */
export function upcomingList(next: Video | null, upcoming: Video[]): Video[] {
  if (upcoming.length) return upcoming;
  return next ? [next] : [];
}

/**
 * The list as it stands after the viewer acted on one of its videos from the
 * long-press menu: the changed video takes its own place, and an archived one
 * leaves the run.
 */
export function applyUpcomingChanges(videos: Video[], changes: Record<string, Video>): Video[] {
  return videos
    .map((video) => changes[video.video_id] ?? video)
    .filter((video) => video.status !== "archived");
}
