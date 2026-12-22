import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { fileURLToPath } from 'node:url';
import { kitNeeded, type Kit } from '../src/core/career/kit';
import type { Dir } from '../src/core/model/level';
import { ruleProblems } from '../src/core/model/rules';
import { evaluatePlan, runBaseline } from '../src/core/scoring/score';
import { makeConfig } from '../src/core/sim/config';
import { Rng } from '../src/core/sim/rng';
import { JOB_KINDS, jobLevel, type JobKind, type JobSpec } from '../src/levels/careerLevels';
import { referencePlans, type PlanRole } from '../tests/fixtures/jobPlans';

/**
 * Makes the versions of each kind of job that the career's contracts are drawn
 * from (src/levels/variants.json): random settings, then star limits and required
 * equipment worked out by simulating the kind's reference plans on each one.
 *
 *   npm run make-jobs                    re-price every version and top up to COUNT of each kind
 *   npm run make-jobs -- --kind pipes    just one kind
 *   npm run make-jobs -- --check         re-price without writing, and say what would change
 *   npm run make-jobs -- --count 30      a different number of versions per kind
 *   npm run make-jobs -- --fresh         throw the settings away and roll new ones
 *
 * Run it after changing how traffic behaves or what things cost. A version keeps its
 * settings and id, so only its prices move. Each version is simulated in its own process.
 */

const OUT = fileURLToPath(new URL('../src/levels/variants.json', import.meta.url));
const SELF = fileURLToPath(import.meta.url);
const VITE_NODE = fileURLToPath(new URL('../node_modules/vite-node/vite-node.mjs', import.meta.url));
const COUNT = 24;
/** Give up on a kind after this many rolls. */
const MAX_ROLLS = 90;

interface Variant {
  id: string;
  spec: JobSpec;
  starCosts: [number, number, number];
  kit: Partial<Kit>;
}
type Outcome = { variant: Variant; costs: Partial<Record<PlanRole, number>> } | { id: string; rejected: string; costs: Partial<Record<PlanRole, number>> };

const variantId = (kind: JobKind, n: number): string => `${kind}-${String(n).padStart(2, '0')}`;

// ---------- random settings ----------

/** Settings for the n-th roll of a kind. The same n always gives the same settings. */
function rollSpec(kind: JobKind, n: number): JobSpec {
  const rng = new Rng((JOB_KINDS.indexOf(kind) + 1) * 100_003 + n * 7919);
  // The first few numbers of nearby seeds look alike: skip them.
  for (let i = 0; i < 5; i++) rng.next();
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rng.next() * xs.length)];
  const step = (lo: number, hi: number, by: number): number => lo + Math.floor(rng.next() * (Math.floor((hi - lo) / by) + 1)) * by;
  /** A stretch of this length, somewhere in the middle part of the road, with room for queues at both ends. */
  const stretch = (length: number, lo = 550, hi = 2050): { sMin: number; sMax: number } => {
    const sMin = step(lo, hi - length, 10);
    return { sMin, sMax: sMin + length };
  };
  /** Rush-hour traffic: the two directions differ a little. */
  const demand = (lo: number, hi: number): [number, number] => {
    const a = step(lo, hi, 50);
    const b = a - step(0, 100, 50);
    return rng.next() < 0.5 ? [a, b] : [b, a];
  };
  const both: Dir[] = [1, -1];
  const sides = (oneSided: number): Dir[] => (rng.next() < oneSided ? [pick(both)] : both);
  switch (kind) {
    case 'pipes': {
      const two = rng.next() < 0.45;
      const first = step(two ? 750 : 850, two ? 1100 : 1750, 10);
      return { kind, mph: pick([55, 60, 65, 65]), demand: demand(900, 1350), dirs: sides(0.35), at: two ? [first, first + step(400, 700, 10)] : [first], setup: step(8_000, 14_000, 1_000) };
    }
    case 'resurface': {
      // One side alone needs a longer stretch and more traffic before closing it by day is a clear mistake.
      const dirs = sides(0.4);
      const one = dirs.length === 1;
      return { kind, mph: pick([55, 60, 65, 65, 70]), demand: demand(one ? 2050 : 1900, 2350), dirs, ...stretch(step(one ? 1000 : 700, 1500, 50)), lane: pick(['in', 'out'] as const) };
    }
    case 'widen': {
      const on = stretch(step(800, 1500, 50));
      return { kind, mph: pick([60, 65, 65, 70]), demand: demand(1650, 1950), dirs: both, ...on, pipeAt: rng.next() < 0.6 ? step(on.sMin + 200, on.sMax - 200, 10) : null };
    }
    case 'squeeze':
      return { kind, mph: pick([55, 60, 65]), demand: demand(1750, 2000), dirs: both, ...stretch(step(400, 1000, 50), 600, 2000), night: step(60, 72, 1) / 100 };
    case 'guardrail':
      return { kind, mph: pick([65, 70, 70, 75]), demand: demand(1500, 1900), dirs: sides(0.4), ...stretch(step(150, 350, 10), 700, 1900), perDay: step(10, 15, 1) };
  }
}

// ---------- star limits ----------

/**
 * Star limits from what the reference plans cost, or why this version won't do. One rule for every kind:
 * 3 stars a little above the best plan, 2 a little above the next cheapest, 1 a little above the one after,
 * and the bad plan always too dear for any.
 */
function starLimits(c: Partial<Record<PlanRole, number>>): [number, number, number] | string {
  const best = c.best ?? Infinity;
  // Which of the other plans is cheaper depends on the traffic: go by cost, not by name.
  const [next, last] = [c.second, c.third].filter((n): n is number => n !== undefined).sort((a, b) => a - b);
  const bad = c.bad ?? Infinity;
  const three = Math.min(best * 1.08, next * 0.97);
  // Where even the next plan costs nearly as much as the bad one, 2 stars sits halfway to it.
  const two = Math.min(next * 1.06, bad === Infinity ? Infinity : best + (bad - best) * 0.55);
  const one = Math.min(Math.max((last ?? 0) * 1.05, two * (last === undefined ? 1.35 : 1.15)), bad * 0.93);
  if (two < three * 1.07 || one < two * 1.08) return 'the star limits are too close together';
  const round = (n: number): number => Math.round(n / 500) * 500;
  return [round(one), round(two), round(three)];
}

/** Why a plan costing this much rules the version out, whatever the others cost. */
function tooCheap(role: PlanRole, cost: number, best: number): string | null {
  if (role === 'bad') return cost < best * 1.6 ? 'the bad plan is not bad enough' : null;
  return role !== 'best' && cost < best * 1.07 ? 'the best plan is not clearly the cheapest' : null;
}

/** Simulate one version's reference plans, stopping at the first that rules it out. */
function price(id: string, spec: JobSpec): Outcome {
  const cfg = makeConfig();
  const level = jobLevel(id, spec, [0, 0, 0]);
  const plans = referencePlans(level, spec);
  const costs: Partial<Record<PlanRole, number>> = {};
  const no = (rejected: string): Outcome => ({ id, rejected, costs });
  const broken = plans.flatMap((p) => ruleProblems(level, p.plan));
  if (broken.length) return no(`breaks a rule: ${broken[0]}`);
  const kit = Object.fromEntries(Object.entries(kitNeeded(level, plans[0].plan)).filter(([, n]) => n > 0)) as Partial<Kit>;
  if (spec.kind === 'pipes' && (Object.keys(kit).some((k) => k !== 'cone') || (kit.cone ?? 0) > 150)) return no('needs more than the starting kit');
  const base = runBaseline(level, cfg);
  // The best plan first, then the bad one, which rules out the most versions.
  const order: PlanRole[] = ['best', 'bad', 'second', 'third'];
  for (const { role, plan } of [...plans].sort((a, b) => order.indexOf(a.role) - order.indexOf(b.role))) {
    const s = evaluatePlan(level, plan, cfg, base);
    // A bad plan may fail outright: it earns no stars either way.
    if (!s.passed && role === 'bad') continue;
    if (!s.passed) return no(`the ${role} plan fails: ${s.problems[0]}`);
    costs[role] = Math.round(s.costs.total);
    const why = tooCheap(role, s.costs.total, costs.best ?? Infinity);
    if (why) return no(why);
  }
  const limits = starLimits(costs);
  return typeof limits === 'string' ? no(limits) : { variant: { id, spec, starCosts: limits, kit }, costs };
}

// ---------- running it ----------

const args = process.argv.slice(2);
const flag = (name: string): string | null => (args.includes(name) ? (args[args.indexOf(name) + 1] ?? null) : null);
const MARK = '@@job ';

/** Price one version in a process of its own. */
function priceApart(id: string, spec: JobSpec): Promise<Outcome> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [VITE_NODE, SELF, '--one', id, '--spec', Buffer.from(JSON.stringify(spec)).toString('base64')], { stdio: ['ignore', 'pipe', 'inherit'] });
    let out = '';
    child.stdout.on('data', (d) => (out += String(d)));
    child.on('error', reject);
    child.on('close', () => {
      const line = out.split('\n').find((l) => l.startsWith(MARK));
      if (line) resolve(JSON.parse(line.slice(MARK.length)) as Outcome);
      else reject(new Error(`Pricing ${id} gave no answer:\n${out}`));
    });
  });
}

/** Run at most half the computer's threads, and never more than 10, so it stays usable. */
const slots = Math.max(1, Math.min(10, Math.floor(cpus().length / 2)));
let running = 0;
const waiting: (() => void)[] = [];
async function slot<T>(work: () => Promise<T>): Promise<T> {
  if (running >= slots) await new Promise<void>((r) => waiting.push(r));
  running++;
  try {
    return await work();
  } finally {
    running--;
    waiting.shift()?.();
  }
}

const money = (c: Outcome['costs']): string => Object.entries(c).map(([role, n]) => `${role} $${Math.round(n / 1000)}k`).join(', ');

async function make(): Promise<void> {
  const only = flag('--kind') as JobKind | null;
  if (only && !JOB_KINDS.includes(only)) throw new Error(`No kind "${only}". Kinds: ${JOB_KINDS.join(', ')}`);
  const check = args.includes('--check');
  const want = Number(flag('--count') ?? COUNT);
  const kinds = only ? [only] : JOB_KINDS;
  let old: Variant[] = [];
  try {
    old = JSON.parse(readFileSync(OUT, 'utf8')) as Variant[];
  } catch {
    // First run: nothing to keep.
  }
  let changed = 0;

  const makeKind = async (kind: JobKind): Promise<Variant[]> => {
    const keep = args.includes('--fresh') ? [] : old.filter((v) => v.spec.kind === kind);
    const done: Variant[] = [];
    const run = async (id: string, spec: JobSpec, before?: Variant): Promise<void> => {
      const r = await slot(() => priceApart(id, spec));
      if ('rejected' in r) {
        if (before) changed++;
        console.log(`${id}  ${before ? 'NO LONGER WORKS' : 'thrown out'}: ${r.rejected} (${money(r.costs)})`);
        return;
      }
      done.push(r.variant);
      const same = before && JSON.stringify([before.starCosts, before.kit]) === JSON.stringify([r.variant.starCosts, r.variant.kit]);
      if (before && !same) changed++;
      console.log(`${id}  ${same ? 'same' : before ? 'CHANGED' : 'new'}: stars at ${r.variant.starCosts.map((n) => `$${n / 1000}k`).join(' / ')} (${money(r.costs)})`);
    };
    await Promise.all(keep.map((v) => run(v.id, v.spec, v)));
    if (check) return done;
    // Top up with new rolls: as many at a time as are still missing.
    const used = new Set(keep.map((v) => v.id));
    let n = 0;
    while (done.length < want && n < MAX_ROLLS) {
      const batch: Promise<void>[] = [];
      while (batch.length < want - done.length && n < MAX_ROLLS) {
        const id = variantId(kind, ++n);
        if (!used.has(id)) batch.push(run(id, rollSpec(kind, n)));
      }
      await Promise.all(batch);
    }
    if (done.length < want) console.log(`${kind}: only ${done.length} of ${want} versions found`);
    return done;
  };

  const made = (await Promise.all(kinds.map(makeKind))).flat();
  if (check) {
    console.log(changed ? `${changed} version(s) would change. Run npm run make-jobs to update them.` : `All ${made.length} versions are up to date.`);
    if (changed) process.exitCode = 1;
    return;
  }
  // Read again before writing, in case another run (of another kind) finished meanwhile.
  let now: Variant[] = [];
  try {
    now = JSON.parse(readFileSync(OUT, 'utf8')) as Variant[];
  } catch {
    // Still nothing there.
  }
  const all = [...now.filter((v) => !kinds.includes(v.spec.kind)), ...made].sort((a, b) => JOB_KINDS.indexOf(a.spec.kind) - JOB_KINDS.indexOf(b.spec.kind) || a.id.localeCompare(b.id, 'en', { numeric: true }));
  writeFileSync(OUT, `[\n${all.map((v) => `  ${JSON.stringify(v)}`).join(',\n')}\n]\n`);
  console.log(`Wrote ${all.length} versions to src/levels/variants.json.`);
}

const one = flag('--one');
if (one) console.log(MARK + JSON.stringify(price(one, JSON.parse(Buffer.from(flag('--spec') ?? '', 'base64').toString('utf8')) as JobSpec)));
else await make();
