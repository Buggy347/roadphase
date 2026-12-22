import type { Dir, Level, WorkItem } from '../core/model/level';
import { mToFt, mphToMs } from '../core/units';
import { HALF, LEVEL01_PROJECT, band, dirId, level01, lines, mirrorStrips, pipe, tieIn, widening, type Stretch } from './level01';

/**
 * The career's five kinds of job. Each is today's straight highway with its own
 * work, and adjustable numbers (a JobSpec): where the work is, how long, how much
 * traffic, how fast. Each kind teaches one idea and needs its own equipment:
 *
 *   pipes      drainage pipes on a quiet road: phases and cone tapers
 *   resurface  a lane resurfaced on a busy road: work at night
 *   widen      a new lane each way (level 1): shift lanes instead of closing them
 *   squeeze    inside lanes rebuilt, busy day and night: temporary paving
 *   guardrail  slow work beside fast traffic: concrete barrier
 *
 * The versions offered in the game, with their star limits, are in variants.json,
 * written by scripts/makeJobs.ts from the reference plans in tests/fixtures/jobPlans.ts.
 */

export type JobKind = 'pipes' | 'resurface' | 'widen' | 'squeeze' | 'guardrail';
export const JOB_KINDS: JobKind[] = ['pipes', 'resurface', 'widen', 'squeeze', 'guardrail'];

/** The numbers every kind of job has. */
interface CommonSpec {
  /** Speed limit. */
  mph: number;
  /** Rush-hour traffic, vehicles per hour, by direction. */
  demand: [number, number];
  /** Which sides of the road have work. */
  dirs: Dir[];
}

export type PipesSpec = CommonSpec & { kind: 'pipes'; /** Stations of the pipes. */ at: number[]; setup: number };
export type ResurfaceSpec = CommonSpec & Stretch & { kind: 'resurface'; lane: 'in' | 'out' };
export type WidenSpec = CommonSpec & Stretch & { kind: 'widen'; /** Station of the drainage pipe, if there is one. */ pipeAt: number | null };
export type SqueezeSpec = CommonSpec & Stretch & { kind: 'squeeze'; /** Overnight traffic as a share of rush hour. */ night: number };
export type GuardrailSpec = CommonSpec & Stretch & { kind: 'guardrail'; /** Meters of guardrail a crew replaces a day. */ perDay: number };
export type JobSpec = PipesSpec | ResurfaceSpec | WidenSpec | SqueezeSpec | GuardrailSpec;

export interface KindInfo {
  title: string;
  /** One line for the job board. */
  teaser: string;
}

export const KIND_INFO: Record<JobKind, KindInfo> = {
  pipes: { title: 'Pipe repair', teaser: 'Lay drainage pipes under a quiet highway, one lane at a time.' },
  resurface: { title: 'Resurfacing', teaser: 'Resurface a busy highway. Close a lane by day and traffic backs up for miles; nights are quiet.' },
  widen: { title: 'Add a lane', teaser: 'Widen a busy four-lane highway to six lanes while keeping the traffic moving.' },
  squeeze: { title: 'Rebuild inside lanes', teaser: 'Rebuild the inside lanes of a freeway that is busy day and night. There is no room for a closure, so make some.' },
  guardrail: { title: 'Replace guardrail', teaser: 'Replace the guardrail beside fast traffic. Every car that speeds past unprotected workers costs you.' },
};

export type DirNames = [string, string];
export const EAST_WEST: DirNames = ['Eastbound', 'Westbound'];
export const NORTH_SOUTH: DirNames = ['Northbound', 'Southbound'];

/** Half the length of road a pipe trench closes. */
const TRENCH = 8;

/** Resurfacing one lane of a direction. The inside lane is the outside lane's tie-in, mirrored about the lane line. */
function resurface(dir: Dir, lane: 'in' | 'out', on: Stretch, name: string): WorkItem {
  const inside = { footprint: { ...on, ...band(6.9, 11.1, dir) }, result: [{ ...band(7.2, 10.8, dir), surface: 'pavement' as const }] };
  return { ...tieIn(dir, on), ...(lane === 'in' ? inside : {}), id: `${dirId(dir)}-resurface`, label: `Resurface ${name} ${lane === 'in' ? 'inside' : 'outside'} lane` };
}

/** The squeeze's cross-section: level 1's, but the outside shoulder is only 0.6 m wide, with grass beyond. */
const SQUEEZE_HALF: typeof HALF = [
  ...HALF.slice(0, 3),
  { from: 14.4, to: 15.0, surface: 'shoulder', role: 'shoulder' },
  { from: 15.0, to: 45.0, surface: 'grass', role: 'verge' },
];

/** Digging out and rebuilding one direction's inside lane and median shoulder, with 0.3 m of working room. */
function rebuildInside(dir: Dir, on: Stretch, name: string): WorkItem {
  return {
    id: `${dirId(dir)}-rebuild`,
    label: `Rebuild ${name} inside lane`,
    dir,
    footprint: { sMin: on.sMin, sMax: on.sMax, ...band(6.0, 11.1, dir) },
    result: [
      { ...band(6.0, 7.2, dir), surface: 'shoulder' },
      { ...band(7.2, 10.8, dir), surface: 'pavement' },
    ],
    ratePerDay: 80,
    crew: 'rebuild',
  };
}

/** Replacing the guardrail along the outer edge of one direction's shoulder: workers 1 m from fast traffic. */
function guardrail(dir: Dir, spec: GuardrailSpec, name: string): WorkItem {
  return {
    id: `${dirId(dir)}-guardrail`,
    label: `Replace ${name} guardrail`,
    dir,
    footprint: { sMin: spec.sMin, sMax: spec.sMax, ...band(15.4, 17.4, dir) },
    result: [{ ...band(15.4, 17.4, dir), surface: 'shoulder' }],
    // Posts dug out and set in concrete.
    ratePerDay: spec.perDay,
    crew: 'guardrail',
  };
}

/** A length in words a driver would use. */
export function lengthWords(m: number): string {
  const ft = mToFt(m);
  return ft >= 2640 ? `${(ft / 5280).toFixed(1)} miles`.replace('1.0 miles', '1 mile') : `${(Math.round(ft / 50) * 50).toLocaleString()} ft`;
}

/** How much road a job works on, in words, for the job board. */
export function workLength(spec: JobSpec): string {
  if (spec.kind === 'pipes') return spec.at.length === 1 ? '1 pipe crossing' : `${spec.at.length} pipe crossings`;
  return lengthWords(spec.sMax - spec.sMin);
}

/** "both sides", or "the eastbound side". */
export const sidesWords = (spec: JobSpec, names: DirNames): string => (spec.dirs.length === 2 ? 'both sides' : `the ${names[spec.dirs[0] > 0 ? 0 : 1].toLowerCase()} side`);

function brief(spec: JobSpec, names: DirNames): string {
  const sides = sidesWords(spec, names);
  const directions = spec.dirs.length === 2 ? 'in both directions' : `on ${sides}`;
  switch (spec.kind) {
    case 'pipes':
      return (
        `Lay ${spec.at.length === 1 ? 'a new drainage pipe' : `${spec.at.length} new drainage pipes`} under ${sides} of this highway. ` +
        'Each pipe is dug in two halves, one lane at a time, so drivers always keep a lane. Traffic is light, but every phase you set up costs money.'
      );
    case 'resurface':
      return (
        `Resurface ${lengthWords(spec.sMax - spec.sMin)} of the ${spec.lane === 'in' ? 'inside' : 'outside'} lane ${directions} of this busy highway. ` +
        'Closing a lane in the daytime backs traffic up for miles; at night the road is nearly empty.'
      );
    case 'widen':
      return (
        `Widen ${lengthWords(spec.sMax - spec.sMin)} of this four-lane divided highway to six lanes: build a new outside lane in each direction, ` +
        'then tie it in to the existing pavement and paint the final lane lines. ' +
        (spec.pipeAt === null ? '' : 'A drainage pipe also has to go under each side of the road, dug one lane at a time. ') +
        'Keep the traffic moving while you do it.'
      );
    case 'squeeze':
      return (
        `The inside lanes have crumbled along ${lengthWords(spec.sMax - spec.sMin)} of this road and must be rebuilt ${directions}. This city ` +
        'freeway is busy day and night, so a lane closure backs traffic up at any hour, and the outside shoulder is too narrow to drive on.'
      );
    case 'guardrail':
      return (
        `Replace ${lengthWords(spec.sMax - spec.sMin)} of guardrail on ${sides} of this ${spec.mph} mph highway, about ${Math.ceil((spec.sMax - spec.sMin) / spec.perDay)} working days. ` +
        'The crews work right at the edge of the shoulder, and this contract charges heavily for every car that speeds past unprotected workers. Traffic is busy all day and still steady at night.'
      );
  }
}

/** What each kind changes about the road, besides the speed limit and traffic. */
function kindLevel(spec: JobSpec, names: DirNames): Pick<Level, 'workItems'> & Partial<Level> {
  const name = (dir: Dir): string => names[dir > 0 ? 0 : 1].toLowerCase();
  const each = (f: (dir: Dir) => WorkItem[]): WorkItem[] => spec.dirs.flatMap(f);
  /** A job whose project is just its stretch of work: breakdowns are as likely per meter as on level 1. */
  const project = (on: Stretch): Partial<Level> => ({
    projectLimits: { sMin: on.sMin, sMax: on.sMax },
    incidents: { ...level01.incidents, perHourAtDesign: (level01.incidents.perHourAtDesign * (on.sMax - on.sMin)) / (LEVEL01_PROJECT.sMax - LEVEL01_PROJECT.sMin) },
  });
  switch (spec.kind) {
    case 'pipes': {
      const several = spec.at.length > 1;
      return {
        workItems: spec.at.flatMap((s, i) => {
          const trench = { sMin: s - TRENCH, sMax: s + TRENCH };
          const n = several ? i + 1 : undefined;
          return each((dir) => [pipe(dir, 'in', trench, name(dir), n), pipe(dir, 'out', trench, name(dir), n)]);
        }),
        costs: { ...level01.costs, setupPerPhase: spec.setup },
      };
    }
    case 'resurface': {
      const on: Stretch = { sMin: spec.sMin, sMax: spec.sMax };
      return { workItems: each((dir) => [resurface(dir, spec.lane, on, name(dir))]), ...project(on) };
    }
    case 'widen': {
      const on: Stretch = { sMin: spec.sMin, sMax: spec.sMax };
      const at = spec.pipeAt;
      const trench = at === null ? null : { sMin: at - TRENCH, sMax: at + TRENCH };
      return {
        workItems: [
          ...each((dir) => [widening(dir, on, name(dir))]),
          ...each((dir) => [tieIn(dir, on, name(dir))]),
          ...(trench ? each((dir) => [pipe(dir, 'in', trench, name(dir)), pipe(dir, 'out', trench, name(dir))]) : []),
          ...each((dir) => [lines(dir, on, name(dir))]),
        ],
        ...project(on),
      };
    }
    case 'squeeze':
      return {
        strips: mirrorStrips(SQUEEZE_HALF),
        periods: [
          { id: 'rush', label: 'Rush hour', demandFactor: 1.0 },
          { id: 'day', label: 'Daytime', demandFactor: 0.85 },
          { id: 'evening', label: 'Evening', demandFactor: Math.max(0.7, spec.night) },
          { id: 'night', label: 'Overnight', demandFactor: spec.night },
        ],
        workItems: each((dir) => [rebuildInside(dir, spec, name(dir))]),
      };
    case 'guardrail':
      return {
        periods: [
          { id: 'rush', label: 'Rush hour', demandFactor: 1.0 },
          { id: 'day', label: 'Daytime', demandFactor: 0.7 },
          { id: 'evening', label: 'Evening', demandFactor: 0.5 },
          { id: 'night', label: 'Overnight', demandFactor: 0.4 },
        ],
        workItems: each((dir) => [guardrail(dir, spec, name(dir))]),
        costs: { ...level01.costs, workerExposurePerVehKm: 5, devicePerFt: { ...level01.costs.devicePerFt, barrier: 8 } },
      };
  }
}

/**
 * The level for one version of a job. `id` is the version's id (plans are saved under it);
 * `title` and `names` dress it up for one contract and change nothing about the traffic.
 */
export function jobLevel(id: string, spec: JobSpec, starCosts: [number, number, number], title = KIND_INFO[spec.kind].title, names: DirNames = EAST_WEST): Level {
  return {
    ...level01,
    ...kindLevel(spec, names),
    id,
    name: title,
    brief: brief(spec, names),
    directionNames: names,
    speedLimit: mphToMs(spec.mph),
    demand: spec.demand,
    scoring: { ...level01.scoring, starCosts },
  };
}
