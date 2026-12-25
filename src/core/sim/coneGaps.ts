import type { LaneDef } from '../model/level';
import { ftToM } from '../units';
import { lineOffsetAt } from './headOn';
import type { LaneNetwork } from './laneNetwork';

/**
 * Where work closes a lane right beside moving traffic with nothing standing in
 * between. Real crews always set a line of cones, drums or barrier along the lane
 * they have closed, so a plan with such a stretch may not be built.
 *
 * Work off the lanes (a new lane beside the road, guardrail) is left to the traffic
 * simulation and what the job charges for danger to workers.
 */

/** Traffic whose near edge is at least this far (m) from the work needs no line. */
const BESIDE = ftToM(15);
/** A line may stand this far (m) inside the work and still count: crews keep some working room. */
const INTO_WORK = 1;
/** A line still counts this far (m) past its ends: where the next cone would stand. */
const END_SLACK = 10;

/** A stretch of closed lane with no line between the work and the traffic beside it. */
export interface ConeGap {
  s0: number;
  s1: number;
  /** The lane the work is in, as striped before the project. */
  laneId: string;
  /** Along the stretch, the facing edges of the work and the open lane: the line belongs between them. */
  strip: { s: number; dMin: number; dMax: number }[];
}

export function coneGaps(net: LaneNetwork): ConeGap[] {
  const { level, input, cfg } = net;
  /** The striped lanes a piece of work leaves too little of to drive on. */
  const closedBy = (z: { dMin: number; dMax: number }): LaneDef[] =>
    level.lanes.filter((l) => l.width - (Math.min(z.dMax, l.d + l.width / 2) - Math.max(z.dMin, l.d - l.width / 2)) < cfg.minPassWidth);
  const works = input.activeZones.flatMap((rect) => {
    const lanes = closedBy(rect);
    return lanes.length ? [{ rect, lanes }] : [];
  });
  if (!works.length) return [];

  const out: ConeGap[] = [];
  let runs = new Map<string, ConeGap>();
  for (let k = 0; k < net.n; k++) {
    const s = k * net.ds;
    const next = new Map<string, ConeGap>();
    // Pieces of work that touch are one closed area.
    const areas: { dMin: number; dMax: number; lanes: LaneDef[] }[] = [];
    for (const w of works.filter((x) => s >= x.rect.sMin && s <= x.rect.sMax).sort((a, b) => a.rect.dMin - b.rect.dMin)) {
      const last = areas[areas.length - 1];
      if (last && w.rect.dMin <= last.dMax + 0.5) {
        last.dMax = Math.max(last.dMax, w.rect.dMax);
        last.lanes.push(...w.lanes);
      } else areas.push({ dMin: w.rect.dMin, dMax: w.rect.dMax, lanes: [...w.lanes] });
    }
    if (areas.length) {
      const lines = input.control.cones.flatMap((c) => lineOffsetAt(c, s, END_SLACK) ?? []);
      const open = net.lanes.filter((l) => l.open[k]).map((l) => ({ d: l.path.dAt(s), half: l.width / 2 }));
      for (const area of areas) {
        for (const side of [-1, 1] as const) {
          // Measured outward from the work, so both sides read the same.
          const edge = side > 0 ? area.dMax : area.dMin;
          const mid = (area.dMin + area.dMax) / 2;
          const beside = open.filter((l) => (l.d - mid) * side > 0).sort((a, b) => (a.d - b.d) * side)[0];
          if (!beside || (beside.d - edge) * side - beside.half >= BESIDE) continue;
          if (lines.some((d) => (d - edge) * side > -INTO_WORK && (beside.d - d) * side > 0)) continue;
          const lane = area.lanes.reduce((a, b) => (Math.abs(b.d - beside.d) < Math.abs(a.d - beside.d) ? b : a));
          const facing = beside.d - side * beside.half;
          const key = `${lane.id}:${side}`;
          const run = runs.get(key) ?? { s0: s, s1: s, laneId: lane.id, strip: [] };
          if (!run.strip.length) out.push(run);
          run.s1 = s;
          run.strip.push({ s, dMin: Math.min(edge, facing), dMax: Math.max(edge, facing) });
          next.set(key, run);
        }
      }
    }
    runs = next;
  }
  // Leave out gaps too short to see on the road.
  return out.filter((r) => r.strip.length > 2);
}
