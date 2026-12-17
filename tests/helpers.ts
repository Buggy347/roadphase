import type { Level } from '../src/core/model/level';
import { emptyControl, type PhaseInput } from '../src/core/model/plan';
import { makeConfig, type SimConfig } from '../src/core/sim/config';
import { LaneNetwork } from '../src/core/sim/laneNetwork';
import { Simulation } from '../src/core/sim/sim';
import { level01 } from '../src/levels/level01';
import { scenarioById } from '../src/levels/scenarios';

/** Level 1's road with a single lane each way: for measuring raw lane capacity. */
export const singleLaneLevel: Level = {
  ...level01,
  id: 'test-single-lane',
  lanes: [
    { id: 'eb', dir: 1, d: 9.0, width: 3.6 },
    { id: 'wb', dir: -1, d: -9.0, width: 3.6 },
  ],
};

export const noWork: PhaseInput = { activeZones: [], builtPatches: [], control: emptyControl() };

export function scenarioNet(id: string, cfg: SimConfig = makeConfig()): LaneNetwork {
  const sc = scenarioById(id);
  if (!sc) throw new Error(`no scenario ${id}`);
  return new LaneNetwork(sc.level, sc.input, cfg);
}

export function makeSim(net: LaneNetwork, cfg: SimConfig, demand: [number, number], seed = 1, truckShare = 0.08): Simulation {
  return new Simulation(net, cfg, { seed, demand, truckShare });
}

/** Steps until sim time reaches t, calling `each` after every step. */
export function runUntil(sim: Simulation, t: number, each?: (sim: Simulation) => void): void {
  while (sim.t < t - 1e-9) {
    sim.step();
    each?.(sim);
  }
}
