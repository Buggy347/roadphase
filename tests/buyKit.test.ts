import { describe, expect, it } from 'vitest';
import { buyMissing } from '../src/career/buyKit';
import { KIT, makeKit } from '../src/core/career/kit';
import { buy, newCareer, type CareerSave } from '../src/core/career/money';

/** Enough for light towers and 500 cones. */
const BANK = KIT.lightTowers.price + 500 * KIT.cone.price;
const rich = (): CareerSave => ({ ...newCareer(), bank: BANK });

describe('buying what a job needs', () => {
  it('buys only what is missing, at the normal prices', () => {
    const save = rich();
    const r = buyMissing(save, makeKit({ cone: 179, lightTowers: 1, warningSign: 1 }));
    const byHand = buy(buy(save, 'cone', 29).save, 'lightTowers').save;
    expect(r).toEqual({ ok: true, save: byHand, spent: 29 * KIT.cone.price + KIT.lightTowers.price });
  });

  it('buys nothing at all when the bank cannot cover everything', () => {
    const save = rich();
    const before = JSON.stringify(save);
    expect(buyMissing(save, makeKit({ cone: 160, paver: 1 }))).toEqual({ ok: false, short: 10 * KIT.cone.price + KIT.paver.price - BANK });
    expect(JSON.stringify(save)).toBe(before);
  });

  it('can spend the last dollar, and costs nothing when you own it all', () => {
    const save = rich();
    const all = buyMissing(save, makeKit({ cone: 150 + (BANK - KIT.lightTowers.price) / KIT.cone.price, lightTowers: 1 }));
    expect(all.ok && all.save.bank).toBe(0);
    expect(buyMissing(save, makeKit({ cone: 150 }))).toEqual({ ok: true, save, spent: 0 });
  });
});
