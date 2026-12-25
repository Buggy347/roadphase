import { buyMissing } from '../../src/career/buyKit';
import { canTake, changeOffer, fillBoard } from '../../src/core/career/contracts';
import { EQUIPMENT, KIT, UPGRADES, kitPrice, kitShortfall, type Kit, type UpgradeId } from '../../src/core/career/kit';
import { buy, handIn, newCareer, recordPlay, upkeep, type CareerSave } from '../../src/core/career/money';
import { withUpgrades } from '../../src/core/career/upgrades';
import type { Plan } from '../../src/core/model/plan';
import { fixedCosts } from '../../src/core/model/planEdit';
import { Rng } from '../../src/core/sim/rng';
import type { JobKind } from '../../src/levels/careerLevels';
import { CATALOGUE, contractJob, variantById, variantLevel, type ContractJob, type Variant } from '../../src/levels/jobs';
import { referencePlans } from './jobPlans';

/**
 * A simulated player, to check that a career's money works out (tests/career.test.ts and npm run balance).
 * Every job's plan costs `skill` times the known good plan, less what the upgrades owned save on it.
 */

const plans = new Map<string, Plan>();
const saved = new Map<string, number>();

/** What the upgrades owned save on the good plan of a version. */
function savedBy(v: Variant, owned: Kit): number {
  const key = `${v.id}|${UPGRADES.filter((id) => owned[id] > 0).join()}`;
  const known = saved.get(key);
  if (known !== undefined) return known;
  const level = variantLevel(v);
  if (!plans.has(v.id)) plans.set(v.id, referencePlans(level, v.spec)[0].plan);
  const plan = plans.get(v.id) as Plan;
  const s = fixedCosts(level, plan).total - fixedCosts(withUpgrades(level, owned), plan).total;
  saved.set(key, s);
  return s;
}

const variantOf = (job: ContractJob): Variant => variantById(job.offer.variant) as Variant;
const planCost = (job: ContractJob, owned: Kit, skill: number): number => variantOf(job).goodCost * skill - savedBy(variantOf(job), owned);

export interface JobDone {
  kind: JobKind;
  /** Bank after it. */
  bank: number;
  /** After upkeep. */
  earned: number;
  /** Whether anything was bought just before it. */
  bought: boolean;
  /** What each upgrade saves on this job, owned or not. */
  saves: Record<UpgradeId, number>;
}

export interface Played {
  jobs: JobDone[];
  /** The job after which every machine, some barrier and every upgrade was owned, or null. */
  ownsAll: number | null;
  save: CareerSave;
}

export function playCareer(seed: number, count: number, skill: number, from: CareerSave = newCareer()): Played {
  const rng = new Rng(seed);
  let save = fillBoard(from, CATALOGUE, rng);
  const jobs: JobDone[] = [];
  let ownsAll: number | null = null;
  for (let n = 1; n <= count; n++) {
    const spent = save.bank;
    const board = save.board
      .map((o) => contractJob(o) as ContractJob)
      .map((job) => ({ job, need: kitPrice(kitShortfall(job.requiredKit, save.owned)), profit: job.level.scoring.pay - planCost(job, save.owned, skill) }))
      .filter((x) => x.need <= save.bank)
      .sort((a, b) => b.profit - a.profit);
    // Buy equipment for a clearly better job than those it can already take, then any upgrade it can comfortably afford.
    const ready = board.find((x) => canTake(x.job.requiredKit, save.owned));
    const { job } = board.find((x) => x.need > 0 && x.profit > (ready ? ready.profit * 1.1 : 0)) ?? ready ?? board[0];
    const got = buyMissing(save, job.requiredKit);
    if (got.ok) save = got.save;
    for (const id of [...UPGRADES].sort((a, b) => KIT[a].price - KIT[b].price)) {
      if (save.owned[id] === 0 && KIT[id].price <= save.bank * 0.85) save = buy(save, id).save;
    }
    if (ownsAll === null && [...EQUIPMENT.filter((id) => KIT[id].kind === 'machine' || id === 'barrier'), ...UPGRADES].every((id) => save.owned[id] > 0)) ownsAll = n;
    const bought = save.bank < spent;
    save = recordPlay(changeOffer(save, job.id, { taken: true }), job, { passed: true, costs: { total: planCost(job, save.owned, skill) } }).save;
    const r = handIn(save, job, CATALOGUE, rng);
    if (!r) throw new Error(`seed ${seed}, job ${n}: could not hand in`);
    const without = { ...save.owned, ...Object.fromEntries(UPGRADES.map((id) => [id, 0])) } as Kit;
    const saves = Object.fromEntries(UPGRADES.map((id) => [id, savedBy(variantOf(job), { ...without, [id]: 1 })])) as Record<UpgradeId, number>;
    save = r.save;
    jobs.push({ kind: job.kind, bank: save.bank, earned: r.paid.earned, bought, saves });
  }
  return { jobs, ownsAll, save };
}

/** The value a share of the way up a sorted list (0.5: the middle one). */
export const quantile = (xs: number[], share: number): number => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * share))];

/** How many jobs it takes to own everything, for the middle one of many careers. */
export const middleOwnsAll = (runs: Played[]): number => quantile(runs.map((r) => r.ownsAll ?? Infinity), 0.5);

/** How many jobs an upgrade takes to earn its price back, after its own upkeep, once a career is under way. */
export function paybackJobs(runs: Played[], id: UpgradeId): number {
  const late = runs.flatMap((r) => r.jobs.slice(12));
  const perJob = late.reduce((sum, j) => sum + j.saves[id], 0) / late.length;
  const keep = upkeep({ ...newCareer().owned, [id]: 1 });
  return perJob > keep ? KIT[id].price / (perJob - keep) : Infinity;
}
