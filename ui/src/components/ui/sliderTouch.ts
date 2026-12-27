/** How far a finger moves before it counts as sliding rather than resting. */
const SLIDE_PX = 10;
/** Sliding moves at least this many times further along the bar than across it. */
const SLIDE_RATIO = 2;
/** A browser repeats a tap as mouse events just after the finger lifts. */
const REPEAT_MS = 400;

/**
 * Decides which of a range input's changes a finger meant. The browser moves
 * the value as soon as a finger lands on the bar, even when that finger goes on
 * to scroll the page. Here a touch counts once it moves along the bar, or when
 * it lifts without having moved; a mouse or the keyboard always counts.
 */
export class SliderTouch {
  private touch: { id: number; x: number; y: number; sliding: boolean; moved: boolean; held: number | null } | null = null;
  private quietUntil = 0;

  constructor(private readonly now: () => number = () => performance.now()) {}

  down(id: number, x: number, y: number): void {
    // A second finger doesn't restart the first one's gesture.
    if (!this.touch) this.touch = { id, x, y, sliding: false, moved: false, held: null };
  }

  move(id: number, x: number, y: number): void {
    const touch = this.touch;
    if (!touch || touch.id !== id || touch.sliding) return;
    const along = Math.abs(x - touch.x);
    const across = Math.abs(y - touch.y);
    if (along >= SLIDE_PX || across >= SLIDE_PX) touch.moved = true;
    if (along >= SLIDE_PX && along >= across * SLIDE_RATIO) touch.sliding = true;
  }

  /** The input changed to `value`: whether to pass it on now. */
  change(value: number): boolean {
    if (this.touch) {
      this.touch.held = this.touch.sliding ? null : value;
      return this.touch.sliding;
    }
    return this.now() >= this.quietUntil;
  }

  /** The finger lifted. Returns a value still to pass on: a tap's, or a slide's too short to change it again. */
  up(id: number): number | null {
    const touch = this.touch;
    if (!touch || touch.id !== id) return null;
    this.end();
    return touch.sliding || !touch.moved ? touch.held : null;
  }

  /** The browser took the touch over to scroll. */
  cancel(id: number): void {
    if (this.touch?.id === id) this.end();
  }

  private end(): void {
    this.touch = null;
    this.quietUntil = this.now() + REPEAT_MS;
  }
}
