import { describe, expect, it } from 'vitest';
import { newPlan } from '../src/core/model/planEdit';
import { makeConfig } from '../src/core/sim/config';
import { evaluatePlan, type Baseline } from '../src/core/scoring/score';
import { PlayRun } from '../src/game/play';
import { level01 } from '../src/levels/level01';
import { level01Example } from './fixtures/level01Plans';

const cfg = makeConfig();

describe('playing a plan', () => {
  it('watching (with skips part way) gives exactly the headless score', async () => {
    // The example's first two phases are enough (the plan is then unfinished, which does not matter here).
    const plan = level01Example();
    plan.phases = plan.phases.slice(0, 2);
    const expected = evaluatePlan(level01, plan, cfg);
    // Long synchronous stretches starve the test runner's own messages: give it a moment between them.
    const breathe = (): Promise<void> => new Promise((r) => setTimeout(r, 0));
    await breathe();
    let cached: Baseline | null = null;
    const play = new PlayRun(level01, plan, cfg, null, (b) => (cached = b));
    expect(play.stage).toBe('baseline');

    // Fast-forward the comparison run and phase 1's warm-up, then watch a while at 16x.
    let guard = 0;
    while ((play.stage !== 'phase' || play.run.warmingUp) && guard++ < 10000) play.tick(0, 5);
    expect(cached).not.toBeNull();
    expect(play.phaseIndex).toBe(0);
    const t0 = play.run.sim.t;
    for (let i = 0; i < 30; i++) play.tick((1 / 60) * 16, 5);
    expect(play.run.sim.t - t0).toBeCloseTo(8, 0);

    // Skip the rest of phase 1: it stops fast-forwarding at the start of phase 2.
    play.skipping = 'phase';
    guard = 0;
    while (play.index === 0 && guard++ < 10000) play.tick(0, 5);
    expect(play.phaseIndex).toBe(1);
    expect(play.skipping).toBeNull();
    expect(play.outcomes).toHaveLength(1);
    await breathe();

    const score = play.finish();
    expect(score).toEqual(expected);
  });

  it('reuses a known comparison run and handles a plan with no work', () => {
    const play = new PlayRun(level01, newPlan(level01), cfg, { delay: [7, 6], safety: [0, 0] });
    expect(play.stage).toBe('done');
    expect(play.score?.passed).toBe(false);
    expect(play.score?.problems[0]).toMatch(/No phase has any work/);
  });

  it('plays a copy, so editing the plan meanwhile changes nothing', () => {
    const plan = level01Example();
    const play = new PlayRun(level01, plan, cfg, { delay: [7, 6], safety: [0, 0] });
    plan.phases[0].workZoneIds = [];
    expect(play.order).toEqual([0, 1, 2]);
    expect(play.plan.phases[0].workZoneIds).toHaveLength(2);
  });
});
