import { KIT, UPGRADES } from '../src/core/career/kit';
import { JOB_KINDS } from '../src/levels/careerLevels';
import { middleOwnsAll, paybackJobs, playCareer, quantile } from '../tests/fixtures/careerBot';

/**
 * Play hundreds of careers in seconds, without simulating traffic, to see how the money works out:
 *   npm run balance
 * Run it after changing prices, pay or upkeep. "Good" matches the known good plans; "decent" costs 5% more, and so on.
 */
const CAREERS = 200;
const JOBS = 40;
const money = (n: number): string => `$${Math.round(n).toLocaleString('en-US')}`;

for (const [name, skill] of [['good', 1], ['decent', 1.05], ['so-so', 1.1], ['sloppy', 1.25]] as const) {
  const runs = Array.from({ length: CAREERS }, (_, i) => playCareer(i + 1, JOBS, skill));
  const all = runs.map((r) => r.ownsAll ?? Infinity);
  console.log(`\n== ${name} player (plans cost ${skill}x the good one)`);
  console.log(`   owns everything after ${middleOwnsAll(runs)} jobs (most: ${quantile(all, 0.1)} to ${quantile(all, 0.9)})`);
  console.log(`   first purchase before job ${quantile(runs.map((r) => r.jobs.findIndex((j) => j.bought) + 1), 0.5)}; buys something before ${quantile(runs.map((r) => r.jobs.slice(0, 22).filter((j) => j.bought).length), 0.5)} of the first 22 jobs`);
  console.log(`   bank after job ${[5, 10, 20, 30].map((n) => `${n}: ${money(quantile(runs.map((r) => r.jobs[n - 1].bank), 0.5))}`).join(', ')}`);
  console.log(`   jobs that lost money: ${((100 * runs.flatMap((r) => r.jobs).filter((j) => j.earned < 0).length) / (CAREERS * JOBS)).toFixed(1)}%`);
  console.log(`   middle profit: ${JOB_KINDS.map((k) => { const e = runs.flatMap((r) => r.jobs.filter((j) => j.kind === k).map((j) => j.earned)); return `${k} ${e.length ? money(quantile(e, 0.5)) : 'none'}`; }).join(', ')}`);
  console.log(`   upgrades earn their price back in: ${UPGRADES.map((id) => `${KIT[id].label.toLowerCase()} ${Math.round(paybackJobs(runs, id))}`).join(', ')} jobs`);
}
