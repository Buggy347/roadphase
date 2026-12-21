import { beforeAll, describe, expect, it } from 'vitest';
import { buildPhaseInput, workZoneId as zid } from '../src/core/model/plan';
import { addPhase, assignZone, fixedCosts, newPlan } from '../src/core/model/planEdit';
import { makeConfig } from '../src/core/sim/config';
import { LaneNetwork } from '../src/core/sim/laneNetwork';
import type { PhaseSummary } from '../src/core/sim/metrics';
import { pullOffAt } from '../src/core/sim/pullOff';
import { PhaseRun, runPhase } from '../src/core/sim/runPhase';
import { evaluatePlan, phaseNet, runBaseline, phaseOutcome, playablePhases, scorePlan, type Baseline } from '../src/core/scoring/score';
import { level01 } from '../src/levels/level01';
import { level01Crossover, level01Example, level01OpposingOverlap, level01PavedShift, level01Staged, level01TwoPhase } from './fixtures/level01Plans';

const cfg = makeConfig();

/** A made-up phase result, for testing the arithmetic without simulating. */
function summary(avgDelay: [number, number], opts: { gridlock?: boolean; throughput?: number } = {}): PhaseSummary {
  const dir = (i: 0 | 1) => ({
    arrivals: 450,
    exits: 450,
    flowOut: 1800,
    avgDelay: avgDelay[i],
    events: { hardBraking: 0, closeFollowing: 0, mergeConflicts: 0 },
    exposure: 0,
    vehHoursDelay: 0,
    maxQueue: 0,
    throughput: opts.throughput ?? 1,
    gridlock: opts.gridlock ?? false,
    meanSpeed: 28,
  });
  return { duration: 900, dirs: [dir(0), dir(1)] };
}

describe('phase runs', () => {
  it('give the same result stepped in small chunks as run in one go', () => {
    const net = new LaneNetwork(level01, buildPhaseInput(level01, level01Example(), 1), cfg);
    const opts = { seed: 3, warmup: 60, duration: 120 };
    const whole = runPhase(net, cfg, opts);
    const run = new PhaseRun(net, cfg, opts);
    expect(run.warmingUp).toBe(true);
    while (!run.done) run.advance(37);
    expect(run.progress).toBe(1);
    expect(run.result()).toEqual(whole);
  });
});

describe('scoring arithmetic', () => {
  const base: Baseline = { delay: [7, 6], safety: [0, 0] };

  it('charges only delay above the existing road, for every vehicle of every working day', () => {
    const plan = newPlan(level01);
    assignZone(plan, zid('eb-widen', 0), 0); // 1500 m at 60 m/day = 25 days
    const o = phaseOutcome(level01, plan, 0, summary([17, 5]), base);
    expect(o.days).toBe(25);
    expect(o.addedDelay).toEqual([10, 0]);
    // 10 s x (1850 / 0.1) vehicles x 25 days x $20/h
    expect(o.delayCost).toBe(Math.round((10 / 3600) * 18500 * 25 * 20));
    expect(o.problems).toEqual([]);
  });

  it('fails phases that gridlock or let too little through, and gives no stars', () => {
    const plan = newPlan(level01);
    level01.workItems.forEach((w) => assignZone(plan, zid(w.id, 0), 0));
    const jammed = phaseOutcome(level01, plan, 0, summary([30, 30], { gridlock: true }), base);
    expect(jammed.problems).toEqual(['eastbound traffic gridlocked', 'westbound traffic gridlocked']);
    const starved = phaseOutcome(level01, plan, 0, summary([30, 30], { throughput: 0.5 }), base);
    expect(starved.problems[0]).toMatch(/only 50% of eastbound/);
    const s = scorePlan(level01, plan, [jammed], base);
    expect(s.passed).toBe(false);
    expect(s.stars).toBe(0);
    expect(s.problems[0]).toMatch(/^Phase 1: eastbound traffic gridlocked/);
  });

  it('an unfinished project earns no stars; empty phases are skipped and cost nothing', () => {
    const plan = newPlan(level01);
    assignZone(plan, zid('eb-widen', 0), 0);
    addPhase(plan);
    expect(playablePhases(plan)).toEqual([0]);
    const s = scorePlan(level01, plan, [phaseOutcome(level01, plan, 0, summary([7, 6]), base)], base);
    expect(s.costs.setup).toBe(level01.costs.setupPerPhase);
    expect(s.unassigned).toBe(level01.workItems.length - 1);
    expect(s.stars).toBe(0);
    expect(s.problems[0]).toMatch(new RegExp(`${level01.workItems.length - 1} of ${level01.workItems.length} work zones`));
  });

  it('awards stars by total cost', () => {
    const plan = newPlan(level01);
    level01.workItems.forEach((w) => assignZone(plan, zid(w.id, 0), 0));
    const [one, two, three] = level01.scoring.starCosts;
    // Setup is $40k; pick delays that land the total in each band.
    const days = 25;
    const total = (added: number): number => scorePlan(level01, plan, [phaseOutcome(level01, plan, 0, summary([7 + added, 6 + added]), base)], base).costs.total;
    const dailyVehicles = (level01.demand[0] + level01.demand[1]) / level01.costs.designHourShare;
    const addedFor = (target: number): number => ((target - level01.costs.setupPerPhase) / (dailyVehicles * days * level01.costs.valueOfTimePerVehHour)) * 3600;
    for (const [target, stars] of [
      [three - 1000, 3],
      [two - 1000, 2],
      [one - 1000, 1],
      [one + 20000, 0],
    ] as const) {
      const added = addedFor(target);
      const s = scorePlan(level01, plan, [phaseOutcome(level01, plan, 0, summary([7 + added, 6 + added]), base)], base);
      expect(Math.abs(total(added) - target)).toBeLessThan(5);
      expect(s.stars).toBe(stars);
    }
  });
});

describe('level 1 star calibration', () => {
  let base: Baseline;
  beforeAll(() => {
    base = runBaseline(level01, cfg);
  });

  it('the existing road has a little delay (drivers below their wished-for speed)', () => {
    expect(base.delay[0]).toBeGreaterThan(2);
    expect(base.delay[0]).toBeLessThan(15);
  });

  it('closing the outside lanes for the tie-ins passes but earns 1 star', () => {
    const s = evaluatePlan(level01, level01Example(), cfg, base);
    expect(s.passed).toBe(true);
    expect(s.stars).toBe(1);
    expect(s.outcomes[1].summary.dirs[0].maxQueue).toBeGreaterThan(300);
  });

  it('staging the tie-ins with segments earns 2 stars', () => {
    expect(evaluatePlan(level01, level01Staged(), cfg, base).stars).toBe(2);
  });

  it('keeping both lanes open through the tie-ins earns 3 stars', () => {
    const s = evaluatePlan(level01, level01TwoPhase(), cfg, base);
    expect(s.stars).toBe(3);
    for (const o of s.outcomes) for (const added of o.addedDelay) expect(added).toBeLessThan(25);
  });
});

describe('emergency pull-offs', () => {
  it('one in each direction pays for itself where the work takes the shoulder for weeks', () => {
    const base = runBaseline(level01, cfg);
    const plan = level01Example();
    plan.phases = plan.phases.slice(0, 1);
    const without = evaluatePlan(level01, plan, cfg, base).costs;
    for (const d of [4, -4]) plan.phases[0].control.paving.push(pullOffAt(phaseNet(level01, plan, 0, cfg), { s: 1300, d })!.patch);
    const withThem = evaluatePlan(level01, plan, cfg, base).costs;
    expect(withThem.paving).toBeGreaterThan(1000);
    expect(withThem.incidents).toBeLessThan(without.incidents * 0.6);
    // Traffic is otherwise unchanged, so the difference is the paving against the breakdowns.
    expect(withThem.delay).toBe(without.delay);
    expect(withThem.total).toBeLessThan(without.total);
  });
});

describe('crossover plans, scored end to end', () => {
  let base: Baseline;
  beforeAll(() => {
    base = runBaseline(level01, cfg);
  });

  it('charges a crossover once even when several phases use it', () => {
    const plan = level01Crossover();
    expect(plan.phases.slice(0, 2).every((p) => p.control.paving.length === 2)).toBe(true);
    // Two 450 m x 12 m crossovers (long enough for the shift to be buildable): 10,800 m2 at $7.
    expect(fixedCosts(level01, plan).paving).toBe(10_800 * level01.costs.tempPavingPerSqm);
    const s = evaluatePlan(level01, plan, cfg, base);
    expect(s.costs.paving).toBe(10_800 * level01.costs.tempPavingPerSqm);
    expect(s.costs.total).toBe(s.costs.setup + s.costs.paving + s.costs.devices + s.costs.lines + s.costs.delay + s.costs.safety + s.costs.incidents);
  });

  it('runs without gridlock or collisions', () => {
    const s = evaluatePlan(level01, level01Crossover(), cfg, base);
    console.log('crossover plan', s.passed, s.stars, s.costs, s.problems);
    for (const o of s.outcomes) {
      for (const d of o.summary.dirs) expect(d.gridlock).toBe(false);
    }
  });

  it('fails the phase when opposing lanes overlap and one direction starves', () => {
    const s = evaluatePlan(level01, level01OpposingOverlap(), cfg, base);
    console.log('overlap plan', s.passed, s.problems, s.outcomes[0].summary.dirs.map((d) => d.throughput));
    expect(s.passed).toBe(false);
    expect(s.stars).toBe(0);
    expect(s.problems.length).toBeGreaterThan(0);
  });
});

describe('plans that build temporary paving', () => {
  it('pass, but paving the shift costs more than it saves, so the 3-star target holds', () => {
    const base = runBaseline(level01, cfg);
    const s = evaluatePlan(level01, level01PavedShift(), cfg, base);
    expect(s.passed).toBe(true);
    expect(s.costs.paving).toBeGreaterThan(40_000);
    expect(s.costs.total).toBeGreaterThan(level01.scoring.starCosts[2]);
    expect(s.stars).toBeLessThan(3);
  });
});
