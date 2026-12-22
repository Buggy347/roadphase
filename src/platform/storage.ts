/**
 * Where the game keeps things between sessions. In the browser this is
 * localStorage; a desktop build (Electron/Tauri) can swap in files on disk by
 * providing another KeyValueStore. Nothing else in the game touches
 * localStorage directly.
 */
export interface KeyValueStore {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
}

/** Keeps data for this session only (used when localStorage is unavailable). */
export function memoryStore(): KeyValueStore {
  const map = new Map<string, string>();
  return {
    get: (k) => map.get(k) ?? null,
    set: (k, v) => void map.set(k, v),
    remove: (k) => void map.delete(k),
  };
}

/** The prefix is the game's name before RoadPhaser. Keep it: players' careers and plans are saved under it. */
export function defaultStore(prefix = 'road-work-zone:'): KeyValueStore {
  try {
    const ls = globalThis.localStorage;
    const probe = `${prefix}probe`;
    ls.setItem(probe, '1');
    ls.removeItem(probe);
    return {
      get: (k) => ls.getItem(prefix + k),
      set: (k, v) => {
        try {
          ls.setItem(prefix + k, v);
        } catch {
          // Storage full or blocked: keep playing, just without autosave.
        }
      },
      remove: (k) => ls.removeItem(prefix + k),
    };
  } catch {
    return memoryStore();
  }
}
