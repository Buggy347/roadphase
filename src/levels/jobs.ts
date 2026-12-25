import type { Catalogue, Offer } from '../core/career/contracts';
import { makeKit, type Kit } from '../core/career/kit';
import type { Job } from '../core/career/money';
import type { Level } from '../core/model/level';
import { EAST_WEST, KIND_INFO, NORTH_SOUTH, jobLevel, type JobKind, type JobSpec } from './careerLevels';
import { dressing } from './names';
import versions from './variants.json';

/**
 * The jobs behind the career's contracts. A variant is one version of a kind of
 * job, with what a known good plan costs and the equipment it uses, worked out by
 * simulating that plan (scripts/makeJobs.ts). A contract on the board is a variant with a random
 * road, town and pay (names.ts), so the same work rarely looks the same twice.
 */

export interface Variant {
  id: string;
  spec: JobSpec;
  /** What the good plan costs in all. What the job pays is worked out from this. */
  goodCost: number;
  /** What the good plan uses; the contract requires all of it. */
  kit: Partial<Kit>;
}

/** A job pays this many times what a good plan costs, before the client's margin. More forgives dearer plans; less makes every saving count for more. */
export const PAY_FACTOR = 1.15;
/** The middle of what clients pay on top (see dressing in names.ts), for free play, where a job has no client. */
export const USUAL_MARGIN = 0.175;
/** What a job pays, to the nearest $1,000. `margin` is this client's share on top. */
export const payFor = (goodCost: number, margin = USUAL_MARGIN): number => Math.round((goodCost * PAY_FACTOR * (1 + margin)) / 1000) * 1000;

export const VARIANTS = versions as unknown as Variant[];

const byId = new Map(VARIANTS.map((v) => [v.id, v]));
export const variantById = (id: string | null): Variant | undefined => (id === null ? undefined : byId.get(id));

/** What the board rules draw contracts from. */
export const CATALOGUE: Catalogue = {
  variants: VARIANTS.map((v) => ({ id: v.id, kind: v.spec.kind, kit: makeKit(v.kit) })),
  dress: (v, rng) => dressing((byId.get(v.id) as Variant).spec.mph, rng),
};

/** A version's level with no road name, for free play, scripts and tests. */
export const variantLevel = (v: Variant): Level => jobLevel(v.id, v.spec, payFor(v.goodCost));

/** A job as the game's screens use it: a contract, plus the level it is about. */
export interface ContractJob extends Job {
  kind: JobKind;
  /** "Pipe repair" */
  work: string;
  teaser: string;
  spec: JobSpec;
  offer: Offer;
  /** About what a good plan costs with no upgrades, to the nearest $1,000: a guide to which jobs are worth taking. */
  estimate: number;
}

/** The job a contract is for, or undefined if its version is no longer in the game. */
export function contractJob(offer: Offer): ContractJob | undefined {
  const v = byId.get(offer.variant);
  if (!v) return undefined;
  const { title: work, teaser } = KIND_INFO[v.spec.kind];
  const title = `${offer.route}: ${work} near ${offer.place}`;
  const level = jobLevel(v.id, v.spec, payFor(v.goodCost, offer.margin), title, offer.northSouth ? NORTH_SOUTH : EAST_WEST);
  return { id: offer.id, title, kind: v.spec.kind, work, teaser, spec: v.spec, offer, level, requiredKit: makeKit(v.kit), estimate: Math.round(v.goodCost / 1000) * 1000 };
}

/** The job for a contract id on this board. */
export function jobOnBoard(board: Offer[], id: string | null): ContractJob | undefined {
  const offer = board.find((o) => o.id === id);
  return offer && contractJob(offer);
}
