import type { Level } from '../model/level';
import type { Rng } from '../sim/rng';
import { changeOffer, parseOffer, parseSavings, turnBoard, type BestPlay, type BoardState, type Catalogue, type Offer } from './contracts';
import { KIT, KIT_ITEMS, UPGRADES, startingKit, type Kit, type KitItemId } from './kit';
import type { Savings } from './upgrades';

/**
 * The contractor career's money: what a contract pays, handing one in, upkeep, buying
 * and selling equipment, and the save that holds it all. Plain functions that
 * return a new save, so the rules are tested without a browser.
 */

/** A contract as the money rules see it: the level to plan, what it pays and what it requires. */
export interface Job {
  /** The contract's id (see Offer). */
  id: string;
  title: string;
  /** The level to plan. What the job pays is in its scoring. */
  level: Level;
  /** What a known good plan uses. You must own all of it to take the contract. */
  requiredKit: Kit;
}

/** Not quite enough for light towers, so the first purchase takes a job or two to earn. */
export const STARTING_MONEY = 15_000;
/** Selling equipment back returns this share of its price. */
export const SELL_BACK = 0.5;
/** Every contract handed in costs this share of the price of everything you own, to keep it running. */
export const UPKEEP = 0.03;

export const CAREER_VERSION = 2;

export interface LastJob {
  title: string;
  /** After upkeep. Below zero if the job lost money. */
  earned: number;
  /** What each upgrade you did not own would have saved on it. */
  savings?: Savings;
}

export interface CareerSave extends BoardState {
  version: number;
  bank: number;
  /** Contracts handed in. */
  done: number;
  /** The last contract handed in, for the job board. */
  last?: LastJob;
}

/** A new career. The job board is empty: fillBoard puts contracts on it. */
export function newCareer(): CareerSave {
  return { version: CAREER_VERSION, bank: STARTING_MONEY, owned: startingKit(), done: 0, board: [], recent: [] };
}

const copy = (save: CareerSave): CareerSave => JSON.parse(JSON.stringify(save)) as CareerSave;

export const offerOf = (save: CareerSave, jobId: string): Offer | undefined => save.board.find((o) => o.id === jobId);

export const jobPay = (job: Job): number => job.level.scoring.pay;

/** Upkeep on n of an item, for each contract handed in. What a career starts with costs nothing to keep. */
export const itemUpkeep = (item: KitItemId, n: number): number => Math.max(0, n - KIT[item].start) * KIT[item].price * UPKEEP;

/** Upkeep on everything owned, for each contract handed in. */
export const upkeep = (owned: Kit): number => Math.round(KIT_ITEMS.reduce((sum, id) => sum + itemUpkeep(id, owned[id]), 0));

/** What handing a contract in pays. */
export interface Payout {
  pay: number;
  /** The plan's total cost, from the score. */
  cost: number;
  /** Upkeep on what you own. */
  upkeep: number;
  /** pay - cost - upkeep. Below zero if the job loses money. */
  earned: number;
}

/** What a play would pay if the contract were handed in with it, by a company that owns this. */
export function payout(job: Job, play: BestPlay, owned: Kit): Payout {
  const pay = jobPay(job);
  const keep = upkeep(owned);
  return { pay, cost: play.cost, upkeep: keep, earned: pay - play.cost - keep };
}

/** What handing this contract in now would pay, or null if no play of it has worked yet. It can be a loss. */
export function handInPays(save: CareerSave, job: Job): Payout | null {
  const best = offerOf(save, job.id)?.best;
  return best ? payout(job, best, save.owned) : null;
}

/** The bank after earning (or losing) this much. It never goes below zero. */
export const bankAfter = (bank: number, earned: number): number => Math.max(0, bank + earned);

/** The parts of a score the career needs. */
export interface PlayScore {
  passed: boolean;
  costs: { total: number };
}

/** What a finished play means for the contract, for the results card. */
export interface PlayResult {
  /** newBest: the contract would now be paid for this play. notBest: it works, but an earlier play is as cheap or cheaper. */
  outcome: 'newBest' | 'notBest' | 'failed';
  /** What handing in the contract's cheapest play so far pays, which can be a loss. Absent until a play works. */
  payout?: Payout;
}

/**
 * Note a finished play on its contract. Nothing is paid until the contract is handed in.
 * `savings` is what the upgrades not owned would have saved on it.
 */
export function recordPlay(save: CareerSave, job: Job, score: PlayScore, savings?: Savings): { save: CareerSave; result: PlayResult } {
  const before = offerOf(save, job.id)?.best;
  const cost = Math.round(score.costs.total);
  const isBest = score.passed && (!before || cost < before.cost);
  const next = isBest ? changeOffer(save, job.id, { best: { cost, ...(savings ? { savings } : {}) } }) : save;
  const best = handInPays(next, job);
  return { save: next, result: { outcome: !score.passed ? 'failed' : isBest ? 'newBest' : 'notBest', ...(best ? { payout: best } : {}) } };
}

/**
 * Hand a contract in: its cheapest play is paid into the bank, once, less upkeep, and the job board turns over.
 * A loss comes out of the bank, as far as there is money in it.
 * Null if the contract is not on the board or has no play that works.
 */
export function handIn(save: CareerSave, job: Job, cat: Catalogue, rng: Rng): { save: CareerSave; paid: Payout } | null {
  const paid = handInPays(save, job);
  if (!paid) return null;
  const savings = offerOf(save, job.id)?.best?.savings;
  const last: LastJob = { title: job.title, earned: paid.earned, ...(savings ? { savings } : {}) };
  const next = { ...copy(save), bank: bankAfter(save.bank, paid.earned), done: save.done + 1, last };
  return { save: turnBoard(next, job.id, cat, rng), paid };
}

/** What selling one item back returns. */
export const sellPrice = (item: KitItemId): number => Math.round(KIT[item].price * SELL_BACK);

/** Why n of an item can't be bought now, or null if it can. */
export function cantBuy(save: CareerSave, item: KitItemId, n = 1): string | null {
  const k = KIT[item];
  if (k.kind === 'machine' && save.owned[item] + n > 1) return `You already have a ${k.one}.`;
  if (k.upgradeOf && save.owned[k.upgradeOf] === 0) return `Buy ${KIT[k.upgradeOf].kind === 'machine' ? `a ${KIT[k.upgradeOf].one}` : KIT[k.upgradeOf].many} first. This is an upgrade.`;
  if (k.price * n > save.bank) return `You need $${(k.price * n).toLocaleString()} and have $${save.bank.toLocaleString()}.`;
  return null;
}

/** Why n of an item can't be sold now, or null if it can. What a career starts with is kept, so there is always a job it can do. */
export function cantSell(save: CareerSave, item: KitItemId, n = 1): string | null {
  const k = KIT[item];
  if (save.owned[item] < n) return `You don't have ${n} to sell.`;
  if (save.owned[item] - n < k.start) return `You keep the ${k.start} ${k.many} you started with, so there is always a job you can take.`;
  const upgrade = UPGRADES.find((id) => KIT[id].upgradeOf === item && save.owned[id] > 0);
  if (upgrade && save.owned[item] === n) return `Sell the ${KIT[upgrade].one} first. It is no use without this.`;
  return null;
}

/** Buy n of an item. Refused (save unchanged) if you can't afford it or already have the machine. */
export function buy(save: CareerSave, item: KitItemId, n = 1): { ok: boolean; save: CareerSave; reason?: string } {
  const reason = n > 0 ? cantBuy(save, item, n) : 'Nothing to buy.';
  if (reason) return { ok: false, save, reason };
  const next = copy(save);
  next.bank -= KIT[item].price * n;
  next.owned[item] += n;
  return { ok: true, save: next };
}

/** Sell n of an item back for SELL_BACK of its price. Refused if you don't have that many to spare. */
export function sell(save: CareerSave, item: KitItemId, n = 1): { ok: boolean; save: CareerSave; reason?: string } {
  const reason = n > 0 ? cantSell(save, item, n) : 'Nothing to sell.';
  if (reason) return { ok: false, save, reason };
  const next = copy(save);
  next.owned[item] -= n;
  next.bank += sellPrice(item) * n;
  return { ok: true, save: next };
}

// ---------- the save ----------

export const serializeCareer = (save: CareerSave): string => JSON.stringify(save);

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;

function parseOwned(v: unknown): Kit | null {
  if (!isObj(v)) return null;
  const owned = {} as Kit;
  for (const id of KIT_ITEMS) {
    // Equipment added to the game after the save was made starts at none.
    const n = v[id] ?? 0;
    if (!isCount(n) || (KIT[id].kind === 'machine' && n > 1)) return null;
    // Older careers could sell what they started with: give it back.
    owned[id] = Math.max(n, KIT[id].start);
  }
  return owned;
}

/** How many jobs a version 1 save had finished. Its jobs were a fixed list, each with its best stars. */
function oldDone(jobs: unknown): number | null {
  if (!isObj(jobs)) return null;
  let done = 0;
  for (const p of Object.values(jobs)) {
    if (!isObj(p) || !isCount(p.bestStars)) return null;
    if (p.bestStars > 0) done++;
  }
  return done;
}

/**
 * Read a saved career, checking every field. Returns null if anything is wrong. A career from before
 * contracts were random keeps its money and equipment; its board is empty until fillBoard. Stars, which
 * older careers also counted, are ignored.
 */
export function parseCareer(text: string): CareerSave | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObj(raw)) return null;
  if (typeof raw.bank !== 'number' || !Number.isFinite(raw.bank) || raw.bank < 0) return null;
  const owned = parseOwned(raw.owned);
  if (!owned) return null;
  const base = { version: CAREER_VERSION, bank: raw.bank, owned };
  if (raw.version === 1) {
    const done = oldDone(raw.jobs);
    return done === null ? null : { ...base, done, board: [], recent: [] };
  }
  if (raw.version !== CAREER_VERSION || !isCount(raw.done)) return null;
  if (!Array.isArray(raw.board) || !Array.isArray(raw.recent) || !raw.recent.every((r) => typeof r === 'string')) return null;
  // A damaged contract is dropped (the board fills up again), not the whole career.
  const board = raw.board.map(parseOffer).filter((o): o is Offer => o !== null);
  const l = raw.last;
  const savings = isObj(l) ? parseSavings(l.savings) : undefined;
  const last = isObj(l) && typeof l.title === 'string' && Number.isInteger(l.earned) ? { last: { title: l.title, earned: l.earned as number, ...(savings ? { savings } : {}) } } : {};
  return { ...base, done: raw.done, board, recent: raw.recent as string[], ...last };
}
