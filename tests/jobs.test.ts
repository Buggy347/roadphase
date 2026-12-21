import { describe, expect, it } from 'vitest';
import type { Level } from '../src/core/model/level';
import type { Plan } from '../src/core/model/plan';
import { makeConfig } from '../src/core/sim/config';
import { evaluatePlan, runBaseline } from '../src/core/scoring/score';
import { jobNight, jobPipes, jobRisk, jobSqueeze } from '../src/levels/careerLevels';
import { nightOne, pipesBare, pipesTapers, riskBarrier, riskClose, squeezeClose, squeezePaved } from './fixtures/jobPlans';

/**
 * Star calibration of the career jobs: each job's 3-star reference plan, and the
 * plan that shows what the job teaches. `npm run score -- --job <id>` prints the
 * costs of all of a job's reference plans.
 */

const cfg = makeConfig();

/** Scores plans on one level, sharing one run of today's road. */
function scorer(level: Level) {
  const base = runBaseline(level, cfg);
  return (plan: Plan) => evaluatePlan(level, plan, cfg, base);
}

describe('job star calibration', () => {
  it('Pipe repair: cone tapers earn 3 stars; no cones only 2', () => {
    const score = scorer(jobPipes);
    const tapers = score(pipesTapers());
    expect(tapers.stars, `tapers cost $${Math.round(tapers.costs.total)}`).toBe(3);
    const bare = score(pipesBare());
    expect(bare.stars, `no cones cost $${Math.round(bare.costs.total)}`).toBe(2);
  });

  it('Resurface at night: a night closure earns 3 stars; the same closure by day none', () => {
    const score = scorer(jobNight);
    const night = score(nightOne('night'));
    expect(night.stars, `night cost $${Math.round(night.costs.total)}`).toBe(3);
    const day = score(nightOne('day'));
    expect(day.passed).toBe(true);
    expect(day.stars, `day cost $${Math.round(day.costs.total)}`).toBe(0);
  });

  it('Tight squeeze: shifting onto temporary paving earns 3 stars; the best closure only 2', () => {
    const score = scorer(jobSqueeze);
    const paved = score(squeezePaved('day'));
    expect(paved.stars, `paved cost $${Math.round(paved.costs.total)}`).toBe(3);
    const close = score(squeezeClose('night'));
    expect(close.stars, `night closure cost $${Math.round(close.costs.total)}`).toBe(2);
  });

  it('Workers at risk: concrete barrier earns 3 stars; the best plan without it only 2', () => {
    const score = scorer(jobRisk);
    const barrier = score(riskBarrier('day'));
    expect(barrier.stars, `barrier cost $${Math.round(barrier.costs.total)}`).toBe(3);
    const close = score(riskClose('night'));
    expect(close.stars, `night closure cost $${Math.round(close.costs.total)}`).toBe(2);
  });
});
