import { describe, expect, it } from 'vitest';
import { newPlan } from '../src/core/model/planEdit';
import { workZones, type Plan } from '../src/core/model/plan';
import { noBaseline } from '../src/core/scoring/score';
import { makeConfig } from '../src/core/sim/config';
import { PlayRun } from '../src/game/play';
import { level01 } from '../src/levels/level01';
import { covered, stationAt, stepTimes, workState, WORK_STEPS, type JobState } from '../src/render/workSteps';
import type { CrewKind } from '../src/core/model/level';

/** Level 1 with the matching work items all in phase 1. */
function planWith(items: RegExp, splits: number[] = []): Plan {
  const plan = { ...newPlan(level01), splits };
  plan.phases[0].workZoneIds = workZones(level01, plan).filter((z) => items.test(z.itemId)).map((z) => z.id);
  return plan;
}

const at = (plan: Plan, progress: number): Map<string, JobState> => new Map(workState(level01, plan, 0, progress).map((j) => [j.item.id, j]));
const finished = (j: JobState | undefined): boolean => !!j && j.steps.every((s) => s.reach >= j.length - 1e-6);
const started = (j: JobState | undefined): boolean => !!j && j.steps.some((s) => s.reach > 1e-6);
const moments = Array.from({ length: 101 }, (_, i) => i / 100);

describe('the steps of the work', () => {
  it('no crew ever catches up with the one ahead of it', () => {
    for (const kind of Object.keys(WORK_STEPS) as CrewKind[]) {
      for (const length of [10, 60, 300, 1500]) {
        const times = stepTimes(kind, length);
        expect(times[0].start).toBe(0);
        expect(times[times.length - 1].end).toBeCloseTo(1);
        const reach = (i: number, t: number): number => Math.max(0, Math.min(1, (t - times[i].start) / (times[i].end - times[i].start)));
        for (const t of moments) for (let i = 1; i < times.length; i++) expect(reach(i, t)).toBeLessThanOrEqual(reach(i - 1, t) + 1e-9);
      }
    }
  });

  it('starts with nothing done and ends with everything done', () => {
    const plan = planWith(/./);
    expect([...at(plan, 0).values()].some(started)).toBe(false);
    expect([...at(plan, 1).values()].every(finished)).toBe(true);
  });

  it('pipes go in before the road over them is resurfaced, and lines are painted last', () => {
    const plan = planWith(/^eb-(tiein|pipe-out|widen|lines)$/);
    for (const t of moments) {
      const jobs = at(plan, t);
      if (started(jobs.get('eb-tiein'))) expect(finished(jobs.get('eb-pipe-out'))).toBe(true);
      if (started(jobs.get('eb-lines'))) expect(finished(jobs.get('eb-tiein')) && finished(jobs.get('eb-widen'))).toBe(true);
    }
    // Drawn in that order too, so the new surface covers the pipe's patch.
    const order = workState(level01, plan, 0, 1).map((j) => j.item.id);
    expect(order.indexOf('eb-pipe-out')).toBeLessThan(order.indexOf('eb-tiein'));
  });

  it('crews work in the direction of traffic, across segment splits', () => {
    const west = at(planWith(/^wb-widen$/, [1000]), 0.5).get('wb-widen') as JobState;
    expect(west.spans).toEqual([{ sMin: 550, sMax: 2050 }]);
    expect(stationAt(west, 100).s).toBe(1950);
    expect(covered(west, 100)).toEqual([{ sMin: 1950, sMax: 2050 }]);
  });

  it('work only moves on while the play is being watched', () => {
    const play = new PlayRun(level01, planWith(/^eb-widen$/), makeConfig(), noBaseline());
    while (play.run.warmingUp) play.tick(0, 1);
    expect(play.workProgress).toBeLessThan(0.02);
    const before = play.workProgress;
    play.tick(60, 1e9);
    expect(play.workProgress).toBeGreaterThan(before);
  });
});
