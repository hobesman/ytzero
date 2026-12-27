import { roomDisplay } from "./roomState";
import type { AlexaRoom } from "./roomTypes";

/** What a screen asks before a tap replaces what a room plays: its title when known, and whether what was tapped can join its queue instead. */
export type RoomReplaceQuestion = { playing: string | null; starting: boolean; canQueue: boolean };

/**
 * Whether to ask before starting something in a room, so a stray tap can't
 * cut off what plays there. Null (just do it) when nothing plays or it is
 * paused. Hoban Music and Hoban Tube each have a queue of their own, so songs
 * can go after a song and videos after a video, but not one after the other.
 * `queueing`: a page's "Play next" or "Add to
 * queue" button, which starts the songs at once where there is no queue to
 * join. What is picked from a song's menu is deliberate, and never asked about.
 */
export function roomReplaceQuestion(room: AlexaRoom | null, tapped: { queue?: "music" | "video"; queueing?: boolean }): RoomReplaceQuestion | null {
  const display = roomDisplay(room);
  if (display.kind !== "playing" && display.kind !== "starting") return null;
  const starting = display.kind === "starting";
  const joins = Boolean(tapped.queue) && (starting ? display.item.skill : display.current.origin) === tapped.queue;
  if (tapped.queueing && joins) return null;
  return {
    playing: (starting ? display.item.title : display.current.title)?.trim() || null,
    starting,
    // A play still on its way has no place in the queue to go after yet.
    canQueue: joins && !tapped.queueing && !starting,
  };
}

/** A second tap this soon after the question opens is the end of a double tap, not an answer. */
export const REPLACE_ANSWER_AFTER_MS = 400;
