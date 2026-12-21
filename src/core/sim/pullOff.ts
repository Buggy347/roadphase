import type { StationOffset } from '../geometry/lanePath';
import type { PavePatch } from '../model/plan';
import type { LaneNetwork, NetLane } from './laneNetwork';
import { blockerBeside, type Blocker } from './refuge';

/**
 * Emergency pull-offs: bays of temporary paving beside a lane where a
 * broken-down car can get out of the way. About 300 ft long and 12 ft wide with
 * tapered ends, like the ones highway agencies build where work takes the shoulder.
 */
export const PULL_OFF = { flat: 60, taper: 15, width: 3.6 };
const HALF_LENGTH = PULL_OFF.flat / 2 + PULL_OFF.taper;
/** How far from a lane's edge (m) the pointer may be and still mean that lane. */
const REACH = 9;

export interface PullOffSpot {
  patch: PavePatch;
  /** Middle of the bay, on the lane's edge. */
  at: StationOffset;
  lane: NetLane;
  side: 1 | -1;
  /** Why a bay here would not work, or null if it would. 'room' means cars can already pull off here. */
  problem: Exclude<Blocker, 'grass'> | 'closed' | 'room' | null;
}

/** The bay that a click at (s, d) means: beside the nearest lane edge with no other lane against it. Null if no lane is near. */
export function pullOffAt(net: LaneNetwork, p: StationOffset): PullOffSpot | null {
  const s = Math.min(net.length - HALF_LENGTH, Math.max(HALF_LENGTH, p.s));
  let best: { lane: NetLane; side: 1 | -1 } | null = null;
  let bestDist = REACH;
  for (const lane of net.lanes) {
    if (!lane.open[net.kOfS(s)]) continue;
    for (const side of [1, -1] as const) {
      if (blockerBeside(net, lane, side, s) === 'lane') continue;
      const dist = Math.abs(p.d - (lane.path.dAt(s) + side * (lane.width / 2 + PULL_OFF.width / 2)));
      if (dist < bestDist) {
        bestDist = dist;
        best = { lane, side };
      }
    }
  }
  if (!best) return null;
  const { lane, side } = best;
  const edge = (at: number): number => lane.path.dAt(at) + side * (lane.width / 2);

  let problem: PullOffSpot['problem'] = null;
  let grass = false;
  for (let at = s - PULL_OFF.flat / 2; at <= s + PULL_OFF.flat / 2 + 1e-6 && !problem; at += net.ds) {
    const b = lane.open[net.kOfS(at)] ? blockerBeside(net, lane, side, at) : 'closed';
    if (b === 'grass') grass = true;
    else problem = b;
  }
  if (!problem && !grass) problem = 'room';
  return { patch: { points: bayPolygon(edge, side, s), bay: true }, at: { s, d: edge(s) }, lane, side, problem };
}

/** The bay's outline: along the lane's edge on one side, tapering out to full width on the other. */
function bayPolygon(edge: (s: number) => number, side: 1 | -1, mid: number): StationOffset[] {
  const s0 = mid - HALF_LENGTH;
  const s1 = mid + HALF_LENGTH;
  const inner = [s0];
  const outer = [s0 + PULL_OFF.taper];
  // A straight lane needs only the corners; a shifting one needs points along the curve.
  const curved = [-1, -0.5, 0.5, 1].some((f) => Math.abs(edge(mid + f * HALF_LENGTH) - edge(mid)) > 0.02);
  if (curved) {
    for (let s = s0 + 5; s < s1 - 1; s += 5) inner.push(s);
    for (let s = s0 + PULL_OFF.taper + 5; s < s1 - PULL_OFF.taper - 1; s += 5) outer.push(s);
  }
  inner.push(s1);
  outer.push(s1 - PULL_OFF.taper);
  const pt = (s: number, d: number): StationOffset => ({ s: Math.round(s * 100) / 100, d: Math.round(d * 100) / 100 });
  return [...inner.map((s) => pt(s, edge(s))), ...outer.reverse().map((s) => pt(s, edge(s) + side * PULL_OFF.width))];
}
