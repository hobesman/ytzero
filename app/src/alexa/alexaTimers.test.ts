import { describe, expect, test } from "bun:test";
import {
  ALEXA_TIMERS_TEMPLATE, createAlexaTimerReader, currentAlexaTimers, ENDED_WINDOW_MS, parseAlexaTimer, sortAlexaTimers,
  withRooms, type AlexaTimer,
} from "./alexaTimers";
import type { HomeAssistantClient } from "./homeAssistant";

const NOW = 1_796_592_000_000;

/** A row shaped like the template's output for a timer that is counting down. */
const running = {
  id: "A2DS1Q2TPDJ48U-G6G22N06250307HN-2e53ec92_TIMER",
  entity: "media_player.kitchen_kitchen_dot",
  device: "Kitchen Dot",
  label: "banana",
  status: "ON",
  triggerTime: NOW + 900_000,
  remainingTime: 1_799_000,
  durationMs: 1_800_000,
};

function timer(over: Partial<AlexaTimer> = {}): AlexaTimer {
  return {
    id: "t1", entity: null, device: null, label: null, status: "running",
    durationMs: null, triggerTime: null, pausedMs: null, endedAt: null, ...over,
  };
}

/** A client whose only job is to answer the template, counting how often it is asked. */
function stubClient(answer: unknown) {
  let renders = 0;
  const client = { template: async () => { renders += 1; return answer; } } as unknown as HomeAssistantClient;
  return { client, renders: () => renders };
}

describe("parseAlexaTimer", () => {
  test("reads a running timer, counting down to its trigger time", () => {
    expect(parseAlexaTimer(running)).toEqual({
      id: running.id,
      entity: "media_player.kitchen_kitchen_dot",
      device: "Kitchen Dot",
      label: "banana",
      status: "running",
      durationMs: 1_800_000,
      triggerTime: NOW + 900_000,
      pausedMs: null,
      endedAt: null,
    });
  });

  test("a paused timer keeps what is left on it and has nothing to count down to", () => {
    const paused = parseAlexaTimer({ ...running, status: "PAUSED", remainingTime: 95_000 });
    expect(paused).toMatchObject({ status: "paused", pausedMs: 95_000, triggerTime: null, endedAt: null });
  });

  test("Amazon's OFF is a timer that has gone off, and its trigger time is when it did", () => {
    const ended = parseAlexaTimer({ ...running, status: "OFF", triggerTime: NOW - 60_000, remainingTime: 0 });
    expect(ended).toMatchObject({ status: "ended", endedAt: NOW - 60_000, triggerTime: null, pausedMs: null });
  });

  test("an unnamed timer has no label rather than an empty one", () => {
    expect(parseAlexaTimer({ ...running, label: null })?.label).toBeNull();
    expect(parseAlexaTimer({ ...running, label: "   " })?.label).toBeNull();
  });

  test("Amazon's zero for a time it has no value for is not a time", () => {
    expect(parseAlexaTimer({ ...running, triggerTime: 0, durationMs: 0 })).toMatchObject({ triggerTime: null, durationMs: null });
    expect(parseAlexaTimer({ ...running, status: "OFF", triggerTime: 0 })).toMatchObject({ endedAt: null });
  });

  test("a row without an id is not a timer", () => {
    expect(parseAlexaTimer({ ...running, id: null })).toBeNull();
    expect(parseAlexaTimer({})).toBeNull();
  });

  test("a device with no media_player leaves the timer unplaced rather than dropping it", () => {
    expect(parseAlexaTimer({ ...running, entity: null })).toMatchObject({ entity: null, device: "Kitchen Dot" });
  });
});

describe("currentAlexaTimers", () => {
  test("keeps what is counting or held, whatever their times", () => {
    const kept = currentAlexaTimers([timer({ id: "run" }), timer({ id: "held", status: "paused", pausedMs: 1000 })], NOW);
    expect(kept.map((one) => one.id)).toEqual(["run", "held"]);
  });

  test("keeps a timer that went off within the window and drops an older one", () => {
    const timers = [
      timer({ id: "just", status: "ended", endedAt: NOW - 60_000 }),
      timer({ id: "edge", status: "ended", endedAt: NOW - ENDED_WINDOW_MS }),
      timer({ id: "stale", status: "ended", endedAt: NOW - ENDED_WINDOW_MS - 1 }),
    ];
    expect(currentAlexaTimers(timers, NOW).map((one) => one.id)).toEqual(["just", "edge"]);
  });

  test("an expired timer with no end time cannot be placed in the window, so it is old news", () => {
    expect(currentAlexaTimers([timer({ status: "ended", endedAt: null })], NOW)).toEqual([]);
  });
});

describe("sortAlexaTimers", () => {
  test("running first and soonest of those, then held, then what has ended most recently", () => {
    const sorted = sortAlexaTimers([
      timer({ id: "ended-old", status: "ended", endedAt: NOW - 900_000 }),
      timer({ id: "late", triggerTime: NOW + 900_000 }),
      timer({ id: "held", status: "paused", pausedMs: 10_000 }),
      timer({ id: "ended-new", status: "ended", endedAt: NOW - 60_000 }),
      timer({ id: "soon", triggerTime: NOW + 60_000 }),
    ]);
    expect(sorted.map((one) => one.id)).toEqual(["soon", "late", "held", "ended-new", "ended-old"]);
  });
});

describe("the timers template", () => {
  test("asks every Echo's timer sensor for its whole list and renders it as JSON", () => {
    expect(ALEXA_TIMERS_TEMPLATE).toContain("_next_timer");
    // The whole list, because which timers still matter is decided against our clock, not Home Assistant's.
    expect(ALEXA_TIMERS_TEMPLATE).toContain("sorted_all");
    expect(ALEXA_TIMERS_TEMPLATE).toContain("timerLabel");
    expect(ALEXA_TIMERS_TEMPLATE).toContain("media_player");
    expect(ALEXA_TIMERS_TEMPLATE).toContain("tojson");
  });
});

describe("createAlexaTimerReader", () => {
  test("renders once for the tablets that ask within the cache window", async () => {
    const { client, renders } = stubClient([running]);
    const read = createAlexaTimerReader(5000);
    expect(await read(client, NOW)).toHaveLength(1);
    await read(client, NOW + 1000);
    await read(client, NOW + 4999);
    expect(renders()).toBe(1);
    await read(client, NOW + 5001);
    expect(renders()).toBe(2);
  });

  test("a second caller during the first render joins it", async () => {
    const { client, renders } = stubClient([running]);
    const read = createAlexaTimerReader(5000);
    const [first, second] = await Promise.all([read(client, NOW), read(client, NOW)]);
    expect(renders()).toBe(1);
    expect(first).toEqual(second);
  });

  test("a failed render is not cached, so the next poll tries again", async () => {
    let attempts = 0;
    const client = {
      template: async () => {
        attempts += 1;
        if (attempts === 1) throw new Error("Home Assistant is unreachable");
        return [running];
      },
    } as unknown as HomeAssistantClient;
    const read = createAlexaTimerReader(5000);
    await expect(read(client, NOW)).rejects.toThrow("unreachable");
    expect(await read(client, NOW + 1)).toHaveLength(1);
  });

  test("leaves out the expired timers Amazon keeps for hours", async () => {
    const stale = { ...running, id: "stale", status: "OFF", triggerTime: NOW - 4 * 60 * 60 * 1000, remainingTime: 0 };
    const read = createAlexaTimerReader(0);
    expect((await read(stubClient([running, stale]).client, NOW)).map((one) => one.id)).toEqual([running.id]);
  });

  test("anything but a list of timers reads as no timers", async () => {
    const read = createAlexaTimerReader(0);
    expect(await read(stubClient("").client, NOW)).toEqual([]);
    expect(await read(stubClient(null).client, NOW)).toEqual([]);
    expect(await read(stubClient([null, {}, running]).client, NOW)).toHaveLength(1);
  });
});

describe("withRooms", () => {
  const entities = new Map([
    ["kitchen", { room: "Kitchen", entity: "media_player.kitchen_kitchen_dot" }],
    ["patio", { room: "Patio", entity: "media_player.patio_dot" }],
  ]);

  test("names the room that owns the Echo, whatever the case of the entity", () => {
    const timers = withRooms([parseAlexaTimer({ ...running, entity: "MEDIA_PLAYER.KITCHEN_KITCHEN_DOT" })!], entities);
    expect(timers[0]?.room).toBe("Kitchen");
  });

  test("a timer on an Echo no room claims still shows, with no room", () => {
    const timers = withRooms([parseAlexaTimer({ ...running, entity: "media_player.garage_garage_dot" })!, parseAlexaTimer({ ...running, entity: null })!], entities);
    expect(timers.map((one) => one.room)).toEqual([null, null]);
    expect(timers).toHaveLength(2);
  });
});
