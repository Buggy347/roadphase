import { describe, expect, it } from 'vitest';
import { isSimple, pointInPolygon, polygonArea, rectPolygon } from '../src/core/geometry/polygon';
import { SurfaceMap, tempPatch } from '../src/core/geometry/crossSection';
import { groundAt, pavePolygonsUnderLane, pavingArea, pavingCost } from '../src/core/model/paving';
import { addSplit, assignZone, newPlan, parsePlan, serializePlan } from '../src/core/model/planEdit';
import { workZoneId } from '../src/core/model/plan';
import { LaneNetwork } from '../src/core/sim/laneNetwork';
import { makeConfig } from '../src/core/sim/config';
import { runPhase } from '../src/core/sim/runPhase';
import { level01 } from '../src/levels/level01';
import { buildPhaseInput } from '../src/core/model/plan';

describe('polygons', () => {
  it('area and point-in-polygon', () => {
    const r = rectPolygon(0, 10, 0, 4);
    expect(polygonArea(r)).toBe(40);
    expect(pointInPolygon(r, 5, 2)).toBe(true);
    expect(pointInPolygon(r, 11, 2)).toBe(false);
    const tri = [{ s: 0, d: 0 }, { s: 10, d: 0 }, { s: 0, d: 10 }];
    expect(polygonArea(tri)).toBe(50);
    expect(pointInPolygon(tri, 2, 2)).toBe(true);
    expect(pointInPolygon(tri, 8, 8)).toBe(false);
  });

  it('rejects self-crossing and degenerate outlines', () => {
    expect(isSimple(rectPolygon(0, 10, 0, 4))).toBe(true);
    expect(isSimple([{ s: 0, d: 0 }, { s: 10, d: 4 }, { s: 10, d: 0 }, { s: 0, d: 4 }])).toBe(false);
    expect(isSimple([{ s: 0, d: 0 }, { s: 10, d: 0 }])).toBe(false);
    expect(isSimple([{ s: 0, d: 0 }, { s: 5, d: 0 }, { s: 10, d: 0 }])).toBe(false);
  });
});

describe('temporary surface', () => {
  const map = new SurfaceMap(level01.strips, [], [tempPatch(rectPolygon(500, 800, -20, 20))]);
  it('replaces grass but never pavement or shoulder', () => {
    expect(map.surfaceAt(600, 0)).toBe('temp'); // median
    expect(map.surfaceAt(600, 18)).toBe('temp'); // unbuilt ground
    expect(map.surfaceAt(600, 9)).toBe('pavement');
    expect(map.surfaceAt(600, 6.5)).toBe('shoulder');
    expect(map.surfaceAt(900, 0)).toBe('grass');
  });
});

describe('paving cost', () => {
  const plan = () => newPlan(level01);

  it('charges bare ground only, and the same ground once across phases', () => {
    const p = plan();
    p.phases[0].control.paving.push({ points: rectPolygon(500, 800, -6, 6) });
    expect(pavingArea(level01, p)).toBe(3600);
    expect(pavingCost(level01, p)).toBe(3600 * level01.costs.tempPavingPerSqm);

    // The same crossover again in a second phase, plus an overlapping one: still the union.
    p.phases.push({ ...p.phases[0], id: 'phase-2', control: { lanes: [], cones: [], paving: [{ points: rectPolygon(500, 800, -6, 6) }, { points: rectPolygon(700, 900, -6, 6) }] } });
    expect(pavingArea(level01, p)).toBe(4800);
  });

  it('paving over existing pavement is free', () => {
    const p = plan();
    p.phases[0].control.paving.push({ points: rectPolygon(500, 800, 7.2, 14.4) });
    expect(pavingArea(level01, p)).toBe(0);
  });

  it('paving over ground the project has already built is free in later phases', () => {
    const p = plan();
    assignZone(p, workZoneId('eb-widen', 0), 0);
    p.phases.push({ id: 'phase-2', name: 'Phase 2', workZoneIds: [], control: { lanes: [], cones: [], paving: [{ points: rectPolygon(1000, 1100, 17.4, 21) }] } });
    expect(pavingArea(level01, p)).toBe(0); // built by phase 1
    p.phases[0].control.paving.push({ points: rectPolygon(1000, 1100, 17.4, 21) });
    expect(pavingArea(level01, p)).toBeGreaterThan(300); // phase 1 has not built it yet
  });

  it('pave under a lane covers the footprint where the lane leaves pavement', () => {
    const p = plan();
    // eb-out moved 4 m outward from 800 to 1200 sits on the shoulder and unbuilt ground.
    const handles = [{ s: 700, d: 12.6 }, { s: 800, d: 16.6 }, { s: 1200, d: 16.6 }, { s: 1300, d: 12.6 }];
    const def = level01.lanes.find((l) => l.id === 'eb-out')!;
    const ground = groundAt(level01, p, 0);
    const patches = pavePolygonsUnderLane(ground, def.d, def.width, handles, 2600);
    expect(patches).toHaveLength(1);
    p.phases[0].control.paving.push(...patches);
    p.phases[0].control.lanes.push({ laneId: 'eb-out', handles });
    const net = new LaneNetwork(level01, buildPhaseInput(level01, p, 0), makeConfig());
    // Everywhere the lane runs now, it sits on pavement or temp pavement.
    const lane = net.laneById('eb-out')!;
    for (let s = 750; s <= 1250; s += 10) {
      const c = lane.path.dAt(s);
      for (const off of [-1.8, 0, 1.8]) expect(net.surface.surfaceAt(s, c + off)).not.toBe('grass');
    }
    // A lane that never leaves pavement needs none.
    expect(pavePolygonsUnderLane(ground, def.d, def.width, [], 2600)).toHaveLength(0);
  });
});

describe('plan files', () => {
  it('writes version 6 and round-trips paving, with its lane tag, and signs with their position', () => {
    const p = newPlan(level01);
    p.phases[0].control.paving.push({ points: rectPolygon(500, 800, -6, 6) }, { points: rectPolygon(900, 1000, 14, 16), lane: 'eb-out' });
    p.phases[0].control.signs = [{ kind: 'arrow', s: 300, dir: 1, d: 12.5 }, { kind: 'warning', s: 200, dir: -1 }];
    const text = serializePlan(p);
    expect(JSON.parse(text).version).toBe(6);
    expect(parsePlan(text, level01)).toEqual(p);
  });

  it('keeps emergency pull-offs marked as pull-offs in a saved file', () => {
    const plan = newPlan(level01);
    plan.phases[0].control.paving = [{ points: rectPolygon(900, 960, 3.6, 7.2), bay: true }];
    expect(parsePlan(serializePlan(plan), level01).phases[0].control.paving).toEqual(plan.phases[0].control.paving);
  });

  it('migrates version 1 crossovers to rectangles across the median', () => {
    const p = newPlan(level01);
    const v1 = JSON.parse(JSON.stringify({ format: 'road-work-zone-plan', version: 1, plan: p }));
    delete v1.plan.phases[0].control.paving;
    v1.plan.phases[0].control.crossovers = [{ sMin: 800, sMax: 500 }];
    const loaded = parsePlan(JSON.stringify(v1), level01);
    expect(loaded.phases[0].control.paving).toEqual([{ points: rectPolygon(500, 800, level01.median.dMin, level01.median.dMax) }]);
    expect(pavingArea(level01, loaded)).toBe(3600);
  });

  it('rejects bad paving', () => {
    const p = newPlan(level01);
    const bad = (points: unknown) => {
      const o = JSON.parse(JSON.stringify(p));
      o.phases[0].control.paving = [{ points }];
      return () => parsePlan(JSON.stringify(o), level01);
    };
    expect(bad([{ s: 0, d: 0 }, { s: 1, d: 1 }])).toThrow(/3 corners/);
    expect(bad([{ s: 0, d: 0 }, { s: 10, d: 4 }, { s: 10, d: 0 }, { s: 0, d: 4 }])).toThrow(/crosses itself/);
    expect(bad([{ s: 0, d: 0 }, { s: 10, d: 500 }, { s: 10, d: 0 }])).toThrow(/too far/);
    expect(bad([{ s: 0, d: 0 }, { s: 10, d: 'x' }, { s: 10, d: 0 }])).toThrow(/numbers/);
  });
});

describe('traffic on temporary paving', () => {
  it('a lane shifted onto temp paving is held to the temp speed, but on bare grass it crawls', () => {
    const cfg = makeConfig();
    const run = (paved: boolean) => {
      const p = newPlan(level01);
      p.phases[0].control.lanes.push({ laneId: 'eb-out', handles: [{ s: 900, d: 12.6 }, { s: 1000, d: 19.2 }, { s: 1400, d: 19.2 }, { s: 1500, d: 12.6 }] });
      if (paved) p.phases[0].control.paving.push({ points: rectPolygon(850, 1550, 14.4, 21) });
      const net = new LaneNetwork(level01, buildPhaseInput(level01, p, 0), cfg);
      return runPhase(net, cfg, { seed: 1 });
    };
    const withPaving = run(true);
    const grass = run(false);
    // Paving beats the crawl: more eastbound traffic gets through, with less delay.
    expect(withPaving.dirs[0].avgDelay).toBeLessThan(grass.dirs[0].avgDelay);
  });
});

void addSplit;
