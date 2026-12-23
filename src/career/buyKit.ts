import { KIT, KIT_ITEMS, kitPrice, kitShortfall, type Kit } from '../core/career/kit';
import { buy, type CareerSave } from '../core/career/money';

/**
 * Buy everything a job requires that you don't own, in one go. It does what pressing
 * the Buy buttons one by one would, at the same prices, but all of it or nothing.
 */
export function buyMissing(save: CareerSave, required: Kit): { ok: true; save: CareerSave; spent: number } | { ok: false; short: number } {
  const missing = kitShortfall(required, save.owned);
  const spent = kitPrice(missing);
  if (spent > save.bank) return { ok: false, short: spent - save.bank };
  let next = save;
  for (const id of KIT_ITEMS) {
    if (missing[id] === 0) continue;
    const r = buy(next, id, missing[id]);
    if (!r.ok) throw new Error(`Could not buy ${KIT[id].many}: ${r.reason}`);
    next = r.save;
  }
  return { ok: true, save: next, spent };
}
