export interface Vec2 {
  x: number;
  y: number;
}

/**
 * A road centerline as a polyline. Everything on the road is positioned by
 * (s, d): s is distance along the centerline from its first point, d is the
 * signed lateral offset, positive to the right of the direction of increasing s.
 *
 * World coordinates are meters with y pointing down (screen-aligned), so for a
 * road running in +x, positive d is drawn below the centerline.
 *
 * Nothing in the simulation needs the road to be straight: only rendering and
 * picking call into this class.
 */
export class Centerline {
  readonly points: readonly Vec2[];
  readonly length: number;
  private readonly cum: number[];
  private readonly tan: Vec2[];

  constructor(points: readonly Vec2[]) {
    const pts: Vec2[] = [];
    for (const p of points) {
      const last = pts[pts.length - 1];
      if (!last || Math.hypot(p.x - last.x, p.y - last.y) > 1e-9) pts.push({ x: p.x, y: p.y });
    }
    if (pts.length < 2) throw new Error('A centerline needs at least two distinct points');

    const cum = [0];
    const tan: Vec2[] = [];
    for (let i = 1; i < pts.length; i++) {
      const dx = pts[i].x - pts[i - 1].x;
      const dy = pts[i].y - pts[i - 1].y;
      const len = Math.hypot(dx, dy);
      tan.push({ x: dx / len, y: dy / len });
      cum.push(cum[i - 1] + len);
    }
    this.points = pts;
    this.cum = cum;
    this.tan = tan;
    this.length = cum[cum.length - 1];
  }

  /** Index of the polyline segment containing s (clamped to the end segments). */
  segmentAt(s: number): number {
    const n = this.tan.length;
    if (s <= 0) return 0;
    if (s >= this.length) return n - 1;
    let lo = 0;
    let hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.cum[mid] <= s) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  /** Point on the centerline at s. Beyond either end the end segment is extended straight. */
  pointAt(s: number): Vec2 {
    return this.toWorld(s, 0);
  }

  tangentAt(s: number): Vec2 {
    const u = this.tan[this.segmentAt(s)];
    return { x: u.x, y: u.y };
  }

  /** Unit normal pointing to the right of the direction of increasing s. */
  normalAt(s: number): Vec2 {
    const u = this.tan[this.segmentAt(s)];
    return { x: -u.y, y: u.x };
  }

  headingAt(s: number): number {
    const u = this.tan[this.segmentAt(s)];
    return Math.atan2(u.y, u.x);
  }

  toWorld(s: number, d: number): Vec2 {
    const i = this.segmentAt(s);
    const t = s - this.cum[i];
    const p = this.points[i];
    const u = this.tan[i];
    return { x: p.x + u.x * t - u.y * d, y: p.y + u.y * t + u.x * d };
  }

  /** Nearest road position for a world point (used for mouse picking). */
  project(p: Vec2): { s: number; d: number; distance: number } {
    let best = { s: 0, d: 0, distance: Infinity };
    const n = this.tan.length;
    for (let i = 0; i < n; i++) {
      const a = this.points[i];
      const u = this.tan[i];
      const segLen = this.cum[i + 1] - this.cum[i];
      const lo = i === 0 ? -Infinity : 0;
      const hi = i === n - 1 ? Infinity : segLen;
      const t = Math.min(hi, Math.max(lo, (p.x - a.x) * u.x + (p.y - a.y) * u.y));
      const cx = a.x + u.x * t;
      const cy = a.y + u.y * t;
      const distance = Math.hypot(p.x - cx, p.y - cy);
      if (distance < best.distance) {
        const d = (p.x - cx) * -u.y + (p.y - cy) * u.x;
        best = { s: this.cum[i] + t, d, distance };
      }
    }
    return best;
  }
}
