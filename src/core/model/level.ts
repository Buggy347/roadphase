import type { DeviceKind, SignKind } from './devices';
import type { Vec2 } from '../geometry/centerline';
import type { Strip, Surface } from '../geometry/crossSection';

/** Direction of travel: +1 drives toward increasing s, -1 toward decreasing s. */
export type Dir = 1 | -1;
export const DIRS: readonly Dir[] = [1, -1];
/** Arrays indexed by direction use 0 for +1 and 1 for -1. */
export const dirIndex = (dir: Dir): 0 | 1 => (dir > 0 ? 0 : 1);

/** An axis-aligned rectangle in road coordinates. */
export interface Rect {
  sMin: number;
  sMax: number;
  dMin: number;
  dMax: number;
}

/** Kinds of work that look different on screen. */
export type CrewKind = 'resurface' | 'widen' | 'rebuild' | 'pipe' | 'guardrail' | 'stripe';

/** A piece of work the project requires, e.g. "build the new eastbound lane". */
export interface WorkItem {
  id: string;
  label: string;
  dir: Dir;
  /** The area closed to traffic while this work is under way (includes working room). */
  footprint: Rect;
  /** What the ground becomes once the work is done (s range taken from the work zone). */
  result: { dMin: number; dMax: number; surface: Surface }[];
  /** Meters of road length one crew completes per day. */
  ratePerDay: number;
  /** Work (item ids) that must be finished first over the same stretch: in an earlier phase or the same one. */
  after?: string[];
  /** Which steps the crews go through on screen while they work (see render/workSteps.ts). */
  crew?: CrewKind;
}

/** A travel lane as striped before the project starts. */
export interface LaneDef {
  id: string;
  dir: Dir;
  /** Lane center offset from the road centerline. */
  d: number;
  width: number;
}

/** A stretch of the day with its own traffic level. */
export interface DayPeriod {
  id: string;
  label: string;
  /** Demand as a share of the design-hour demand. */
  demandFactor: number;
}

/** How often vehicles break down or crash on the project stretch. */
export interface LevelIncidents {
  /** Incidents per hour on the whole project stretch, both directions, at design-hour traffic. */
  perHourAtDesign: number;
  /** Incidents are this many times more likely where work is going on. */
  workZoneFactor: number;
}

export interface LevelCosts {
  /** Extra share of a phase's setup cost and wages when it works nights or round the clock. */
  nightPremium: number;
  setupPerPhase: number;
  /** Dollars a crew is paid for a working day. Each work item in a phase has its own crew. */
  crewPerDay: number;
  /** Temporary pavement, build plus removal, per square meter of bare ground covered. */
  tempPavingPerSqm: number;
  valueOfTimePerVehHour: number;
  /** What each safety event is worth, in dollars. Charged only above what today's road produces. */
  /** Dollars per foot of line, setup and removal, for each device. Charged once per distinct line in the plan. */
  /** Dollars per sign, set up and taken down. Identical signs in several phases are bought once. */
  signEach: Record<SignKind, number>;
  devicePerFt: Record<DeviceKind, number>;
  /** Dollars per vehicle-kilometer driven past unprotected workers at the posted speed (scaled by shielding and speed squared). */
  workerExposurePerVehKm: number;
  /** Dollars per car that breaks down and stops in a live lane: tow, police, and the risk of someone hitting it. Its delay is charged on top. */
  stuckCar: number;
  safetyPerEvent: { hardBraking: number; closeFollowing: number; mergeConflict: number };
  /** Share of daily traffic that travels in the design hour the simulation runs. */
  designHourShare: number;
  /** Dollars per foot of lane line moved: painting the temporary line and grinding off the old one. */
  lineMovePerFt: number;
}

export interface LevelScoring {
  /** What the job pays (dollars). The player keeps what the plan does not cost. */
  pay: number;
  /** A phase fails if less than this share of arriving traffic gets through, in either direction. */
  minThroughput: number;
}

export interface Level {
  id: string;
  name: string;
  brief: string;
  centerline: Vec2[];
  strips: Strip[];
  lanes: LaneDef[];
  /** Display names indexed by dirIndex. */
  directionNames: [string, string];
  /** m/s */
  speedLimit: number;
  /** Design-hour demand in veh/h, indexed by dirIndex. */
  demand: [number, number];
  /** Traffic through the day: the periods, and which period each hour (0-23) belongs to. */
  periods: DayPeriod[];
  incidents: LevelIncidents;
  hourPeriod: number[];
  truckShare: number;
  projectLimits: { sMin: number; sMax: number };
  /** Steepest a lane shift may be: meters sideways per meter along the road. Steeper is unbuildable. */
  maxShiftSlope: number;
  /** Lateral extent of the median, a natural place for crossovers. */
  median: { dMin: number; dMax: number };
  workItems: WorkItem[];
  costs: LevelCosts;
  scoring: LevelScoring;
}
