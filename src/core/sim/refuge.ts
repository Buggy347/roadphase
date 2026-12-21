import { dirIndex, type Dir } from '../model/level';
import type { LaneNetwork, NetLane } from './laneNetwork';

/**
 * Where a broken-down car can get off the road, and how likely it is to make it
 * there. A failing car limps along until it finds room beside its lane: a
 * shoulder, a pull-off bay, or a closed stretch nothing is standing in.
 */

/** What stops a car pulling off beside a lane at one spot; null if nothing does. */
export type Blocker = 'work' | 'cones' | 'lane' | 'grass';

/** What is in the way in the car-wide strip beside a lane, on side +1 (toward +d) or -1. */
export function blockerBeside(net: LaneNetwork, lane: NetLane, side: 1 | -1, s: number): Blocker | null {
  const d = lane.path.dAt(s);
  const half = lane.width / 2;
  const room = net.cfg.pullOffWidth;
  const a = d + side * half;
  const b = d + side * (half + room);
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  for (const z of net.input.activeZones) if (s >= z.sMin - 2 && s <= z.sMax + 2 && z.dMax > lo && z.dMin < hi) return 'work';
  if (net.conesWithin(s - 3, s + 3, lo, hi)) return 'cones';
  const k = net.kOfS(s);
  for (const other of net.lanes) {
    if (other === lane || !other.open[k]) continue;
    const od = other.path.dAt(s);
    if (od + other.width / 2 > lo + 0.01 && od - other.width / 2 < hi - 0.01) return 'lane';
  }
  for (const off of [0.3, room / 2, room - 0.3]) if (net.surface.surfaceAt(s, d + side * (half + off)) === 'grass') return 'grass';
  return null;
}

/** Per-lane arrays are indexed by travel sample j = x / ds, like NetLane.capAhead. */
export class Refuges {
  /** Which side has room beside the lane: +1 or -1 in d, 0 for neither. */
  readonly side: Int8Array[];
  /** Meters of unbroken room ahead, starting here (0 where there is none). */
  readonly room: Float32Array[];
  /** Meters to the next place long enough to pull off, staying in this lane. */
  readonly own: Float32Array[];
  /** The same, changing lanes wherever that is possible. */
  readonly nearest: Float32Array[];

  constructor(private readonly net: LaneNetwork) {
    const { n, ds, lanes } = net;
    const make = (): Float32Array[] => lanes.map(() => new Float32Array(n).fill(Infinity));
    this.side = lanes.map(() => new Int8Array(n));
    this.room = lanes.map(() => new Float32Array(n));
    this.own = make();
    this.nearest = make();
    const kOf = (lane: NetLane, j: number): number => (lane.dir > 0 ? j : n - 1 - j);

    for (const lane of lanes) {
      const l = lane.idx;
      for (let j = n - 1; j >= 0; j--) {
        const k = kOf(lane, j);
        if (!lane.open[k]) continue;
        // The outer shoulder first: it is where drivers head if both sides have room.
        const side = ([lane.dir, -lane.dir] as (1 | -1)[]).find((sd) => blockerBeside(net, lane, sd, k * ds) === null) ?? 0;
        this.side[l][j] = side;
        if (side !== 0) this.room[l][j] = j + 1 < n && this.side[l][j + 1] === side ? this.room[l][j + 1] + ds : ds;
        this.own[l][j] = this.room[l][j] >= net.cfg.pullOffLength ? 0 : j + 1 < n && lane.open[kOf(lane, j + 1)] ? this.own[l][j + 1] + ds : Infinity;
      }
    }
    for (const list of net.lanesByDir) {
      for (let j = n - 1; j >= 0; j--) {
        for (const l of list) {
          const lane = lanes[l];
          if (!lane.open[kOf(lane, j)]) continue;
          const stay = j + 1 < n && lane.open[kOf(lane, j + 1)] ? this.nearest[l][j + 1] + ds : Infinity;
          this.nearest[l][j] = Math.min(this.own[l][j], stay);
        }
        // Across to the neighbours, outward and then inward, so a car can cross several lanes.
        for (const order of [list, [...list].reverse()]) {
          for (const l of order) {
            const lane = lanes[l];
            const k = kOf(lane, j);
            if (lane.left >= 0 && lane.lcLeft[k]) this.nearest[l][j] = Math.min(this.nearest[l][j], this.nearest[lane.left][j]);
            if (lane.right >= 0 && lane.lcRight[k]) this.nearest[l][j] = Math.min(this.nearest[l][j], this.nearest[lane.right][j]);
          }
        }
      }
    }
  }

  /** Room beside the lane at x: which side, and how far it goes on. */
  at(lane: NetLane, x: number): { side: number; room: number } {
    const j = this.net.kOfS(x);
    return { side: this.side[lane.idx][j], room: this.room[lane.idx][j] };
  }

  /** Meters from x to the nearest place to pull off, changing lanes if that helps. */
  distance(lane: NetLane, x: number): number {
    return this.nearest[lane.idx][this.net.kOfS(x)];
  }

  /**
   * Which way a failing driver at x should head: 0 to stay in this lane, -1 / 1 to
   * move a lane left / right, or null if no lane has anywhere to pull off ahead.
   */
  toward(lane: NetLane, x: number): -1 | 0 | 1 | null {
    const j = this.net.kOfS(x);
    const here = this.own[lane.idx][j];
    let best = here;
    let bestLane = lane;
    for (const l of this.net.lanesByDir[dirIndex(lane.dir)]) {
      // Only worth crossing lanes for somewhere clearly nearer.
      if (this.own[l][j] < Math.min(best, here - 50)) {
        best = this.own[l][j];
        bestLane = this.net.lanes[l];
      }
    }
    if (best === Infinity) return null;
    return bestLane === lane ? 0 : bestLane.order < lane.order ? -1 : 1;
  }

  /** The chance that a car can still roll `distance` meters after it starts to fail. */
  canRoll(distance: number): number {
    const { coastMin, coastMean } = this.net.cfg;
    return distance <= coastMin ? 1 : Math.exp(-(distance - coastMin) / coastMean);
  }

  /** The share of breakdowns on the project stretch that get off the road, one direction, over every open lane. */
  chance(dir: Dir): number {
    const { net } = this;
    const { sMin, sMax } = net.level.projectLimits;
    let sum = 0;
    let count = 0;
    for (const l of net.lanesByDir[dirIndex(dir)]) {
      const lane = net.lanes[l];
      for (let k = net.kOfS(sMin); k <= net.kOfS(sMax); k++) {
        if (!lane.open[k]) continue;
        sum += this.canRoll(this.nearest[l][lane.dir > 0 ? k : net.n - 1 - k]);
        count++;
      }
    }
    return count ? sum / count : 1;
  }
}
