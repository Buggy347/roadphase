import { describe, expect, it } from 'vitest';
import { buildPhaseInput, workZoneId as zid } from '../src/core/model/plan';
import { addPhase, assignZone, newPlan, parsePlan, serializePlan } from '../src/core/model/planEdit';
import { orderProblems, ruleProblems, sharpShifts } from '../src/core/model/rules';
import { lineCost, lineMoveLength } from '../src/core/model/striping';
import { makeConfig } from '../src/core/sim/config';
import { headOnRisks } from '../src/core/sim/headOn';
import { LaneNetwork } from '../src/core/sim/laneNetwork';
import { Simulation } from '../src/core/sim/sim';
import { evaluatePlan, noBaseline } from '../src/core/scoring/score';
import { mToFt } from '../src/core/units';
import { JOBS } from '../src/levels/jobs';
import { level01 } from '../src/levels/level01';
import { level01Example } from '../src/levels/level01Example';
import { vehiclePose } from '../src/render/trafficRenderer';
import { JOB_PLANS } from './fixtures/jobPlans';
import { level01Crossover, level01OpposingOverlap, level01PavedShift, level01Staged, level01TwoPhase } from './fixtures/level01Plans';

const cfg = makeConfig();

/** A plan whose eastbound inside lane moves 3.6 m toward the median over `span` meters. */
function shiftPlan(span: number) {
  const plan = newPlan(level01);
  plan.phases[0].control.lanes.push({ laneId: 'eb-in', handles: [{ s: 500, d: 9 }, { s: 500 + span, d: 5.4 }, { s: 1500, d: 5.4 }, { s: 1500 + span, d: 9 }] });
  return plan;
}

describe('sharp lane shifts', () => {
  it('are unbuildable steeper than 1 in 20, and fine at it', () => {
    expect(sharpShifts(level01, shiftPlan(72))).toEqual([]);
    const sharp = sharpShifts(level01, shiftPlan(60));
    expect(sharp).toHaveLength(2);
    expect(sharp[0]).toMatchObject({ phase: 0, laneId: 'eb-in', s0: 500, s1: 560 });
    expect(sharp[0].needed).toBeCloseTo(72, 5);
  });

  it('ignore tiny nudges', () => {
    const plan = newPlan(level01);
    plan.phases[0].control.lanes.push({ laneId: 'eb-in', handles: [{ s: 500, d: 9 }, { s: 501, d: 9.1 }] });
    expect(sharpShifts(level01, plan)).toEqual([]);
  });

  it('fail the plan when scored, with a sentence saying how long the shift must be', () => {
    const plan = shiftPlan(60);
    assignZone(plan, zid('eb-widen', 0), 0);
    const problems = ruleProblems(level01, plan);
    expect(problems[0]).toMatch(/too sharp to build/);
    expect(problems[0]).toMatch(new RegExp(`${Math.ceil(mToFt(72))} ft`));
  });

  it('the reference example plan has none', () => {
    expect(ruleProblems(level01, level01Example())).toEqual([]);
  });
});

describe('barrier between fast opposing lanes', () => {
  const risks = (plan: ReturnType<typeof level01Crossover>, phase = 0) => headOnRisks(new LaneNetwork(level01, buildPhaseInput(level01, plan, phase), cfg));
  /** The crossover plan with its line between the two directions changed. */
  const crossover = (change: (line: ReturnType<typeof level01Crossover>['phases'][0]['control']['cones'][0]) => void) => {
    const plan = level01Crossover();
    for (const p of plan.phases.slice(0, 2)) change(p.control.cones[0]);
    return plan;
  };

  it('is required: cones, drums or nothing between them will not do', () => {
    expect(ruleProblems(level01, level01Crossover())).toEqual([]);
    for (const plan of [
      crossover((l) => delete l.device),
      crossover((l) => (l.device = 'drum')),
      crossover((l) => (l.a.d = l.b.d = -30)), // barrier, but not between the lanes
    ]) {
      const problems = ruleProblems(level01, plan);
      expect(problems).toHaveLength(2);
      expect(problems[0]).toMatch(/^Phase 1: fast traffic going opposite ways is only 2 ft apart from 20\+\d\d to 64\+\d\d\. Put concrete barrier between them/);
      expect(problems[1]).toMatch(/^Phase 2/);
    }
  });

  it('points at just the part a barrier leaves open', () => {
    const [r, ...rest] = risks(crossover((l) => (l.b.s = 1500)));
    expect(rest).toEqual([]);
    expect(r.s0).toBeGreaterThan(1500);
    expect(r.s0).toBeLessThan(1510);
    expect(r.s1).toBeGreaterThan(1950);
    // The strip to put it in lies between the two directions.
    for (const p of r.strip.filter((q) => q.s < 1800)) {
      expect(p.dMin).toBeCloseTo(-13.6, 3);
      expect(p.dMax).toBeCloseTo(-13.0, 3);
    }
  });

  it('is not required where both directions are posted at 40 mph or less, only over the stretch that covers', () => {
    const slow = crossover((l) => delete l.device);
    slow.phases[0].control.speedLimitMph = 45;
    expect(risks(slow)).toHaveLength(1);
    slow.phases[0].control.speedLimitMph = 40;
    expect(risks(slow)).toEqual([]);
    // With only the pipe trench as work, the limit covers 16 m and the rest is still fast.
    slow.phases[0].workZoneIds = ['eb-pipe-in@0'];
    expect(risks(slow)).toHaveLength(2);
    expect(ruleProblems(level01, slow, [0])[0]).toMatch(/40 mph limit does not cover/);
  });

  it('says so when opposite directions would share a lane', () => {
    expect(ruleProblems(level01, level01OpposingOverlap())[0]).toMatch(/eastbound and westbound traffic would meet head-on in the same lane/);
  });

  it('ignores lanes that are closed', () => {
    // Westbound moves over into the eastbound inside lane's place, which cones have closed.
    const plan = newPlan(level01);
    const c = plan.phases[0].control;
    c.lanes.push({ laneId: 'wb-in', handles: [{ s: 800, d: -9 }, { s: 1200, d: 3 }, { s: 1400, d: 3 }, { s: 1800, d: -9 }] });
    expect(risks(plan)).toHaveLength(1);
    c.cones.push({ a: { s: 400, d: 7 }, b: { s: 600, d: 10.8 } }, { a: { s: 600, d: 10.8 }, b: { s: 2000, d: 10.8 } });
    expect(risks(plan)).toEqual([]);
  });

  it('none of the other reference plans need it', () => {
    for (const make of [level01Example, level01Staged, level01TwoPhase, level01PavedShift]) expect(ruleProblems(level01, make())).toEqual([]);
    for (const job of JOBS) for (const p of JOB_PLANS[job.id] ?? []) expect(ruleProblems(job.level, p.plan()), p.name).toEqual([]);
  });
});

describe('work that has to wait', () => {
  it('lane lines may come in the same phase as the lane they paint, not before', () => {
    const plan = newPlan(level01);
    addPhase(plan);
    assignZone(plan, zid('eb-lines', 0), 0);
    assignZone(plan, zid('eb-widen', 0), 0);
    assignZone(plan, zid('eb-tiein', 0), 1);
    const problems = orderProblems(level01, plan);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ zoneId: 'eb-lines@0', phase: 0, waitsFor: 'eb-tiein@0', waitsPhase: 1 });
    expect(ruleProblems(level01, plan)[0]).toMatch(/Paint final eastbound lane lines/);
    assignZone(plan, zid('eb-tiein', 0), 0);
    expect(orderProblems(level01, plan)).toEqual([]);
  });
});

describe('moving lane lines', () => {
  it('charges a shift going in and coming back, but not a phase that keeps it', () => {
    const plan = shiftPlan(200);
    assignZone(plan, zid('eb-widen', 0), 0);
    const once = lineMoveLength(level01, plan);
    expect(once).toBeGreaterThan(2 * 1000);
    // A second phase with the same shift moves nothing more.
    addPhase(plan);
    plan.phases[1].control.lanes = JSON.parse(JSON.stringify(plan.phases[0].control.lanes));
    assignZone(plan, zid('eb-tiein', 0), 1);
    expect(lineMoveLength(level01, plan)).toBe(once);
    // Taking the shift out of phase 2 moves the lines back sooner, but no more of them.
    plan.phases[1].control.lanes = [];
    expect(lineMoveLength(level01, plan)).toBe(once);
    expect(lineCost(level01, plan)).toBe(Math.round(mToFt(once) * level01.costs.lineMovePerFt));
  });

  it('phases without work do not count, and no shifts cost nothing', () => {
    const plan = shiftPlan(200);
    expect(lineMoveLength(level01, plan)).toBe(0);
    expect(lineMoveLength(level01, newPlan(level01))).toBe(0);
  });

  it('shows up in the score', () => {
    const plan = shiftPlan(60);
    assignZone(plan, zid('eb-widen', 0), 0);
    const s = evaluatePlan(level01, plan, { ...cfg }, noBaseline());
    expect(s.costs.lines).toBeGreaterThan(0);
    expect(s.passed).toBe(false);
    expect(s.problems.some((p) => /too sharp/.test(p))).toBe(true);
  }, 60_000);
});

describe('plan files', () => {
  it('signs from older files (no position) still load, at the old spot', () => {
    const p = newPlan(level01);
    p.phases[0].control.signs = [{ kind: 'warning', s: 200, dir: -1 }];
    const back = parsePlan(serializePlan(p), level01);
    expect(back.phases[0].control.signs![0].d).toBeUndefined();
  });
});

describe('drawing traffic between steps', () => {
  it('slides each car between where it was and where it is', () => {
    const net = new LaneNetwork(level01, buildPhaseInput(level01, newPlan(level01), 0), cfg);
    const sim = new Simulation(net, cfg, { seed: 1, demand: [1500, 1500], truckShare: 0 });
    while (sim.vehicles.length < 5) sim.step();
    for (let i = 0; i < 50; i++) sim.step();
    const veh = sim.vehicles.find((v) => v.v > 5)!;
    const at = (alpha: number) => vehiclePose(sim, veh, alpha);
    const before = at(0);
    const after = at(1);
    const mid = at(0.5);
    expect(Math.hypot(after.x - before.x, after.y - before.y)).toBeGreaterThan(0.5);
    expect(mid.x).toBeCloseTo((before.x + after.x) / 2, 1);
    expect(mid.y).toBeCloseTo((before.y + after.y) / 2, 1);
  });
});
