import { describe, expect, it } from 'vitest';
import { KIT, UPGRADES, makeKit } from '../src/core/career/kit';
import { UPGRADE_CUT, upgradeSavings, withUpgrades } from '../src/core/career/upgrades';
import { assignZone, crewDays, fixedCosts, newPlan, phaseDays, type FixedCosts } from '../src/core/model/planEdit';
import { workZoneId } from '../src/core/model/plan';
import { rectPolygon } from '../src/core/geometry/polygon';
import { level01 } from '../src/levels/level01';
import { level01TwoPhase } from './fixtures/level01Plans';

/** A plan with something on every line of the bill: a night phase, moved lanes, paving and barrier. */
function everything() {
  const plan = level01TwoPhase();
  plan.phases[0].control.paving.push({ points: rectPolygon(800, 900, -6, 6) });
  plan.phases[0].control.cones.push({ a: { s: 700, d: 5 }, b: { s: 900, d: 5 }, device: 'barrier' });
  return plan;
}

describe('crew wages', () => {
  it('pay every crew for every day it works', () => {
    const plan = newPlan(level01);
    assignZone(plan, workZoneId('eb-widen', 0), 0); // 1500 m at 60 m a day
    assignZone(plan, workZoneId('eb-tiein', 0), 0); // 1500 m at 300 m a day
    expect(phaseDays(level01, plan, 0)).toBe(25);
    expect(crewDays(level01, plan, 0)).toBe(30);
    const { crewPerDay, nightPremium } = level01.costs;
    expect(fixedCosts(level01, plan).crews).toBe(30 * crewPerDay);
    plan.phases[0].shift = 'night';
    expect(fixedCosts(level01, plan).crews).toBe((34 + 7) * crewPerDay * (1 + nightPremium));
    // Round the clock pays two shifts.
    plan.phases[0].shift = 'allDay';
    expect(fixedCosts(level01, plan).crews).toBe((15 + 3) * 2 * crewPerDay * (1 + nightPremium));
  });

  it('are part of the total, and nothing is counted twice', () => {
    const c = fixedCosts(level01, everything());
    expect(c.total).toBe(c.setup + c.crews + c.paving + c.devices + c.signs + c.lines);
  });
});

describe('upgrades', () => {
  const plan = everything();
  const now = fixedCosts(level01, plan);
  const LINES: Record<(typeof UPGRADES)[number], (keyof FixedCosts)[]> = { coneTruck: ['setup'], ledTowers: ['setup', 'crews'], fastLineTruck: ['lines'], widePaver: ['paving'], barrierTruck: ['devices'] };

  it.each(UPGRADES)('%s makes only its own part of the bill cheaper', (id) => {
    const then = fixedCosts(withUpgrades(level01, makeKit({ [id]: 1 })), plan);
    for (const key of ['setup', 'crews', 'paving', 'devices', 'signs', 'lines'] as const) {
      if (LINES[id].includes(key)) expect(then[key], key).toBeLessThan(now[key]);
      else expect(then[key], key).toBe(now[key]);
    }
    expect(upgradeSavings(level01, plan, makeKit())[id]).toBe(now.total - then.total);
  });

  it('say what they do in the yard with the right numbers', () => {
    for (const id of UPGRADES) expect(KIT[id].help, id).toContain(id === 'ledTowers' ? `${level01.costs.nightPremium * 100}%` : `${Math.round(UPGRADE_CUT[id] * 100)}% less`);
  });

  it('leave the traffic, the work and the pay alone', () => {
    const all = withUpgrades(level01, makeKit(Object.fromEntries(UPGRADES.map((id) => [id, 1]))));
    expect({ ...all, costs: level01.costs }).toEqual(level01);
    expect(withUpgrades(level01, makeKit())).toBe(level01);
  });

  it('that are owned already have nothing left to save', () => {
    expect(upgradeSavings(level01, plan, makeKit({ coneTruck: 1 }))).not.toHaveProperty('coneTruck');
  });
});
