import { timerState } from "../../../../shared/room/timerDisplay";
import type { RoomTimer } from "./roomApi";

/**
 * Which timers have just started ringing: those ringing now that weren't at
 * the last look. `seen` is what was ringing then; the answer's `ringing` is
 * what to pass next time. A timer found ringing when room mode opens counts
 * as new, so opening the app while the kitchen beeps still says which one.
 */
export function newlyRinging(seen: ReadonlySet<string>, timers: readonly RoomTimer[], now: number): { ringing: Set<string>; fresh: RoomTimer[] } {
  const ringingNow = timers.filter((timer) => timerState(timer, now) === "ringing");
  return { ringing: new Set(ringingNow.map((timer) => timer.id)), fresh: ringingNow.filter((timer) => !seen.has(timer.id)) };
}
