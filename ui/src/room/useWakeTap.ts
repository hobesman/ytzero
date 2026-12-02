import { useCallback, useRef, type PointerEvent, type SyntheticEvent } from "react";

/** How long after the waking touch lifts its click may still arrive. */
export const WAKE_CLICK_WINDOW_MS = 600;

/**
 * Tracks the touch that wakes the page from its idle screen. The controls
 * appear under the finger as soon as it lands, so without this the rest of
 * that same tap (its pointerup and click) would press whatever button is now
 * there. The waking touch only wakes.
 */
export function createWakeTap(now: () => number = Date.now) {
  let wakingPointer: number | null = null;
  let swallowClicksUntil = 0;
  return {
    /** A touch landed; `idle` is whether the idle screen was showing. */
    down(pointerId: number, idle: boolean) {
      // A new touch: any click from now on is its own. (A browser sends no click
      // at all when the element pressed disappears, as the idle screen does.)
      swallowClicksUntil = 0;
      if (idle) wakingPointer = pointerId;
    },
    /** Whether this pointerup ends the waking touch, and so should go nowhere. */
    up(pointerId: number): boolean {
      if (wakingPointer === null || pointerId !== wakingPointer) return false;
      wakingPointer = null;
      swallowClicksUntil = now() + WAKE_CLICK_WINDOW_MS;
      return true;
    },
    /** Whether this click belongs to the waking touch. */
    click(): boolean {
      if (wakingPointer !== null) return true;
      if (now() >= swallowClicksUntil) return false;
      swallowClicksUntil = 0;
      return true;
    },
    cancel(pointerId: number) {
      if (pointerId === wakingPointer) wakingPointer = null;
    },
  };
}

const stop = (event: SyntheticEvent) => {
  event.preventDefault();
  event.stopPropagation();
};

/** Capture-phase handlers for the page's root element; see createWakeTap. */
export function useWakeTap(idle: boolean) {
  const tap = useRef(createWakeTap()).current;
  const idleRef = useRef(idle);
  idleRef.current = idle;
  return {
    onPointerDownCapture: useCallback((event: PointerEvent) => tap.down(event.pointerId, idleRef.current), [tap]),
    onPointerUpCapture: useCallback((event: PointerEvent) => { if (tap.up(event.pointerId)) stop(event); }, [tap]),
    onPointerCancelCapture: useCallback((event: PointerEvent) => tap.cancel(event.pointerId), [tap]),
    onClickCapture: useCallback((event: SyntheticEvent) => { if (tap.click()) stop(event); }, [tap]),
  };
}
