/**
 * Headless traffic runs, for tuning without a browser.
 *
 *   npm run sim                         every sandbox scenario
 *   npm run sim -- closure-cones        one scenario
 *   npm run sim -- closure-cones --eb 2600 --seed 3 --duration 1800
 */
import { makeConfig } from '../src/core/sim/config';
import { LaneNetwork } from '../src/core/sim/laneNetwork';
import { runPhase } from '../src/core/sim/runPhase';
import { mToFt, msToMph } from '../src/core/units';
import { SCENARIOS, scenarioById } from '../src/levels/scenarios';

const argv = process.argv.slice(2).filter((a) => !a.endsWith('runSim.ts') && a !== '--');
const names: string[] = [];
const flags: Record<string, number> = {};
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a.startsWith('--')) flags[a.slice(2)] = Number(argv[++i]);
  else names.push(a);
}

const scenarios = names.length ? names.map((n) => scenarioById(n) ?? fail(`Unknown scenario "${n}"`)) : SCENARIOS;
const cfg = makeConfig();
const rows: string[][] = [['scenario', 'dir', 'demand', 'flow out', 'avg delay', 'max queue', 'thru', 'mean speed', 'status']];

for (const sc of scenarios) {
  const demand: [number, number] = [flags.eb ?? sc.level.demand[0], flags.wb ?? sc.level.demand[1]];
  const started = Date.now();
  const net = new LaneNetwork(sc.level, sc.input, cfg);
  const res = runPhase(net, cfg, {
    seed: flags.seed ?? 1,
    warmup: flags.warmup ?? 300,
    duration: flags.duration ?? 900,
    demand,
  });
  const ms = Date.now() - started;
  res.dirs.forEach((d, i) => {
    rows.push([
      i === 0 ? `${sc.id} (${ms} ms)` : '',
      sc.level.directionNames[i],
      `${demand[i]}`,
      `${d.flowOut.toFixed(0)} veh/h`,
      `${d.avgDelay.toFixed(1)} s`,
      `${mToFt(d.maxQueue).toFixed(0)} ft`,
      `${(d.throughput * 100).toFixed(0)}%`,
      `${msToMph(d.meanSpeed).toFixed(1)} mph`,
      d.gridlock ? 'GRIDLOCK' : 'ok',
    ]);
  });
  const s = res.stats;
  if (s.collisions || s.blockViolations || s.zoneViolations) {
    rows.push(['', `!! collisions ${s.collisions}, block violations ${s.blockViolations}, zone violations ${s.zoneViolations}`]);
  }
}

const widths = rows[0].map((_, c) => Math.max(...rows.map((r) => (r[c] ?? '').length)));
for (const r of rows) console.log(r.map((cell, c) => (cell ?? '').padEnd(widths[c])).join('  '));

function fail(msg: string): never {
  console.error(msg);
  console.error(`Scenarios: ${SCENARIOS.map((s) => s.id).join(', ')}`);
  process.exit(1);
}
