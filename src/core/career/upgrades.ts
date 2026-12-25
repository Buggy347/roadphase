import type { Level, LevelCosts } from '../model/level';
import type { Plan } from '../model/plan';
import { fixedCosts } from '../model/planEdit';
import { UPGRADES, type Kit, type UpgradeId } from './kit';

/**
 * What the upgrades in the yard do: each makes one line of a job's bill cheaper.
 * None of them changes the traffic, so what one saves on a plan can be worked out
 * without simulating anything.
 */

/** Each upgrade takes this share off what it makes cheaper. */
export const UPGRADE_CUT: Record<UpgradeId, number> = {
  coneTruck: 0.25,
  ledTowers: 1,
  fastLineTruck: 0.6,
  widePaver: 0.4,
  barrierTruck: 0.7,
};

const CHEAPER: Record<UpgradeId, (c: LevelCosts, left: number) => LevelCosts> = {
  coneTruck: (c, left) => ({ ...c, setupPerPhase: c.setupPerPhase * left }),
  ledTowers: (c, left) => ({ ...c, nightPremium: c.nightPremium * left }),
  fastLineTruck: (c, left) => ({ ...c, lineMovePerFt: c.lineMovePerFt * left }),
  widePaver: (c, left) => ({ ...c, tempPavingPerSqm: c.tempPavingPerSqm * left }),
  barrierTruck: (c, left) => ({ ...c, devicePerFt: { ...c.devicePerFt, barrier: c.devicePerFt.barrier * left } }),
};

const withUpgrade = (level: Level, id: UpgradeId): Level => ({ ...level, costs: CHEAPER[id](level.costs, 1 - UPGRADE_CUT[id]) });

/** The job at the prices this company pays: cheaper with every upgrade it owns. The pay stays the same. */
export const withUpgrades = (level: Level, owned: Kit): Level => UPGRADES.filter((id) => owned[id] > 0).reduce(withUpgrade, level);

/** Dollars an upgrade saves on a plan. */
export type Savings = Partial<Record<UpgradeId, number>>;

/** What each upgrade that is not owned yet would save on this plan. `level` has the prices paid now (see withUpgrades). */
export function upgradeSavings(level: Level, plan: Plan, owned: Kit): Savings {
  const now = fixedCosts(level, plan).total;
  return Object.fromEntries(UPGRADES.filter((id) => owned[id] === 0).map((id) => [id, Math.max(0, now - fixedCosts(withUpgrade(level, id), plan).total)]));
}
