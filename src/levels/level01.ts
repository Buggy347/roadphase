import type { Strip, StripRole, Surface } from '../core/geometry/crossSection';
import type { Dir, Level, WorkItem } from '../core/model/level';
import { mphToMs } from '../core/units';

/**
 * Level 1: widen a straight four-lane divided highway to six lanes by adding
 * a lane on the outside of each direction.
 *
 * Eastbound drives toward +s on the positive-d side; westbound toward -s on the
 * negative-d side. The road is 2.6 km long; the project covers the middle 1.5 km,
 * leaving room on each end for queues to form in view.
 */

export const LENGTH = 2600;
export const LEVEL01_PROJECT = { sMin: 550, sMax: 2050 };

/** One side of the cross-section, from the centerline outward (meters). */
export const HALF: { from: number; to: number; surface: Surface; role: StripRole }[] = [
  { from: 0, to: 6.0, surface: 'grass', role: 'median' },
  { from: 6.0, to: 7.2, surface: 'shoulder', role: 'shoulder' },
  { from: 7.2, to: 14.4, surface: 'pavement', role: 'lane' },
  { from: 14.4, to: 17.4, surface: 'shoulder', role: 'shoulder' },
  { from: 17.4, to: 21.0, surface: 'grass', role: 'unbuilt' },
  { from: 21.0, to: 45.0, surface: 'grass', role: 'verge' },
];

/** Both sides of the road from one side's cross-section, mirrored. */
export const mirrorStrips = (half: typeof HALF): Strip[] => [
  ...half.map((h) => ({ dMin: h.from, dMax: h.to, surface: h.surface, role: h.role })),
  ...half.map((h) => ({ dMin: -h.to, dMax: -h.from, surface: h.surface, role: h.role })),
];

const strips: Strip[] = mirrorStrips(HALF);

/** A lateral band measured outward from the centerline on the given direction's side. */
export const band = (from: number, to: number, dir: Dir): { dMin: number; dMax: number } =>
  dir > 0 ? { dMin: from, dMax: to } : { dMin: -to, dMax: -from };

/** A stretch of road, by station (meters). */
export interface Stretch {
  sMin: number;
  sMax: number;
}

export const dirId = (dir: Dir): string => (dir > 0 ? 'eb' : 'wb');
/** Level 1's direction words. Career contracts pass their own (a north-south road has northbound traffic). */
const dirName = (dir: Dir): string => (dir > 0 ? 'eastbound' : 'westbound');

export function widening(dir: Dir, on: Stretch = LEVEL01_PROJECT, name = dirName(dir)): WorkItem {
  return {
    id: dir > 0 ? 'eb-widen' : 'wb-widen',
    label: `Build new ${name} lane`,
    dir,
    // The new lane and shoulder, plus 0.6 m of working room into the existing outside lane.
    footprint: { ...on, ...band(13.8, 21.0, dir) },
    result: [
      { ...band(14.4, 18.0, dir), surface: 'pavement' },
      { ...band(18.0, 21.0, dir), surface: 'shoulder' },
    ],
    ratePerDay: 60,
    crew: 'widen',
  };
}

export function tieIn(dir: Dir, on: Stretch = LEVEL01_PROJECT, name = dirName(dir)): WorkItem {
  return {
    id: dir > 0 ? 'eb-tiein' : 'wb-tiein',
    label: `Tie in and resurface ${name} outside lane`,
    dir,
    footprint: { ...on, ...band(10.5, 14.7, dir) },
    result: [{ ...band(10.8, 14.4, dir), surface: 'pavement' }],
    ratePerDay: 300,
    crew: 'resurface',
  };
}

/** Where the drainage pipe crosses under the road, and how long a stretch its trench closes. */
export const LEVEL01_PIPE = { sMin: 1292, sMax: 1308 };

/**
 * A drainage pipe across one direction's pavement, dug in two halves so traffic
 * can use the other half meanwhile (as is usual on highways: full closures are rare).
 * The inside half takes the median shoulder and inside lane; the outside half the
 * outside lane. Under the outside shoulder and the new lane, the crew building the
 * new lane lays the pipe as part of that work. `n` numbers the pipes of a job with several.
 */
export function pipe(dir: Dir, half: 'in' | 'out', on: Stretch = LEVEL01_PIPE, name = dirName(dir), n?: number): WorkItem {
  const inside = half === 'in';
  return {
    id: `${dirId(dir)}-pipe${n ?? ''}-${half}`,
    label: `Drainage pipe ${n === undefined ? '' : `${n} `}under ${name} ${inside ? 'inside lane and shoulder' : 'outside lane'}`,
    dir,
    footprint: { ...on, ...(inside ? band(6.0, 10.8, dir) : band(10.8, 14.4, dir)) },
    // Patched back as it was.
    result: inside ? [{ ...band(6.0, 7.2, dir), surface: 'shoulder' }, { ...band(7.2, 10.8, dir), surface: 'pavement' }] : [{ ...band(10.8, 14.4, dir), surface: 'pavement' }],
    // About three days to dig, lay the pipe, backfill and patch.
    ratePerDay: 6,
    crew: 'pipe',
  };
}

/** Repainting the lane lines for three lanes once the new lane is built and tied in. */
export function lines(dir: Dir, on: Stretch = LEVEL01_PROJECT, name = dirName(dir)): WorkItem {
  const id = dirId(dir);
  return {
    id: `${id}-lines`,
    label: `Paint final ${name} lane lines`,
    dir,
    // A moving operation that closes one lane at a time; the outside lane stands for it.
    footprint: { ...on, ...band(10.5, 14.7, dir) },
    result: [],
    ratePerDay: 1500,
    after: [`${id}-widen`, `${id}-tiein`],
    crew: 'stripe',
  };
}

export const level01: Level = {
  id: 'level01',
  name: 'Level 1: Add a lane',
  brief:
    'Widen this four-lane divided highway to six lanes: build a new outside lane in each direction, ' +
    'then tie it in to the existing pavement and paint the final lane lines. A drainage pipe also has to go ' +
    'under each side of the road, dug one lane at a time. Keep the traffic moving while you do it.',
  centerline: [
    { x: 0, y: 0 },
    { x: LENGTH, y: 0 },
  ],
  strips,
  lanes: [
    { id: 'eb-in', dir: 1, d: 9.0, width: 3.6 },
    { id: 'eb-out', dir: 1, d: 12.6, width: 3.6 },
    { id: 'wb-in', dir: -1, d: -9.0, width: 3.6 },
    { id: 'wb-out', dir: -1, d: -12.6, width: 3.6 },
  ],
  directionNames: ['Eastbound', 'Westbound'],
  speedLimit: mphToMs(65),
  demand: [1850, 1800],
  // Rush hours are the design hour. The hours add up to about ten design hours a day, as designHourShare says.
  periods: [
    { id: 'rush', label: 'Rush hour', demandFactor: 1.0 },
    { id: 'day', label: 'Daytime', demandFactor: 0.5 },
    { id: 'evening', label: 'Evening', demandFactor: 0.25 },
    { id: 'night', label: 'Overnight', demandFactor: 0.05 },
  ],
  incidents: { perHourAtDesign: 0.4, workZoneFactor: 1.5 },
  hourPeriod: [3, 3, 3, 3, 3, 3, 1, 0, 0, 1, 1, 1, 1, 1, 1, 1, 0, 0, 1, 2, 2, 2, 2, 2],
  truckShare: 0.08,
  projectLimits: LEVEL01_PROJECT,
  median: { dMin: -6.0, dMax: 6.0 },
  // 1 ft sideways per 20 ft along the road. Gentler shifts still slow fast traffic a little.
  maxShiftSlope: 1 / 20,
  workItems: [widening(1), widening(-1), tieIn(1), tieIn(-1), pipe(1, 'in'), pipe(1, 'out'), pipe(-1, 'in'), pipe(-1, 'out'), lines(1), lines(-1)],
  costs: {
    setupPerPhase: 40_000,
    nightPremium: 0.25,
    // About $25k for a 300 m x 12 m crossover through the median.
    tempPavingPerSqm: 7,
    valueOfTimePerVehHour: 20,
    // Rough: a near-miss is a small share of a crash's cost. Hard braking and forced merges are rare and matter most.
    safetyPerEvent: { hardBraking: 8, closeFollowing: 0.4, mergeConflict: 4 },
    stuckCar: 150,
    designHourShare: 0.1,
    signEach: { warning: 400, arrow: 1_500, speed: 300 },
    devicePerFt: { cone: 0, drum: 2, barrier: 20 },
    workerExposurePerVehKm: 0.2,
    lineMovePerFt: 0.25,
  },
  scoring: {
    // Calibrated on reference plans (tests/fixtures/level01Plans.ts, checked in tests/score.test.ts). Each digs
    // the inside pipe halves in a night phase and does the rest on the day shift: closing the outside lanes for
    // the tie-ins ~$249k, tie-ins staged in segments ~$242k, outside lanes shifted onto the new pavement ~$195k.
    starCosts: [275_000, 246_000, 200_000],
    // A lane closure at peak still passes ~75% (the queue is charged as delay);
    // below this, traffic is not really getting through.
    minThroughput: 0.6,
  },
};
