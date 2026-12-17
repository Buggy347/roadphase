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

/** A rectangle in (s, d) whose surface overrides the strips: new pavement, a temporary crossover. */
export interface SurfacePatch {
  sMin: number;
  sMax: number;
  dMin: number;
  dMax: number;
  surface: Surface;
}

export class SurfaceMap {
  constructor(
    readonly strips: readonly Strip[],
    readonly patches: readonly SurfacePatch[] = [],
  ) {}

  surfaceAt(s: number, d: number): Surface {
    for (let i = this.patches.length - 1; i >= 0; i--) {
      const p = this.patches[i];
      if (s >= p.sMin && s <= p.sMax && d >= p.dMin && d <= p.dMax) return p.surface;
    }
    for (const st of this.strips) {
      if (d >= st.dMin && d < st.dMax) return st.surface;
    }
    return 'grass';
  }
}
