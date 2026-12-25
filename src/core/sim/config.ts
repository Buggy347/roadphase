import { mphToMs } from '../units';

/**
 * Every tunable number in the traffic model. SI units (m, s, m/s, m/s^2).
 * Getting the traffic to "feel right" is mostly editing this object.
 */
export interface SimConfig {
  /** Bumped whenever a live setting changes, so running vehicles pick it up. */
  revision: number;
  dt: number;
  /** Spacing of the precomputed lane samples along the road. */
  sampleSpacing: number;

  // --- vehicles and drivers (Intelligent Driver Model) ---
  carLength: number;
  truckLength: number;
  minGap: number;
  headwayMean: number;
  headwaySpread: number;
  truckHeadwayExtra: number;
  carAccel: number;
  carDecel: number;
  truckAccel: number;
  truckDecel: number;
  maxDecel: number;
  /** Desired speed as a multiple of the speed limit. */
  speedFactorMean: number;
  speedFactorSd: number;
  truckSpeedFactor: number;

  // --- lane changing (MOBIL plus forced merges) ---
  politeness: number;
  lcThreshold: number;
  keepRightBias: number;
  safeDecel: number;
  mandatorySafeDecel: number;
  minLcGap: number;
  stuckMinGap: number;
  lcCooldown: number;
  /** Seconds a lane change takes at speed (display only). In slow traffic it takes a set distance instead. */
  lcDuration: number;
  /** Share of drivers who slow down to let a merging car in at speed. In slow traffic nearly everyone takes turns. */
  cooperativeShare: number;
  /** Share of drivers who wait until late to merge out of a closing lane. */
  lateMergerShare: number;
  /** m/s: slower than this, every driver in the open lane lets one car in, then goes (taking turns). */
  takeTurnsSpeed: number;
  yieldRange: number;
  /** m before the end of its lane that a driver starts lining up with a gap, and others make room. */
  yieldRequestDistance: number;
  /** The same in crawling traffic, where everyone stays in lane until near the cones and then takes turns. */
  takeTurnsDistance: number;
  /** m/s^2: how hard drivers brake to line up or make room, far from the lane's end and close to it. */
  lineUpDecel: number;
  yieldMaxDecel: number;
  /** Time gap drivers accept while merging, as a share of their usual one... */
  mergeHeadway: number;
  /** ...and the seconds they take to drop back to the usual one afterwards. */
  mergeRelaxTime: number;

  // --- perception of lane closures ---
  /** Cone tapers come with warning: drivers know to merge from this far out. */
  conePerceive: number;
  coneSight: number;
  /** A work zone with no cone taper in front of it: drivers notice it late. */
  workPerceive: number;
  workSight: number;
  /** Two lanes converging into one (from a lane shift). */
  mergePerceive: number;
  mergeSight: number;
  minPerceive: number;
  stopBuffer: number;

  // --- what the road geometry does to speed ---
  minPassWidth: number;
  fullLaneWidth: number;
  narrowestFactor: number;
  shyDistance: number;
  zeroClearanceFactor: number;
  workZoneHeadwayFactor: number;
  /** The same going single file past a closed lane, where drivers hang back the most. */
  singleFileHeadwayFactor: number;
  workInfluence: number;
  opposingFactor: number;
  opposingShy: number;
  conflictOverlap: number;
  grassSpeed: number;
  edgeDropSpeed: number;
  tempSurfaceSpeed: number;
  shoulderFactor: number;
  lateralAccel: number;
  capReference: number;
  /** Drivers in a posted work zone run this much faster than the sign, on average. */
  workZoneSpeedMargin: number;
  anticipationDecel: number;
  conePad: number;
  minReachOverlap: number;
  maxLcSeparation: number;

  // --- safety events counted in the metrics ---
  /** m/s^2: braking harder than this is a hard-braking event. */
  hardBrakeDecel: number;
  /** Seconds: a time gap shorter than this, at speed, is close following. */
  closeFollowGap: number;
  closeFollowMinSpeed: number;
  /** m/s^2: a lane change that makes the car behind brake harder than this is a merge conflict. */
  mergeConflictDecel: number;

  // --- incidents ---
  /** m: room beside a lane that a broken-down car needs to get out of the way. */
  pullOffWidth: number;
  /** m: length of that room a limping car needs to roll into and stop. */
  pullOffLength: number;
  /** m/s: a failing car limps along at this speed, looking for somewhere to pull off... */
  limpSpeed: number;
  /** m/s^2: ...and slows down to it this gently. */
  limpEase: number;
  /** m: every failing car can still roll this far. */
  coastMin: number;
  /** m: how much farther it gets on average before it dies (exponentially distributed). */
  coastMean: number;
  /** m/s^2: how hard a failing vehicle brakes to a stop in its lane. */
  stallDecel: number;

  // --- shared (two-way, one lane) sections ---
  zoneClaimMargin: number;

  // --- measurement ---
  queueSpeed: number;
  queueJoinGap: number;
  queueMinVehicles: number;
  gridlockTime: number;
  spillSpacing: number;
}

export const DEFAULT_CONFIG: Readonly<SimConfig> = {
  revision: 0,
  dt: 0.1,
  sampleSpacing: 2,

  carLength: 4.6,
  truckLength: 16.5,
  minGap: 2.0,
  headwayMean: 1.2,
  headwaySpread: 0.3,
  truckHeadwayExtra: 0.3,
  carAccel: 1.6,
  carDecel: 2.2,
  truckAccel: 0.7,
  truckDecel: 1.6,
  maxDecel: 8,
  speedFactorMean: 1.05,
  speedFactorSd: 0.07,
  truckSpeedFactor: 0.9,

  politeness: 0.3,
  lcThreshold: 0.25,
  keepRightBias: 0.15,
  safeDecel: 3.0,
  mandatorySafeDecel: 5.0,
  minLcGap: 2.0,
  stuckMinGap: 0.5,
  lcCooldown: 4,
  lcDuration: 2.5,
  cooperativeShare: 0.6,
  lateMergerShare: 0.3,
  takeTurnsSpeed: 15,
  yieldRange: 40,
  yieldRequestDistance: 300,
  takeTurnsDistance: 120,
  lineUpDecel: 1.6,
  yieldMaxDecel: 3,
  mergeHeadway: 0.6,
  mergeRelaxTime: 10,

  conePerceive: 450,
  coneSight: 700,
  workPerceive: 90,
  workSight: 200,
  mergePerceive: 250,
  mergeSight: 400,
  minPerceive: 30,
  stopBuffer: 0.5,

  minPassWidth: 2.4,
  fullLaneWidth: 3.5,
  narrowestFactor: 0.65,
  shyDistance: 1.8,
  zeroClearanceFactor: 0.82,
  workZoneHeadwayFactor: 1.15,
  singleFileHeadwayFactor: 1.45,
  workInfluence: 3.0,
  opposingFactor: 0.85,
  opposingShy: 1.2,
  conflictOverlap: 0.9,
  grassSpeed: mphToMs(15),
  edgeDropSpeed: mphToMs(35),
  tempSurfaceSpeed: mphToMs(45),
  shoulderFactor: 0.95,
  lateralAccel: 1.5,
  capReference: 1.05,
  workZoneSpeedMargin: 1.08,
  anticipationDecel: 1.0,
  conePad: 0.3,
  minReachOverlap: 0.5,
  maxLcSeparation: 5.8,

  hardBrakeDecel: 4.5,
  closeFollowGap: 1.0,
  closeFollowMinSpeed: 10,
  mergeConflictDecel: 3.0,

  pullOffWidth: 2.4,
  pullOffLength: 30,
  limpSpeed: 12,
  limpEase: 2.0,
  // With pull-offs every half mile, about 3 in 4 cars make it: close to the share of real
  // freeway incidents that only take the shoulder.
  coastMin: 150,
  coastMean: 1000,
  stallDecel: 3.0,

  zoneClaimMargin: 30,

  queueSpeed: 5,
  queueJoinGap: 40,
  queueMinVehicles: 3,
  gridlockTime: 180,
  spillSpacing: 7.5,
};

export const makeConfig = (overrides: Partial<SimConfig> = {}): SimConfig => ({ ...DEFAULT_CONFIG, ...overrides });
