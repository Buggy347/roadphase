import type { Level } from '../core/model/level';
import { EAST_WEST, JOB_KINDS, KIND_INFO, sidesWords, workLength, type JobKind, type JobSpec } from '../levels/careerLevels';
import { VARIANTS, variantById, variantLevel, type Variant } from '../levels/jobs';
import { level01 } from '../levels/level01';
import type { KeyValueStore } from '../platform/storage';

/**
 * Which job free play is on. You pick a kind of job and one of its versions (the
 * same ones the career's contracts are drawn from), or level 1. The web address
 * says which (?free=1&level=pipes-05), and the last one is remembered. Every
 * version keeps its own plan and best result.
 */

const LAST = 'free:level';
const lastOfKind = (kind: JobKind): string => `free:level:${kind}`;

/** The kinds to choose from, level 1 first. */
export type FreeKind = 'level01' | JobKind;
export const FREE_KINDS: { id: FreeKind; label: string }[] = [{ id: 'level01', label: level01.name }, ...JOB_KINDS.map((id) => ({ id, label: KIND_INFO[id].title }))];

export const versionsOf = (kind: FreeKind): Variant[] => VARIANTS.filter((v) => v.spec.kind === kind);

const known = (id: string | null): string | null => (id === level01.id || variantById(id) ? id : null);

/** The level id to open: the one in the web address, else the last one used, else level 1. */
export function freeLevelId(q: URLSearchParams, storage: KeyValueStore): string {
  const asked = known(q.get('level'));
  if (asked) return asked;
  // The example plan, and older links that name no job, are for level 1.
  const remembered = q.get('free') === '1' && !q.has('example') ? known(storage.get(LAST)) : null;
  return remembered ?? level01.id;
}

export function freeLevel(id: string): Level {
  const v = variantById(id);
  return v ? variantLevel(v) : level01;
}

export const kindOf = (id: string): FreeKind => variantById(id)?.spec.kind ?? 'level01';

/** Come back to this level next time, and to this version when its kind is picked again. */
export function rememberFreeLevel(id: string, storage: KeyValueStore): void {
  storage.set(LAST, id);
  const kind = kindOf(id);
  if (kind !== 'level01') storage.set(lastOfKind(kind), id);
}

/** The level id to open when a kind is picked: the version used last, or its first. */
export function versionFor(kind: FreeKind, storage: KeyValueStore): string {
  if (kind === 'level01') return level01.id;
  const last = storage.get(lastOfKind(kind));
  return last !== null && variantById(last)?.spec.kind === kind ? last : versionsOf(kind)[0].id;
}

/** Any version of any kind, but never the one you are on. `roll` gives a number from 0 up to 1. */
export function randomLevelId(current: string, roll: () => number = Math.random): string {
  const others = VARIANTS.filter((v) => v.id !== current);
  return others[Math.floor(roll() * others.length)].id;
}

/** A version in a few words: what sets it apart from the others of its kind. */
export function versionWords(spec: JobSpec): string {
  const parts = [workLength(spec)];
  if (spec.kind === 'resurface') parts.push(`${spec.lane === 'in' ? 'inside' : 'outside'} lane`);
  if (spec.kind === 'widen') parts.push(spec.pipeAt === null ? 'no pipe' : 'with a pipe');
  if (spec.wideShoulder) parts.push('wide shoulder');
  // Some kinds always have work on both sides.
  if (spec.kind !== 'widen' && spec.kind !== 'squeeze') parts.push(sidesWords(spec, EAST_WEST));
  return [...parts, `${Math.max(...spec.demand).toLocaleString()} vehicles an hour`, `${spec.mph} mph`].join(', ');
}

/** The web address of a free play level, on the page at `path`. */
export const freeUrl = (id: string, path: string): string => `${path}?free=1&level=${encodeURIComponent(id)}`;
