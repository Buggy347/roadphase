import { describe, expect, it } from 'vitest';
import { canTake, changeOffer, fillBoard } from '../src/core/career/contracts';
import { KIT, UPGRADES, makeKit, startingKit } from '../src/core/career/kit';
import {
  STARTING_MONEY,
  buy,
  cantSell,
  handIn,
  handInPays,
  jobPay,
  newCareer,
  offerOf,
  parseCareer,
  bankAfter,
  payout,
  recordPlay,
  sell,
  sellPrice,
  serializeCareer,
  upkeep,
  UPKEEP,
  type CareerSave,
  type PlayScore,
} from '../src/core/career/money';
import { Rng } from '../src/core/sim/rng';
import { middleOwnsAll, paybackJobs, playCareer } from './fixtures/careerBot';
import { hasCareer, loadCareer, resetCareer, saveCareer } from '../src/career/careerStore';
import { JOB_KINDS } from '../src/levels/careerLevels';
import { CATALOGUE, PAY_FACTOR, contractJob, jobOnBoard, variantById, type ContractJob } from '../src/levels/jobs';
import { memoryStore } from '../src/platform/storage';

const career = (seed = 1): CareerSave => fillBoard(newCareer(), CATALOGUE, new Rng(seed));

/** A career with one contract taken, and that contract's job. */
function taken(seed = 1): { save: CareerSave; job: ContractJob } {
  const save = career(seed);
  const job = save.board.map((o) => contractJob(o)!).find((j) => canTake(j.requiredKit, save.owned))!;
  return { save: changeOffer(save, job.id, { taken: true }), job };
}

/** A finished play's score with this total cost. */
const score = (total: number, passed = true): PlayScore => ({ passed, costs: { total } });

describe('handing in', () => {
  it('starts a career with the starting money and kit', () => {
    const save = newCareer();
    expect(save).toMatchObject({ bank: STARTING_MONEY, owned: startingKit(), done: 0, board: [] });
  });

  it('pays the same whatever the plan costs, so every dollar saved is earned', () => {
    const { job } = taken();
    const pay = jobPay(job);
    expect(payout(job, { cost: 10_000 }, startingKit())).toEqual({ pay, cost: 10_000, upkeep: 0, earned: pay - 10_000 });
    expect(payout(job, { cost: 9_000 }, startingKit()).earned).toBe(pay - 9_000);
    // A plan that costs more than the pay loses money.
    expect(payout(job, { cost: pay + 700 }, startingKit()).earned).toBe(-700);
  });

  it('some clients pay more than others for the same work, always clearly more than a good plan costs', () => {
    const { save, job } = taken();
    const from = (margin: number): number => jobPay(contractJob({ ...offerOf(save, job.id)!, margin })!);
    expect(from(0.25)).toBeGreaterThan(from(0.1));
    expect(from(0.1)).toBeGreaterThan(variantById(job.offer.variant)!.goodCost * PAY_FACTOR);
  });

  it('a play pays nothing by itself; the contract remembers the cheapest one', () => {
    const { save, job } = taken();
    const first = recordPlay(save, job, score(20_000.4), { coneTruck: 2_000 });
    expect(first.result.outcome).toBe('newBest');
    expect(first.save.bank).toBe(save.bank);
    expect(offerOf(first.save, job.id)?.best).toEqual({ cost: 20_000, savings: { coneTruck: 2_000 } });

    const better = recordPlay(first.save, job, score(18_000));
    expect(better.result).toEqual({ outcome: 'newBest', payout: payout(job, { cost: 18_000 }, save.owned) });
    // A dearer plan, the same one again, a failure and one that loses money leave the best as it is.
    for (const [s, outcome] of [
      [score(18_500), 'notBest'],
      [score(18_000), 'notBest'],
      [score(10_000, false), 'failed'],
      [score(900_000), 'notBest'],
    ] as const) {
      const r = recordPlay(better.save, job, s);
      expect(r.result).toEqual({ outcome, payout: payout(job, { cost: 18_000 }, save.owned) });
      expect(r.save).toBe(better.save);
    }
  });

  it('a plan that loses money can be handed in, but never takes the bank below zero', () => {
    const { save, job } = taken();
    const lossy = recordPlay(save, job, score(jobPay(job) + 5_000)).save;
    expect(handInPays(lossy, job)?.earned).toBe(-5_000);
    const r = handIn(lossy, job, CATALOGUE, new Rng(9))!;
    expect(r.save.bank).toBe(save.bank - 5_000);
    expect(handIn({ ...lossy, bank: 1_000 }, job, CATALOGUE, new Rng(9))!.save.bank).toBe(0);
    expect(bankAfter(300, -301)).toBe(0);
    // It is still there after a reload, loss and all.
    expect(parseCareer(serializeCareer(r.save))?.last).toEqual({ title: job.title, earned: -5_000 });
  });

  it('a plan that fails cannot be handed in', () => {
    const { save, job } = taken();
    const failed = recordPlay(save, job, score(10_000, false));
    expect(failed.result).toEqual({ outcome: 'failed' });
    expect(handIn(failed.save, job, CATALOGUE, new Rng(9))).toBeNull();
  });

  it('upkeep is charged on everything but what a career starts with', () => {
    expect(upkeep(startingKit())).toBe(0);
    const owned = { ...startingKit(), cone: 250, lineTruck: 1, coneTruck: 1 };
    const keep = Math.round((100 * KIT.cone.price + KIT.lineTruck.price + KIT.coneTruck.price) * UPKEEP);
    expect(upkeep(owned)).toBe(keep);
    const { save, job } = taken();
    const played = recordPlay({ ...save, owned }, job, score(18_000)).save;
    const r = handIn(played, job, CATALOGUE, new Rng(9))!;
    expect(r.paid).toMatchObject({ upkeep: keep, earned: jobPay(job) - 18_000 - keep });
    expect(r.save.bank).toBe(save.bank + r.paid.earned);
  });

  it('pays once for the best play, and turns the board over', () => {
    const { save, job } = taken();
    expect(handIn(save, job, CATALOGUE, new Rng(9))).toBeNull();
    const played = recordPlay(save, job, score(18_000)).save;
    const before = serializeCareer(played);
    const r = handIn(played, job, CATALOGUE, new Rng(9))!;
    expect(serializeCareer(played)).toBe(before);
    expect(r.paid).toEqual(payout(job, { cost: 18_000 }, save.owned));
    expect(r.save).toMatchObject({ bank: save.bank + r.paid.earned, done: 1, last: { title: job.title, earned: r.paid.earned } });
    expect(offerOf(r.save, job.id)).toBeUndefined();
    expect(r.save.board).toHaveLength(5);
    expect(handIn(r.save, job, CATALOGUE, new Rng(9))).toBeNull();
  });
});

describe('the yard', () => {
  it('buys equipment, but never into debt', () => {
    const save: CareerSave = { ...newCareer(), bank: 1_000 };
    const ok = buy(save, 'cone', 10);
    expect(ok.ok).toBe(true);
    expect(ok.save.bank).toBe(1_000 - 10 * KIT.cone.price);
    expect(ok.save.owned.cone).toBe(160);
    const no = buy(ok.save, 'lineTruck');
    expect(no.ok).toBe(false);
    expect(no.reason).toMatch(new RegExp(`need \\$${KIT.lineTruck.price.toLocaleString('en-US')}`));
    expect(no.save).toBe(ok.save);
  });

  it('sells one of each machine only', () => {
    const save: CareerSave = { ...newCareer(), bank: 1_000_000 };
    const one = buy(save, 'paver');
    expect(one.ok).toBe(true);
    expect(buy(one.save, 'paver').ok).toBe(false);
    expect(buy(save, 'paver', 2).ok).toBe(false);
  });

  it('buys back at half price, but never what a career starts with', () => {
    const save = buy({ ...newCareer(), bank: 10_000 }, 'cone', 50).save;
    const sold = sell(save, 'cone', 50);
    expect(sold.ok).toBe(true);
    expect(sellPrice('cone')).toBe(Math.round(KIT.cone.price / 2));
    expect(sold.save.bank).toBe(save.bank + 50 * sellPrice('cone'));
    expect(sold.save.owned.cone).toBe(150);
    expect(sell(sold.save, 'cone', 1).reason).toMatch(/You keep the 150 cones you started with/);
    expect(sell(save, 'cone', 51).ok).toBe(false);
    expect(cantSell(save, 'warningSign')).toMatch(/started with/);
    expect(sell(save, 'lineTruck').reason).toMatch(/don't have/);
  });

  it('sells an upgrade only for something you own, and keeps you from selling that first', () => {
    const save: CareerSave = { ...newCareer(), bank: 1_000_000 };
    expect(buy(save, 'widePaver').reason).toMatch(/Buy a paving machine first/);
    expect(buy(save, 'barrierTruck').reason).toMatch(/Buy barrier sections first/);
    expect(buy(save, 'coneTruck').ok).toBe(true);
    const both = buy(buy(save, 'paver').save, 'widePaver').save;
    expect(sell(both, 'paver').reason).toMatch(/Sell the wide paver first/);
    expect(sell(sell(both, 'widePaver').save, 'paver').ok).toBe(true);
    const barrier = buy(buy(save, 'barrier', 20).save, 'barrierTruck').save;
    expect(sell(barrier, 'barrier', 10).ok).toBe(true);
    expect(sell(barrier, 'barrier', 20).ok).toBe(false);
  });
});

describe('a whole career', () => {
  const many = (skill: number, jobs: number, from?: CareerSave) => Array.from({ length: 100 }, (_, i) => playCareer(i + 1, jobs, skill, from));
  const decent = many(1.05, 45);

  it('a decent player owns everything after 20 to 25 jobs, and gets to do every kind of job', () => {
    expect(middleOwnsAll(decent)).toBeGreaterThanOrEqual(20);
    expect(middleOwnsAll(decent)).toBeLessThanOrEqual(25);
    // Not all of them: this player always takes the best-paying contract, so a few never pick some kind of job.
    for (const kind of JOB_KINDS) expect(decent.filter((r) => r.jobs.some((j) => j.kind === kind)).length, kind).toBeGreaterThanOrEqual(90);
  });

  it('every upgrade earns its price back', () => {
    for (const id of UPGRADES) expect(paybackJobs(decent, id), id).toBeLessThanOrEqual(20);
  });

  it('a better plan is worth it: cheaper plans own everything sooner', () => {
    expect(middleOwnsAll(many(1, 45))).toBeLessThan(middleOwnsAll(many(1.1, 45)));
  });

  it('is never stuck, even from an empty bank with sloppy plans', () => {
    // Playing on throws if there is nothing to take or hand in.
    for (const r of many(1.2, 25, { ...newCareer(), bank: 0 })) {
      expect(r.save.done).toBe(25);
      expect(Math.max(...r.jobs.map((j) => j.bank))).toBeGreaterThan(0);
    }
    for (const r of many(1.6, 15)) for (const j of r.jobs) expect(j.bank).toBeGreaterThanOrEqual(0);
  });
});

describe('the save', () => {
  it('survives being stored and read back, with its contracts', () => {
    const storage = memoryStore();
    expect(hasCareer(storage)).toBe(false);
    const { save, job } = taken();
    const played = recordPlay(buy({ ...save, bank: 50_000 }, 'lightTowers').save, job, score(18_000), { ledTowers: 900 }).save;
    saveCareer(storage, played);
    expect(hasCareer(storage)).toBe(true);
    expect(loadCareer(storage)).toEqual(played);
    expect(jobOnBoard(loadCareer(storage).board, job.id)?.title).toBe(job.title);
    const after = handIn(played, job, CATALOGUE, new Rng(4))!.save;
    saveCareer(storage, after);
    expect(loadCareer(storage)).toEqual(after);
  });

  it('starts a fresh career when there is no save or it is damaged', () => {
    const storage = memoryStore();
    expect(loadCareer(storage, new Rng(1))).toEqual(career(1));
    // Looking does not start a career.
    expect(hasCareer(storage)).toBe(false);
    for (const bad of ['not json', '{}', JSON.stringify({ ...newCareer(), bank: -5 }), JSON.stringify({ ...newCareer(), owned: { ...startingKit(), paver: 2 } }), JSON.stringify({ ...newCareer(), done: 'many' }), JSON.stringify({ ...newCareer(), version: 99 })]) {
      expect(parseCareer(bad)).toBeNull();
      storage.set('career', bad);
      expect(loadCareer(storage, new Rng(1))).toEqual(career(1));
    }
  });

  it('reads careers from when jobs earned stars, and forgets the stars', () => {
    const { save, job } = taken();
    const played = recordPlay(save, job, score(18_000)).save;
    const old = JSON.parse(serializeCareer(handIn(played, job, CATALOGUE, new Rng(4))!.save)) as CareerSave;
    const withStars = { ...old, stars: 12, last: { ...old.last, stars: 3 }, board: old.board.map((o) => ({ ...o, best: { stars: 2, cost: 9_000 } })) };
    expect(parseCareer(JSON.stringify(withStars))).toEqual({ ...old, board: old.board.map((o) => ({ ...o, best: { cost: 9_000 } })) });
  });

  it('keeps the money and equipment of a career from before contracts were random', () => {
    const storage = memoryStore();
    const progress = (bestStars: number) => ({ bestStars, bestCost: bestStars ? 1 : null, bonusPaidUpTo: bestStars, plays: 3, paidPlays: 1 });
    storage.set('career', JSON.stringify({ version: 1, bank: 81_234, owned: makeKit({ cone: 100, lightTowers: 1 }), jobs: { 'pipe-repair': progress(3), 'night-resurface': progress(2), 'add-lane': progress(0) } }));
    const save = loadCareer(storage);
    // It had sold some of the cones it started with: it gets those back.
    expect(save).toMatchObject({ version: 2, bank: 81_234, owned: makeKit({ cone: 150, warningSign: 2, lightTowers: 1 }), done: 2 });
    expect(save.board).toHaveLength(5);
    // The new contracts are kept, not rolled again at every look.
    expect(loadCareer(storage)).toEqual(save);
  });

  it('drops a damaged contract and fills its place, keeping the rest', () => {
    const storage = memoryStore();
    const save = career(2);
    storage.set('career', JSON.stringify({ ...save, board: [{ id: 'broken' }, ...save.board.slice(1)] }));
    const back = loadCareer(storage);
    expect(back.board).toHaveLength(5);
    expect(back.board.slice(0, 4)).toEqual(save.board.slice(1));
  });

  it('starting again gives new contracts', () => {
    const storage = memoryStore();
    saveCareer(storage, career(1));
    const again = resetCareer(storage, new Rng(77));
    expect(again.bank).toBe(STARTING_MONEY);
    expect(loadCareer(storage)).toEqual(again);
    expect(again.board).not.toEqual(career(1).board);
  });

  it('reads saves made before an item was added to the yard, with none of it', () => {
    const old = JSON.parse(serializeCareer(newCareer())) as { owned: Record<string, number> };
    delete old.owned.arrowBoard;
    expect(parseCareer(JSON.stringify(old))?.owned).toEqual(startingKit());
  });
});
