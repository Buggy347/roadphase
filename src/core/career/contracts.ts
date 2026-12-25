import type { Rng } from '../sim/rng';
import { KIT_ITEMS, UPGRADES, kitShortfall, type Kit } from './kit';
import type { Savings } from './upgrades';

/**
 * The contracts on the career's job board. Each is one version of a kind of job
 * (see src/levels/variants.json) dressed up with a random road, town and pay. None is
 * ever locked: you can take a contract if you own all the equipment it asks for.
 *
 * Plain functions on the board, given the versions to draw from and a source of
 * random numbers, so the rules are tested without a browser.
 */

/** How many contracts the board holds. */
export const BOARD_SIZE = 5;
/** At most this many of the same kind of job at once. */
export const PER_KIND = 2;
/** The last versions seen, which are not offered again until others have been. */
export const RECENT = 30;

/** The cheapest finished play of a contract: handing in pays for this one. */
export interface BestPlay {
  /** The plan's total cost. */
  cost: number;
  /** What each upgrade you did not own would have saved on it. */
  savings?: Savings;
}

/** What makes two contracts for the same version look different. None of it changes the traffic. */
export interface Dressing {
  /** "Interstate 47" */
  route: string;
  /** Odd routes run north-south, even ones east-west, like real highways. */
  northSouth: boolean;
  /** The nearest town. */
  place: string;
  mile: number;
  /** This client pays this share more than the usual price of the work. */
  margin: number;
}

export interface Offer extends Dressing {
  /** Random, so a plan saved for an old contract never turns up in a new one. */
  id: string;
  /** Which version of which kind of job: "pipes-07". */
  variant: string;
  /** Taken contracts stay on the board until they are handed in. */
  taken: boolean;
  /** Jobs handed in while this one was on the board. */
  age: number;
  best?: BestPlay;
}

/** What the board needs to know about a version. */
export interface VariantInfo {
  id: string;
  kind: string;
  kit: Kit;
}

export interface Catalogue {
  variants: readonly VariantInfo[];
  dress(variant: VariantInfo, rng: Rng): Dressing;
}

/** The parts of a career the board rules use. */
export interface BoardState {
  owned: Kit;
  board: Offer[];
  /** Versions offered lately, newest last. */
  recent: string[];
}

/** You can take a contract when you own all its equipment. */
export function canTake(kit: Kit, owned: Kit): boolean {
  const missing = kitShortfall(kit, owned);
  return KIT_ITEMS.every((id) => missing[id] === 0);
}

const pick = <T>(xs: readonly T[], rng: Rng): T => xs[Math.min(xs.length - 1, Math.floor(rng.next() * xs.length))];

function newId(board: Offer[], rng: Rng): string {
  for (;;) {
    const id = `c${Math.floor(rng.next() * 36 ** 6).toString(36).padStart(6, '0')}`;
    if (!board.some((o) => o.id === id)) return id;
  }
}

/** A random contract that fits beside the ones on the board, or null if no version does. */
function drawOffer(state: BoardState, cat: Catalogue, rng: Rng, ok: (v: VariantInfo) => boolean): Offer | null {
  const kindOf = new Map(cat.variants.map((v) => [v.id, v.kind]));
  const onBoard = new Set(state.board.map((o) => o.variant));
  const count = (kind: string): number => state.board.filter((o) => kindOf.get(o.variant) === kind).length;
  const free = cat.variants.filter((v) => !onBoard.has(v.id) && ok(v));
  // Give up the nice-to-haves one at a time if nothing fits.
  const roomy = free.filter((v) => count(v.kind) < PER_KIND);
  const fresh = roomy.filter((v) => !state.recent.includes(v.id));
  const from = [fresh, roomy, free].find((xs) => xs.length > 0);
  if (!from) return null;
  // Pick the kind first, so every kind is as likely however many versions it has.
  const kind = pick([...new Set(from.map((v) => v.kind))], rng);
  const v = pick(from.filter((x) => x.kind === kind), rng);
  return { id: newId(state.board, rng), variant: v.id, ...cat.dress(v, rng), taken: false, age: 0 };
}

const remember = (recent: string[], ids: string[]): string[] => [...recent.filter((id) => !ids.includes(id)), ...ids].slice(-RECENT);

/**
 * Fill the board's empty places, and make sure at least one contract can be taken with what is owned now.
 * Returns the same object if the board was fine. Contracts whose version is no longer in the game are dropped.
 */
export function fillBoard<S extends BoardState>(state: S, cat: Catalogue, rng: Rng): S {
  const byId = new Map(cat.variants.map((v) => [v.id, v]));
  const takeable = (o: Offer): boolean => canTake((byId.get(o.variant) as VariantInfo).kit, state.owned);
  let next: S = { ...state, board: state.board.filter((o) => byId.has(o.variant)) };
  const add = (ok: (v: VariantInfo) => boolean): void => {
    const o = drawOffer(next, cat, rng, ok);
    if (o) next = { ...next, board: [...next.board, o], recent: remember(next.recent, [o.variant]) };
  };
  while (next.board.length < BOARD_SIZE) {
    const before = next.board.length;
    // The last empty place goes to a contract that can be taken, if none can yet.
    const must = before === BOARD_SIZE - 1 && !next.board.some(takeable);
    add(must ? (v) => canTake(v.kit, next.owned) : () => true);
    if (next.board.length === before) break;
  }
  if (!next.board.some(takeable)) {
    // Equipment was sold, say: swap the oldest untaken contract for one that can be taken (or add one if all are taken).
    const oldest = [...next.board].filter((o) => !o.taken).sort((a, b) => b.age - a.age)[0];
    if (oldest) next = { ...next, board: next.board.filter((o) => o !== oldest) };
    add((v) => canTake(v.kit, next.owned));
  }
  const same = next.board.length === state.board.length && next.board.every((o, i) => o === state.board[i]);
  return same ? state : next;
}

/** After a contract is handed in: it leaves the board, one or two untaken ones expire (the oldest first), and new ones come in. */
export function turnBoard<S extends BoardState>(state: S, finishedId: string, cat: Catalogue, rng: Rng): S {
  const rest = state.board.filter((o) => o.id !== finishedId).map((o) => ({ ...o, age: o.age + 1 }));
  const untaken = rest.filter((o) => !o.taken);
  const expiring = new Set(
    untaken
      .map((o) => ({ o, order: o.age + rng.next() }))
      .sort((a, b) => b.order - a.order)
      .slice(0, rng.next() < 0.5 ? 1 : 2)
      .map((x) => x.o.id),
  );
  return fillBoard({ ...state, board: rest.filter((o) => !expiring.has(o.id)) }, cat, rng);
}

/** A copy of the board with one contract changed. */
export const changeOffer = <S extends BoardState>(state: S, id: string, change: Partial<Offer>): S => ({ ...state, board: state.board.map((o) => (o.id === id ? { ...o, ...change } : o)) });

// ---------- reading a saved board ----------

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Read saved savings, leaving out anything that is not one. */
export function parseSavings(v: unknown): Savings | undefined {
  if (!isObj(v)) return undefined;
  const savings: Savings = {};
  for (const id of UPGRADES) {
    const n = v[id];
    if (isNum(n) && n >= 0) savings[id] = n;
  }
  return savings;
}

/** Read one saved contract, checking every field. Returns null if anything is wrong. */
export function parseOffer(v: unknown): Offer | null {
  if (!isObj(v)) return null;
  const { id, variant, route, northSouth, place, mile, margin, taken, age, best } = v;
  if (typeof id !== 'string' || typeof variant !== 'string' || typeof route !== 'string' || typeof place !== 'string') return null;
  if (typeof northSouth !== 'boolean' || typeof taken !== 'boolean' || !isNum(mile) || !isNum(age) || !isNum(margin) || margin < 0 || margin > 1) return null;
  const offer: Offer = { id, variant, route, northSouth, place, mile, margin, taken, age };
  if (best === undefined) return offer;
  if (!isObj(best) || !isNum(best.cost)) return null;
  const savings = parseSavings(best.savings);
  return { ...offer, best: { cost: best.cost, ...(savings ? { savings } : {}) } };
}
