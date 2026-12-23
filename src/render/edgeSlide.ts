/**
 * Works out how fast the view should slide while something is dragged to the
 * edge of the canvas. Positions are in CSS pixels.
 */

/** How close to an edge the sliding starts. */
const ZONE = 60;
/** Pixels per second at the edge and beyond it. */
const TOP_SPEED = 1800;
/** Moving this far toward an edge counts as wanting to go that way, even from inside its zone. */
const TOWARD = 8;

export interface Box {
  width: number;
  height: number;
}

/** One direction: `v` runs from 0 to `size`. The low side comes first. */
class Axis {
  private v = 0;
  private start = 0;
  /**
   * A side slides only once the pointer has been away from it, or has moved
   * toward it: picking something up near the edge must not make the view run off.
   */
  private ready: [boolean, boolean] = [false, false];

  press(v: number): void {
    this.v = v;
    this.start = v;
    this.ready = [false, false];
  }

  move(v: number, size: number): void {
    this.v = v;
    if (v > ZONE || this.start - v >= TOWARD) this.ready[0] = true;
    if (v < size - ZONE || v - this.start >= TOWARD) this.ready[1] = true;
  }

  velocity(size: number): number {
    const speed = (depth: number): number => TOP_SPEED * Math.min(1, Math.max(0, depth / ZONE)) ** 2;
    return (this.ready[1] ? speed(this.v - (size - ZONE)) : 0) - (this.ready[0] ? speed(ZONE - this.v) : 0);
  }
}

export class EdgeSlide {
  private readonly x = new Axis();
  private readonly y = new Axis();

  press(x: number, y: number): void {
    this.x.press(x);
    this.y.press(y);
  }

  move(x: number, y: number, box: Box): void {
    this.x.move(x, box.width);
    this.y.move(y, box.height);
  }

  /** Pixels per second the view should move right and down. */
  velocity(box: Box): { vx: number; vy: number } {
    return { vx: this.x.velocity(box.width), vy: this.y.velocity(box.height) };
  }
}
