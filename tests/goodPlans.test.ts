import { describe, expect, it } from 'vitest';
import { evaluatePlan } from '../src/core/scoring/score';
import { makeConfig } from '../src/core/sim/config';
import { JOB_KINDS } from '../src/levels/careerLevels';
import { VARIANTS, variantLevel, type Variant } from '../src/levels/jobs';
import { referencePlans } from './fixtures/jobPlans';

/**
 * The good plan of one version of each kind of job, simulated again: it still works and costs about what
 * variants.json says, which the pay is worked out from. If one fails after a change to the traffic or the
 * costs, run `npm run make-jobs`, which re-prices every version.
 */
const first = (wide: boolean): Variant[] => JOB_KINDS.flatMap((kind) => VARIANTS.find((v) => v.spec.kind === kind && !!v.spec.wideShoulder === wide) ?? []);

describe('the good plan of each kind of job', () => {
  it.each([...first(false), ...first(true)].map((v) => [v.id, v] as const))('%s: still costs what its pay is based on', (_id, v) => {
    const level = variantLevel(v);
    const s = evaluatePlan(level, referencePlans(level, v.spec)[0].plan, makeConfig());
    expect(s.problems).toEqual([]);
    expect(Math.abs(s.costs.total - v.goodCost)).toBeLessThan(v.goodCost * 0.03);
    expect(s.profit).toBeGreaterThan(0);
  });
});

describe('night work on a quiet road', () => {
  it('is not taken for gridlock just because cars are minutes apart', () => {
    const v = VARIANTS.find((x) => x.spec.kind === 'pipes') as Variant;
    const level = variantLevel(v);
    const { plan } = referencePlans(level, v.spec)[0];
    for (const p of plan.phases) p.shift = 'night';
    expect(evaluatePlan(level, plan, makeConfig()).problems).toEqual([]);
  });
});
