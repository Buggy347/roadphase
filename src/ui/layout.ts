import type { KeyValueStore } from '../platform/storage';

/** The phone or desktop layout, shared by the job board and the editor. */
export type Layout = 'phone' | 'desktop';

const LAYOUT_KEY = 'ui:layout';

/** ?layout= wins, then the last choice made with the switch, then a guess from the screen. */
export function initialLayout(storage: KeyValueStore): Layout {
  const q = new URLSearchParams(location.search).get('layout');
  if (q === 'phone' || q === 'desktop') return q;
  const saved = storage.get(LAYOUT_KEY);
  if (saved === 'phone' || saved === 'desktop') return saved;
  return window.matchMedia('(max-width: 820px), (pointer: coarse) and (max-width: 1100px)').matches ? 'phone' : 'desktop';
}

export function rememberLayout(storage: KeyValueStore, layout: Layout): void {
  storage.set(LAYOUT_KEY, layout);
}
