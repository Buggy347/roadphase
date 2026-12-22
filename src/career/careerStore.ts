import { fillBoard } from '../core/career/contracts';
import { newCareer, parseCareer, serializeCareer, type CareerSave } from '../core/career/money';
import { Rng } from '../core/sim/rng';
import { CATALOGUE } from '../levels/jobs';
import type { KeyValueStore } from '../platform/storage';

/** Where the career is kept between sessions: browser storage, like the plan autosave. */
const KEY = 'career';

/** Fresh random numbers for the job board (the traffic simulation has its own, repeatable ones). */
export const boardRng = (): Rng => new Rng(Math.floor(Math.random() * 2 ** 32));

/** Where a contract's plan autosaves. */
export const planKey = (jobId: string): string => `career-plan:${jobId}`;

/** The saved career, or a new one if there is none (or it is damaged). Its job board is always full. */
export function loadCareer(storage: KeyValueStore, rng: Rng = boardRng()): CareerSave {
  const text = storage.get(KEY);
  const saved = text === null ? null : parseCareer(text);
  const full = fillBoard(saved ?? newCareer(), CATALOGUE, rng);
  // Random contracts have to be kept, or they would be different ones at the next look.
  if (saved && full !== saved) saveCareer(storage, full);
  return full;
}

/** Whether a career has been started (and saved) in this browser. */
export const hasCareer = (storage: KeyValueStore): boolean => storage.get(KEY) !== null;

export function saveCareer(storage: KeyValueStore, save: CareerSave): void {
  storage.set(KEY, serializeCareer(save));
}

/** Throw the career away and start again, with new contracts. */
export function resetCareer(storage: KeyValueStore, rng: Rng = boardRng()): CareerSave {
  const save = fillBoard(newCareer(), CATALOGUE, rng);
  saveCareer(storage, save);
  return save;
}
