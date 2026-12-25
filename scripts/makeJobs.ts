import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { fileURLToPath } from 'node:url';
import { kitNeeded, type Kit } from '../src/core/career/kit';
import type { Dir } from '../src/core/model/level';
import { ruleProblems } from '../src/core/model/rules';
import { evaluatePlan } from '../src/core/scoring/score';
import { makeConfig } from '../src/core/sim/config';
import { Rng } from '../src/core/sim/rng';
import { JOB_KINDS, jobLevel, type JobKind, type JobSpec } from '../src/levels/careerLevels';
import { payFor } from '../src/levels/jobs';
import { referencePlans } from '../tests/fixtures/jobPlans';

/**
 * Makes the versions of each kind of job that the career's contracts are drawn
 * from (src/levels/variants.json): random settings, then what a good plan costs and the
 * equipment it uses, worked out by simulating the kind's good reference plan on each one.
 * What a job pays follows from that cost (payFor in src/levels/jobs.ts).
 *
 *   npm run make-jobs                    re-price every version and top up to COUNT of each kind, and WIDE with a wide shoulder
 *   npm run make-jobs -- --kind pipes    just one kind
 *   npm run make-jobs -- --check         re-price without writing, and say what would change
 *   npm run make-jobs -- --count 30      a different number of versions per kind (not counting wide shoulders)
 *   npm run make-jobs -- --fresh         throw the settings away and roll new ones
 *
 * Run it after changing how traffic behaves or what things cost. A version keeps its
 * settings and id, so only its prices move. Each version is simulated in its own process.
 */

const OUT = fileURLToPath(new URL('../src/levels/variants.json', import.meta.url));
const SELF = fileURLToPath(import.meta.url);
const VITE_NODE = fileURLToPath(new URL('../node_modules/vite-node/vite-node.mjs', import.meta.url));
const COUNT = 24;
/** Versions with a wide shoulder, on top of those, for the kinds of work where moving a lane onto it helps. */
const WIDE = 8;
const WIDE_KINDS: JobKind[] = ['pipes', 'resurface', 'squeeze'];
/** Give up on a kind after this many rolls. */
const MAX_ROLLS = 90;

interface Variant {
  id: string;
  spec: JobSpec;
  goodCost: number;
  kit: Partial<Kit>;
}
type Outcome = { variant: Variant } | { id: string; rejected: string };

const variantId = (kind: JobKind, n: number, wide: boolean): string => `${kind}-${wide ? 'wide-' : ''}${String(n).padStart(2, '0')}`;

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
      return { kind, mph: pick([55, 60, 65, 65]), demand: demand(900, 1350), dirs: sides(0.35), at: two ? [first, first + step(400, 700, 10)] : [first], setup: step(8_000, 14_000, 1_000) / 2 };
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

// ---------- pricing ----------

/** Simulate one version's good plan, for what it costs and uses. */
function price(id: string, spec: JobSpec): Outcome {
  const level = jobLevel(id, spec, 0);
  const [{ plan }] = referencePlans(level, spec);
  const [broken] = ruleProblems(level, plan);
  if (broken) return { id, rejected: `breaks a rule: ${broken}` };
  const kit = Object.fromEntries(Object.entries(kitNeeded(level, plan)).filter(([, n]) => n > 0)) as Partial<Kit>;
  if (spec.kind === 'pipes' && (Object.keys(kit).some((k) => k !== 'cone') || (kit.cone ?? 0) > 150)) return { id, rejected: 'needs more than the starting kit' };
  const s = evaluatePlan(level, plan, makeConfig());
  if (!s.passed) return { id, rejected: `the good plan fails: ${s.problems[0]}` };
  return { variant: { id, spec, goodCost: Math.round(s.costs.total / 500) * 500, kit } };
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
        console.log(`${id}  ${before ? 'NO LONGER WORKS' : 'thrown out'}: ${r.rejected}`);
        return;
      }
      done.push(r.variant);
      const same = before && JSON.stringify([before.goodCost, before.kit]) === JSON.stringify([r.variant.goodCost, r.variant.kit]);
      if (before && !same) changed++;
      console.log(`${id}  ${same ? 'same' : before ? 'CHANGED' : 'new'}: a good plan costs $${r.variant.goodCost / 1000}k, the job pays $${payFor(r.variant.goodCost) / 1000}k`);
    };
    await Promise.all(keep.map((v) => run(v.id, v.spec, v)));
    if (check) return done;
    // Top up with new rolls: as many at a time as are still missing.
    const used = new Set(keep.map((v) => v.id));
    for (const wide of [false, true]) {
      const target = !wide ? want : WIDE_KINDS.includes(kind) ? WIDE : 0;
      const missing = (): number => target - done.filter((v) => !!v.spec.wideShoulder === wide).length;
      let n = 0;
      while (missing() > 0 && n < MAX_ROLLS) {
        const batch: Promise<void>[] = [];
        while (batch.length < missing() && n < MAX_ROLLS) {
          const id = variantId(kind, ++n, wide);
          // Wide ones roll their own settings, so they aren't copies of the others.
          if (!used.has(id)) batch.push(run(id, wide ? { ...rollSpec(kind, 500 + n), wideShoulder: true } : rollSpec(kind, n)));
        }
        await Promise.all(batch);
      }
      if (missing() > 0) console.log(`${kind}${wide ? ' (wide shoulder)' : ''}: only ${target - missing()} of ${target} versions found`);
    }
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
