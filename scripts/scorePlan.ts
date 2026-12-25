import { readFileSync } from 'node:fs';
import { KIT, KIT_ITEMS, kitNeeded } from '../src/core/career/kit';
import { parsePlan } from '../src/core/model/planEdit';
import { makeConfig } from '../src/core/sim/config';
import { evaluatePlan } from '../src/core/scoring/score';
import { mToFt } from '../src/core/units';
import { VARIANTS, variantById, variantLevel } from '../src/levels/jobs';
import { level01 } from '../src/levels/level01';
import { referencePlans } from '../tests/fixtures/jobPlans';
import { level01Example, level01Staged, level01TwoPhase } from '../tests/fixtures/level01Plans';

/**
 * Score plans headlessly, exactly as the Play button does.
 *   npm run score                               level 1's reference plans
 *   npm run score -- my-plan.json               a level 1 plan saved from the game
 *   npm run score -- --job pipes-05             a career job's reference plans (ids are in src/levels/variants.json)
 *   npm run score -- --job pipes-05 my.json     a plan saved from that job (the file is named after the id)
 *   npm run score -- --job pipes-05 --only 2    just the second reference plan
 */

const cfg = makeConfig();
const args = process.argv.slice(2);
const flag = (name: string): string | null => (args.includes(name) ? (args[args.indexOf(name) + 1] ?? null) : null);
const jobId = flag('--job');
const only = flag('--only');
const job = variantById(jobId);
if (jobId && !job) throw new Error(`No job "${jobId}". Jobs: ${VARIANTS.map((v) => v.id).join(', ')}`);
const files = args.filter((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'));
const level = job ? variantLevel(job) : level01;
const level01Plans = [
  { name: 'example: lanes closed for tie-ins', plan: level01Example },
  { name: 'staged: tie-ins in segments', plan: level01Staged },
  { name: 'two-phase: lanes shifted for tie-ins', plan: level01TwoPhase },
];
const references = job ? referencePlans(level, job.spec).map((r) => ({ name: `${r.role}: ${r.name}`, plan: () => r.plan })) : level01Plans;
const plans = files.length
  ? files.map((file) => ({ name: file, plan: parsePlan(readFileSync(file, 'utf8'), level) }))
  : references.filter((_, i) => only === null || only.split(',').includes(String(i + 1))).map((p) => ({ name: p.name, plan: p.plan() }));
console.log(`${job ? `Job ${job.id} (${level.name})` : level.name}: pays $${level.scoring.pay / 1000}k`);

const money = (n: number): string => `$${Math.round(n).toLocaleString()}`;
const ft = (m: number): string => `${Math.round(mToFt(m)).toLocaleString()} ft`;

for (const { name, plan } of plans) {
  const t0 = performance.now();
  const score = evaluatePlan(level, plan, cfg);
  console.log(`\n== ${name}: ${score.passed ? `${score.profit > 0 ? 'makes' : 'loses'} ${money(Math.abs(score.profit))}` : 'FAILED'}, total ${money(score.costs.total)} (${((performance.now() - t0) / 1000).toFixed(1)} s)`);
  console.log(`   baseline delay EB ${score.baseline.delay[0].toFixed(1)} s, WB ${score.baseline.delay[1].toFixed(1)} s`);
  for (const o of score.outcomes) {
    const d = o.summary.dirs;
    console.log(
      `   ${plan.phases[o.phase].name.padEnd(8)} ${String(o.days).padStart(3)} d | added delay ${o.addedDelay.map((x) => x.toFixed(1).padStart(5)).join(' / ')} s` +
        ` | queue ${d.map((x) => ft(x.maxQueue).padStart(8)).join(' / ')} | through ${d.map((x) => `${Math.round(x.throughput * 100)}%`).join(' / ')}` +
        ` | off the road ${o.refuge.map((r) => `${Math.round(r * 100)}%`).join(' / ')} | breakdowns ${money(o.incidentCost)}` +
        ` | delay cost ${money(o.delayCost)}${o.problems.length ? ` | ${o.problems.join('; ')}` : ''}`,
    );
  }
  console.log(`   setup ${money(score.costs.setup)} + wages ${money(score.costs.crews)} + paving ${money(score.costs.paving)} + devices ${money(score.costs.devices)} + signs ${money(score.costs.signs)} + lines ${money(score.costs.lines)} + delay ${money(score.costs.delay)} + safety ${money(score.costs.safety)} + breakdowns ${money(score.costs.incidents)}`);
  const kit = kitNeeded(level, plan);
  const kitWords = KIT_ITEMS.filter((id) => kit[id] > 0).map((id) => (KIT[id].kind === 'machine' ? KIT[id].label.toLowerCase() : `${kit[id]} ${KIT[id].many}`));
  console.log(`   equipment (career): ${kitWords.length ? kitWords.join(', ') : 'none'}`);
  for (const p of score.problems) console.log(`   ! ${p}`);
}
