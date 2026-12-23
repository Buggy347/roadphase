import { describe, expect, it } from 'vitest';
import { placeCallouts, type Callout } from '../src/game/planWork';
import { sideWords } from '../src/game/phaseWords';
import { level01 } from '../src/levels/level01';

const size = { w: 1000, h: 500 };
const road = { top: 130, bottom: 370 };
const tag = (phase: number, x0: number, x1: number, more: Partial<Callout> = {}): Callout => ({ text: `Phase ${phase + 1}`, phase, w: 280, x0, x1, y: 200, up: true, first: false, ...more });
const inside = (b: { x: number; y: number; w: number; h: number }): boolean => b.x >= 0 && b.y >= 0 && b.x + b.w <= size.w && b.y + b.h <= size.h;
const apart = (a: { x: number; y: number; w: number; h: number }, b: typeof a): boolean => a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;

describe('tags that name the work beside the road', () => {
  it('stay on the screen, off the road and off each other', () => {
    const list = [tag(0, 450, 550), tag(1, 450, 550), tag(2, 300, 900), tag(0, 450, 550, { up: false, y: 300 })];
    const live = { x: 500, y: 440, w: 480, h: 50 };
    const placed = placeCallouts(list, size, road, [live]);
    expect(placed).toHaveLength(4);
    placed.forEach((p, i) => {
      expect(inside(p.box)).toBe(true);
      expect(p.up ? p.box.y + p.box.h <= road.top : p.box.y >= road.bottom).toBe(true);
      expect(apart(p.box, live)).toBe(true);
      placed.slice(i + 1).forEach((q) => expect(apart(p.box, q.box)).toBe(true));
    });
  });

  it('do not cross their lines when two phases share a stretch', () => {
    const [a, b] = placeCallouts([tag(0, 450, 550), tag(1, 450, 550)], size, road, []);
    expect(a.dot.x > b.dot.x).toBe(a.box.x > b.box.x);
  });

  it('go over the work when there is no room beside it', () => {
    const [p] = placeCallouts([tag(0, 0, 1000, { w: 700 })], size, road, []);
    expect(inside(p.box)).toBe(true);
    expect(p.tail.x).toBe(p.dot.x);
  });

  it('give the selected phase the first spot when there is room for only one', () => {
    const tight = { top: 45, bottom: 455 };
    const placed = placeCallouts([tag(0, 0, 1000, { w: 900 }), tag(1, 0, 1000, { w: 900, first: true })], size, tight, []);
    expect(placed.map((p) => p.phase)).toEqual([1]);
  });

  it('say what the work is and which side it is on', () => {
    expect(sideWords(level01, ['eb-widen'], 1)).toBe('Eastbound New Lane');
    expect(sideWords(level01, ['wb-widen', 'wb-tiein'], -1)).toBe('Westbound New Lane and Tie-In');
    expect(sideWords(level01, ['wb-widen', 'wb-tiein', 'wb-lines'], -1)).toBe('Westbound New Lane and 2 More');
  });
});
