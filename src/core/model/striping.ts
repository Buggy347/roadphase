import { LanePath } from '../geometry/lanePath';
import { mToFt } from '../units';
import type { Level } from './level';
import type { LaneControl, Plan } from './plan';

/**
 * Lane lines that have to be moved. When a lane shifts, crews paint temporary
 * lines along its new path and grind off the old ones; when it moves again (or
 * goes back), they do it again. A lane kept in the same place from one phase to
 * the next needs nothing. Only phases with work count: they are the ones built.
 */

/** Spacing of the samples along the road (m). */
const STEP = 2;
/** A lane that moves less than this (m) keeps its lines. */
export const MOVED = 0.3;

/** Length of the road the level is drawn on (m). */
export function roadLength(level: Level): number {
  let len = 0;
  for (let i = 1; i < level.centerline.length; i++) {
    const a = level.centerline[i - 1];
    const b = level.centerline[i];
    len += Math.hypot(b.x - a.x, b.y - a.y);
  }
  return len;
}

/** Each lane's path in one phase (no handles = where it normally is). */
function lanePaths(level: Level, plan: Plan, phase: number | null): Map<string, LanePath> {
  const control = phase === null ? null : plan.phases[phase].control;
  return new Map(
    level.lanes.map((l) => {
      const lc = control?.lanes.find((c) => c.laneId === l.id);
      return [l.id, new LanePath(l.d, lc?.handles ?? [])];
    }),
  );
}

/** Whether a lane shift moves the lane far enough anywhere on the road to need new lines. */
export function laneMoves(level: Level, lc: LaneControl): boolean {
  const def = level.lanes.find((l) => l.id === lc.laneId);
  if (!def || lc.handles.length === 0) return false;
  const path = new LanePath(def.d, lc.handles);
  const length = roadLength(level);
  for (let s = STEP / 2; s < length; s += STEP) if (Math.abs(path.dAt(s) - def.d) > MOVED) return true;
  return false;
}

/** Meters of lane line moved through the whole plan: today's road, each phase with work in order, then the finished road. */
export function lineMoveLength(level: Level, plan: Plan): number {
  const length = roadLength(level);
  const order: (number | null)[] = [null, ...plan.phases.flatMap((p, i) => (p.workZoneIds.length > 0 ? [i] : [])), null];
  let total = 0;
  for (let k = 1; k < order.length; k++) {
    const before = lanePaths(level, plan, order[k - 1]);
    const after = lanePaths(level, plan, order[k]);
    for (const l of level.lanes) {
      const a = before.get(l.id) as LanePath;
      const b = after.get(l.id) as LanePath;
      if (a.handles.length === 0 && b.handles.length === 0) continue;
      for (let s = STEP / 2; s < length; s += STEP) if (Math.abs(a.dAt(s) - b.dAt(s)) > MOVED) total += STEP;
    }
  }
  return total;
}

/** What moving the lane lines costs. */
export function lineCost(level: Level, plan: Plan): number {
  return Math.round(mToFt(lineMoveLength(level, plan)) * level.costs.lineMovePerFt);
}
