import { MOVED } from '../core/model/striping';
import type { LaneNetwork, NetLane } from '../core/sim/laneNetwork';

/**
 * Where the lane lines are painted in one phase. Lines move only when a lane is
 * shifted (that is what the player pays for). Closing a lane with cones leaves
 * the paint as it was.
 */

/** Left and right as the lane's drivers see them. 'between' is the line shared with the lane to the right. */
export type LaneLine = 'left' | 'right' | 'between';

/** Lanes whose middles are at most this many lane widths apart share one line. */
const SHARE = 1.6;
/** A line this close (m) to the edge of a work zone or lane is on the edge, not inside. */
const EDGE = 0.05;

/** Whether two neighbours are as far apart as they normally are: neither moved, or both moved together. */
function inStep(net: LaneNetwork, a: NetLane, b: NetLane, s: number): boolean {
  const normal = Math.abs(net.level.lanes[a.idx].d - net.level.lanes[b.idx].d);
  return normal <= a.width * SHARE && Math.abs(Math.abs(a.path.dAt(s) - b.path.dAt(s)) - normal) <= MOVED;
}

/** Whether one dashed line separates two neighbours, instead of an edge line each. */
function shareLine(net: LaneNetwork, a: NetLane, b: NetLane, k: number): boolean {
  const s = k * net.ds;
  if (inStep(net, a, b, s)) return true;
  return a.open[k] === 1 && b.open[k] === 1 && Math.abs(a.path.dAt(s) - b.path.dAt(s)) <= a.width * SHARE;
}

/** Whether old paint at d is gone: dug up by work, or ground off where a lane now runs across it. */
function gone(net: LaneNetwork, k: number, d: number): boolean {
  const s = k * net.ds;
  return (
    net.input.activeZones.some((z) => s >= z.sMin && s <= z.sMax && d > z.dMin + EDGE && d < z.dMax - EDGE) ||
    net.lanes.some((l) => l.open[k] === 1 && Math.abs(l.path.dAt(s) - d) < l.width / 2 - EDGE)
  );
}

/** Sideways position (d) of one of a lane's lines at sample k, or null where there is none. */
export function lineAt(net: LaneNetwork, lane: NetLane, which: LaneLine, k: number): number | null {
  const s = k * net.ds;
  const d = lane.path.dAt(s);
  const left = lane.left >= 0 ? net.lanes[lane.left] : null;
  const right = lane.right >= 0 ? net.lanes[lane.right] : null;

  if (which === 'between') {
    if (!right || !shareLine(net, lane, right, k)) return null;
    const mid = (d + right.path.dAt(s)) / 2;
    return lane.open[k] || right.open[k] || !gone(net, k, mid) ? mid : null;
  }

  const beside = which === 'left' ? left : right;
  const edge = d + (which === 'left' ? -1 : 1) * (lane.width / 2) * lane.dir;
  if (lane.open[k]) return beside && shareLine(net, lane, beside, k) ? null : edge;
  // A closed lane keeps the road's edge line, unless it was squeezed out by a shift.
  if (beside) return null;
  const kept = Math.abs(d - net.level.lanes[lane.idx].d) <= MOVED || [left, right].some((o) => o !== null && inStep(net, lane, o, s));
  return kept && !gone(net, k, edge) ? edge : null;
}
