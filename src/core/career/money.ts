import type { Level } from '../model/level';
import { KIT, KIT_ITEMS, startingKit, type Kit, type KitItemId } from './kit';

/**
 * The contractor career's money: what a job pays, what a finished play earns,
 * buying and selling equipment, and the save that holds it all. Plain functions
 * that return a new save, so the rules are tested without a browser.
 */

/** A job on the job board: a level, plus what the contract pays and recommends. */
export interface Job {
  id: string;
  title: string;
  /** One line for the job board. */
  teaser: string;
  level: Level;
  /** Total stars (across all jobs) needed before the job is offered. */
  unlockStars: number;
  /** Pay = the 1-star cost plus this share of it. */
  payMargin: number;
  /** What a known 3-star plan uses (a test checks it against the reference plan). */
  recommendedKit: Kit;
}

// First guesses, to be balanced once there are more jobs (docs/career-plan.md, step 6).
/** Enough, for now, to buy everything "Add a lane" recommends: it is the only job. */
export const STARTING_MONEY = 70_000;
/** Plays after the first paid one earn this share of the profit. */
export const REPLAY_SHARE = 0.25;
/** Selling equipment back returns this share of its price. */
export const SELL_BACK = 0.5;
/** Paid once per job, as a share of the pay, the first time each star level is reached. */
export const STAR_BONUS: Record<number, number> = { 2: 0.1, 3: 0.25 };

export const CAREER_VERSION = 1;

export interface JobProgress {
  bestStars: 0 | 1 | 2 | 3;
  /** Total cost of the best paid play, or null before one. */
  bestCost: number | null;
  /** Star bonuses up to this star level have been paid. */
  bonusPaidUpTo: number;
  /** Finished plays, paid or not. */
  plays: number;
  paidPlays: number;
  /** A fingerprint of the last paid plan, so playing it again pays nothing. */
  lastPaidPlan?: string;
}

export interface CareerSave {
  version: number;
  bank: number;
  owned: Kit;
  jobs: Record<string, JobProgress>;
}

export function newCareer(): CareerSave {
  return { version: CAREER_VERSION, bank: STARTING_MONEY, owned: startingKit(), jobs: {} };
}

export const newProgress = (): JobProgress => ({ bestStars: 0, bestCost: null, bonusPaidUpTo: 0, plays: 0, paidPlays: 0 });

export const progressOf = (save: CareerSave, jobId: string): JobProgress => save.jobs[jobId] ?? newProgress();

const copy = (save: CareerSave): CareerSave => JSON.parse(JSON.stringify(save)) as CareerSave;

/** What the job pays: the 1-star cost plus the margin, to the nearest $1,000. */
export function jobPay(job: Job): number {
  return Math.round((job.level.scoring.starCosts[0] * (1 + job.payMargin)) / 1000) * 1000;
}

/** The star bonus for reaching a star level, in dollars. */
export const starBonus = (job: Job, stars: number): number => Math.round(jobPay(job) * (STAR_BONUS[stars] ?? 0));

/** Total stars across all jobs: your reputation. */
export function reputation(save: CareerSave): number {
  return Object.values(save.jobs).reduce((sum, p) => sum + p.bestStars, 0);
}

export const isUnlocked = (save: CareerSave, job: Job): boolean => reputation(save) >= job.unlockStars;

/** A short fingerprint of a plan's JSON (53-bit hash, as hex). */
export function planFingerprint(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16);
}

/** What a finished play earned, for the results card. */
export interface Settlement {
  paid: boolean;
  /** Why nothing was paid. */
  reason?: 'failed' | 'noStars' | 'samePlan';
  pay: number;
  /** The plan's total cost, from the score. */
  cost: number;
  /** pay - cost */
  profit: number;
  /** A play after the first paid one, so it earns REPLAY_SHARE of the profit. */
  replay: boolean;
  profitPaid: number;
  /** Star bonuses paid this time, by star level. */
  bonuses: { stars: number; amount: number }[];
  bonus: number;
  earned: number;
  /** Bank balance after the play. */
  bank: number;
  /** This play beat the job's best (more stars, or the same stars for less). */
  newBest: boolean;
}

/** The parts of a score the career needs. */
export interface PlayScore {
  passed: boolean;
  stars: 0 | 1 | 2 | 3;
  costs: { total: number };
}

/** Pay for a finished play: pay - plan cost (a share of it on replays), plus star bonuses not yet paid. */
export function settlePlay(save: CareerSave, job: Job, score: PlayScore, planJson: string): { save: CareerSave; result: Settlement } {
  const next = copy(save);
  const prog: JobProgress = { ...progressOf(save, job.id) };
  prog.plays++;
  const pay = jobPay(job);
  const cost = Math.round(score.costs.total);
  const fingerprint = planFingerprint(planJson);
  const base: Settlement = { paid: false, pay, cost, profit: pay - cost, replay: prog.paidPlays > 0, profitPaid: 0, bonuses: [], bonus: 0, earned: 0, bank: save.bank, newBest: false };

  const reason: Settlement['reason'] = !score.passed ? 'failed' : score.stars === 0 ? 'noStars' : prog.lastPaidPlan === fingerprint ? 'samePlan' : undefined;
  if (reason) {
    next.jobs[job.id] = prog;
    return { save: next, result: { ...base, reason } };
  }

  const profitPaid = Math.max(0, Math.round(base.replay ? base.profit * REPLAY_SHARE : base.profit));
  const bonuses: { stars: number; amount: number }[] = [];
  for (let s = prog.bonusPaidUpTo + 1; s <= score.stars; s++) {
    const amount = starBonus(job, s);
    if (amount > 0) bonuses.push({ stars: s, amount });
  }
  const bonus = bonuses.reduce((sum, b) => sum + b.amount, 0);
  const earned = profitPaid + bonus;

  const newBest = score.stars > prog.bestStars || (score.stars === prog.bestStars && (prog.bestCost === null || cost < prog.bestCost));
  if (newBest) {
    prog.bestStars = score.stars;
    prog.bestCost = cost;
  }
  prog.bonusPaidUpTo = Math.max(prog.bonusPaidUpTo, score.stars);
  prog.paidPlays++;
  prog.lastPaidPlan = fingerprint;
  next.jobs[job.id] = prog;
  next.bank = save.bank + earned;
  return { save: next, result: { ...base, paid: true, profitPaid, bonuses, bonus, earned, bank: next.bank, newBest } };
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

/** Buy n of an item. Refused (save unchanged) if you can't afford it or already have the machine. */
export function buy(save: CareerSave, item: KitItemId, n = 1): { ok: boolean; save: CareerSave; reason?: string } {
  const reason = n > 0 ? cantBuy(save, item, n) : 'Nothing to buy.';
  if (reason) return { ok: false, save, reason };
  const next = copy(save);
  next.bank -= KIT[item].price * n;
  next.owned[item] += n;
  return { ok: true, save: next };
}

/** Sell n of an item back for SELL_BACK of its price. Refused if you don't have that many. */
export function sell(save: CareerSave, item: KitItemId, n = 1): { ok: boolean; save: CareerSave; reason?: string } {
  if (n <= 0 || save.owned[item] < n) return { ok: false, save, reason: `You don't have ${n} to sell.` };
  const next = copy(save);
  next.owned[item] -= n;
  next.bank += sellPrice(item) * n;
  return { ok: true, save: next };
}

// ---------- the save ----------

export const serializeCareer = (save: CareerSave): string => JSON.stringify(save);

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;

function parseProgress(v: unknown): JobProgress | null {
  if (!isObj(v)) return null;
  const { bestStars, bestCost, bonusPaidUpTo, plays, paidPlays, lastPaidPlan } = v;
  if (bestStars !== 0 && bestStars !== 1 && bestStars !== 2 && bestStars !== 3) return null;
  if (bestCost !== null && !(typeof bestCost === 'number' && Number.isFinite(bestCost))) return null;
  if (!isCount(bonusPaidUpTo) || bonusPaidUpTo > 3 || !isCount(plays) || !isCount(paidPlays)) return null;
  if (lastPaidPlan !== undefined && typeof lastPaidPlan !== 'string') return null;
  return { bestStars, bestCost, bonusPaidUpTo, plays, paidPlays, ...(lastPaidPlan !== undefined ? { lastPaidPlan } : {}) };
}

/** Read a saved career, checking every field. Returns null if anything is wrong. */
export function parseCareer(text: string): CareerSave | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObj(raw) || raw.version !== CAREER_VERSION) return null;
  if (typeof raw.bank !== 'number' || !Number.isFinite(raw.bank) || raw.bank < 0) return null;
  if (!isObj(raw.owned) || !isObj(raw.jobs)) return null;
  const owned = {} as Kit;
  for (const id of KIT_ITEMS) {
    // Equipment added to the game after the save was made starts at none.
    const n = raw.owned[id] ?? 0;
    if (!isCount(n) || (KIT[id].kind === 'machine' && n > 1)) return null;
    owned[id] = n;
  }
  const jobs: Record<string, JobProgress> = {};
  for (const [id, v] of Object.entries(raw.jobs)) {
    const p = parseProgress(v);
    if (!p) return null;
    jobs[id] = p;
  }
  return { version: CAREER_VERSION, bank: raw.bank, owned, jobs };
}
