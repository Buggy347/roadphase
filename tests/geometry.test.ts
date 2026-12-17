import { describe, expect, it } from 'vitest';
import { Centerline } from '../src/core/geometry/centerline';
import { SurfaceMap } from '../src/core/geometry/crossSection';
import { LanePath } from '../src/core/geometry/lanePath';

describe('Centerline', () => {
  it('measures and offsets a straight road (positive d is right of travel, y down)', () => {
    const cl = new Centerline([
      { x: 0, y: 0 },
      { x: 1000, y: 0 },
    ]);
    expect(cl.length).toBe(1000);
    expect(cl.toWorld(250, 0)).toEqual({ x: 250, y: 0 });
    expect(cl.toWorld(250, 3.6)).toEqual({ x: 250, y: 3.6 });
    expect(cl.toWorld(250, -3.6)).toEqual({ x: 250, y: -3.6 });
  });

  it('handles a bent road: positions are by distance along it, not by x', () => {
    const cl = new Centerline([
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
    ]);
    expect(cl.length).toBeCloseTo(200);
    const p = cl.pointAt(150);
    expect(p.x).toBeCloseTo(100);
    expect(p.y).toBeCloseTo(50);
    // Heading +y (down the screen), the right-hand side is -x.
    const q = cl.toWorld(150, 2);
    expect(q.x).toBeCloseTo(98);
    expect(q.y).toBeCloseTo(50);
    expect(cl.headingAt(150)).toBeCloseTo(Math.PI / 2);
  });

  it('round-trips world points through project()', () => {
    const cl = new Centerline([
      { x: 0, y: 0 },
      { x: 300, y: 0 },
      { x: 500, y: 200 },
      { x: 500, y: 600 },
    ]);
    for (const [s, d] of [
      [50, 5],
      [200, -12],
      [400, 3],
      [650, -7],
      [800, 10],
    ]) {
      const back = cl.project(cl.toWorld(s, d));
      expect(back.s).toBeCloseTo(s, 6);
      expect(back.d).toBeCloseTo(d, 6);
    }
  });

  it('extends the end segments straight beyond the ends', () => {
    const cl = new Centerline([
      { x: 0, y: 0 },
      { x: 10, y: 0 },
    ]);
    expect(cl.pointAt(-5)).toEqual({ x: -5, y: 0 });
    expect(cl.pointAt(15)).toEqual({ x: 15, y: 0 });
  });
});

describe('LanePath', () => {
  it('holds handle offsets and moves smoothly between them', () => {
    const p = new LanePath(9, [
      { s: 100, d: 9 },
      { s: 200, d: 7 },
    ]);
    expect(p.dAt(0)).toBe(9);
    expect(p.dAt(100)).toBe(9);
    expect(p.dAt(150)).toBeCloseTo(8);
    expect(p.dAt(200)).toBe(7);
    expect(p.dAt(500)).toBe(7);
    expect(p.slopeAt(100)).toBeCloseTo(0);
    expect(p.slopeAt(150)).toBeLessThan(0);
    expect(p.transitions()).toEqual([{ s0: 100, s1: 200, d0: 9, d1: 7 }]);
  });

  it('stays at its base offset with no handles', () => {
    expect(new LanePath(-12.6).dAt(1234)).toBe(-12.6);
  });
});

describe('SurfaceMap', () => {
  it('lets later patches override strips', () => {
    const map = new SurfaceMap(
      [
        { dMin: 0, dMax: 6, surface: 'grass', role: 'median' },
        { dMin: 6, dMax: 14, surface: 'pavement', role: 'lane' },
      ],
      [{ sMin: 100, sMax: 200, dMin: -6, dMax: 6, surface: 'temp' }],
    );
    expect(map.surfaceAt(50, 3)).toBe('grass');
    expect(map.surfaceAt(150, 3)).toBe('temp');
    expect(map.surfaceAt(150, 10)).toBe('pavement');
    expect(map.surfaceAt(150, 30)).toBe('grass');
  });
});
