import { describe, expect, test } from "bun:test";
import type { RoomTimer } from "./roomApi";
import {
  formatTimerClock, liveTimers, shownTimers, SOON_MS, timerEndedAt, timerLeftFraction, timerName, timerRemainingMs,
  timerState, timersByRoom, timerWhere,
} from "./timerDisplay";

const NOW = 1_796_592_000_000;

function timer(over: Partial<RoomTimer> = {}): RoomTimer {
  return {
    id: "t1", entity: "media_player.family_room_family_room_dot", device: "Family Room Dot", room: "Family Room",
    label: "banana", status: "running", durationMs: 1_800_000, triggerTime: NOW + 900_000, pausedMs: null, endedAt: null, ...over,
  };
}

const paused = (over: Partial<RoomTimer> = {}) => timer({ status: "paused", pausedMs: 95_000, triggerTime: null, ...over });
const ended = (over: Partial<RoomTimer> = {}) => timer({ status: "ended", triggerTime: null, endedAt: NOW - 60_000, ...over });

describe("formatTimerClock", () => {
  test("reads as a timer does, minutes and seconds, and hours only when there are some", () => {
    expect(formatTimerClock(1_800_000)).toBe("30:00");
    expect(formatTimerClock(946_000)).toBe("15:46");
    expect(formatTimerClock(9000)).toBe("0:09");
    expect(formatTimerClock(3_600_000)).toBe("1:00:00");
    expect(formatTimerClock(3_905_000)).toBe("1:05:05");
  });

  test("the last second of a minute still reads as that minute, and zero as zero", () => {
    expect(formatTimerClock(59_999)).toBe("1:00");
    expect(formatTimerClock(1)).toBe("0:01");
    expect(formatTimerClock(0)).toBe("0:00");
    expect(formatTimerClock(-5000)).toBe("0:00");
  });
});

describe("timerRemainingMs", () => {
  test("counts down to the trigger time on the screen's own clock", () => {
    expect(timerRemainingMs(timer(), NOW)).toBe(900_000);
    expect(timerRemainingMs(timer(), NOW + 300_000)).toBe(600_000);
  });

  test("never goes below zero once the time is up", () => {
    expect(timerRemainingMs(timer(), NOW + 2_000_000)).toBe(0);
  });

  test("a paused timer holds still at what was left; one that has gone off has nothing left", () => {
    expect(timerRemainingMs(paused(), NOW)).toBe(95_000);
    expect(timerRemainingMs(paused(), NOW + 600_000)).toBe(95_000);
    expect(timerRemainingMs(ended(), NOW)).toBe(0);
  });

  test("a timer that says nothing about its own time says nothing", () => {
    expect(timerRemainingMs(timer({ triggerTime: null }), NOW)).toBe(null);
    expect(timerRemainingMs(paused({ pausedMs: null }), NOW)).toBe(null);
  });
});

describe("timerState", () => {
  test("green while counting, red inside the last minute", () => {
    expect(timerState(timer(), NOW)).toBe("running");
    expect(timerState(timer({ triggerTime: NOW + SOON_MS + 1 }), NOW)).toBe("running");
    expect(timerState(timer({ triggerTime: NOW + SOON_MS }), NOW)).toBe("soon");
    expect(timerState(timer({ triggerTime: NOW + 1000 }), NOW)).toBe("soon");
  });

  test("the server's own held and gone-off states are taken as given", () => {
    expect(timerState(paused(), NOW)).toBe("paused");
    expect(timerState(ended(), NOW)).toBe("ended");
  });

  test("a running timer whose time this screen watched pass is ringing, not over", () => {
    const over = timer({ triggerTime: NOW - 1000 });
    expect(timerState(over, NOW)).toBe("ringing");
    expect(timerEndedAt(over)).toBe(null);
  });

  test("a timer with no time at all is left counting rather than called ended", () => {
    expect(timerState(timer({ triggerTime: null }), NOW)).toBe("running");
    expect(timerEndedAt(timer())).toBe(null);
    expect(timerEndedAt(ended())).toBe(NOW - 60_000);
  });
});

/*
 * The banana timer, as Home Assistant actually reported it: due at 21:22:42,
 * still ON and in the running list at 21:24:21 and 21:24:33, and OFF only once
 * it was dismissed at 21:24:35. Amazon's own remainingTime froze at a stale
 * 118000 the whole time it rang, which is why nothing here counts on it.
 */
describe("a timer watched through its ring", () => {
  const DUE = 1_796_592_162_287;
  const banana = timer({ label: "banana", durationMs: 1_800_000, triggerTime: DUE });

  test("counts down while its time is ahead", () => {
    expect(timerState(banana, DUE - 600_000)).toBe("running");
    expect(timerState(banana, DUE - 30_000)).toBe("soon");
  });

  test("is ringing, not ended, for as long as Amazon keeps it on", () => {
    expect(timerState(banana, DUE + 1000)).toBe("ringing");
    expect(timerState(banana, DUE + 99_000)).toBe("ringing");
    expect(timerEndedAt(banana)).toBe(null);
    expect(timerLeftFraction(banana, DUE + 99_000)).toBe(0);
  });

  test("has ended only once the dismissal turns it off", () => {
    const dismissed = timer({ status: "ended", triggerTime: null, endedAt: DUE });
    expect(timerState(dismissed, DUE + 113_000)).toBe("ended");
    expect(timerEndedAt(dismissed)).toBe(DUE);
  });

  test("while it rings it is still live, and it comes before one counting down", () => {
    const counting = timer({ id: "counting", triggerTime: DUE + 600_000 });
    const ringing = timer({ id: "ringing", triggerTime: DUE });
    const at = DUE + 1000;
    expect(liveTimers([counting, ringing], at).map((one) => one.id)).toEqual(["ringing", "counting"]);
    expect(shownTimers([counting, ringing], at).map((one) => one.id)).toEqual(["ringing", "counting"]);
  });
});

describe("timerLeftFraction", () => {
  test("is how much of the timer is left, so a dial drains rather than fills", () => {
    expect(timerLeftFraction(timer({ triggerTime: NOW + 1_800_000 }), NOW)).toBe(1);
    expect(timerLeftFraction(timer(), NOW)).toBe(0.5);
    expect(timerLeftFraction(timer({ triggerTime: NOW + 450_000 }), NOW)).toBe(0.25);
  });

  test("a timer just set is full, which is the moment somebody is watching it", () => {
    expect(timerLeftFraction(timer({ durationMs: 300_000, triggerTime: NOW + 299_000 }), NOW)).toBe(299_000 / 300_000);
  });

  test("a timer that has gone off has nothing left, however little it knows about itself", () => {
    expect(timerLeftFraction(ended(), NOW)).toBe(0);
    expect(timerLeftFraction(ended({ durationMs: null }), NOW)).toBe(0);
  });

  test("is nothing without a length to measure against", () => {
    expect(timerLeftFraction(timer({ durationMs: null }), NOW)).toBe(null);
    expect(timerLeftFraction(timer({ durationMs: 0 }), NOW)).toBe(null);
  });
});

describe("shownTimers", () => {
  test("counting first and soonest of those, then held, then gone off most recently", () => {
    const timers = [
      ended({ id: "ended-old", endedAt: NOW - 900_000 }),
      timer({ id: "late", triggerTime: NOW + 900_000 }),
      paused({ id: "held" }),
      ended({ id: "ended-new", endedAt: NOW - 30_000 }),
      timer({ id: "soon", triggerTime: NOW + 30_000 }),
    ];
    expect(shownTimers(timers, NOW).map((one) => one.id)).toEqual(["soon", "late", "held", "ended-new", "ended-old"]);
  });

  test("leaves out a timer with no time to show", () => {
    expect(shownTimers([timer({ id: "mystery", triggerTime: null, durationMs: null })], NOW)).toEqual([]);
    expect(shownTimers([paused({ id: "mystery", pausedMs: null })], NOW)).toEqual([]);
  });

  test("liveTimers is what is still counting or held, never what has gone off", () => {
    const timers = [ended({ id: "done" }), timer({ id: "run" }), paused({ id: "held" })];
    expect(liveTimers(timers, NOW).map((one) => one.id)).toEqual(["run", "held"]);
  });
});

describe("timersByRoom", () => {
  const here = timer({ id: "here", room: "Family Room", triggerTime: NOW + 900_000 });
  const there = timer({ id: "there", room: "Kitchen", triggerTime: NOW + 600_000 });
  const nowhere = timer({ id: "nowhere", room: null, device: "Garage Dot", triggerTime: NOW + 300_000 });

  test("the room's own are its own, whatever the case or spacing of the name", () => {
    const split = timersByRoom([there, here, nowhere], "  family room  ", NOW);
    expect(split.here.map((one) => one.id)).toEqual(["here"]);
    expect(split.elsewhere.map((one) => one.id)).toEqual(["nowhere", "there"]);
  });

  test("a timer in a room with no tablet of its own is still somewhere", () => {
    expect(timersByRoom([nowhere], "Family Room", NOW).elsewhere.length).toBe(1);
    expect(timerWhere(nowhere)).toBe("Garage Dot");
    expect(timerWhere(here)).toBe("Family Room");
    expect(timerWhere(timer({ room: null, device: null }))).toBe(null);
  });

  test("a room with nothing running still shows the house's", () => {
    const split = timersByRoom([there], "Family Room", NOW);
    expect(split.here).toEqual([]);
    expect(split.elsewhere.map((one) => one.id)).toEqual(["there"]);
  });
});

describe("timerName", () => {
  test("capitalises the label Alexa stored as it heard it", () => {
    expect(timerName(timer({ label: "banana" }), "Timer")).toBe("Banana");
    expect(timerName(timer({ label: "banana bread" }), "Timer")).toBe("Banana bread");
  });

  test("leaves a label that needs nothing doing alone", () => {
    expect(timerName(timer({ label: "Banana" }), "Timer")).toBe("Banana");
    expect(timerName(timer({ label: "20 minutes" }), "Timer")).toBe("20 minutes");
  });

  test("an unnamed timer takes the word for one", () => {
    expect(timerName(timer({ label: null }), "Timer")).toBe("Timer");
    expect(timerName(timer({ label: "  " }), "Timer")).toBe("Timer");
  });
});
