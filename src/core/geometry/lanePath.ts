/** A position on the road: s along the centerline, d lateral offset (right of +s is positive). */
export interface StationOffset {
  s: number;
  d: number;
}

export interface LaneTransition {
  s0: number;
  s1: number;
  d0: number;
  d1: number;
}

/**
 * Where a lane sits laterally along the road. With no handles the lane stays at
 * its base offset. With handles, the lane holds each handle's offset and moves
 * between consecutive handles along a smooth (cosine) S-curve: that is a lane shift.
 */
export class LanePath {
  readonly handles: readonly StationOffset[];

  constructor(
    readonly baseD: number,
    handles: readonly StationOffset[] = [],
  ) {
    this.handles = [...handles].sort((a, b) => a.s - b.s);
  }

  dAt(s: number): number {
    const h = this.handles;
    if (h.length === 0) return this.baseD;
    if (s <= h[0].s) return h[0].d;
    const last = h[h.length - 1];
    if (s >= last.s) return last.d;
    const i = this.indexBefore(s);
    const a = h[i];
    const b = h[i + 1];
    const span = b.s - a.s;
    if (span <= 1e-9) return b.d;
    const t = (s - a.s) / span;
    return a.d + ((b.d - a.d) * (1 - Math.cos(Math.PI * t))) / 2;
  }

  /** dd/ds: how fast the lane moves sideways per meter along the road. */
  slopeAt(s: number): number {
    const h = this.handles;
    if (h.length < 2 || s <= h[0].s || s >= h[h.length - 1].s) return 0;
    const i = this.indexBefore(s);
    const a = h[i];
    const b = h[i + 1];
    const span = b.s - a.s;
    if (span <= 1e-9) return 0;
    const t = (s - a.s) / span;
    return (((b.d - a.d) * Math.PI) / (2 * span)) * Math.sin(Math.PI * t);
  }

  transitions(): LaneTransition[] {
    const out: LaneTransition[] = [];
    const h = this.handles;
    for (let i = 0; i + 1 < h.length; i++) {
      if (Math.abs(h[i + 1].d - h[i].d) > 1e-6) out.push({ s0: h[i].s, s1: h[i + 1].s, d0: h[i].d, d1: h[i + 1].d });
    }
    return out;
  }

  private indexBefore(s: number): number {
    const h = this.handles;
    let lo = 0;
    let hi = h.length - 2;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (h[mid].s <= s) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }
}
