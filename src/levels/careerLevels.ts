import type { Dir, Level, WorkItem } from '../core/model/level';
import { mphToMs } from '../core/units';
import { HALF, band, level01, mirrorStrips, pipe, tieIn } from './level01';

/**
 * The career's jobs besides "Add a lane" (level 1). Each is today's straight
 * highway with its own work, traffic, prices and star targets, and teaches one
 * idea that needs one new piece of equipment (docs/career-plan.md). Star targets
 * are calibrated on the reference plans in tests/fixtures/jobPlans.ts (checked in
 * tests/jobs.test.ts); `npm run score -- --job <id>` prints their costs.
 */

const dirName = (dir: Dir): string => (dir > 0 ? 'eastbound' : 'westbound');
const dirId = (dir: Dir): string => (dir > 0 ? 'eb' : 'wb');

/**
 * Job 1: only the drainage pipes, on a quiet road. Starting kit only.
 * Reference plans: two phases behind cone tapers ~$27k (3 stars), the same with no cones ~$30k
 * (2 stars: drivers find the trench late), one half per phase ~$48k (1 star: four setups).
 */
export const jobPipes: Level = {
  ...level01,
  id: 'job-pipes',
  name: 'Pipe repair',
  brief:
    'Lay a new drainage pipe under each side of this highway. Each side is dug in two halves, one lane at a time, ' +
    'so drivers always keep a lane. Traffic is light, but every phase you set up costs money.',
  demand: [1000, 950],
  workItems: [pipe(1, 'in'), pipe(1, 'out'), pipe(-1, 'in'), pipe(-1, 'out')],
  costs: { ...level01.costs, setupPerPhase: 10_000 },
  scoring: { ...level01.scoring, starCosts: [50_000, 32_000, 28_000] },
};

/** Resurfacing one direction's outside lane over the whole project. */
function resurface(dir: Dir): WorkItem {
  return { ...tieIn(dir), id: `${dirId(dir)}-resurface`, label: `Resurface ${dirName(dir)} outside lane` };
}

/**
 * Job 2: resurfacing on a busy road, where a daytime lane closure costs a fortune. Teaches night work.
 * Reference plans: both outside lanes closed in one night phase ~$55k (3 stars), one direction a night
 * ~$105k (2 stars), closed by day ~$155k or round the clock ~$145k (no stars: miles of queues).
 */
export const jobNight: Level = {
  ...level01,
  id: 'job-night',
  name: 'Resurface at night',
  brief:
    'Resurface the outside lane in both directions on this busy highway. Closing a lane in the daytime backs ' +
    'traffic up for miles; at night the road is nearly empty.',
  demand: [2100, 2050],
  workItems: [resurface(1), resurface(-1)],
  scoring: { ...level01.scoring, starCosts: [130_000, 110_000, 62_000] },
};

/** Where the inside lanes are rebuilt in job 4. */
export const SQUEEZE = { sMin: 900, sMax: 1700 };

/** Job 4's cross-section: level 1's, but the outside shoulder is only 0.6 m wide, with grass beyond. */
const SQUEEZE_HALF: typeof HALF = [
  ...HALF.slice(0, 3),
  { from: 14.4, to: 15.0, surface: 'shoulder', role: 'shoulder' },
  { from: 15.0, to: 45.0, surface: 'grass', role: 'verge' },
];

/** Digging out and rebuilding one direction's inside lane and median shoulder, with 0.3 m of working room. */
function rebuildInside(dir: Dir): WorkItem {
  return {
    id: `${dirId(dir)}-rebuild`,
    label: `Rebuild ${dirName(dir)} inside lane`,
    dir,
    footprint: { ...SQUEEZE, ...band(6.0, 11.1, dir) },
    result: [
      { ...band(6.0, 7.2, dir), surface: 'shoulder' },
      { ...band(7.2, 10.8, dir), surface: 'pavement' },
    ],
    ratePerDay: 80,
    crew: 'dig',
  };
}

/**
 * Job 4: no room for a closure. The road is busy all day and night, so closing a lane queues traffic at
 * any hour; shifting both lanes outward onto temporary paving keeps two lanes open. Teaches paving.
 * Reference plans: lanes shifted onto temporary paving by day ~$138k (3 stars), inside lanes closed
 * at night ~$180k (2 stars), closed by day ~$310k (no stars).
 */
export const jobSqueeze: Level = {
  ...level01,
  id: 'job-squeeze',
  name: 'Tight squeeze',
  brief:
    'The inside lanes have crumbled along an 800 m stretch and must be rebuilt in both directions. This city ' +
    'freeway is busy day and night, so a lane closure backs traffic up at any hour, and the outside shoulder is ' +
    'too narrow to drive on.',
  strips: mirrorStrips(SQUEEZE_HALF),
  demand: [1900, 1850],
  periods: [
    { id: 'rush', label: 'Rush hour', demandFactor: 1.0 },
    { id: 'day', label: 'Daytime', demandFactor: 0.85 },
    { id: 'evening', label: 'Evening', demandFactor: 0.7 },
    { id: 'night', label: 'Overnight', demandFactor: 0.65 },
  ],
  workItems: [rebuildInside(1), rebuildInside(-1)],
  scoring: { ...level01.scoring, starCosts: [280_000, 195_000, 150_000] },
};

/** Where the guardrail is replaced in job 5. */
export const GUARDRAIL = { sMin: 1180, sMax: 1420 };

/** Replacing the guardrail along the outer edge of one direction's shoulder: workers 1 m from fast traffic. */
function guardrail(dir: Dir): WorkItem {
  return {
    id: `${dirId(dir)}-guardrail`,
    label: `Replace ${dirName(dir)} guardrail`,
    dir,
    footprint: { ...GUARDRAIL, ...band(15.4, 17.4, dir) },
    result: [{ ...band(15.4, 17.4, dir), surface: 'shoulder' }],
    // Posts dug out and set in concrete: about 20 working days.
    ratePerDay: 12,
    crew: 'dig',
  };
}

/**
 * Job 5: slow work right beside 70 mph traffic, on a contract that charges heavily for every car that
 * passes unprotected workers. Teaches concrete barrier.
 * Reference plans: barrier between the lane and the work, day shift ~$72k (3 stars); outside lanes
 * closed at night ~$84k, no protection at night ~$86k or drums by day ~$88k (2 stars); no protection
 * by day ~$109k (1 star); outside lanes closed by day ~$313k (no stars).
 */
export const jobRisk: Level = {
  ...level01,
  id: 'job-risk',
  name: 'Workers at risk',
  brief:
    'Replace the guardrail along a 240 m stretch of each side of this 70 mph highway, about 20 working days. ' +
    'The crews work right at the edge of the shoulder, and this contract charges heavily for every car that ' +
    'speeds past unprotected workers. Traffic is busy all day and still steady at night.',
  speedLimit: mphToMs(70),
  demand: [1800, 1750],
  periods: [
    { id: 'rush', label: 'Rush hour', demandFactor: 1.0 },
    { id: 'day', label: 'Daytime', demandFactor: 0.7 },
    { id: 'evening', label: 'Evening', demandFactor: 0.5 },
    { id: 'night', label: 'Overnight', demandFactor: 0.4 },
  ],
  workItems: [guardrail(1), guardrail(-1)],
  costs: {
    ...level01.costs,
    workerExposurePerVehKm: 5,
    devicePerFt: { ...level01.costs.devicePerFt, barrier: 10 },
  },
  scoring: { ...level01.scoring, starCosts: [135_000, 95_000, 78_000] },
};
