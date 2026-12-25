import { describe, expect, it } from 'vitest';
import type { PlanScore } from '../src/core/scoring/score';
import { makeConfig } from '../src/core/sim/config';
import { PlayRun } from '../src/game/play';
import { costLines, verdict } from '../src/game/resultsView';
import { costSoFar, leftToEarn, testNow } from '../src/game/testPanel';
import { level01 } from '../src/levels/level01';
import { level01Example } from './fixtures/level01Plans';

const { pay } = level01.scoring;
const score = (total: number, more: Partial<PlanScore> = {}): PlanScore => ({
  outcomes: [],
  baseline: { delay: [0, 0], safety: [0, 0] },
  costs: { setup: 0, crews: 0, paving: 0, devices: 0, signs: 0, lines: 0, delay: 0, safety: 0, incidents: 0, total },
  days: 1,
  unassigned: 0,
  problems: [],
  passed: true,
  profit: pay - total,
  ...more,
});

describe('the results page', () => {
  it('lists setup first, then the biggest costs, and leaves out what cost nothing', () => {
    const costs = { setup: 100, crews: 0, paving: 0, devices: 50, signs: 0.3, lines: 0, delay: 900, safety: 20, incidents: 0, total: 1070.3 };
    expect(costLines(costs).map((c) => c.key)).toEqual(['setup', 'delay', 'devices', 'safety']);
  });

  it('says what the plan makes, or that it costs more than the job pays', () => {
    expect(verdict(level01, score(pay - 28_000))).toEqual({ title: 'You Make $28,000', line: expect.stringContaining(`The job pays $${pay.toLocaleString('en-US')}`) });
    expect(verdict(level01, score(pay + 5))).toEqual({ title: 'No Profit', line: expect.stringContaining('only pays') });
    expect(verdict(level01, score(pay)).title).toBe('No Profit');
  });

  it("counts a career's upkeep", () => {
    expect(verdict(level01, score(pay - 28_000), 3_000)).toEqual({ title: 'You Make $25,000', line: expect.stringContaining('plus $3,000 upkeep') });
    expect(verdict(level01, score(pay - 2_000), 3_000)).toEqual({ title: 'No Profit', line: expect.stringContaining('plus $3,000 upkeep') });
  });

  it('tells an unfinished plan from one that failed', () => {
    expect(verdict(level01, score(0, { passed: false, unassigned: 2 })).title).toBe('Not Finished');
    expect(verdict(level01, score(0, { passed: false })).title).toBe('Plan Failed');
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
    expect(leftToEarn(play)).toBe(`The job pays $${pay.toLocaleString('en-US')}, so $${(pay - costSoFar(play)).toLocaleString('en-US')} is left for you so far.`);
    expect(leftToEarn(play, 1_000)).toContain(`and upkeep is $1,000, so $${(pay - costSoFar(play) - 1_000).toLocaleString('en-US')} is left`);
  });

  it('says so when the plan can no longer earn anything', () => {
    const plan = level01Example();
    plan.phases.pop();
    expect(leftToEarn(start(plan))).toContain('earns nothing');
  });
});
