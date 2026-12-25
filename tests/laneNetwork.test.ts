import { describe, expect, it } from 'vitest';
import type { Level } from '../src/core/model/level';
import { makeConfig } from '../src/core/sim/config';
import { LaneNetwork, perceiveDistance, type NetLane } from '../src/core/sim/laneNetwork';
import { runPhase } from '../src/core/sim/runPhase';
import { level01 } from '../src/levels/level01';
import { scenarioById } from '../src/levels/scenarios';
import { noWork, scenarioNet } from './helpers';

const cfg = makeConfig();
const lane = (net: LaneNetwork, id: string): NetLane => {
  const l = net.laneById(id);
  if (!l) throw new Error(id);
  return l;
};
/** Speed cap at road station s for a lane. */
const capAtS = (net: LaneNetwork, l: NetLane, s: number): number => l.cap[net.kOfS(s)];
const openAtS = (net: LaneNetwork, l: NetLane, s: number): boolean => l.open[net.kOfS(s)] === 1;

describe('LaneNetwork', () => {
  it('leaves an untouched highway fully open and uncapped', () => {
    const net = scenarioNet('baseline');
    expect(net.zones).toHaveLength(0);
    for (const l of net.lanes) {
      expect(l.blocks).toHaveLength(0);
      expect(net.capAt(l, 1300)).toBe(Infinity);
      expect(l.open.every((v) => v === 1)).toBe(true);
    }
    const ebIn = lane(net, 'eb-in');
    expect(ebIn.order).toBe(0);
    expect(net.lanes[ebIn.right].id).toBe('eb-out');
  });

  it('closes a lane behind a cone taper, inside the taper, and walls it off from its neighbour', () => {
    const net = scenarioNet('closure-cones');
    const out = lane(net, 'eb-out');
    expect(out.blocks).toHaveLength(1);
    const b = out.blocks[0];
    expect(b.kind).toBe('cone');
    expect(b.x0).toBeGreaterThan(760);
    expect(b.x0).toBeLessThan(1000);
    expect(b.x1).toBeGreaterThan(1690);
    expect(b.x1).toBeLessThan(1740);
    const inner = lane(net, 'eb-in');
    expect(inner.blocks).toHaveLength(0);
    expect(net.canChange(inner, 1, 500)).toBe(true);
    expect(net.canChange(inner, 1, 1300)).toBe(false);
    // Traffic squeezed past the cones is slowed, and leaves longer gaps.
    expect(capAtS(net, inner, 1300)).toBeLessThan(net.speedLimit);
    expect(net.headwayAt(inner, 1300)).toBeGreaterThan(1);
  });

  it('marks a closure with no cones as a bare work zone, noticed late', () => {
    const net = scenarioNet('closure-bare');
    const b = lane(net, 'eb-out').blocks[0];
    expect(b.kind).toBe('work');
    expect(b.x0).toBeCloseTo(999, 0);
    expect(perceiveDistance(cfg, 'work')).toBeLessThan(perceiveDistance(cfg, 'cone'));
  });

  it('cones only along the work are no taper: noticed late, and drivers merge before the line starts', () => {
    // The bare closure is from 1000 to 1700; the line starts 60 m ahead of it.
    const { level, input } = scenarioById('closure-bare')!;
    const flat = { ...input, control: { ...input.control, cones: [{ a: { s: 940, d: 10.8 }, b: { s: 1700, d: 10.8 } }], signs: [{ kind: 'arrow' as const, s: 700, dir: 1 as const }] } };
    const net = new LaneNetwork(level, flat, cfg);
    const out = lane(net, 'eb-out');
    expect(out.blocks).toHaveLength(1);
    const [b] = out.blocks;
    expect(b.kind).toBe('work');
    expect(b.x0).toBeGreaterThan(930);
    expect(b.x0).toBeLessThanOrEqual(941);
    // Right at the end of the lane there is still a way out.
    expect(net.canChange(out, -1, b.x0 - cfg.stopBuffer)).toBe(true);
    // With no taper to warn them, an arrow board helps.
    expect(net.signBoost(out, 800, b)).toBeGreaterThan(1);
    const sim = runPhase(net, cfg, { seed: 1, demand: [1300, 0] }).dirs[0];
    expect(sim.gridlock).toBe(false);
    expect(sim.throughput).toBeGreaterThan(0.9);
  });

  it('caps a lane shifted onto grass to a crawl', () => {
    const net = scenarioNet('grass-shift');
    const out = lane(net, 'eb-out');
    expect(capAtS(net, out, 1200)).toBeLessThanOrEqual(cfg.grassSpeed + 1e-6);
    expect(openAtS(net, out, 1200)).toBe(true);
    // Too far from its neighbour to change lanes there.
    expect(net.canChange(out, -1, 1200)).toBe(false);
  });

  it('turns overlapping opposing lanes into one shared zone', () => {
    const net = scenarioNet('opposing-overlap');
    expect(net.zones).toHaveLength(1);
    const z = net.zones[0];
    expect(z.lanes.map((i) => net.lanes[i].id).sort()).toEqual(['eb-in', 'wb-in']);
    expect(z.sMin).toBeGreaterThan(950);
    expect(z.sMax).toBeLessThan(1350);
    expect(lane(net, 'eb-in').zones).toHaveLength(1);
    expect(lane(net, 'wb-in').zones).toHaveLength(1);
  });

  it('builds a clean crossover: no shared pavement, westbound merged to one lane', () => {
    const net = scenarioNet('crossover');
    expect(net.zones).toHaveLength(0);
    const wbOut = lane(net, 'wb-out');
    expect(wbOut.blocks).toHaveLength(1);
    expect(wbOut.blocks[0].kind).toBe('merge');
    // Eastbound on the westbound side, beside oncoming traffic: slower.
    const ebIn = lane(net, 'eb-in');
    expect(openAtS(net, ebIn, 1300)).toBe(true);
    expect(capAtS(net, ebIn, 1300)).toBeLessThan(0.85 * net.speedLimit);
    // Crossing the median on temporary pavement.
    expect(net.surface.surfaceAt(600, 0)).toBe('temp');
  });

  it('rewards shifting away from the work: the outside lane runs faster', () => {
    const squeezed = scenarioNet('widen-noshift');
    const shifted = scenarioNet('widen-shift');
    const s = 1300;
    expect(capAtS(shifted, lane(shifted, 'eb-out'), s)).toBeGreaterThan(capAtS(squeezed, lane(squeezed, 'eb-out'), s));
  });

  it('works unchanged on a bent road', () => {
    const bent: Level = {
      ...level01,
      centerline: [
        { x: 0, y: 0 },
        { x: 1300, y: 0 },
        { x: 2219.2, y: 919.2 },
      ],
    };
    const net = new LaneNetwork(bent, noWork, cfg);
    expect(net.length).toBeCloseTo(2600, 0);
    for (const l of net.lanes) expect(l.blocks).toHaveLength(0);
  });
});
