import { makeKit } from '../core/career/kit';
import type { Job } from '../core/career/money';
import { level01 } from './level01';

/**
 * The jobs on the career's job board, in the order they unlock. Each job's
 * recommended kit is what a known 3-star plan uses; tests/kit.test.ts checks it
 * against that plan (the plans live with the tests, so the game does not ship
 * its answers).
 */
export const JOBS: Job[] = [
  {
    id: 'add-lane',
    title: 'Add a lane',
    teaser: 'Widen a busy four-lane highway to six lanes while keeping the traffic moving.',
    level: level01,
    unlockStars: 0,
    payMargin: 0.15,
    // Three-star reference plan: level01TwoPhase in tests/fixtures/level01Plans.ts.
    recommendedKit: makeKit({ cone: 600, lightTowers: 1, lineTruck: 1 }),
  },
];

export const jobById = (id: string | null): Job | undefined => JOBS.find((j) => j.id === id);
