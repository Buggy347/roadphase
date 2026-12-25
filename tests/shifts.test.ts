import { beforeAll, describe, expect, it } from 'vitest';
import { addPhase, assignZone, crewDays, fixedCosts, newPlan, parsePlan, phaseDays, serializePlan } from '../src/core/model/planEdit';
import { workZoneId } from '../src/core/model/plan';
import { evaluatePlan, phasePeriods, runBaseline, type Baseline } from '../src/core/scoring/score';
import { makeConfig } from '../src/core/sim/config';
import { level01 } from '../src/levels/level01';
import { level01Example } from './fixtures/level01Plans';

const cfg = makeConfig();

describe('work hours', () => {
  it('the day adds up to about ten design hours of traffic', () => {
    const hours = level01.periods.map((_, p) => level01.hourPeriod.filter((x) => x === p).length);
    expect(hours.reduce((a, b) => a + b, 0)).toBe(24);
    const designHours = hours.reduce((sum, h, p) => sum + h * level01.periods[p].demandFactor, 0);
    expect(Math.abs(designHours - 1 / level01.costs.designHourShare)).toBeLessThan(0.2);
  });

  it('each shift covers its own periods of the day', () => {
    const plan = level01Example();
    const labels = (shift?: 'night' | 'allDay') => {
      plan.phases[1].shift = shift;
      return phasePeriods(level01, plan, 1).map((p) => `${level01.periods[p.period].id}:${p.hours}`);
    };
    expect(labels()).toEqual(['rush:3', 'day:7']);
    expect(labels('night')).toEqual(['evening:3', 'night:5']);
    expect(labels('allDay')).toEqual(['rush:4', 'day:9', 'evening:5', 'night:6']);
  });

  it('night crews are slower and set up costs more; round the clock is faster', () => {
    const plan = newPlan(level01);
    assignZone(plan, workZoneId('eb-widen', 0), 0); // 1,500 m at 60 m/day
    expect(phaseDays(level01, plan, 0)).toBe(25);
    expect(fixedCosts(level01, plan).setup).toBe(level01.costs.setupPerPhase);
    plan.phases[0].shift = 'night';
    expect(phaseDays(level01, plan, 0)).toBe(34); // 1500 / (60 x 0.75)
    expect(fixedCosts(level01, plan).setup).toBe(level01.costs.setupPerPhase * (1 + level01.costs.nightPremium));
    expect(fixedCosts(level01, plan).crews).toBe(crewDays(level01, plan, 0) * level01.costs.crewPerDay * (1 + level01.costs.nightPremium));
    plan.phases[0].shift = 'allDay';
    expect(phaseDays(level01, plan, 0)).toBe(15); // 1500 / (60 x 1.75)
  });

  it('are saved in plan files, only when not the day shift, and checked when read', () => {
    const plan = newPlan(level01);
    expect(JSON.parse(serializePlan(plan)).plan.phases[0].shift).toBeUndefined();
    plan.phases[0].shift = 'night';
    expect(parsePlan(serializePlan(plan), level01)).toEqual(plan);
    addPhase(plan);
    const bad = JSON.parse(serializePlan(plan));
    bad.plan.phases[1].shift = 'siesta';
    expect(() => parsePlan(JSON.stringify(bad), level01)).toThrow(/work hours/);
  });
});

describe('scoring across the day', () => {
  let base: Baseline;
  beforeAll(() => {
    base = runBaseline(level01, cfg);
  });

  it('today\'s road is slower at rush hour than overnight', () => {
    const d = base.periods!.map((p) => p.delay[0]);
    expect(d[0]).toBeGreaterThan(d[1]);
    expect(d[1]).toBeGreaterThan(d[3]);
  });

  it('doing a lane closure at night costs far less delay than in the day, for a few more days of work', () => {
    const run = (shift?: 'night') => {
      const plan = level01Example();
      plan.phases[1].shift = shift;
      return evaluatePlan(level01, plan, cfg, base);
    };
    const day = run();
    const night = run('night');
    expect(night.outcomes[1].days).toBeGreaterThan(day.outcomes[1].days);
    expect(night.costs.delay).toBeLessThan(day.costs.delay / 3);
    expect(night.costs.setup).toBeGreaterThan(day.costs.setup);
    expect(night.costs.total).toBeLessThan(day.costs.total);
    expect(night.passed).toBe(true);
  });
});
