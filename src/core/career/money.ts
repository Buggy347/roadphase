import type { Level } from '../model/level';
import type { Rng } from '../sim/rng';
import { changeOffer, parseOffer, turnBoard, type BestPlay, type BoardState, type Catalogue, type Offer } from './contracts';
import { KIT, KIT_ITEMS, startingKit, type Kit, type KitItemId } from './kit';

/**
 * The contractor career's money: what a contract pays, handing one in, buying
 * and selling equipment, and the save that holds it all. Plain functions that
 * return a new save, so the rules are tested without a browser.
 */

/** A contract as the money rules see it: the level to plan, what it pays and what it requires. */
export interface Job {
  /** The contract's id (see Offer). */
  id: string;
  title: string;
  level: Level;
  /** Pay = the 1-star cost plus this share of it. */
  payMargin: number;
  /** What a known 3-star plan uses. You must own all of it to take the contract. */
  requiredKit: Kit;
}

/** Enough for light towers and the cones of a night job, so the first purchase is a real choice. */
export const STARTING_MONEY = 25_000;
/** Selling equipment back returns this share of its price. */
export const SELL_BACK = 0.5;
/** Added when a contract is handed in with this many stars, as a share of the pay. Three stars get both. */
export const STAR_BONUS: Record<number, number> = { 2: 0.1, 3: 0.25 };

export const CAREER_VERSION = 2;

export interface LastJob {
  title: string;
  stars: 1 | 2 | 3;
  earned: number;
}

export interface CareerSave extends BoardState {
  version: number;
  bank: number;
  /** Stars of every contract handed in, added up: your reputation. */
  stars: number;
  /** Contracts handed in. */
  done: number;
  /** The last contract handed in, for the job board. */
  last?: LastJob;
}

/** A new career. The job board is empty: fillBoard puts contracts on it. */
export function newCareer(): CareerSave {
  return { version: CAREER_VERSION, bank: STARTING_MONEY, owned: startingKit(), stars: 0, done: 0, board: [], recent: [] };
}

const copy = (save: CareerSave): CareerSave => JSON.parse(JSON.stringify(save)) as CareerSave;

export const offerOf = (save: CareerSave, jobId: string): Offer | undefined => save.board.find((o) => o.id === jobId);

/** What the job pays: the 1-star cost plus the margin, to the nearest $1,000. */
export function jobPay(job: Job): number {
  return Math.round((job.level.scoring.starCosts[0] * (1 + job.payMargin)) / 1000) * 1000;
}

/** The star bonus for reaching a star level, in dollars. */
export const starBonus = (job: Job, stars: number): number => Math.round(jobPay(job) * (STAR_BONUS[stars] ?? 0));

/** What handing a contract in pays. */
export interface Payout {
  pay: number;
  /** The plan's total cost, from the score. */
  cost: number;
  /** pay - cost */
  profit: number;
  bonuses: { stars: number; amount: number }[];
  bonus: number;
  earned: number;
}

/** What a play would pay if the contract were handed in with it. */
export function payout(job: Job, play: BestPlay): Payout {
  const pay = jobPay(job);
  const profit = Math.max(0, pay - play.cost);
  const bonuses = [2, 3].filter((s) => s <= play.stars).map((stars) => ({ stars, amount: starBonus(job, stars) }));
  const bonus = bonuses.reduce((sum, b) => sum + b.amount, 0);
  return { pay, cost: play.cost, profit, bonuses, bonus, earned: profit + bonus };
}

/** The parts of a score the career needs. */
export interface PlayScore {
  passed: boolean;
  stars: 0 | 1 | 2 | 3;
  costs: { total: number };
}

/** What a finished play means for the contract, for the results card. */
export interface PlayResult {
  /** newBest: the contract would now pay for this play. notBest: it earned a star, but an earlier play is better. */
  outcome: 'newBest' | 'notBest' | 'failed' | 'noStars';
  /** The contract's best play so far, and what handing it in pays. Absent until a play earns a star. */
  best?: BestPlay;
  payout?: Payout;
}

/** More stars, or the same stars for less. */
const beats = (a: BestPlay, b: BestPlay | undefined): boolean => !b || a.stars > b.stars || (a.stars === b.stars && a.cost < b.cost);

/** Note a finished play on its contract. Nothing is paid until the contract is handed in. */
export function recordPlay(save: CareerSave, job: Job, score: PlayScore): { save: CareerSave; result: PlayResult } {
  const before = offerOf(save, job.id)?.best;
  const earned: BestPlay | null = score.passed && score.stars > 0 ? { stars: score.stars as 1 | 2 | 3, cost: Math.round(score.costs.total) } : null;
  const isBest = earned !== null && beats(earned, before);
  const best = isBest ? (earned as BestPlay) : before;
  const outcome: PlayResult['outcome'] = !score.passed ? 'failed' : !earned ? 'noStars' : isBest ? 'newBest' : 'notBest';
  return { save: isBest ? changeOffer(save, job.id, { best }) : save, result: { outcome, ...(best ? { best, payout: payout(job, best) } : {}) } };
}

/**
 * Hand a contract in: its best play is paid into the bank, once, and the job board turns over.
 * Null if the contract is not on the board or has no play that earned a star.
 */
export function handIn(save: CareerSave, job: Job, cat: Catalogue, rng: Rng): { save: CareerSave; paid: Payout } | null {
  const best = offerOf(save, job.id)?.best;
  if (!best) return null;
  const paid = payout(job, best);
  const next = { ...copy(save), bank: save.bank + paid.earned, stars: save.stars + best.stars, done: save.done + 1, last: { title: job.title, stars: best.stars, earned: paid.earned } };
  return { save: turnBoard(next, job.id, cat, rng), paid };
}

/** What selling one item back returns. */
export const sellPrice = (item: KitItemId): number => Math.round(KIT[item].price * SELL_BACK);

/** Why n of an item can't be bought now, or null if it can. */
export function cantBuy(save: CareerSave, item: KitItemId, n = 1): string | null {
  const k = KIT[item];
  if (k.kind === 'machine' && save.owned[item] + n > 1) return `You already have a ${k.one}.`;
  if (k.price * n > save.bank) return `You need $${(k.price * n).toLocaleString()} and have $${save.bank.toLocaleString()}.`;
  return null;
}

/** Why n of an item can't be sold now, or null if it can. What a career starts with is kept, so there is always a job it can do. */
export function cantSell(save: CareerSave, item: KitItemId, n = 1): string | null {
  const k = KIT[item];
  if (save.owned[item] < n) return `You don't have ${n} to sell.`;
  if (save.owned[item] - n < k.start) return `You keep the ${k.start} ${k.many} you started with, so there is always a job you can take.`;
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
const isStars = (v: unknown): v is 1 | 2 | 3 => v === 1 || v === 2 || v === 3;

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

/** Stars and finished jobs from a version 1 save, where jobs were a fixed list, each with its best stars. */
function oldTotals(jobs: unknown): { stars: number; done: number } | null {
  if (!isObj(jobs)) return null;
  let stars = 0;
  let done = 0;
  for (const p of Object.values(jobs)) {
    if (!isObj(p) || !isCount(p.bestStars) || p.bestStars > 3) return null;
    stars += p.bestStars;
    if (p.bestStars > 0) done++;
  }
  return { stars, done };
}

/**
 * Read a saved career, checking every field. Returns null if anything is wrong. A career from before
 * contracts were random keeps its money, equipment and stars; its board is empty until fillBoard.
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
    const totals = oldTotals(raw.jobs);
    return totals && { ...base, ...totals, board: [], recent: [] };
  }
  if (raw.version !== CAREER_VERSION || !isCount(raw.stars) || !isCount(raw.done)) return null;
  if (!Array.isArray(raw.board) || !Array.isArray(raw.recent) || !raw.recent.every((r) => typeof r === 'string')) return null;
  // A damaged contract is dropped (the board fills up again), not the whole career.
  const board = raw.board.map(parseOffer).filter((o): o is Offer => o !== null);
  const l = raw.last;
  const last = isObj(l) && typeof l.title === 'string' && isStars(l.stars) && isCount(l.earned) ? { last: { title: l.title, stars: l.stars, earned: l.earned } } : {};
  return { ...base, stars: raw.stars, done: raw.done, board, recent: raw.recent as string[], ...last };
}
