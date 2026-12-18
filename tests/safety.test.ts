import { describe, expect, it } from 'vitest';
import { baselineRun, phaseRun } from '../src/core/scoring/score';
import { addPhase, deviceCost, newPlan, parsePlan, serializePlan } from '../src/core/model/planEdit';
import { makeConfig } from '../src/core/sim/config';
import { LaneNetwork } from '../src/core/sim/laneNetwork';
import { buildPhaseInput } from '../src/core/model/plan';
import { mphToMs } from '../src/core/units';
import { level01 } from '../src/levels/level01';
import { level01Example } from './fixtures/level01Plans';

const cfg = makeConfig();

const withLimit = (phase: number, mph?: number) => {
  const plan = level01Example();
  if (mph !== undefined) plan.phases[phase].control.speedLimitMph = mph;
  return plan;
};

describe('work-zone speed limit', () => {
  it('caps speed only over the stretch of the active work zones', () => {
    const plan = withLimit(0, 45);
    const net = new LaneNetwork(level01, buildPhaseInput(level01, plan, 0), cfg);
    expect(net.zoneLimit).not.toBeNull();
    const lane = net.lanes.find((l) => l.id === 'eb-in')!;
    const inside = net.capAt(lane, 1000);
    const outside = net.capAt(lane, 200);
    expect(inside).toBeLessThanOrEqual(mphToMs(45) * cfg.workZoneSpeedMargin + 1e-4);
    expect(outside).toBeGreaterThan(mphToMs(60));
  });

  it('does nothing without work, or when it is not below the road limit', () => {
    const none = new LaneNetwork(level01, buildPhaseInput(level01, withLimit(0), 0), cfg);
    expect(none.zoneLimit).toBeNull();
    const fast = new LaneNetwork(level01, buildPhaseInput(level01, withLimit(0, 70), 0), cfg);
    expect(fast.zoneLimit).toBeNull();
    const plan = withLimit(0, 35);
    plan.phases[0].workZoneIds = [];
    expect(new LaneNetwork(level01, buildPhaseInput(level01, plan, 0), cfg).zoneLimit).toBeNull();
  });

  it('a lower limit means more delay but fewer close-following events', () => {
    const open = phaseRun(level01, withLimit(0), 0, cfg).finish();
    const slow = phaseRun(level01, withLimit(0, 45), 0, cfg).finish();
    const close = (r: typeof open) => r.dirs[0].events.closeFollowing + r.dirs[1].events.closeFollowing;
    expect(slow.dirs[0].avgDelay).toBeGreaterThan(open.dirs[0].avgDelay + 5);
    expect(close(slow)).toBeLessThan(close(open));
  });

  it('is saved in plan files, copied with the control, and checked when read', () => {
    const plan = newPlan(level01);
    plan.phases[0].control.speedLimitMph = 45;
    const i = addPhase(plan, 0, 0);
    expect(plan.phases[i].control.speedLimitMph).toBe(45);
    expect(parsePlan(serializePlan(plan), level01)).toEqual(plan);
    const bad = JSON.parse(serializePlan(plan));
    bad.plan.phases[0].control.speedLimitMph = 'fast';
    expect(() => parsePlan(JSON.stringify(bad), level01)).toThrow(/speed limit/);
  });
});

describe('safety events', () => {
  it('free-flowing traffic has no hard braking or forced merges; a lane closure does', () => {
    const base = baselineRun(level01, cfg).finish();
    expect(base.dirs[0].events.hardBraking + base.dirs[1].events.hardBraking).toBe(0);
    expect(base.dirs[0].events.mergeConflicts + base.dirs[1].events.mergeConflicts).toBe(0);
    const closure = phaseRun(level01, level01Example(), 1, cfg).finish();
    const hard = closure.dirs[0].events.hardBraking + closure.dirs[1].events.hardBraking;
    const merges = closure.dirs[0].events.mergeConflicts + closure.dirs[1].events.mergeConflicts;
    expect(hard + merges).toBeGreaterThan(0);
  });
});

describe('cone line devices', () => {
  const exposure = (device?: 'drum' | 'barrier') => {
    const plan = level01Example();
    for (const c of plan.phases[0].control.cones) if (device) c.device = device;
    const r = phaseRun(level01, plan, 0, cfg).finish();
    return r.dirs[0].exposure + r.dirs[1].exposure;
  };

  it('barriers shield workers far better than drums, and drums a little better than cones', () => {
    const cone = exposure();
    const drum = exposure('drum');
    const barrier = exposure('barrier');
    expect(cone).toBeGreaterThan(50);
    expect(drum).toBeLessThan(cone);
    expect(barrier).toBeLessThan(cone * 0.2);
  });

  it('are charged per foot, once for the same line in several phases', () => {
    const plan = newPlan(level01);
    plan.phases[0].control.cones.push({ a: { s: 600, d: 13.6 }, b: { s: 1600, d: 13.6 }, device: 'barrier' });
    const metersToFeet = 1000 / 0.3048;
    expect(deviceCost(level01, plan)).toBe(Math.round(metersToFeet * level01.costs.devicePerFt.barrier));
    addPhase(plan, 0, 0);
    expect(deviceCost(level01, plan)).toBe(Math.round(metersToFeet * level01.costs.devicePerFt.barrier));
    plan.phases[1].control.cones.push({ a: { s: 600, d: 13.6 }, b: { s: 1600, d: 13.6 } });
    expect(deviceCost(level01, plan)).toBe(Math.round(metersToFeet * level01.costs.devicePerFt.barrier));
  });

  it('are saved in plan files and checked when read', () => {
    const plan = newPlan(level01);
    plan.phases[0].control.cones.push({ a: { s: 600, d: 13.6 }, b: { s: 900, d: 13.6 }, device: 'drum' });
    expect(parsePlan(serializePlan(plan), level01)).toEqual(plan);
    const bad = JSON.parse(serializePlan(plan));
    bad.plan.phases[0].control.cones[0].device = 'lasers';
    expect(() => parsePlan(JSON.stringify(bad), level01)).toThrow(/device/);
  });
});
