import { describe, expect, it } from 'vitest';
import { emptyControl, type ConeLine, type LaneControl, type PhaseInput } from '../src/core/model/plan';
import { makeConfig } from '../src/core/sim/config';
import { LaneNetwork } from '../src/core/sim/laneNetwork';
import { level01 } from '../src/levels/level01';
import { scenarioById } from '../src/levels/scenarios';
import { lineAt, type LaneLine } from '../src/render/laneLines';
import { noWork, scenarioNet } from './helpers';

const cfg = makeConfig();
const KINDS: LaneLine[] = ['left', 'right', 'between'];

const coned = (cones: ConeLine[], lanes: LaneControl[] = []): LaneNetwork =>
  new LaneNetwork(level01, { ...noWork, control: { ...emptyControl(), cones, lanes } }, cfg);
const across = (d0: number, d1: number): ConeLine => ({ a: { s: 1000, d: d0 }, b: { s: 1200, d: d1 } });
const line = (net: LaneNetwork, id: string, which: LaneLine, s: number): number | null => lineAt(net, net.laneById(id)!, which, net.kOfS(s));
const closedSomewhere = (net: LaneNetwork, id: string): boolean => net.laneById(id)!.open.includes(0);

/** Every line of the road, at every sample. */
const allLines = (net: LaneNetwork): (number | null)[][] =>
  net.lanes.flatMap((lane) => KINDS.map((which) => Array.from({ length: net.n }, (_, k) => lineAt(net, lane, which, k))));

describe('lane lines', () => {
  const today = new LaneNetwork(level01, noWork, cfg);

  it.each([
    ['eb-in', 7.2, 10.8],
    ['eb-out', 14.4, 10.8],
    ['wb-in', -7.2, -10.8],
    ['wb-out', -14.4, -10.8],
  ])('stay as they were when cones close %s', (id, d0, d1) => {
    const net = coned([across(d0, d1)]);
    expect(closedSomewhere(net, id)).toBe(true);
    expect(allLines(net)).toEqual(allLines(today));
  });

  it('are dug up inside a work zone, but not beside it', () => {
    const net = scenarioNet('closure-cones');
    expect(line(net, 'eb-in', 'between', 1300)).toBeCloseTo(10.8);
    expect(line(net, 'eb-in', 'right', 1300)).toBeNull();
    expect(line(net, 'eb-out', 'right', 1300)).toBeNull();
    expect(line(net, 'eb-out', 'right', 900)).toBeCloseTo(14.4);
  });

  it('follow lanes that shift together, also when cones close one of them', () => {
    const input = scenarioById('widen-shift')!.input;
    const shut: PhaseInput = {
      ...input,
      control: { ...input.control, cones: [...input.control.cones, { a: { s: 1000, d: 13.2 }, b: { s: 1200, d: 9.6 } }] },
    };
    const net = new LaneNetwork(level01, shut, cfg);
    const k = net.kOfS(1180);
    expect(net.laneById('eb-out')!.open[k]).toBe(0);
    for (const n of [scenarioNet('widen-shift'), net]) {
      expect(line(n, 'eb-in', 'between', 1180)).toBeCloseTo(9.6);
      expect(line(n, 'eb-in', 'left', 1180)).toBeCloseTo(6.0);
      expect(line(n, 'eb-in', 'right', 1180)).toBeNull();
    }
  });

  it('a lane shifted away from a closed one gets an edge line of its own', () => {
    const away: LaneControl = { laneId: 'eb-in', handles: [{ s: 600, d: 9 }, { s: 800, d: 7 }, { s: 1500, d: 7 }, { s: 1700, d: 9 }] };
    const net = coned([across(14.4, 10.8)], [away]);
    expect(net.laneById('eb-out')!.open[net.kOfS(1180)]).toBe(0);
    expect(line(net, 'eb-in', 'right', 1180)).toBeCloseTo(8.8);
    expect(line(net, 'eb-in', 'between', 1180)).toBeNull();
  });

  it('no closed lane leaves a line under traffic', () => {
    const net = scenarioNet('crossover');
    let closed = 0;
    for (const lane of net.lanes) {
      for (let k = 0; k < net.n; k++) {
        if (lane.open[k]) continue;
        closed++;
        for (const which of ['left', 'right'] as const) {
          const d = lineAt(net, lane, which, k);
          if (d === null) continue;
          for (const o of net.lanes) if (o.open[k]) expect(Math.abs(o.path.dAt(k * net.ds) - d)).toBeGreaterThan(o.width / 2 - 0.1);
        }
      }
    }
    expect(closed).toBeGreaterThan(0);
  });
});
