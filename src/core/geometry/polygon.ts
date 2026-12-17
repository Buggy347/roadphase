import type { StationOffset } from './lanePath';

export type Polygon = readonly StationOffset[];

export interface Bounds {
  sMin: number;
  sMax: number;
  dMin: number;
  dMax: number;
}

/** Corners of an axis-aligned rectangle in road coordinates, going around once. */
export function rectPolygon(sMin: number, sMax: number, dMin: number, dMax: number): StationOffset[] {
  return [
    { s: sMin, d: dMin },
    { s: sMax, d: dMin },
    { s: sMax, d: dMax },
    { s: sMin, d: dMax },
  ];
}

export function polygonBounds(poly: Polygon): Bounds {
  let sMin = Infinity, sMax = -Infinity, dMin = Infinity, dMax = -Infinity;
  for (const p of poly) {
    sMin = Math.min(sMin, p.s);
    sMax = Math.max(sMax, p.s);
    dMin = Math.min(dMin, p.d);
    dMax = Math.max(dMax, p.d);
  }
  return { sMin, sMax, dMin, dMax };
}

/** Unsigned area in square meters. */
export function polygonArea(poly: Polygon): number {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    a += p.s * q.d - q.s * p.d;
  }
  return Math.abs(a) / 2;
}

/** Even-odd test; points exactly on an edge may fall either way. */
export function pointInPolygon(poly: Polygon, s: number, d: number): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.d > d !== b.d > d && s < ((b.s - a.s) * (d - a.d)) / (b.d - a.d) + a.s) inside = !inside;
  }
  return inside;
}

const cross = (o: StationOffset, a: StationOffset, b: StationOffset): number => (a.s - o.s) * (b.d - o.d) - (a.d - o.d) * (b.s - o.s);

function segmentsCross(a: StationOffset, b: StationOffset, c: StationOffset, d: StationOffset): boolean {
  const d1 = cross(a, b, c), d2 = cross(a, b, d), d3 = cross(c, d, a), d4 = cross(c, d, b);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

/** True when no two non-adjacent edges cross and there are at least 3 corners with some area. */
export function isSimple(poly: Polygon): boolean {
  const n = poly.length;
  if (n < 3 || polygonArea(poly) < 1e-6) return false;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (j === i + 1 || (i === 0 && j === n - 1)) continue;
      if (segmentsCross(poly[i], poly[(i + 1) % n], poly[j], poly[(j + 1) % n])) return false;
    }
  }
  return true;
}
