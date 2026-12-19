import { rectPolygon } from '../src/core/geometry/polygon';
import { describe, expect, it } from 'vitest';
import { workZoneId as zid } from '../src/core/model/plan';
import {
  addPhase,
  addSplit,
  assignZone,
  copyControl,
  coverage,
  fixedCosts,
  moveSplit,
  movePhase,
  newPlan,
  parsePlan,
  phaseDays,
  phaseOfZone,
  removePhase,
  removeSplit,
  serializePlan,
  MIN_SEGMENT,
} from '../src/core/model/planEdit';
import { level01 } from '../src/levels/level01';

describe('plan editing', () => {
  it('splitting a segment keeps its phase on both halves and shifts later segments', () => {
    const plan = newPlan(level01);
    expect(addSplit(level01, plan, 1300)).toBe(0);
    addPhase(plan);
    assignZone(plan, zid('eb-widen', 0), 0);
    assignZone(plan, zid('eb-widen', 1), 1);

    // Split the first segment: both halves stay in phase 1; the old segment 1 becomes 2.
    expect(addSplit(level01, plan, 900)).toBe(0);
    expect(plan.splits).toEqual([900, 1300]);
    expect(plan.phases[0].workZoneIds.sort()).toEqual([zid('eb-widen', 0), zid('eb-widen', 1)]);
    expect(plan.phases[1].workZoneIds).toEqual([zid('eb-widen', 2)]);
  });

  it('refuses splits outside the project or too close to an edge', () => {
    const plan = newPlan(level01);
    expect(addSplit(level01, plan, 100)).toBeNull();
    expect(addSplit(level01, plan, level01.projectLimits.sMin + MIN_SEGMENT / 2)).toBeNull();
    expect(addSplit(level01, plan, 1000)).toBe(0);
    expect(addSplit(level01, plan, 1005)).toBeNull();
    expect(plan.splits).toEqual([1000]);
  });

  it('removing a split merges segments, keeping the first half\'s phase', () => {
    const plan = newPlan(level01);
    addSplit(level01, plan, 900);
    addSplit(level01, plan, 1300);
    addPhase(plan);
    assignZone(plan, zid('eb-widen', 0), 1);
    assignZone(plan, zid('eb-widen', 1), 0);
    assignZone(plan, zid('wb-widen', 1), 1); // first half of wb unassigned
    assignZone(plan, zid('eb-tiein', 2), 0);

    removeSplit(level01, plan, 0);
    expect(plan.splits).toEqual([1300]);
    expect(phaseOfZone(plan, zid('eb-widen', 0))).toBe(1);
    expect(phaseOfZone(plan, zid('wb-widen', 0))).toBe(1);
    expect(phaseOfZone(plan, zid('eb-tiein', 1))).toBe(0);
    expect(phaseOfZone(plan, zid('eb-tiein', 2))).toBe(-1);
    expect(plan.phases.flatMap((p) => p.workZoneIds)).toHaveLength(3);
  });

  it('moving a split stays between its neighbours', () => {
    const plan = newPlan(level01);
    addSplit(level01, plan, 900);
    addSplit(level01, plan, 1300);
    expect(moveSplit(level01, plan, 0, 1295)).toBe(1300 - MIN_SEGMENT);
    expect(moveSplit(level01, plan, 0, 0)).toBe(level01.projectLimits.sMin + MIN_SEGMENT);
    expect(moveSplit(level01, plan, 1, 1500)).toBe(1500);
  });

  it('a zone is only ever in one phase', () => {
    const plan = newPlan(level01);
    addPhase(plan);
    assignZone(plan, zid('eb-widen', 0), 0);
    assignZone(plan, zid('eb-widen', 0), 1);
    expect(plan.phases[0].workZoneIds).toEqual([]);
    expect(phaseOfZone(plan, zid('eb-widen', 0))).toBe(1);
    assignZone(plan, zid('eb-widen', 0), null);
    expect(phaseOfZone(plan, zid('eb-widen', 0))).toBe(-1);
  });

  it('adds, copies, moves and removes phases, keeping names in order', () => {
    const plan = newPlan(level01);
    plan.phases[0].control.paving.push({ points: rectPolygon(500, 700, -6, 6) });
    const i = addPhase(plan, 0, 0);
    expect(i).toBe(1);
    expect(plan.phases[1].control.paving).toEqual([{ points: rectPolygon(500, 700, -6, 6) }]);
    expect(plan.phases[1].control).not.toBe(plan.phases[0].control);
    addPhase(plan);
    const ids = plan.phases.map((p) => p.id);
    expect(new Set(ids).size).toBe(3);
    movePhase(plan, 2, 0);
    expect(plan.phases.map((p) => p.id)).toEqual([ids[2], ids[0], ids[1]]);
    expect(plan.phases.map((p) => p.name)).toEqual(['Phase 1', 'Phase 2', 'Phase 3']);
    copyControl(plan, 1, 0);
    expect(plan.phases[0].control.paving).toHaveLength(1);
    expect(removePhase(plan, 0)).toBe(true);
    expect(removePhase(plan, 0)).toBe(true);
    expect(removePhase(plan, 0)).toBe(false);
    expect(plan.phases).toHaveLength(1);
  });

  it('works out phase length, coverage and fixed costs', () => {
    const plan = newPlan(level01);
    addSplit(level01, plan, 1300);
    addPhase(plan);
    assignZone(plan, zid('eb-widen', 0), 0); // 750 m at 60 m/day
    assignZone(plan, zid('eb-tiein', 1), 0); // 750 m at 300 m/day
    plan.phases[0].control.paving.push({ points: rectPolygon(500, 700, -6, 6) });
    plan.phases[1].control.paving.push({ points: rectPolygon(500.2, 700, -6, 6) }, { points: rectPolygon(1900, 2100, -6, 6) });
    expect(phaseDays(level01, plan, 0)).toBe(13);
    expect(phaseDays(level01, plan, 1)).toBe(0);
    // One crew per work item: both halves of the widening in one phase take as long as the whole.
    assignZone(plan, zid('eb-widen', 1), 0);
    expect(phaseDays(level01, plan, 0)).toBe(25);
    // A different item runs alongside with its own crew.
    assignZone(plan, zid('wb-widen', 0), 0);
    expect(phaseDays(level01, plan, 0)).toBe(25);
    const cov = coverage(level01, plan);
    // Per segment: two widenings, two tie-ins, two lane-line jobs, and the four pipe halves (the split at 1300 cuts through the pipe).
    expect(cov.total).toBe(20);
    expect(cov.assigned).toBe(4);
    const costs = fixedCosts(level01, plan);
    expect(costs.phasesWithWork).toBe(1);
    expect(costs.setup).toBe(level01.costs.setupPerPhase);
    // 200 m + 200 m of 12 m: the repeat in phase 2 is built once.
    expect(costs.paving).toBe(4800 * level01.costs.tempPavingPerSqm);
  });

  it('round-trips through a file and rejects bad ones', () => {
    const plan = newPlan(level01);
    addSplit(level01, plan, 1300);
    assignZone(plan, zid('wb-widen', 1), 0);
    plan.phases[0].control.lanes.push({ laneId: 'eb-out', handles: [{ s: 0, d: 12.6 }, { s: 600, d: 11 }] });
    plan.phases[0].control.cones.push({ a: { s: 500, d: 14.4 }, b: { s: 700, d: 10.8 } });
    expect(parsePlan(serializePlan(plan), level01)).toEqual(plan);

    expect(() => parsePlan('nope', level01)).toThrow(/JSON/);
    expect(() => parsePlan(JSON.stringify({ ...plan, levelId: 'other' }), level01)).toThrow(/other/);
    const badLane = JSON.parse(serializePlan(plan));
    badLane.plan.phases[0].control.lanes[0].laneId = 'ghost';
    expect(() => parsePlan(JSON.stringify(badLane), level01)).toThrow(/lane/);
    const badCone = JSON.parse(serializePlan(plan));
    badCone.plan.phases[0].control.cones[0].a.s = 'x';
    expect(() => parsePlan(JSON.stringify(badCone), level01)).toThrow(/cones/);
  });
});
