import { readFileSync } from 'node:fs';
import { KIT, KIT_ITEMS, kitNeeded } from '../src/core/career/kit';
import { parsePlan } from '../src/core/model/planEdit';
import { makeConfig } from '../src/core/sim/config';
import { evaluatePlan } from '../src/core/scoring/score';
import { mToFt } from '../src/core/units';
import { level01 } from '../src/levels/level01';
import { level01Example, level01Staged, level01TwoPhase } from '../tests/fixtures/level01Plans';

/**
 * Score plans headlessly, exactly as the Play button does.
 *   npm run score                    the built-in reference plans
 *   npm run score -- my-plan.json    a plan saved from the game
 */

const level = level01;
const cfg = makeConfig();
const args = process.argv.slice(2);
const plans = args.length
  ? args.map((file) => ({ name: file, plan: parsePlan(readFileSync(file, 'utf8'), level) }))
  : [
      { name: 'example: lanes closed for tie-ins', plan: level01Example() },
      { name: 'staged: tie-ins in segments', plan: level01Staged() },
      { name: 'two-phase: lanes shifted for tie-ins', plan: level01TwoPhase() },
    ];

const money = (n: number): string => `$${Math.round(n).toLocaleString()}`;
const ft = (m: number): string => `${Math.round(mToFt(m)).toLocaleString()} ft`;

for (const { name, plan } of plans) {
  const t0 = performance.now();
  const score = evaluatePlan(level, plan, cfg);
  console.log(`\n== ${name}: ${score.passed ? `${score.stars} star(s)` : 'FAILED'}, total ${money(score.costs.total)} (${((performance.now() - t0) / 1000).toFixed(1)} s)`);
  console.log(`   baseline delay EB ${score.baseline.delay[0].toFixed(1)} s, WB ${score.baseline.delay[1].toFixed(1)} s`);
  for (const o of score.outcomes) {
    const d = o.summary.dirs;
    console.log(
      `   ${plan.phases[o.phase].name.padEnd(8)} ${String(o.days).padStart(3)} d | added delay ${o.addedDelay.map((x) => x.toFixed(1).padStart(5)).join(' / ')} s` +
        ` | queue ${d.map((x) => ft(x.maxQueue).padStart(8)).join(' / ')} | through ${d.map((x) => `${Math.round(x.throughput * 100)}%`).join(' / ')}` +
        ` | delay cost ${money(o.delayCost)}${o.problems.length ? ` | ${o.problems.join('; ')}` : ''}`,
    );
  }
  console.log(`   setup ${money(score.costs.setup)} + paving ${money(score.costs.paving)} + devices ${money(score.costs.devices)} + signs ${money(score.costs.signs)} + lines ${money(score.costs.lines)} + delay ${money(score.costs.delay)} + safety ${money(score.costs.safety)} + breakdowns ${money(score.costs.incidents)}`);
  const kit = kitNeeded(level, plan);
  const kitWords = KIT_ITEMS.filter((id) => kit[id] > 0).map((id) => (KIT[id].kind === 'machine' ? KIT[id].label.toLowerCase() : `${kit[id]} ${KIT[id].many}`));
  console.log(`   equipment (career): ${kitWords.length ? kitWords.join(', ') : 'none'}`);
  for (const p of score.problems) console.log(`   ! ${p}`);
}
