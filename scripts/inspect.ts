/**
 * Dumps what the lane network made of a scenario, then the state of traffic
 * after a while. For debugging traffic behaviour.
 *
 *   npm run inspect -- crossover --t 400
 */
import { makeConfig } from '../src/core/sim/config';
import { LaneNetwork } from '../src/core/sim/laneNetwork';
import { Simulation } from '../src/core/sim/sim';
import { msToMph } from '../src/core/units';
import { SCENARIOS, scenarioById } from '../src/levels/scenarios';

const argv = process.argv.slice(2).filter((a) => !a.endsWith('inspect.ts') && a !== '--');
const tIdx = argv.indexOf('--t');
const until = tIdx >= 0 ? Number(argv[tIdx + 1]) : 400;
const id = argv.find((a, i) => !a.startsWith('--') && argv[i - 1] !== '--t') ?? 'closure-cones';
const sc = scenarioById(id);
if (!sc) {
  console.error(`Unknown scenario "${id}". Scenarios: ${SCENARIOS.map((s) => s.id).join(', ')}`);
  process.exit(1);
}

const cfg = makeConfig();
const net = new LaneNetwork(sc.level, sc.input, cfg);
for (const lane of net.lanes) {
  console.log(`${lane.id}  order ${lane.order}  left ${lane.left}  right ${lane.right}`);
  console.log(`  blocks: ${lane.blocks.map((b) => `${b.kind} x ${b.x0.toFixed(0)}..${b.x1 > 1e5 ? 'end' : b.x1.toFixed(0)}`).join('; ') || 'none'}`);
  if (lane.zones.length) console.log(`  shared zones: ${JSON.stringify(lane.zones)}`);
  const caps: string[] = [];
  for (let x = 0; x <= net.length; x += 200) {
    const c = net.capAt(lane, x);
    caps.push(`${x}:${c === Infinity ? '-' : msToMph(c).toFixed(0)}`);
  }
  console.log(`  speed cap (mph) by x: ${caps.join(' ')}`);
}

const sim = new Simulation(net, cfg, { seed: 1, demand: sc.level.demand, truckShare: sc.level.truckShare });
while (sim.t < until) sim.step();
console.log(`\nAt t = ${sim.t.toFixed(0)} s:`);
for (const lane of net.lanes) {
  const arr = sim.laneVeh[lane.idx];
  const stopped = arr.filter((v) => v.v < 0.5);
  console.log(`${lane.id}: ${arr.length} vehicles, ${stopped.length} stopped`);
  for (const v of [...arr].sort((a, b) => b.x - a.x).slice(0, 4)) {
    console.log(
      `   #${v.id} x ${v.x.toFixed(1)} v ${v.v.toFixed(1)} acc ${v.acc.toFixed(2)} mandatory ${v.mandatory} ` +
        `dEnd ${v.dEnd === Infinity ? '-' : v.dEnd.toFixed(1)} yieldTo ${v.yieldTo?.id ?? '-'} claims [${v.claims}]`,
    );
  }
}
console.log(`waiting off-map: ${sim.pending.map((p) => p.length).join(' / ')}`);
console.log(`zone holders: ${JSON.stringify(sim.zoneHolders)}  stats: ${JSON.stringify(sim.stats)}`);
