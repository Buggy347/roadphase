import { newCareer, parseCareer, serializeCareer, type CareerSave } from '../core/career/money';
import type { KeyValueStore } from '../platform/storage';

/** Where the career is kept between sessions: browser storage, like the plan autosave. */
const KEY = 'career';

/** The saved career, or a new one if there is none (or it is damaged). */
export function loadCareer(storage: KeyValueStore): CareerSave {
  const text = storage.get(KEY);
  return (text && parseCareer(text)) || newCareer();
}

/** Whether a career has been started (and saved) in this browser. */
export const hasCareer = (storage: KeyValueStore): boolean => storage.get(KEY) !== null;

export function saveCareer(storage: KeyValueStore, save: CareerSave): void {
  storage.set(KEY, serializeCareer(save));
}

/** Throw the career away and start again. */
export function resetCareer(storage: KeyValueStore): CareerSave {
  const save = newCareer();
  saveCareer(storage, save);
  return save;
}
