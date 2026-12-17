import { describe, expect, it } from 'vitest';
import { buildPhaseInput, emptyControl, planSegments, workZoneId, workZones, type Plan } from '../src/core/model/plan';
import { LaneNetwork } from '../src/core/sim/laneNetwork';
import { makeConfig } from '../src/core/sim/config';
import { level01 } from '../src/levels/level01';

const plan = (splits: number[], phases: string[][]): Plan => ({
  levelId: level01.id,
  splits,
  phases: phases.map((ids, i) => ({ id: `p${i}`, name: `Phase ${i + 1}`, workZoneIds: ids, control: emptyControl() })),
});

describe('plan model', () => {
  it('splits the project limits into segments, ignoring duplicate and out-of-range cuts', () => {
    const segs = planSegments(level01, plan([1500, 1000, 1000, 100, 3000, 550], []));
    expect(segs).toEqual([
      { sMin: 550, sMax: 1000 },
      { sMin: 1000, sMax: 1500 },
      { sMin: 1500, sMax: 2050 },
    ]);
  });

  it('makes one work zone per work item per segment, covering the project exactly', () => {
    const zones = workZones(level01, plan([1300], []));
    expect(zones).toHaveLength(level01.workItems.length * 2);
    for (const item of level01.workItems) {
      const mine = zones.filter((z) => z.itemId === item.id);
      expect(mine.map((z) => z.id)).toEqual([workZoneId(item.id, 0), workZoneId(item.id, 1)]);
      expect(mine.reduce((sum, z) => sum + z.length, 0)).toBeCloseTo(item.footprint.sMax - item.footprint.sMin);
      expect(mine[0].rect.dMin).toBe(item.footprint.dMin);
      expect(mine[0].rect.dMax).toBe(item.footprint.dMax);
    }
  });

  it('closes this phase\'s zones and paves what earlier phases built', () => {
    const p = plan([1300], [[workZoneId('eb-widen', 0)], [workZoneId('eb-tiein', 0)]]);
    const first = buildPhaseInput(level01, p, 0);
    expect(first.builtPatches).toEqual([]);
    expect(first.activeZones).toEqual([{ sMin: 550, sMax: 1300, dMin: 13.8, dMax: 21 }]);

    const second = buildPhaseInput(level01, p, 1);
    expect(second.activeZones).toEqual([{ sMin: 550, sMax: 1300, dMin: 10.5, dMax: 14.7 }]);
    // The widening's results, clipped to its segment.
    expect(second.builtPatches).toEqual([
      { sMin: 550, sMax: 1300, dMin: 14.4, dMax: 18, surface: 'pavement' },
      { sMin: 550, sMax: 1300, dMin: 18, dMax: 21, surface: 'shoulder' },
    ]);
  });

  it('ignores zone ids that no longer exist after the segments change', () => {
    const p = plan([], [[workZoneId('eb-widen', 3)]]);
    expect(buildPhaseInput(level01, p, 0).activeZones).toEqual([]);
  });

  it('lets traffic drive on ground built in an earlier phase', () => {
    const p = plan([], [[workZoneId('eb-widen', 0)], []]);
    const cfg = makeConfig();
    const before = new LaneNetwork(level01, buildPhaseInput(level01, p, 0), cfg);
    const after = new LaneNetwork(level01, buildPhaseInput(level01, p, 1), cfg);
    // 17.4–21 m is unbuilt ground until the widening is done.
    expect(before.surface.surfaceAt(1200, 17.8)).toBe('grass');
    expect(before.surface.surfaceAt(1200, 19.5)).toBe('grass');
    expect(after.surface.surfaceAt(1200, 17.8)).toBe('pavement');
    expect(after.surface.surfaceAt(1200, 19.5)).toBe('shoulder');
    // Outside the project nothing changes.
    expect(after.surface.surfaceAt(300, 19.5)).toBe('grass');
  });
});
