import { describe, expect, test } from "bun:test";
import { SliderTouch } from "./sliderTouch";

function slider() {
  const clock = { now: 1000 };
  return { clock, touch: new SliderTouch(() => clock.now) };
}

describe("SliderTouch", () => {
  test("a finger that lands on the bar and scrolls changes nothing", () => {
    const { touch } = slider();
    touch.down(1, 200, 300);
    expect(touch.change(2)).toBe(false);
    touch.move(1, 203, 280);
    touch.cancel(1);
    expect(touch.up(1)).toBe(null);
  });

  test("a slanted swipe that the browser neither scrolls nor cancels changes nothing", () => {
    const { touch } = slider();
    touch.down(1, 200, 300);
    touch.change(2);
    touch.move(1, 230, 270);
    expect(touch.change(3)).toBe(false);
    expect(touch.up(1)).toBe(null);
  });

  test("moving along the bar slides it, and a wobble afterwards doesn't stop it", () => {
    const { touch } = slider();
    touch.down(1, 200, 300);
    expect(touch.change(2)).toBe(false);
    touch.move(1, 215, 303);
    expect(touch.change(3)).toBe(true);
    touch.move(1, 240, 360);
    expect(touch.change(4)).toBe(true);
    expect(touch.up(1)).toBe(null);
  });

  test("a slide that never changed the value again sets where it began", () => {
    const { touch } = slider();
    touch.down(1, 200, 300);
    touch.change(2);
    touch.move(1, 212, 300);
    expect(touch.up(1)).toBe(2);
  });

  test("a tap counts once, when it lifts, not again from the browser's repeat of it", () => {
    const { touch, clock } = slider();
    touch.down(1, 200, 300);
    expect(touch.change(2)).toBe(false);
    touch.move(1, 202, 301);
    expect(touch.up(1)).toBe(2);
    expect(touch.change(2)).toBe(false);
    clock.now += 500;
    expect(touch.change(3)).toBe(true);
  });

  test("a mouse or the keyboard always counts, and a second finger is ignored", () => {
    const { touch } = slider();
    expect(touch.change(7)).toBe(true);
    touch.down(1, 200, 300);
    touch.down(2, 400, 300);
    touch.move(2, 460, 300);
    expect(touch.change(9)).toBe(false);
    expect(touch.up(2)).toBe(null);
  });
});
