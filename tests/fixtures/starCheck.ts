import { describe, expect, it } from 'vitest';
import { evaluatePlan, runBaseline } from '../../src/core/scoring/score';
import { makeConfig } from '../../src/core/sim/config';
import type { JobKind } from '../../src/levels/careerLevels';
import { VARIANTS, variantLevel } from '../../src/levels/jobs';
import { referencePlans } from './jobPlans';

/**
 * Star check for one kind of career job: the reference plans of its first and last version, simulated
 * again, still earn what the star limits in variants.json were set for. Each kind has its own test file
 * (tests/stars) so they run side by side, and the slowest kinds one per version. If one fails after a
 * change to the traffic or the costs, run `npm run make-jobs`, which re-prices every version.
 */
export function starCheck(kind: JobKind, which: ('first' | 'last')[] = ['first', 'last']): void {
  const all = VARIANTS.filter((v) => v.spec.kind === kind);
  const versions = which.map((w) => (w === 'first' ? all[0] : all[all.length - 1]));
  // Long simulations starve the test runner's own messages: give it a moment between them.
  const breathe = (): Promise<void> => new Promise((r) => setTimeout(r, 0));
  describe(`${kind}: star limits`, () => {
    it.each(versions.map((v) => [v.id, v] as const))('%s: the best plan earns 3 stars, the others fewer, the bad one none', async (_id, v) => {
      const cfg = makeConfig();
      const level = variantLevel(v);
      const base = runBaseline(level, cfg);
      const stars: { role: string; stars: number; cost: number }[] = [];
      for (const r of referencePlans(level, v.spec)) {
        await breathe();
        const s = evaluatePlan(level, r.plan, cfg, base);
        stars.push({ role: r.role, stars: s.stars, cost: Math.round(s.costs.total) });
      }
      const words = JSON.stringify(stars);
      for (const s of stars) {
        if (s.role === 'best') expect(s.stars, words).toBe(3);
        else if (s.role === 'bad') expect(s.stars, words).toBe(0);
        else expect(s.stars, words).toBeLessThan(3);
      }
      // The next best plan is worth something too (on some resurfacing jobs only the right idea is).
      if (kind !== 'resurface') expect(Math.max(...stars.filter((s) => s.role !== 'best').map((s) => s.stars)), words).toBeGreaterThan(0);
    });
  });
}
