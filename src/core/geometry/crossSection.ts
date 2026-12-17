import type { StationOffset } from './lanePath';
import { pointInPolygon, polygonBounds, type Bounds } from './polygon';

/** What the ground is made of. Grass is drivable, but only at a crawl. */
export type Surface = 'pavement' | 'shoulder' | 'grass' | 'temp';

/** What a strip is for; used for drawing, never for traffic rules. */
export type StripRole = 'lane' | 'shoulder' | 'median' | 'unbuilt' | 'verge';

/** A band of the cross-section that runs the full length of the road. */
export interface Strip {
  dMin: number;
  dMax: number;
  surface: Surface;
  role: StripRole;
}

/** A rectangle in (s, d) whose surface overrides the strips: new pavement. */
export interface SurfacePatch {
  sMin: number;
  sMax: number;
  dMin: number;
  dMax: number;
  surface: Surface;
}

/** Temporary paving: a polygon that turns bare ground (never real pavement or shoulder) into 'temp'. */
export interface TempPatch {
  points: readonly StationOffset[];
  bounds: Bounds;
}

export function tempPatch(points: readonly StationOffset[]): TempPatch {
  return { points, bounds: polygonBounds(points) };
}

export class SurfaceMap {
  constructor(
    readonly strips: readonly Strip[],
    readonly patches: readonly SurfacePatch[] = [],
    readonly tempPatches: readonly TempPatch[] = [],
  ) {}

  /** The ground itself, ignoring temporary paving. */
  baseSurfaceAt(s: number, d: number): Surface {
    for (let i = this.patches.length - 1; i >= 0; i--) {
      const p = this.patches[i];
      if (s >= p.sMin && s <= p.sMax && d >= p.dMin && d <= p.dMax) return p.surface;
    }
    for (const st of this.strips) {
      if (d >= st.dMin && d < st.dMax) return st.surface;
    }
    return 'grass';
  }

  surfaceAt(s: number, d: number): Surface {
    const base = this.baseSurfaceAt(s, d);
    if (base !== 'grass') return base;
    for (const t of this.tempPatches) {
      const b = t.bounds;
      if (s >= b.sMin && s <= b.sMax && d >= b.dMin && d <= b.dMax && pointInPolygon(t.points, s, d)) return 'temp';
    }
    return 'grass';
  }
}
