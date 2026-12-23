import { describe, expect, it } from 'vitest';
import { buyMissing } from '../src/career/buyKit';
import { makeKit } from '../src/core/career/kit';
import { buy, newCareer } from '../src/core/career/money';

describe('buying what a job needs', () => {
  it('buys only what is missing, at the normal prices', () => {
    const save = newCareer();
    const r = buyMissing(save, makeKit({ cone: 179, lightTowers: 1, warningSign: 1 }));
    const byHand = buy(buy(save, 'cone', 29).save, 'lightTowers').save;
    expect(r).toEqual({ ok: true, save: byHand, spent: 15_725 });
  });

  it('buys nothing at all when the bank cannot cover everything', () => {
    const save = newCareer();
    const before = JSON.stringify(save);
    expect(buyMissing(save, makeKit({ cone: 160, paver: 1 }))).toEqual({ ok: false, short: 35_250 });
    expect(JSON.stringify(save)).toBe(before);
  });

  it('can spend the last dollar, and costs nothing when you own it all', () => {
    const save = newCareer();
    const all = buyMissing(save, makeKit({ cone: 550, lightTowers: 1 }));
    expect(all.ok && all.save.bank).toBe(0);
    expect(buyMissing(save, makeKit({ cone: 150 }))).toEqual({ ok: true, save, spent: 0 });
  });
});
