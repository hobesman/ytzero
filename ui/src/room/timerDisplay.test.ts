import { describe, expect, test } from "bun:test";
import type { RoomTimer } from "./roomApi";
import {
  formatTimerClock, liveTimers, shownTimers, SOON_MS, timerEndedAt, timerName, timerProgress, timerRemainingMs,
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

  test("a running timer whose time this screen watched pass has ended, poll or no poll", () => {
    const over = timer({ triggerTime: NOW - 1000 });
    expect(timerState(over, NOW)).toBe("ended");
    expect(timerEndedAt(over, NOW)).toBe(NOW - 1000);
  });

  test("a timer with no time at all is left counting rather than called ended", () => {
    expect(timerState(timer({ triggerTime: null }), NOW)).toBe("running");
    expect(timerEndedAt(timer(), NOW)).toBe(null);
    expect(timerEndedAt(ended(), NOW)).toBe(NOW - 60_000);
  });
});

describe("timerProgress", () => {
  test("is how far through the timer is, not how much is left", () => {
    expect(timerProgress(timer(), NOW)).toBe(0.5);
    expect(timerProgress(timer({ triggerTime: NOW + 1_350_000 }), NOW)).toBe(0.25);
  });

  test("a timer that has gone off is all the way through, however little it knows about itself", () => {
    expect(timerProgress(ended(), NOW)).toBe(1);
    expect(timerProgress(ended({ durationMs: null }), NOW)).toBe(1);
  });

  test("is nothing without a length to measure against", () => {
    expect(timerProgress(timer({ durationMs: null }), NOW)).toBe(null);
    expect(timerProgress(timer({ durationMs: 0 }), NOW)).toBe(null);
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
