import { describe, expect, test } from "bun:test";
import { createWakeTap, WAKE_CLICK_WINDOW_MS } from "./useWakeTap";

describe("the touch that wakes the idle screen", () => {
  test("its pointerup and click go nowhere", () => {
    let clock = 0;
    const tap = createWakeTap(() => clock);
    tap.down(1, true);
    expect(tap.up(1)).toBe(true);
    clock += 50;
    expect(tap.click()).toBe(true);
    // The next tap, on the awake page, presses what it touches.
    clock += 1000;
    tap.down(2, false);
    expect(tap.up(2)).toBe(false);
    expect(tap.click()).toBe(false);
  });

  test("a long hold on the clock still doesn't press anything", () => {
    let clock = 0;
    const tap = createWakeTap(() => clock);
    tap.down(1, true);
    clock += 3000;
    expect(tap.up(1)).toBe(true);
    expect(tap.click()).toBe(true);
  });

  test("only one click is swallowed, and only soon after", () => {
    let clock = 0;
    const tap = createWakeTap(() => clock);
    tap.down(1, true);
    tap.up(1);
    clock += WAKE_CLICK_WINDOW_MS;
    expect(tap.click()).toBe(false);
    tap.down(2, true);
    tap.up(2);
    expect(tap.click()).toBe(true);
    expect(tap.click()).toBe(false);
  });

  test("touches on the awake page are untouched", () => {
    const tap = createWakeTap(() => 0);
    tap.down(1, false);
    expect(tap.up(1)).toBe(false);
    expect(tap.click()).toBe(false);
  });

  test("a quick second tap presses even when the waking touch had no click", () => {
    const tap = createWakeTap(() => 0);
    tap.down(1, true);
    tap.up(1);
    tap.down(2, false);
    expect(tap.up(2)).toBe(false);
    expect(tap.click()).toBe(false);
  });

  test("a cancelled waking touch (a scroll) leaves later taps alone", () => {
    const tap = createWakeTap(() => 0);
    tap.down(1, true);
    tap.cancel(1);
    expect(tap.up(1)).toBe(false);
    expect(tap.click()).toBe(false);
  });
});
