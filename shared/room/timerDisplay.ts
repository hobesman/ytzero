/**
 * What a screen needs to show an Alexa timer.
 *
 * The server reports when a timer fires rather than how long is left, so the
 * countdown runs on the device's own clock: it stays smooth and right between
 * polls, and a slow poll costs nothing but a late arrival.
 */
import type { RoomTimer } from "./roomTypes";

/**
 * What a timer looks like on screen.
 *
 * Two of these are the clock's rather than the server's. "soon" is a running
 * timer inside its last minute. "ringing" is one whose time has passed and
 * that Amazon still calls ON: a timer sounding on the Echo stays ON, and in
 * the running list, until somebody dismisses it — a banana timer was watched
 * ring for nearly two minutes that way — so the moment the room is beeping is
 * the moment this has to be told apart from a timer that is over and done.
 */
export type TimerState = "running" | "soon" | "ringing" | "paused" | "ended";

/** A running timer's last minute, where it turns red. */
export const SOON_MS = 60_000;

/**
 * Milliseconds left, or null when the timer says nothing about its own time. A
 * paused timer holds still at what was left when it was paused; one that has
 * gone off has nothing left.
 */
export function timerRemainingMs(timer: RoomTimer, now: number): number | null {
  if (timer.status === "ended") return 0;
  if (timer.status === "paused") return timer.pausedMs == null ? null : Math.max(0, timer.pausedMs);
  if (timer.triggerTime == null) return null;
  return Math.max(0, timer.triggerTime - now);
}

/**
 * The state to paint it in. A timer Amazon still calls ON whose trigger time
 * has passed is sounding on its Echo, not finished: only a dismissal turns it
 * OFF, and only then has it ended.
 */
export function timerState(timer: RoomTimer, now: number): TimerState {
  if (timer.status !== "running") return timer.status;
  const remaining = timerRemainingMs(timer, now);
  if (remaining === null) return "running";
  if (remaining === 0) return "ringing";
  return remaining <= SOON_MS ? "soon" : "running";
}

/**
 * When it went off, for a timer that is over: the time Amazon had it due,
 * which is when it rang rather than when it was dismissed. A ringing timer has
 * no such time, because it has not finished happening.
 */
export const timerEndedAt = (timer: RoomTimer) => (timer.status === "ended" ? timer.endedAt : null);

/**
 * A length as a clock: 15:46, 30:00, and 1:05:00 once past an hour. Seconds
 * round up, so a timer shows 1:00 for the whole of its last minute and 0:00
 * only when it is done.
 */
export function formatTimerClock(ms: number): string {
  const total = Math.ceil(Math.max(0, ms) / 1000);
  const seconds = total % 60;
  const minutes = Math.floor(total / 60) % 60;
  const hours = Math.floor(total / 3600);
  const pad = (value: number) => String(value).padStart(2, "0");
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${minutes}:${pad(seconds)}`;
}

/**
 * How much of the timer is left, 0 to 1, or null when it was set for no length
 * we know. A dial drains as a kitchen timer's does: full when it is set, gone
 * when it goes off. Drawn the other way round, the only timer that looks full
 * is one that has finished, and a timer somebody has just set — the one moment
 * they are watching it — looks like nothing is happening.
 */
export function timerLeftFraction(timer: RoomTimer, now: number): number | null {
  const state = timerState(timer, now);
  if (state === "ringing" || state === "ended") return 0;
  const remaining = timerRemainingMs(timer, now);
  if (remaining == null || !timer.durationMs) return null;
  return Math.min(1, Math.max(0, remaining / timer.durationMs));
}

/**
 * Reading order: a timer sounding in the room comes before every other, then
 * what is counting down, then what is held, then what is over.
 */
const RANK: Record<TimerState, number> = { ringing: 0, soon: 1, running: 1, paused: 2, ended: 3 };

/** The timers worth showing, in that order; the ones counting down soonest first, the ones over most recent first. */
export function shownTimers(timers: readonly RoomTimer[], now: number): RoomTimer[] {
  return timers
    .filter((timer) => timerRemainingMs(timer, now) != null)
    .sort((a, b) => {
      const rank = RANK[timerState(a, now)];
      const order = rank - RANK[timerState(b, now)];
      if (order !== 0) return order;
      if (rank === 3) return (timerEndedAt(b) ?? 0) - (timerEndedAt(a) ?? 0);
      return (timerRemainingMs(a, now) ?? 0) - (timerRemainingMs(b, now) ?? 0);
    });
}

/** The timers still counting down or held: what a clock face and a pill care about. */
export const liveTimers = (timers: readonly RoomTimer[], now: number) => shownTimers(timers, now).filter((timer) => timerState(timer, now) !== "ended");

/**
 * This room's timers and the rest of the house's, each in reading order. A
 * tablet leads with its own room because that is the timer somebody set
 * standing in front of it.
 */
export function timersByRoom(timers: readonly RoomTimer[], room: string, now: number): { here: RoomTimer[]; elsewhere: RoomTimer[] } {
  const mine = room.trim().toLowerCase();
  const shown = shownTimers(timers, now);
  const isMine = (timer: RoomTimer) => (timer.room ?? "").trim().toLowerCase() === mine;
  return { here: shown.filter(isMine), elsewhere: shown.filter((timer) => !isMine(timer)) };
}

/** Where a timer is, for a row that lists another room's: its room, or failing that its Echo. */
export const timerWhere = (timer: RoomTimer) => timer.room ?? timer.device ?? null;

/**
 * A timer's name as a screen shows it. Alexa keeps the label exactly as it
 * heard it, so "set banana timer for 30 minutes" is stored "banana"; a screen
 * capitalises it the way Alexa never does, as spoken room names are (see
 * normalizeRoomName).
 */
export function timerName(timer: RoomTimer, fallback: string): string {
  const label = timer.label?.trim();
  if (!label) return fallback;
  return label.replace(/^\p{Ll}/u, (letter) => letter.toLocaleUpperCase());
}
