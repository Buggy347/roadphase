import { describe, expect, it } from 'vitest';
import { makeConfig } from '../src/core/sim/config';
import { LaneNetwork } from '../src/core/sim/laneNetwork';
import { runPhase } from '../src/core/sim/runPhase';
import { type Simulation } from '../src/core/sim/sim';
import { makeSim, noWork, runUntil, scenarioNet, singleLaneLevel } from './helpers';

const cfg = makeConfig();

/** Every vehicle is behind the one ahead in its lane, and none is inside a closed stretch. */
function checkInvariants(sim: Simulation): void {
  for (let l = 0; l < sim.laneVeh.length; l++) {
    const arr = sim.laneVeh[l];
    const lane = sim.net.lanes[l];
    for (let i = 0; i < arr.length; i++) {
      const v = arr[i];
      if (i + 1 < arr.length) {
        const lead = arr[i + 1];
        if (v.x > lead.x - lead.length + 0.01) throw new Error(`overlap in ${lane.id} at x=${v.x.toFixed(1)} t=${sim.t}`);
      }
      for (const b of lane.blocks) {
        if (v.x > b.x0 + 0.01 && v.x < b.x1) throw new Error(`vehicle inside closed ${lane.id} at x=${v.x.toFixed(1)}`);
      }
    }
  }
}

describe('traffic simulation', () => {
  it('is deterministic for a given seed', () => {
    const a = runPhase(scenarioNet('closure-cones'), cfg, { seed: 7, warmup: 120, duration: 300 });
    const b = runPhase(scenarioNet('closure-cones'), cfg, { seed: 7, warmup: 120, duration: 300 });
    expect(a).toEqual(b);
  });

  it('never overlaps vehicles or drives into a closure, even when overloaded', () => {
    for (const id of ['closure-cones', 'closure-bare', 'crossover', 'opposing-overlap', 'widen-shift']) {
      const sim = makeSim(scenarioNet(id), cfg, [2400, 2400], 3);
      runUntil(sim, 900, checkInvariants);
      expect(sim.stats.collisions, id).toBe(0);
      expect(sim.stats.blockViolations, id).toBe(0);
    }
  });

  it('carries about 1,900-2,250 veh/h in one open lane', () => {
    const net = new LaneNetwork(singleLaneLevel, noWork, cfg);
    const flows = [1, 2, 3].map((seed) => runPhase(net, cfg, { seed, demand: [3000, 0], warmup: 300, duration: 900 }).dirs[0].flowOut);
    const mean = flows.reduce((a, b) => a + b) / flows.length;
    console.log('single-lane capacity', flows.map((f) => f.toFixed(0)).join(', '));
    expect(mean).toBeGreaterThan(1900);
    expect(mean).toBeLessThan(2250);
  });

  it('discharges about 1,350-1,700 veh/h past a two-to-one lane closure', () => {
    const net = scenarioNet('closure-cones');
    const flows = [1, 2, 3].map((seed) => runPhase(net, cfg, { seed, demand: [2600, 0], warmup: 300, duration: 900 }).dirs[0].flowOut);
    const mean = flows.reduce((a, b) => a + b) / flows.length;
    console.log('closure discharge', flows.map((f) => f.toFixed(0)).join(', '));
    expect(mean).toBeGreaterThan(1350);
    expect(mean).toBeLessThan(1700);
  });

  it('builds a queue when demand exceeds the closure, and not when it does not', () => {
    const net = scenarioNet('closure-cones');
    const heavy = runPhase(net, cfg, { seed: 2, demand: [2000, 0] }).dirs[0];
    const light = runPhase(net, cfg, { seed: 2, demand: [1100, 0] }).dirs[0];
    expect(heavy.maxQueue).toBeGreaterThan(500);
    expect(heavy.throughput).toBeLessThan(0.9);
    expect(light.maxQueue).toBeLessThan(100);
    expect(light.throughput).toBeGreaterThan(0.97);
  });

  it('merges more smoothly behind a cone taper than at a bare work zone', () => {
    let cones = 0;
    let bare = 0;
    for (const seed of [1, 2, 3]) {
      cones += runPhase(scenarioNet('closure-cones'), cfg, { seed, demand: [1500, 0] }).dirs[0].avgDelay;
      bare += runPhase(scenarioNet('closure-bare'), cfg, { seed, demand: [1500, 0] }).dirs[0].avgDelay;
    }
    console.log('avg delay at 1500 veh/h: cones', (cones / 3).toFixed(1), 's, bare', (bare / 3).toFixed(1), 's');
    expect(cones).toBeLessThan(bare);
  });

  /** Watches cars leave the closing lane at a cone taper: how many stop first, and whether the lanes alternate past it. */
  function watchMerge(demand: number): { stopped: number; alternating: number; longestWait: number } {
    let merged = 0;
    let stopped = 0;
    let passed = 0;
    let turns = 0;
    let longestWait = 0;
    for (const seed of [1, 2, 3]) {
      const net = scenarioNet('closure-cones');
      const closing = net.laneById('eb-out')!;
      const x0 = closing.blocks[0].x0;
      const sim = makeSim(net, cfg, [demand, 0], seed);
      const from = new Map<number, { x: number; slowest: number; wait: number }>();
      const done = new Set<number>();
      let last: boolean | null = null;
      runUntil(sim, 1200, (s) => {
        if (s.t < 300) return;
        for (const v of s.laneVeh[closing.idx]) {
          if (v.x > x0 || v.x < x0 - 600) continue;
          const f = from.get(v.id) ?? { x: v.x, slowest: Infinity, wait: 0 };
          f.x = v.x;
          f.slowest = Math.min(f.slowest, v.v);
          if (v.v < 0.5 && v.x > x0 - 60) f.wait += cfg.dt;
          from.set(v.id, f);
        }
        for (const v of s.vehicles) {
          if (v.dir !== 1 || v.x <= x0 || v.x > x0 + 10 || done.has(v.id)) continue;
          done.add(v.id);
          const f = from.get(v.id);
          if (f) {
            merged++;
            if (f.slowest < 0.5) stopped++;
            longestWait = Math.max(longestWait, f.wait);
          }
          // Which lane it was in just before the cones.
          const late = !!f && f.x > x0 - 150;
          if (last !== null) {
            passed++;
            if (late !== last) turns++;
          }
          last = late;
        }
      });
    }
    return { stopped: stopped / merged, alternating: turns / passed, longestWait };
  }

  it('merges on the move at a cone taper when one lane can carry the traffic, with no sign up', () => {
    const { stopped } = watchMerge(1300);
    expect(stopped).toBeLessThan(0.06);
  });

  it('takes turns at the cones in a rush-hour queue, and nobody is left waiting there', () => {
    const { alternating, longestWait } = watchMerge(1850);
    expect(alternating).toBeGreaterThan(0.65);
    expect(longestWait).toBeLessThan(30);
  });

  it('starves one direction on shared two-way pavement', () => {
    const res = runPhase(scenarioNet('opposing-overlap'), cfg, { seed: 1, demand: [1850, 1800] });
    const worst = Math.min(res.dirs[0].throughput, res.dirs[1].throughput);
    expect(worst).toBeLessThan(0.95);
    expect(res.stats.zoneViolations).toBe(0);
  });

  it('shares two-way pavement without starving either direction at moderate demand', () => {
    const res = runPhase(scenarioNet('opposing-overlap'), cfg, { seed: 1, demand: [500, 500] });
    console.log('shared pavement at 500/500:', res.dirs.map((d) => `${(d.throughput * 100).toFixed(0)}% thru, ${d.avgDelay.toFixed(1)} s`).join(' | '));
    expect(res.stats.collisions).toBe(0);
    for (const d of res.dirs) {
      expect(d.gridlock).toBe(false);
      expect(d.throughput).toBeGreaterThan(0.9);
    }
    // First come, first served: neither side waits several times longer than the other.
    const [a, b] = [res.dirs[0].avgDelay, res.dirs[1].avgDelay].sort((x, y) => x - y);
    expect(b).toBeLessThan(Math.max(a * 3, a + 30));
  });

  it('keeps cars on grass down to a crawl', () => {
    const net = scenarioNet('grass-shift');
    const out = net.laneById('eb-out')!;
    const sim = makeSim(net, cfg, [1850, 0]);
    let checked = 0;
    runUntil(sim, 600, (s) => {
      for (const v of s.laneVeh[out.idx]) {
        if (v.x > 1050 && v.x < 1350) {
          checked++;
          if (v.v > cfg.grassSpeed + 0.3) throw new Error(`speed ${v.v.toFixed(1)} on grass at x=${v.x.toFixed(0)}`);
        }
      }
    });
    expect(checked).toBeGreaterThan(0);
  });

  it('runs a clean crossover with the expected cost', () => {
    const res = runPhase(scenarioNet('crossover'), cfg, { seed: 1 });
    expect(res.stats.zoneViolations).toBe(0);
    expect(res.stats.collisions).toBe(0);
    // Two eastbound lanes keep up; one westbound lane at reduced speed cannot carry 1,800 veh/h.
    expect(res.dirs[0].throughput).toBeGreaterThan(0.97);
    expect(res.dirs[1].maxQueue).toBeGreaterThan(300);
  });
});
