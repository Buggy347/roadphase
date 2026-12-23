import { describe, expect, it } from 'vitest';
import type { PlanScore } from '../src/core/scoring/score';
import { makeConfig } from '../src/core/sim/config';
import { PlayRun } from '../src/game/play';
import { costLines, verdict } from '../src/game/resultsView';
import { costSoFar, starsInReach, testNow } from '../src/game/testPanel';
import { level01 } from '../src/levels/level01';
import { level01Example } from './fixtures/level01Plans';

const [one, two, three] = level01.scoring.starCosts;
const score = (stars: 0 | 1 | 2 | 3, total: number, more: Partial<PlanScore> = {}): PlanScore => ({
  outcomes: [],
  baseline: { delay: [0, 0], safety: [0, 0] },
  costs: { setup: 0, paving: 0, devices: 0, signs: 0, lines: 0, delay: 0, safety: 0, incidents: 0, total },
  days: 1,
  unassigned: 0,
  problems: [],
  passed: true,
  stars,
  ...more,
});

describe('the results page', () => {
  it('lists setup first, then the biggest costs, and leaves out what cost nothing', () => {
    const costs = { setup: 100, paving: 0, devices: 50, signs: 0.3, lines: 0, delay: 900, safety: 20, incidents: 0, total: 1070.3 };
    expect(costLines(costs).map((c) => c.key)).toEqual(['setup', 'delay', 'devices', 'safety']);
  });

  it('says how far the test was from the next star', () => {
    expect(verdict(level01, score(2, three + 911))).toEqual({ title: '2 Stars', line: `$911 over the 3-star limit of $${three.toLocaleString('en-US')}.` });
    expect(verdict(level01, score(1, two + 5)).line).toContain('$5 over the 2-star limit');
    expect(verdict(level01, score(0, one + 5))).toMatchObject({ title: 'No Stars', line: expect.stringContaining('over the 1-star limit') });
    expect(verdict(level01, score(3, three - 40)).line).toContain('$40 under the 3-star limit');
  });

  it('tells an unfinished plan from one that failed', () => {
    expect(verdict(level01, score(0, 0, { passed: false, unassigned: 2 })).title).toBe('Not Finished');
    expect(verdict(level01, score(0, 0, { passed: false })).title).toBe('Plan Failed');
  });
});

describe('the papers during a test', () => {
  const start = (plan = level01Example()): PlayRun => new PlayRun(level01, plan, makeConfig(), { delay: [7, 6], safety: [0, 0] });

  it('names the phase and starts with the traffic building up', () => {
    expect(testNow(start())).toMatchObject({ title: 'Phase 1 of 3', clock: 'Filling the Road' });
  });

  it('counts what the plan costs to set up from the start', () => {
    const play = start();
    expect(costSoFar(play)).toBeGreaterThan(0);
    expect(starsInReach(play)).toMatch(/^3 stars if the job stays under \$/);
  });

  it('says so when the plan can no longer earn stars', () => {
    const plan = level01Example();
    plan.phases.pop();
    expect(starsInReach(start(plan))).toContain("can't earn stars");
  });
});
