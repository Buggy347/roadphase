import { describe, expect, it } from 'vitest';
import { EdgeSlide } from '../src/render/edgeSlide';

const box = { width: 1000, height: 500 };

function at(...path: [number, number][]): { vx: number; vy: number } {
  const edge = new EdgeSlide();
  edge.press(...path[0]);
  for (const p of path.slice(1)) edge.move(...p, box);
  return edge.velocity(box);
}

describe('edge sliding', () => {
  it('leaves the view alone away from the edges', () => {
    expect(at([500, 250], [300, 200])).toEqual({ vx: 0, vy: 0 });
  });

  it('slides toward the edge, faster the closer the pointer gets, with a top speed beyond it', () => {
    const near = at([500, 250], [960, 250]).vx;
    const nearer = at([500, 250], [990, 250]).vx;
    expect(near).toBeGreaterThan(0);
    expect(nearer).toBeGreaterThan(near);
    expect(at([500, 250], [1000, 250]).vx).toBe(1800);
    expect(at([500, 250], [1400, 250]).vx).toBe(1800);
    expect(at([500, 250], [0, 250]).vx).toBe(-1800);
    expect(at([500, 250], [500, 0]).vy).toBe(-1800);
  });

  it('does not run off when something is picked up near the edge, until it is dragged that way or comes back', () => {
    expect(at([980, 250]).vx).toBe(0);
    expect(at([980, 250], [978, 200])).toEqual({ vx: 0, vy: 0 });
    expect(at([980, 250], [990, 250]).vx).toBeGreaterThan(0);
    expect(at([980, 250], [700, 250], [980, 250]).vx).toBeGreaterThan(0);
  });
});
