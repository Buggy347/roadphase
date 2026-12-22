import type { Dressing } from '../core/career/contracts';
import type { Rng } from '../core/sim/rng';

/** Random names for contracts: a road that fits the speed limit, and a made-up town. */

const FIRST = ['Maple', 'Cedar', 'Stone', 'Mill', 'Clear', 'Fair', 'Oak', 'Silver', 'Eagle', 'Willow', 'Pine', 'Red', 'Bear', 'Fox', 'Elk', 'Sandy', 'Rock', 'Long', 'Green', 'Copper', 'Birch', 'Hidden', 'Sun', 'Iron', 'Apple', 'Falcon'];
const LAST = ['Creek', 'Falls', 'Ridge', 'Hollow', 'Springs', 'Grove', 'Junction', 'Crossing', 'Valley', 'Landing', 'Point', 'Bend', 'Heights', 'Harbor', 'Prairie', 'Bluff', 'Meadows', 'Fork'];

const int = (rng: Rng, lo: number, hi: number): number => lo + Math.floor(rng.next() * (hi - lo + 1));

export const townName = (rng: Rng): string => `${FIRST[int(rng, 0, FIRST.length - 1)]} ${LAST[int(rng, 0, LAST.length - 1)]}`;

/** A route name for a speed limit: the faster the road, the more likely an interstate. */
export function routeName(mph: number, rng: Rng): { route: string; number: number } {
  const u = rng.next();
  const [interstate, us] = mph >= 70 ? [1, 0] : mph >= 65 ? [0.75, 0.25] : mph >= 60 ? [0.35, 0.4] : [0, 0.45];
  if (u < interstate) {
    const number = int(rng, 4, 99);
    return { route: `Interstate ${number}`, number };
  }
  if (u < interstate + us) {
    const number = int(rng, 2, 99);
    return { route: `US Highway ${number}`, number };
  }
  const number = int(rng, 2, 399);
  return { route: `State Route ${number}`, number };
}

export function dressing(mph: number, rng: Rng): Dressing {
  const { route, number } = routeName(mph, rng);
  return { route, northSouth: number % 2 === 1, place: townName(rng), mile: int(rng, 2, 240), margin: int(rng, 10, 25) / 100 };
}
