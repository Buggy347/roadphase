import { describe, expect, it } from 'vitest';
import { addSplit, newPlan } from '../src/core/model/planEdit';
import { controlWords, workWords } from '../src/game/phaseWords';
import { jobLevel } from '../src/levels/careerLevels';
import { VARIANTS, variantById, variantLevel, type Variant } from '../src/levels/jobs';
import { level01 } from '../src/levels/level01';
import { level01Example } from '../src/levels/level01Example';

const at = (id: string): ReturnType<typeof variantLevel> => variantLevel(variantById(id) as Variant);
const words = (level: ReturnType<typeof at>, ids: string[]): string => {
  const plan = newPlan(level);
  plan.phases[0].workZoneIds = ids.map((i) => `${i}@0`);
  return workWords(level, plan, 0);
};

describe("a phase's card", () => {
  it('names the work and its side of the road', () => {
    expect(words(at('pipes-05'), [])).toBe('');
    expect(words(at('pipes-05'), ['eb-pipe-in', 'wb-pipe-in'])).toBe('Inside Pipe Halves, Both Sides');
    expect(words(at('pipes-05'), ['wb-pipe-out'])).toBe('Outside Pipe Half, Westbound');
    expect(words(at('pipes-04'), ['eb-pipe1-in', 'wb-pipe1-in'])).toBe('Inside Pipe Halves (Pipe 1), Both Sides');
    expect(words(at('pipes-04'), ['eb-pipe1-in', 'eb-pipe2-in'])).toBe('Inside Pipe Halves, Eastbound');
    expect(words(level01, ['eb-widen', 'wb-widen', 'eb-tiein'])).toBe('New Lanes on Both Sides, Eastbound Tie-In');
    const v = variantById('guardrail-02') as Variant;
    expect(words(jobLevel(v.id, v.spec, v.starCosts, 'x', ['Northbound', 'Southbound']), ['eb-guardrail'])).toBe('Guardrail, Northbound');
  });

  it('has a short name for every kind of work', () => {
    for (const v of VARIANTS) {
      const level = variantLevel(v);
      for (const w of level.workItems) expect(words(level, [w.id]), w.id).not.toContain(w.label.split(' ').slice(-2).join(' '));
    }
  });

  it('says which stretches it builds once the road is split', () => {
    const plan = newPlan(level01);
    const { sMin, sMax } = level01.projectLimits;
    addSplit(level01, plan, (sMin + sMax) / 2);
    plan.phases[0].workZoneIds = ['eb-widen@0', 'wb-widen@0'];
    expect(workWords(level01, plan, 0)).toBe('New Lanes, Both Sides, Stretch 1 of 2');
    plan.phases[0].workZoneIds.push('eb-widen@1');
    expect(workWords(level01, plan, 0)).toBe('New Lanes, Both Sides, Different Stretches');
  });

  it('counts the traffic control', () => {
    expect(controlWords(newPlan(level01).phases[0])).toBe('');
    const [a] = level01Example().phases;
    a.control = { lanes: [], paving: [], cones: [{ a: { s: 0, d: 0 }, b: { s: 9, d: 0 } }, { a: { s: 0, d: 0 }, b: { s: 9, d: 0 }, device: 'barrier' }], signs: [{ kind: 'arrow', s: 0, dir: 1 }] };
    expect(controlWords(a)).toBe('1 Cone Line, 1 Barrier Line, 1 Arrow Board');
  });
});
