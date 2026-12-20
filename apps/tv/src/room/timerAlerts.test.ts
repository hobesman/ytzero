import { describe, expect, test } from "bun:test";
import type { RoomTimer } from "./roomApi";
import { newlyRinging } from "./timerAlerts";

const timer = (id: string, fields: Partial<RoomTimer>): RoomTimer => ({
  id, entity: null, device: null, room: "Kitchen", label: null, status: "running", durationMs: 60_000, triggerTime: null, pausedMs: null, endedAt: null, ...fields,
});

describe("timer alerts", () => {
  test("a timer whose time has passed but is still on starts ringing once", () => {
    const now = 1_000_000;
    const counting = timer("a", { triggerTime: now + 5_000 });
    expect(newlyRinging(new Set(), [counting], now).fresh).toEqual([]);
    const ringing = timer("a", { triggerTime: now - 1 });
    const first = newlyRinging(new Set(), [ringing], now);
    expect(first.fresh.map((item) => item.id)).toEqual(["a"]);
    expect(newlyRinging(first.ringing, [ringing], now + 2_000).fresh).toEqual([]);
  });

  test("paused and ended timers never alert", () => {
    const now = 1_000_000;
    const timers = [timer("p", { status: "paused", pausedMs: 0 }), timer("e", { status: "ended", endedAt: now - 1 })];
    expect(newlyRinging(new Set(), timers, now).fresh).toEqual([]);
  });

  test("a timer that rings again after being dismissed alerts again", () => {
    const now = 1_000_000;
    const ringing = newlyRinging(new Set(), [timer("a", { triggerTime: now - 1 })], now);
    const dismissed = newlyRinging(ringing.ringing, [timer("a", { status: "ended", endedAt: now })], now + 1_000);
    expect(dismissed.ringing.size).toBe(0);
    expect(newlyRinging(dismissed.ringing, [timer("a", { triggerTime: now + 1_500 })], now + 2_000).fresh.length).toBe(1);
  });
});
