import { describe, expect, it } from 'vitest';
import { emptyControl, type PhaseInput } from '../src/core/model/plan';
import { incidentBurden, incidentSpecs, incidentSeedFor } from '../src/core/scoring/score';
import { makeConfig } from '../src/core/sim/config';
import { LaneNetwork } from '../src/core/sim/laneNetwork';
import { Simulation } from '../src/core/sim/sim';
import { level01 } from '../src/levels/level01';
import { singleLaneLevel } from './helpers';

const cfg = makeConfig();

/** Eastbound only, one lane, light traffic: any slowdown is the incident's doing. */
function run(input: PhaseInput, seconds: number, spec = { time: 120, duration: 240 }) {
  const net = new LaneNetwork(singleLaneLevel, input, cfg);
  const sim = new Simulation(net, cfg, { seed: 3, demand: [900, 0], truckShare: 0, incidents: [{ dir: 1, time: spec.time, duration: spec.duration, pick: 0.5 }] });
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
    expect(sim.incidentLog[0].pulledOff).toBe(true);
    expect(stalledSeen).toHaveLength(0);
    expect(maxQueue).toBe(0);
  });

  it('with no room beside the lane, it stops in the lane, traffic queues behind it, and it is towed later', () => {
    const { sim, maxQueue, stalledSeen } = run(squeezed, 700);
    expect(sim.incidentLog).toHaveLength(1);
    expect(sim.incidentLog[0].pulledOff).toBe(false);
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
    expect(sim.incidentLog[0].pulledOff).toBe(false);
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
