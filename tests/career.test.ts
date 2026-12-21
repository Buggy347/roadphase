import { describe, expect, it } from 'vitest';
import { KIT, kitPrice, kitShortfall, makeKit, startingKit } from '../src/core/career/kit';
import {
  REPLAY_SHARE,
  STARTING_MONEY,
  buy,
  isUnlocked,
  jobPay,
  newCareer,
  parseCareer,
  progressOf,
  reputation,
  sell,
  sellPrice,
  serializeCareer,
  settlePlay,
  starBonus,
  type CareerSave,
  type Job,
  type PlayScore,
} from '../src/core/career/money';
import { hasCareer, loadCareer, saveCareer } from '../src/career/careerStore';
import { JOBS, jobById } from '../src/levels/jobs';
import { level01 } from '../src/levels/level01';
import { memoryStore } from '../src/platform/storage';

const job = jobById('add-lane') as Job;
const [ONE, TWO, THREE] = level01.scoring.starCosts;

/** A finished play's score with this many stars and this total cost. */
const score = (stars: 0 | 1 | 2 | 3, total: number, passed = true): PlayScore => ({ passed, stars, costs: { total } });

describe('pay', () => {
  it('starts a career with the starting money and kit', () => {
    const save = newCareer();
    expect(save.bank).toBe(STARTING_MONEY);
    expect(save.owned).toEqual(startingKit());
    expect(save.jobs).toEqual({});
  });

  it('pays the 1-star cost plus the margin, to the nearest $1,000', () => {
    expect(jobPay(job)).toBe(Math.round((ONE * 1.15) / 1000) * 1000);
    expect(jobPay(job) % 1000).toBe(0);
    expect(jobPay(job)).toBeGreaterThan(ONE);
  });

  it('pays pay minus cost for a 1-star plan, with no bonus', () => {
    const { save, result } = settlePlay(newCareer(), job, score(1, ONE - 5_000), 'plan A');
    expect(result.paid).toBe(true);
    expect(result.replay).toBe(false);
    expect(result.profitPaid).toBe(jobPay(job) - (ONE - 5_000));
    expect(result.bonus).toBe(0);
    expect(save.bank).toBe(STARTING_MONEY + result.earned);
    expect(progressOf(save, job.id)).toMatchObject({ bestStars: 1, bestCost: ONE - 5_000, bonusPaidUpTo: 1, plays: 1, paidPlays: 1 });
  });

  it('pays both star bonuses when a job goes straight to 3 stars', () => {
    const { result } = settlePlay(newCareer(), job, score(3, THREE - 1_000), 'plan A');
    expect(result.bonuses).toEqual([
      { stars: 2, amount: starBonus(job, 2) },
      { stars: 3, amount: starBonus(job, 3) },
    ]);
    expect(starBonus(job, 2)).toBe(Math.round(jobPay(job) * 0.1));
    expect(starBonus(job, 3)).toBe(Math.round(jobPay(job) * 0.25));
    expect(result.earned).toBe(jobPay(job) - (THREE - 1_000) + starBonus(job, 2) + starBonus(job, 3));
  });

  it('pays each star bonus once, and replays only a share of the profit', () => {
    const first = settlePlay(newCareer(), job, score(2, TWO - 1_000), 'plan A');
    expect(first.result.bonuses.map((b) => b.stars)).toEqual([2]);

    const second = settlePlay(first.save, job, score(3, THREE - 2_000), 'plan B');
    expect(second.result.replay).toBe(true);
    expect(second.result.bonuses.map((b) => b.stars)).toEqual([3]);
    expect(second.result.profitPaid).toBe(Math.round((jobPay(job) - (THREE - 2_000)) * REPLAY_SHARE));

    const third = settlePlay(second.save, job, score(3, THREE - 3_000), 'plan C');
    expect(third.result.bonuses).toEqual([]);
    expect(third.result.earned).toBe(Math.round((jobPay(job) - (THREE - 3_000)) * REPLAY_SHARE));
    expect(progressOf(third.save, job.id)).toMatchObject({ bestStars: 3, bestCost: THREE - 3_000, plays: 3, paidPlays: 3 });
  });

  it('pays nothing for a failed play, a 0-star play, or the same plan again', () => {
    const start = newCareer();
    for (const s of [score(0, ONE + 50_000, false), score(0, ONE + 50_000)]) {
      const { save, result } = settlePlay(start, job, s, 'plan A');
      expect(result.paid).toBe(false);
      expect(result.reason).toBe(s.passed ? 'noStars' : 'failed');
      expect(save.bank).toBe(start.bank);
      expect(progressOf(save, job.id)).toMatchObject({ bestStars: 0, plays: 1, paidPlays: 0 });
    }
    const paid = settlePlay(start, job, score(2, TWO - 1_000), 'plan A');
    const again = settlePlay(paid.save, job, score(2, TWO - 1_000), 'plan A');
    expect(again.result).toMatchObject({ paid: false, reason: 'samePlan', earned: 0 });
    expect(again.save.bank).toBe(paid.save.bank);
    // Changing the plan earns the replay share again.
    expect(settlePlay(again.save, job, score(2, TWO - 1_000), 'plan B').result.paid).toBe(true);
  });

  it('does not change the save it was given', () => {
    const start = newCareer();
    const before = serializeCareer(start);
    settlePlay(start, job, score(3, THREE - 1_000), 'plan A');
    buy(start, 'cone', 10);
    sell(start, 'cone', 10);
    expect(serializeCareer(start)).toBe(before);
  });
});

describe('the yard', () => {
  it('buys equipment, but never into debt', () => {
    let save: CareerSave = { ...newCareer(), bank: 1_000 };
    const ok = buy(save, 'cone', 10);
    expect(ok.ok).toBe(true);
    expect(ok.save.bank).toBe(1_000 - 10 * KIT.cone.price);
    expect(ok.save.owned.cone).toBe(160);
    save = ok.save;
    const no = buy(save, 'lineTruck');
    expect(no.ok).toBe(false);
    expect(no.reason).toMatch(/need \$40,000/);
    expect(no.save).toBe(save);
  });

  it('sells one of each machine only', () => {
    const save: CareerSave = { ...newCareer(), bank: 1_000_000 };
    const one = buy(save, 'paver');
    expect(one.ok).toBe(true);
    expect(buy(one.save, 'paver').ok).toBe(false);
    expect(buy(save, 'paver', 2).ok).toBe(false);
  });

  it('buys back at half price, and only what you have', () => {
    const save = newCareer();
    const sold = sell(save, 'cone', 50);
    expect(sold.ok).toBe(true);
    expect(sellPrice('cone')).toBe(Math.round(KIT.cone.price / 2));
    expect(sold.save.bank).toBe(save.bank + 50 * sellPrice('cone'));
    expect(sold.save.owned.cone).toBe(100);
    expect(sell(save, 'lineTruck').ok).toBe(false);
    expect(sell(save, 'cone', 151).ok).toBe(false);
  });

});

describe('no dead ends', () => {
  it('the first job needs only the starting kit', () => {
    expect(JOBS[0].unlockStars).toBe(0);
    expect(kitPrice(kitShortfall(JOBS[0].recommendedKit, startingKit()))).toBe(0);
  });

  it('2-star plays of the earlier jobs unlock each job and pay for its recommended kit', () => {
    // The least a 2-star play can pay: its plan costs right at the 2-star limit. A first paid play keeps all
    // the profit and gets the 2-star bonus. Buying each job's recommended kit (kit carries over between jobs).
    let bank = STARTING_MONEY;
    let stars = 0;
    let owned = startingKit();
    for (const j of JOBS) {
      expect(stars, `${j.id} needs ${j.unlockStars} stars`).toBeGreaterThanOrEqual(j.unlockStars);
      const missing = kitShortfall(j.recommendedKit, owned);
      bank -= kitPrice(missing);
      expect(bank, `can't afford ${j.id}'s kit`).toBeGreaterThanOrEqual(0);
      owned = Object.fromEntries(Object.entries(owned).map(([id, n]) => [id, n + missing[id as keyof typeof missing]])) as typeof owned;
      const twoStarCost = j.level.scoring.starCosts[1];
      const { result } = settlePlay(newCareer(), j, score(2, twoStarCost), 'plan');
      expect(result.paid).toBe(true);
      expect(result.earned).toBe(jobPay(j) - twoStarCost + starBonus(j, 2));
      bank += result.earned;
      stars += 2;
    }
  });
});

describe('reputation and unlocks', () => {
  it('adds up the best stars of every job, and unlocks jobs by it', () => {
    const save: CareerSave = { ...newCareer(), jobs: { a: { bestStars: 2, bestCost: 1, bonusPaidUpTo: 2, plays: 3, paidPlays: 1 }, b: { bestStars: 3, bestCost: 1, bonusPaidUpTo: 3, plays: 1, paidPlays: 1 } } };
    expect(reputation(save)).toBe(5);
    expect(isUnlocked(save, { ...job, unlockStars: 5 })).toBe(true);
    expect(isUnlocked(save, { ...job, unlockStars: 6 })).toBe(false);
    expect(JOBS[0].unlockStars).toBe(0);
  });
});

describe('the save', () => {
  it('survives being stored and read back', () => {
    const storage = memoryStore();
    expect(hasCareer(storage)).toBe(false);
    const played = settlePlay(buy(newCareer(), 'lightTowers').save, job, score(2, TWO - 1_000), 'plan A').save;
    saveCareer(storage, played);
    expect(hasCareer(storage)).toBe(true);
    expect(loadCareer(storage)).toEqual(played);
  });

  it('starts a fresh career when there is no save or it is damaged', () => {
    const storage = memoryStore();
    expect(loadCareer(storage)).toEqual(newCareer());
    for (const bad of ['not json', '{}', JSON.stringify({ ...newCareer(), bank: -5 }), JSON.stringify({ ...newCareer(), owned: { ...startingKit(), paver: 2 } }), JSON.stringify({ ...newCareer(), jobs: { x: { bestStars: 4 } } })]) {
      expect(parseCareer(bad)).toBeNull();
      storage.set('career', bad);
      expect(loadCareer(storage)).toEqual(newCareer());
    }
  });

  it('reads saves made before an item was added to the yard, with none of it', () => {
    const save = newCareer();
    const old = JSON.parse(serializeCareer(save)) as { owned: Record<string, number> };
    delete old.owned.arrowBoard;
    expect(parseCareer(JSON.stringify(old))?.owned).toEqual({ ...makeKit(save.owned), arrowBoard: 0 });
  });
});
