import { describe, expect, it } from 'vitest';
import { newPlan } from '../src/core/model/planEdit';
import { workZones } from '../src/core/model/plan';
import { hasControl, nextAction, planSteps, playGaps, stepOfTool, type PlayedSoFar } from '../src/game/steps';
import { VARIANTS, variantById, variantLevel, type Variant } from '../src/levels/jobs';
import { referencePlans } from './fixtures/jobPlans';

const none: PlayedSoFar = { problems: 0, last: null, best: null };
const v = variantById('pipes-05') as Variant;
const level = variantLevel(v);
const steps = (plan: Parameters<typeof planSteps>[1], played = none): string => planSteps(level, plan, played).map((s) => `${s.done ? 'x' : '-'} ${s.detail}`).join('|');

describe('the steps of a job', () => {
  it('lead from an empty plan to playing it', () => {
    const plan = newPlan(level);
    const zones = workZones(level, plan).map((z) => z.id);
    expect(steps(plan)).toBe('x |- |- |- |- ');
    expect(nextAction(level, plan, none, 'phases').label).toBe('Next: Assign Work');
    expect(nextAction(level, plan, none, 'traffic').label).toBe('Next: Assign Work');
    expect(nextAction(level, plan, none, 'assign')).toEqual({ kind: 'place', zone: zones[0], label: 'Next: Place 4 Pieces' });

    plan.phases[0].workZoneIds = zones.slice(0, 3);
    expect(steps(plan)).toBe('x |- |- |- |- ');
    expect(nextAction(level, plan, none, 'assign')).toEqual({ kind: 'place', zone: zones[3], label: 'Next: Place 1 More Piece' });
    plan.phases[0].workZoneIds = zones;
    expect(steps(plan)).toBe('x |x |- |- |- ');
    plan.phases[0].workZoneIds = zones.slice(0, 3);

    plan.phases.push({ id: 'phase-2', name: 'Phase 2', workZoneIds: [], control: { lanes: [], cones: [], paving: [] } });
    expect(steps(plan)).toBe('x |- |- |- |- ');
    plan.phases[1].workZoneIds = [zones[3]];
    plan.phases[0].control.speedLimitMph = 45;
    expect(steps(plan)).toBe('x |x |- |- |- ');
    expect(nextAction(level, plan, none, 'traffic')).toEqual({ kind: 'traffic', phase: 1, label: 'Next: Phase 2 Traffic' });

    plan.phases[1].control.signs = [{ kind: 'warning', s: 100, dir: 1 }];
    expect(steps(plan)).toBe('x |x |x |- |- ');
    expect(nextAction(level, plan, none, 'traffic').kind).toBe('play');
    const broken = { ...none, problems: 1 };
    expect(nextAction(level, plan, broken, 'traffic').label).toBe('Next: Fix 1 Problem');
    expect(steps(plan, broken)).toContain('- 1 Problem|');

    const played = { ...none, last: { profit: 28_000, passed: true, current: true }, best: 28_000 };
    expect(steps(plan, played)).toBe('x |x |x |x |x $28,000');
    expect(nextAction(level, plan, played, 'traffic').kind).toBe('results');
    const changed = { ...none, last: { profit: 28_000, passed: true, current: false }, best: 31_000 };
    expect(steps(plan, changed)).toContain('- Plan Changed|- Best $31,000');
    expect(nextAction(level, plan, changed, 'traffic').kind).toBe('play');
    // A test that makes nothing leaves the last step open.
    expect(steps(plan, { ...none, last: { profit: -500, passed: true, current: true } })).toBe('x |x |x |x |- No Profit');
    expect(steps(plan, { ...none, last: { profit: 28_000, passed: false, current: true } })).toBe('x |x |x |x |- Failed');
  });

  it('say what is unfinished before playing', () => {
    const plan = newPlan(level);
    const zones = workZones(level, plan).map((z) => z.id);
    expect(playGaps(level, plan)).toEqual(['4 of 4 pieces of work are not in a phase. Every piece must be built.']);
    plan.phases[0].workZoneIds = zones;
    expect(playGaps(level, plan)).toEqual(['Phase 1 has no traffic control. Nothing guides drivers past the work.']);
    plan.phases[0].control.speedLimitMph = 45;
    expect(playGaps(level, plan)).toEqual([]);
  });

  it('never call a known good plan unfinished', () => {
    for (const kind of ['pipes', 'resurface', 'widen', 'squeeze', 'guardrail']) {
      const variant = VARIANTS.find((x) => x.spec.kind === kind) as Variant;
      const at = variantLevel(variant);
      const [good] = referencePlans(at, variant.spec);
      expect(playGaps(at, good.plan), kind).toEqual([]);
    }
  });

  it('put every tool but Look in a step', () => {
    expect(stepOfTool('look')).toBeNull();
    expect(stepOfTool('work')).toBe('assign');
    expect(stepOfTool('pave')).toBe('traffic');
    expect(hasControl({ id: 'p', name: 'P', workZoneIds: [], control: { lanes: [], cones: [], paving: [] } })).toBe(false);
  });
});
