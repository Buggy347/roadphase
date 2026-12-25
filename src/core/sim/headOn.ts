import { deviceOf } from '../model/devices';
import type { Dir } from '../model/level';
import type { ConeLine } from '../model/plan';
import { clamp, ftToM, msToMph } from '../units';
import type { LaneNetwork } from './laneNetwork';

/**
 * Where a phase sends fast traffic past oncoming traffic with no concrete barrier
 * in between. Real road agencies insist on barrier there: cones do not stop a car
 * that drifts into a head-on crash. A plan with such a stretch may not be built.
 */

/** Traffic posted at this many mph or more counts as fast. */
export const FAST_MPH = 45;
/** The highest limit the player can post that is not fast. */
export const SLOW_MPH = 40;
/** Opposing lanes whose edges are at least this far apart (m) need no barrier. */
export const HEAD_ON_GAP = ftToM(15);

/** A barrier line still counts this far (m) past its ends: half a barrier section. */
const END_SLACK = 3;

/** A stretch where fast opposing traffic runs close together with no barrier between. */
export interface HeadOnRisk {
  s0: number;
  s1: number;
  /** The smallest distance between the lanes' facing edges (m); negative where the lanes overlap. */
  gap: number;
  /** The lanes overlap so much that both directions drive on the same pavement: no barrier fits. */
  overlap: boolean;
  /** Along the stretch, the facing edges of the two lanes: the barrier belongs between them. */
  strip: { s: number; dMin: number; dMax: number }[];
}

/** The offset of a line at station s, or null where it does not reach. It counts for `slack` meters past its ends. */
export function lineOffsetAt(c: ConeLine, s: number, slack: number): number | null {
  const [a, b] = c.a.s <= c.b.s ? [c.a, c.b] : [c.b, c.a];
  if (s < a.s - slack || s > b.s + slack) return null;
  const span = b.s - a.s;
  return span < 1e-6 ? a.d : a.d + (b.d - a.d) * clamp((s - a.s) / span, 0, 1);
}

/** The limit posted for one direction at station s, in mph. */
function postedMph(net: LaneNetwork, dir: Dir, s: number): number {
  const reduced = net.input.control.speedLimitMph;
  return reduced !== undefined && net.inZoneLimit(dir, s) ? reduced : msToMph(net.speedLimit);
}

export function headOnRisks(net: LaneNetwork): HeadOnRisk[] {
  const { control } = net.input;
  // With no lane shifted, traffic is no closer together than the road was built for.
  if (control.lanes.length === 0) return [];
  const barriers = control.cones.filter((c) => deviceOf(c) === 'barrier');
  const [eb, wb] = net.lanesByDir.map((list) => list.map((i) => net.lanes[i]));
  const out: HeadOnRisk[] = [];
  let run: HeadOnRisk | null = null;
  for (let k = 0; k < net.n; k++) {
    const s = k * net.ds;
    let worst: { gap: number; dMin: number; dMax: number } | null = null;
    if (Math.max(postedMph(net, 1, s), postedMph(net, -1, s)) > FAST_MPH - 0.5) {
      const walls = barriers.flatMap((c) => lineOffsetAt(c, s, END_SLACK) ?? []);
      for (const a of eb) {
        if (!a.open[k]) continue;
        for (const b of wb) {
          if (!b.open[k]) continue;
          const da = a.path.dAt(s);
          const db = b.path.dAt(s);
          const gap = Math.abs(da - db) - (a.width + b.width) / 2;
          if (gap >= HEAD_ON_GAP || (worst && gap >= worst.gap)) continue;
          if (walls.some((d) => d > Math.min(da, db) && d < Math.max(da, db))) continue;
          const [lower, upper] = da < db ? [da + a.width / 2, db - b.width / 2] : [db + b.width / 2, da - a.width / 2];
          worst = { gap, dMin: Math.min(lower, upper), dMax: Math.max(lower, upper) };
        }
      }
    }
    if (!worst) {
      run = null;
      continue;
    }
    if (!run) out.push((run = { s0: s, s1: s, gap: worst.gap, overlap: false, strip: [] }));
    run.s1 = s;
    run.gap = Math.min(run.gap, worst.gap);
    run.overlap ||= worst.gap < -net.cfg.conflictOverlap;
    run.strip.push({ s, dMin: worst.dMin, dMax: worst.dMax });
  }
  return out;
}
