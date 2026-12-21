import { describe, expect, it } from 'vitest';
import { KIT, kitNeeded, kitPrice, kitProblems, kitShortfall, makeKit, phaseKit, startingKit, unitsForLine } from '../src/core/career/kit';
import type { ConeLine, Phase, Plan } from '../src/core/model/plan';
import { emptyControl } from '../src/core/model/plan';
import { rectPolygon } from '../src/core/geometry/polygon';
import { JOBS } from '../src/levels/jobs';
import { level01 } from '../src/levels/level01';
import { nightOne, pipesTapers, riskBarrier, squeezePaved } from './fixtures/jobPlans';
import { level01TwoPhase } from './fixtures/level01Plans';

const line = (length: number, device?: ConeLine['device']): ConeLine => ({ a: { s: 600, d: 10.8 }, b: { s: 600 + length, d: 10.8 }, ...(device ? { device } : {}) });

function phase(id: string, work: string[], control: Partial<Phase['control']> = {}, shift?: Phase['shift']): Phase {
  return { id, name: `Phase ${id}`, workZoneIds: work, ...(shift ? { shift } : {}), control: { ...emptyControl(), ...control } };
}

const plan = (...phases: Phase[]): Plan => ({ levelId: 'level01', splits: [], phases });

/** A lane pinned to move `by` meters toward the median over the project. */
const shifted = (by: number) => ({
  laneId: 'eb-in',
  handles: [
    { s: 300, d: 9.0 },
    { s: 600, d: 9.0 - by },
    { s: 1900, d: 9.0 - by },
    { s: 2200, d: 9.0 },
  ],
});

describe('counting equipment', () => {
  it('counts each device by its spacing, rounding up per line', () => {
    expect(unitsForLine('cone', 100)).toBe(10);
    expect(unitsForLine('cone', 101)).toBe(11);
    expect(unitsForLine('drum', 25)).toBe(3);
    expect(unitsForLine('barrier', 30)).toBe(5);
    expect(unitsForLine('barrier', 31)).toBe(6);
    // Even a very short line needs one.
    expect(unitsForLine('cone', 0.5)).toBe(1);

    const kit = phaseKit(level01, phase('1', ['eb-widen@0'], { cones: [line(100), line(55), line(40, 'drum'), line(60, 'barrier')] }));
    expect(kit.cone).toBe(10 + 6);
    expect(kit.drum).toBe(4);
    expect(kit.barrier).toBe(10);
  });

  it('counts signs by kind', () => {
    const signs = [
      { kind: 'warning' as const, s: 300, dir: 1 as const },
      { kind: 'warning' as const, s: 2300, dir: -1 as const },
      { kind: 'arrow' as const, s: 450, dir: 1 as const },
      { kind: 'speed' as const, s: 350, dir: 1 as const },
    ];
    const kit = phaseKit(level01, phase('1', ['eb-widen@0'], { signs }));
    expect(kit.warningSign).toBe(2);
    expect(kit.arrowBoard).toBe(1);
    expect(kit.speedSign).toBe(1);
  });

  it('needs the most used in any one phase, not the total, since gear moves on between phases', () => {
    const p = plan(phase('1', ['eb-widen@0'], { cones: [line(200)] }), phase('2', ['wb-widen@0'], { cones: [line(300)] }), phase('3', ['eb-tiein@0'], { cones: [line(100)] }));
    expect(kitNeeded(level01, p).cone).toBe(30);
  });

  it('ignores phases with no work, since they are not built', () => {
    const p = plan(phase('1', ['eb-widen@0'], { cones: [line(100)] }), phase('2', [], { cones: [line(900)], paving: [{ points: rectPolygon(800, 900, -6, 6) }] }, 'night'));
    const kit = kitNeeded(level01, p);
    expect(kit.cone).toBe(10);
    expect(kit.paver).toBe(0);
    expect(kit.lightTowers).toBe(0);
  });

  it('needs each machine for what it unlocks', () => {
    const night = kitNeeded(level01, plan(phase('1', ['eb-widen@0'], {}, 'night')));
    expect(night).toEqual(makeKit({ lightTowers: 1 }));
    expect(kitNeeded(level01, plan(phase('1', ['eb-widen@0'], {}, 'allDay'))).lightTowers).toBe(1);
    expect(kitNeeded(level01, plan(phase('1', ['eb-widen@0'], {}, 'day'))).lightTowers).toBe(0);

    expect(kitNeeded(level01, plan(phase('1', ['eb-widen@0'], { paving: [{ points: rectPolygon(800, 900, -6, 6) }] }))).paver).toBe(1);

    expect(kitNeeded(level01, plan(phase('1', ['eb-widen@0'], { lanes: [shifted(1)] }))).lineTruck).toBe(1);
    // A tiny nudge keeps the lane on its lines, and pins that leave the lane where it is do nothing.
    expect(kitNeeded(level01, plan(phase('1', ['eb-widen@0'], { lanes: [shifted(0.1)] }))).lineTruck).toBe(0);
    expect(kitNeeded(level01, plan(phase('1', ['eb-widen@0'], { lanes: [shifted(0)] }))).lineTruck).toBe(0);
  });
});

describe('what you own', () => {
  it('starts a career with 150 cones and 2 road work ahead signs', () => {
    expect(startingKit()).toEqual(makeKit({ cone: 150, warningSign: 2 }));
  });

  it('works out what is missing and what it costs', () => {
    const missing = kitShortfall(makeKit({ cone: 200, lineTruck: 1, drum: 5 }), makeKit({ cone: 150, drum: 10 }));
    expect(missing).toEqual(makeKit({ cone: 50, lineTruck: 1 }));
    expect(kitPrice(missing)).toBe(50 * KIT.cone.price + KIT.lineTruck.price);
  });

  it('explains everything the plan uses that you do not own, naming the phase', () => {
    const problems = kitProblems(level01, level01TwoPhase(), startingKit());
    expect(problems).toEqual([
      'Phase 2 uses 600 cones but you own 150. Buy 450 more in the yard, or use fewer.',
      'Phase 3 works at night, which needs a set of light towers. Buy one in the yard, or switch it to the day shift.',
      'Phase 1 shifts lanes, which needs a line painting truck. Buy one in the yard, or put the lanes back where they normally are.',
    ]);
    expect(kitProblems(level01, plan(phase('1', ['eb-widen@0'], { cones: [line(20, 'drum')] })), startingKit())).toEqual(['Phase 1 uses 2 drums but you own none. Buy 2 more in the yard, or use fewer.']);
    expect(kitProblems(level01, level01TwoPhase(), makeKit({ cone: 600, lightTowers: 1, lineTruck: 1 }))).toEqual([]);
  });
});

/** Each job's 3-star reference plan (see tests/jobs.test.ts and tests/score.test.ts). */
const THREE_STAR: Record<string, () => Plan> = {
  'pipe-repair': pipesTapers,
  'night-resurface': () => nightOne('night'),
  'add-lane': level01TwoPhase,
  'tight-squeeze': () => squeezePaved('day'),
  'workers-at-risk': () => riskBarrier('day'),
};

describe('recommended kit on the contract', () => {
  it.each(JOBS.map((j) => [j.id, j] as const))('%s: is exactly what the 3-star reference plan uses', (id, job) => {
    // If this fails after a plan or price change, copy the "received" kit into src/levels/jobs.ts.
    expect(THREE_STAR[id], `no 3-star reference plan listed for ${id}`).toBeDefined();
    expect(job.recommendedKit).toEqual(kitNeeded(job.level, THREE_STAR[id]()));
  });

  it('each job needs one new machine or device the jobs before it did not', () => {
    const seen = new Set<string>(['cone', 'warningSign']);
    for (const job of JOBS) {
      const fresh = Object.entries(job.recommendedKit).filter(([id, n]) => n > 0 && !seen.has(id)).map(([id]) => id);
      if (job.unlockStars > 0) expect(fresh.length, `${job.id} adds nothing new`).toBeGreaterThan(0);
      fresh.forEach((id) => seen.add(id));
    }
  });
});
