import { clamp } from '../units';
import type { SimConfig } from './config';
import type { Rng } from './rng';

/**
 * A driver's fixed personality: random rolls drawn once at arrival.
 * The actual parameters are derived from these rolls and the live config, so
 * tuning sliders affect drivers already on the road.
 */
export interface DriverRolls {
  truck: boolean;
  speedZ: number;
  headwayRoll: number;
  politenessRoll: number;
  cooperativeRoll: number;
  lateRoll: number;
  eagernessRoll: number;
}

export interface DriverParams {
  length: number;
  width: number;
  v0: number;
  T: number;
  s0: number;
  a: number;
  b: number;
  politeness: number;
  cooperative: boolean;
  /** Fraction of the warning distance at which this driver starts merging out of a closing lane. */
  eagerness: number;
}

export function rollDriver(rng: Rng, truckShare: number): DriverRolls {
  return {
    truck: rng.next() < truckShare,
    speedZ: rng.gaussian(),
    headwayRoll: rng.uniform(-1, 1),
    politenessRoll: rng.uniform(0.5, 1.5),
    cooperativeRoll: rng.next(),
    lateRoll: rng.next(),
    eagernessRoll: rng.next(),
  };
}

export function driverParams(r: DriverRolls, cfg: SimConfig, speedLimit: number): DriverParams {
  const factor = clamp(cfg.speedFactorMean + r.speedZ * cfg.speedFactorSd, 0.8, 1.3);
  const late = r.lateRoll < cfg.lateMergerShare;
  return {
    length: r.truck ? cfg.truckLength : cfg.carLength,
    width: r.truck ? 2.5 : 1.85,
    v0: speedLimit * factor * (r.truck ? cfg.truckSpeedFactor : 1),
    T: Math.max(0.6, cfg.headwayMean + r.headwayRoll * cfg.headwaySpread + (r.truck ? cfg.truckHeadwayExtra : 0)),
    s0: cfg.minGap,
    a: r.truck ? cfg.truckAccel : cfg.carAccel,
    b: r.truck ? cfg.truckDecel : cfg.carDecel,
    politeness: cfg.politeness * r.politenessRoll,
    cooperative: r.cooperativeRoll < cfg.cooperativeShare,
    eagerness: late ? 0.15 + 0.2 * r.eagernessRoll : 0.6 + 0.4 * r.eagernessRoll,
  };
}
