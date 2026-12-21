import { describe, expect, it } from 'vitest';
import { buildPhaseInput, emptyControl, type PavePatch, type PhaseInput } from '../src/core/model/plan';
import { incidentBurden, incidentSpecs, incidentSeedFor, phaseOutcome, refugeChance, type Baseline } from '../src/core/scoring/score';
import { makeConfig } from '../src/core/sim/config';
import { LaneNetwork } from '../src/core/sim/laneNetwork';
import { pullOffAt } from '../src/core/sim/pullOff';
import { Simulation, type IncidentSpec } from '../src/core/sim/sim';
import { level01 } from '../src/levels/level01';
import { level01Example } from './fixtures/level01Plans';
import { singleLaneLevel } from './helpers';

const cfg = makeConfig();

/** Eastbound only, one lane, light traffic: any slowdown is the incident's doing. */
function run(input: PhaseInput, seconds: number, spec: Partial<IncidentSpec> = {}) {
  const net = new LaneNetwork(singleLaneLevel, input, cfg);
  const sim = new Simulation(net, cfg, { seed: 3, demand: [900, 0], truckShare: 0, incidents: [{ dir: 1, time: 120, duration: 240, pick: 0.5, ...spec }] });
  let maxQueue = 0;
  const stalledSeen: number[] = [];
  while (sim.t < seconds) {
    sim.step();
    maxQueue = Math.max(maxQueue, sim.metrics.currentQueue[0]);
    if (sim.vehicles.some((v) => v.stalled)) stalledSeen.push(sim.t);
  }
  return { sim, maxQueue, stalledSeen };
}

const open: PhaseInput = { activeZones: [], builtPatches: [], control: emptyControl() };
// Work right beside the lane on its outer side takes away the room to pull over.
const squeezed: PhaseInput = { activeZones: [{ sMin: 0, sMax: 2600, dMin: 10.9, dMax: 20 }], builtPatches: [], control: emptyControl() };

describe('breakdowns', () => {
  it('a car that can pull onto the shoulder gets out of the way and blocks nothing', () => {
    const { sim, maxQueue, stalledSeen } = run(open, 600);
    expect(sim.incidentLog).toHaveLength(1);
    expect(sim.incidentLog[0].outcome).toBe('pulledOff');
    expect(stalledSeen).toHaveLength(0);
    expect(maxQueue).toBe(0);
  });

  it('with no room beside the lane, it stops in the lane, traffic queues behind it, and it is towed later', () => {
    const { sim, maxQueue, stalledSeen } = run(squeezed, 700);
    expect(sim.incidentLog).toHaveLength(1);
    expect(sim.incidentLog[0].outcome).toBe('blocking');
    expect(stalledSeen.length).toBeGreaterThan(0);
    // It stayed for about the duration, then was towed.
    const stayed = stalledSeen[stalledSeen.length - 1] - stalledSeen[0];
    expect(stayed).toBeGreaterThan(200);
    expect(stayed).toBeLessThan(300);
    expect(maxQueue).toBeGreaterThan(50);
    expect(sim.vehicles.some((v) => v.stalled)).toBe(false);
    expect(sim.stats.collisions).toBe(0);
  });

  it('cones beside the lane also take away the room', () => {
    const coned: PhaseInput = { activeZones: [], builtPatches: [], control: { ...emptyControl(), cones: [{ a: { s: 0, d: 11.3 }, b: { s: 2600, d: 11.3 } }] } };
    const { sim } = run(coned, 400);
    expect(sim.incidentLog[0].outcome).toBe('blocking');
  });

  it('are repeatable: the same seed breaks down the same vehicle at the same time', () => {
    const a = incidentSpecs(incidentSeedFor(0, 1), 300);
    const b = incidentSpecs(incidentSeedFor(0, 1), 300);
    expect(a).toEqual(b);
    expect(a.map((s) => s.dir)).toEqual([1, -1]);
    for (const s of a) {
      expect(s.time).toBeGreaterThanOrEqual(360);
      expect(s.time).toBeLessThanOrEqual(480);
      expect(s.duration).toBeGreaterThanOrEqual(300);
    }
    expect(incidentSpecs(incidentSeedFor(1, 1), 300)).not.toEqual(a);
  });

  it('the burden is only what the breakdown adds, never negative', () => {
    const dir = (delayHours: number, events = 0) => ({ vehHoursDelay: delayHours, events: { hardBraking: events, closeFollowing: 0, mergeConflicts: 0 } });
    const normal = { duration: 900, dirs: [dir(5), dir(5)] } as never;
    const withIncident = { duration: 900, dirs: [dir(7.5, 2), dir(4)] } as never;
    const b = incidentBurden(level01, normal, withIncident);
    expect(b.vehHours).toEqual([2.5, 0]);
    expect(b.safety[0]).toBe(2 * level01.costs.safetyPerEvent.hardBraking);
    expect(b.safety[1]).toBe(0);
  });
});

describe('getting off the road', () => {
  /** The squeezed road with a pull-off on the median side at each station. */
  const withPullOffs = (...stations: number[]): PhaseInput => {
    const net = new LaneNetwork(singleLaneLevel, squeezed, cfg);
    const paving = stations.map((s) => pullOffAt(net, { s, d: 5 })?.patch as PavePatch);
    return { ...squeezed, control: { ...emptyControl(), paving } };
  };

  it('a failing car limps on to a pull-off if it can roll that far, and dies in its lane if not', () => {
    const input = withPullOffs(1700);
    // It breaks down near s 1300, about 370 m short of the pull-off.
    const lucky = run(input, 600, { coast: 0.9 });
    expect(lucky.sim.incidentLog[0].outcome).toBe('pulledOff');
    expect(Math.abs(lucky.sim.incidentLog[0].x - 1700)).toBeLessThan(45);
    expect(lucky.stalledSeen).toHaveLength(0);
    expect(lucky.maxQueue).toBe(0);
    const unlucky = run(input, 600, { coast: 0 });
    expect(unlucky.sim.incidentLog[0].outcome).toBe('blocking');
    expect(unlucky.sim.incidentLog[0].x).toBeLessThan(1600);
    expect(unlucky.sim.stats.collisions).toBe(0);
  });

  it('a car that pulled off stays parked beside the road until it is towed', () => {
    const net = new LaneNetwork(singleLaneLevel, open, cfg);
    const sim = new Simulation(net, cfg, { seed: 3, demand: [900, 0], truckShare: 0, incidents: [{ dir: 1, time: 60, duration: 100, pick: 0.5 }] });
    while (sim.t < 130) sim.step();
    expect(sim.parked).toHaveLength(1);
    while (sim.t < 170) sim.step();
    expect(sim.parked).toHaveLength(0);
  });

  it('from the inside lane, a driver works across to the outside shoulder', () => {
    const net = new LaneNetwork(level01, open, cfg);
    const inside = net.lanesByDir[0][0];
    let fromInside = 0;
    for (let i = 0; i < 12; i++) {
      const sim = new Simulation(net, cfg, { seed: 5 + i, demand: [1500, 0], truckShare: 0.08, incidents: [{ dir: 1, time: 90, duration: 240, pick: 0.2 + 0.05 * i, coast: 0.5 }] });
      let lane = -1;
      while (sim.t < 180) {
        sim.step();
        if (lane < 0) lane = sim.vehicles.find((v) => v.failing)?.lane ?? -1;
      }
      expect(sim.incidentLog[0].outcome).toBe('pulledOff');
      expect(sim.stats.collisions).toBe(0);
      if (lane === inside) fromInside++;
    }
    expect(fromInside).toBeGreaterThan(0);
  });

  it('a shoulder all along means every car gets off the road; pull-offs raise the chance where there is none', () => {
    const chance = (input: PhaseInput): number => refugeChance(new LaneNetwork(singleLaneLevel, input, cfg))[0];
    expect(chance(open)).toBe(1);
    expect(chance(squeezed)).toBe(0);
    const one = chance(withPullOffs(1300));
    const three = chance(withPullOffs(900, 1300, 1700));
    expect(one).toBeGreaterThan(0.3);
    expect(three).toBeGreaterThan(one + 0.1);
  });

  it('breakdowns are charged by the share of cars that get stuck in a lane', () => {
    const plan = level01Example();
    const dir = (delayHours: number) => ({ vehHoursDelay: delayHours, avgDelay: 0, exposure: 0, throughput: 1, gridlock: false, events: { hardBraking: 0, closeFollowing: 0, mergeConflicts: 0 } });
    const results = [{ period: 0, summary: { duration: 900, dirs: [dir(5), dir(5)] }, incident: { duration: 900, dirs: [dir(9), dir(9)] } }] as never;
    const base: Baseline = { delay: [0, 0], safety: [0, 0] };
    const cost = (refuge: [number, number]): number => phaseOutcome(level01, plan, 0, results, base, refuge).incidentCost;
    expect(cost([1, 1])).toBe(0);
    expect(cost([0, 0])).toBeGreaterThan(0);
    expect(cost([0.5, 0.5])).toBeCloseTo(cost([0, 0]) / 2, -1);
  });
});

describe('placing pull-offs', () => {
  const phase1 = new LaneNetwork(level01, buildPhaseInput(level01, level01Example(), 0), cfg);

  it('goes beside the nearest lane with nothing against it, and turns into room to pull off', () => {
    const spot = pullOffAt(phase1, { s: 1000, d: 4 });
    expect(spot?.problem).toBeNull();
    expect(spot?.lane.id).toBe('eb-in');
    expect(spot?.side).toBe(-1);
    const input = buildPhaseInput(level01, level01Example(), 0);
    const built = new LaneNetwork(level01, { ...input, control: { ...input.control, paving: [...input.control.paving, spot!.patch] } }, cfg);
    expect(refugeChance(built)[0]).toBeGreaterThan(refugeChance(phase1)[0] + 0.1);
    expect(refugeChance(built)[1]).toBeCloseTo(refugeChance(phase1)[1], 5);
  });

  it('says why a spot would not work', () => {
    const today = new LaneNetwork(level01, open, cfg);
    expect(pullOffAt(today, { s: 1000, d: 16 })?.problem).toBe('room');
    expect(pullOffAt(new LaneNetwork(singleLaneLevel, squeezed, cfg), { s: 1300, d: 13 })?.problem).toBe('work');
    const coned: PhaseInput = { ...open, control: { ...emptyControl(), cones: [{ a: { s: 900, d: 6.8 }, b: { s: 1400, d: 6.8 } }] } };
    expect(pullOffAt(new LaneNetwork(level01, coned, cfg), { s: 1000, d: 4 })?.problem).toBe('cones');
    expect(pullOffAt(today, { s: 1000, d: 40 })).toBeNull();
  });
});
