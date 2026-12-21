import { makeKit } from '../core/career/kit';
import type { Job } from '../core/career/money';
import { jobNight, jobPipes, jobRisk, jobSqueeze } from './careerLevels';
import { level01 } from './level01';

/**
 * The jobs on the career's job board, in the order they unlock. Each job's
 * recommended kit is what a known 3-star plan uses; tests/kit.test.ts checks it
 * against that plan (the plans live with the tests, so the game does not ship
 * its answers).
 */
export const JOBS: Job[] = [
  {
    id: 'pipe-repair',
    title: 'Pipe repair',
    teaser: 'Lay drainage pipes under a quiet highway, one lane at a time. Your starting kit is enough.',
    level: jobPipes,
    unlockStars: 0,
    payMargin: 0.15,
    // Three-star reference plan: pipesTapers in tests/fixtures/jobPlans.ts.
    recommendedKit: makeKit({ cone: 34 }),
  },
  {
    id: 'night-resurface',
    title: 'Resurface at night',
    teaser: 'Resurface a busy highway. Close a lane by day and traffic backs up for miles; nights are quiet.',
    level: jobNight,
    unlockStars: 1,
    payMargin: 0.15,
    // Three-star reference plan: nightOne in tests/fixtures/jobPlans.ts.
    recommendedKit: makeKit({ cone: 368, lightTowers: 1 }),
  },
  {
    id: 'add-lane',
    title: 'Add a lane',
    teaser: 'Widen a busy four-lane highway to six lanes while keeping the traffic moving.',
    level: level01,
    unlockStars: 3,
    payMargin: 0.15,
    // Three-star reference plan: level01TwoPhase in tests/fixtures/level01Plans.ts.
    recommendedKit: makeKit({ cone: 600, lightTowers: 1, lineTruck: 1 }),
  },
  {
    id: 'tight-squeeze',
    title: 'Tight squeeze',
    teaser: 'Rebuild the inside lanes of a freeway that is busy day and night. There is no room for a closure, so make some.',
    level: jobSqueeze,
    unlockStars: 5,
    payMargin: 0.15,
    // Three-star reference plan: squeezePaved in tests/fixtures/jobPlans.ts.
    recommendedKit: makeKit({ cone: 172, paver: 1, lineTruck: 1 }),
  },
  {
    id: 'workers-at-risk',
    title: 'Workers at risk',
    teaser: 'Replace the guardrail beside 70 mph traffic. Every car that speeds past unprotected workers costs you.',
    level: jobRisk,
    unlockStars: 7,
    payMargin: 0.15,
    // Three-star reference plan: riskBarrier in tests/fixtures/jobPlans.ts.
    recommendedKit: makeKit({ barrier: 94 }),
  },
];

export const jobById = (id: string | null): Job | undefined => JOBS.find((j) => j.id === id);
