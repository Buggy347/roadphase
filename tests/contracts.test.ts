import { describe, expect, it } from 'vitest';
import { BOARD_SIZE, PER_KIND, canTake, changeOffer, fillBoard, parseOffer, turnBoard, type BoardState, type Offer } from '../src/core/career/contracts';
import { KIT, kitNeeded, makeKit, startingKit, type Kit } from '../src/core/career/kit';
import { newCareer } from '../src/core/career/money';
import { ruleProblems } from '../src/core/model/rules';
import { workZones } from '../src/core/model/plan';
import { coverage, newPlan } from '../src/core/model/planEdit';
import { SurfaceMap } from '../src/core/geometry/crossSection';
import { Rng } from '../src/core/sim/rng';
import { JOB_KINDS, shoulderWidth } from '../src/levels/careerLevels';
import { CATALOGUE, VARIANTS, contractJob, variantById, variantLevel, type Variant } from '../src/levels/jobs';
import { referencePlans } from './fixtures/jobPlans';

const kitOf = (o: Offer): Kit => makeKit((variantById(o.variant) as Variant).kit);
const kindOf = (o: Offer): string => (variantById(o.variant) as Variant).spec.kind;
const start = (seed: number): BoardState => fillBoard(newCareer(), CATALOGUE, new Rng(seed));
/** Everything there is to own. */
const allKit = makeKit({ cone: 5000, barrier: 500, warningSign: 2, lightTowers: 1, paver: 1, lineTruck: 1 });

function checkBoard(s: BoardState, words: string): void {
  expect(s.board.length, words).toBe(BOARD_SIZE);
  expect(new Set(s.board.map((o) => o.id)).size, words).toBe(BOARD_SIZE);
  expect(new Set(s.board.map((o) => o.variant)).size, words).toBe(BOARD_SIZE);
  for (const kind of JOB_KINDS) expect(s.board.filter((o) => kindOf(o) === kind).length, `${words}: ${kind}`).toBeLessThanOrEqual(PER_KIND);
  expect(s.board.some((o) => canTake(kitOf(o), s.owned)), `${words}: nothing to take`).toBe(true);
}

describe('the versions of each job', () => {
  it('there are plenty of each kind, all different', () => {
    for (const kind of JOB_KINDS) expect(VARIANTS.filter((v) => v.spec.kind === kind).length, kind).toBeGreaterThanOrEqual(20);
    expect(new Set(VARIANTS.map((v) => v.id)).size).toBe(VARIANTS.length);
    expect(new Set(VARIANTS.map((v) => JSON.stringify(v.spec))).size).toBe(VARIANTS.length);
  });

  it('some have a wide shoulder: enough to turn up now and then, on the kinds of work where it helps', () => {
    for (const kind of JOB_KINDS) {
      const all = VARIANTS.filter((v) => v.spec.kind === kind);
      const wide = all.filter((v) => v.spec.wideShoulder);
      if (!['pipes', 'resurface', 'squeeze'].includes(kind)) expect(wide, kind).toEqual([]);
      else {
        expect(wide.length / all.length, kind).toBeGreaterThan(0.15);
        expect(wide.length / all.length, kind).toBeLessThan(0.4);
      }
    }
  });

  it('a lane fits on a wide shoulder, and nowhere else', () => {
    for (const v of VARIANTS) {
      const level = variantLevel(v);
      const ground = new SurfaceMap(level.strips);
      const outside = level.lanes.find((l) => l.id === 'eb-out')!;
      const edge = outside.d + outside.width / 2;
      expect(ground.surfaceAt(1300, edge + 0.1), v.id).toBe('shoulder');
      expect(ground.surfaceAt(1300, edge + shoulderWidth(v.spec) + 0.1), v.id).toBe('grass');
      expect(shoulderWidth(v.spec) > outside.width, v.id).toBe(!!v.spec.wideShoulder);
      expect(level.brief.includes('room to move a lane onto it'), v.id).toBe(!!v.spec.wideShoulder);
    }
  });

  it('rebuilding inside lanes needs no paving machine where the shoulder is wide', () => {
    for (const v of VARIANTS.filter((x) => x.spec.kind === 'squeeze')) expect(makeKit(v.kit).paver, v.id).toBe(v.spec.wideShoulder ? 0 : 1);
  });

  it.each(JOB_KINDS)('%s: the required kit is what the good plan uses; every plan can be built and finishes the job', (kind) => {
    for (const v of VARIANTS.filter((x) => x.spec.kind === kind)) {
      const level = variantLevel(v);
      const plans = referencePlans(level, v.spec);
      expect(makeKit(v.kit), v.id).toEqual(kitNeeded(level, plans[0].plan));
      expect(workZones(level, newPlan(level)).length, v.id).toBe(level.workItems.length);
      for (const p of plans) {
        expect(ruleProblems(level, p.plan), `${v.id}: ${p.name}`).toEqual([]);
        expect(coverage(level, p.plan).unassigned, `${v.id}: ${p.name}`).toEqual([]);
      }
    }
  });

  it('pipe repair never needs more than the starting kit, so there is always a job to take', () => {
    for (const v of VARIANTS.filter((x) => x.spec.kind === 'pipes')) expect(canTake(makeKit(v.kit), startingKit()), v.id).toBe(true);
  });
});

describe('names', () => {
  it('odd routes run north-south and even ones east-west, everywhere the job says a direction', () => {
    const seen = new Set<string>();
    for (let seed = 1; seed <= 300; seed++) {
      for (const o of start(seed).board) {
        const n = Number(/^(?:Interstate|US Highway|State Route) (\d+)$/.exec(o.route)?.[1]);
        expect(n, o.route).toBeGreaterThan(0);
        expect(o.northSouth).toBe(n % 2 === 1);
        const job = contractJob(o)!;
        seen.add(job.title);
        expect(job.level.directionNames).toEqual(o.northSouth ? ['Northbound', 'Southbound'] : ['Eastbound', 'Westbound']);
        const words = `${job.level.brief} ${job.level.workItems.map((w) => w.label).join(' ')}`.toLowerCase();
        expect(words).not.toMatch(o.northSouth ? /eastbound|westbound/ : /northbound|southbound/);
        expect(job.title).toContain(o.route);
        expect(job.title).toContain(o.place);
        expect(o.margin).toBeGreaterThanOrEqual(0.1);
        expect(o.margin).toBeLessThanOrEqual(0.25);
        if (job.spec.mph >= 70) expect(o.route).toMatch(/^Interstate/);
        if (job.spec.mph <= 55) expect(o.route).not.toMatch(/^Interstate/);
      }
    }
    expect(seen.size).toBeGreaterThan(1450);
  });
});

describe('the job board', () => {
  it('starts full, with something to take, whatever the dice say', () => {
    for (let seed = 1; seed <= 2000; seed++) checkBoard(start(seed), `seed ${seed}`);
  });

  it('offers every kind of job about as often, and different boards each time', () => {
    const count = new Map<string, number>();
    const boards = new Set<string>();
    for (let seed = 1; seed <= 1000; seed++) {
      const { board } = start(seed);
      boards.add(board.map((o) => o.variant).join());
      for (const o of board) count.set(kindOf(o), (count.get(kindOf(o)) ?? 0) + 1);
    }
    expect(boards.size).toBeGreaterThan(990);
    for (const kind of JOB_KINDS) expect(count.get(kind), kind).toBeGreaterThan(700);
  });

  it('turns over after a hand-in: that contract goes, one or two untaken ones expire, taken ones stay', () => {
    for (let seed = 1; seed <= 300; seed++) {
      // Not the seed the board was made with, or the new contracts would get the same "random" ids.
      const rng = new Rng(seed + 50_000);
      // Own everything in half the careers, so both short and full kits are tried.
      let s: BoardState = seed % 2 ? start(seed) : fillBoard({ ...newCareer(), owned: allKit }, CATALOGUE, rng);
      for (let turn = 0; turn < 12; turn++) {
        const mine = s.board.filter((o) => canTake(kitOf(o), s.owned));
        const [done, kept] = [mine[0], mine[1]];
        s = changeOffer(s, done.id, { taken: true });
        if (kept) s = changeOffer(s, kept.id, { taken: true });
        const before = s;
        s = turnBoard(before, done.id, CATALOGUE, rng);
        const words = `seed ${seed}, turn ${turn}`;
        checkBoard(s, words);
        const left = (o: Offer): boolean => s.board.some((x) => x.id === o.id);
        expect(left(done), words).toBe(false);
        for (const o of before.board.filter((x) => x.taken && x.id !== done.id)) expect(left(o), words).toBe(true);
        const expired = before.board.filter((o) => !o.taken && !left(o)).length;
        const untaken = before.board.filter((o) => !o.taken).length;
        expect(expired, words).toBeGreaterThanOrEqual(Math.min(1, untaken));
        // Never more than two, except to make room for one that can be taken.
        expect(expired, words).toBeLessThanOrEqual(3);
      }
    }
  });

  it('does not bring back a version that was on the board lately', () => {
    const rng = new Rng(5);
    let s: BoardState = fillBoard({ ...newCareer(), owned: allKit }, CATALOGUE, rng);
    const lately: string[] = s.board.map((o) => o.variant);
    for (let turn = 0; turn < 8; turn++) {
      const before = new Set(s.board.map((o) => o.id));
      s = turnBoard(s, s.board[0].id, CATALOGUE, rng);
      for (const o of s.board.filter((x) => !before.has(x.id))) {
        expect(lately.slice(-20)).not.toContain(o.variant);
        lately.push(o.variant);
      }
    }
  });

  it('swaps in a contract you can take when selling equipment leaves none, and otherwise leaves the board alone', () => {
    let tried = 0;
    for (let seed = 1; seed <= 400; seed++) {
      const rich = fillBoard({ ...newCareer(), owned: allKit }, CATALOGUE, new Rng(seed));
      expect(fillBoard(rich, CATALOGUE, new Rng(1))).toBe(rich);
      const poor = { ...rich, owned: startingKit() };
      if (poor.board.some((o) => canTake(kitOf(o), poor.owned))) continue;
      tried++;
      checkBoard(fillBoard(poor, CATALOGUE, new Rng(1)), `seed ${seed}`);
      // With every contract taken, one more is added instead.
      const busy = { ...poor, board: poor.board.map((o) => ({ ...o, taken: true })) };
      const more = fillBoard(busy, CATALOGUE, new Rng(1));
      expect(more.board.slice(0, BOARD_SIZE)).toEqual(busy.board);
      expect(canTake(kitOf(more.board[BOARD_SIZE]), more.owned)).toBe(true);
    }
    expect(tried).toBeGreaterThan(20);
  });

  it('drops contracts for versions that are no longer in the game', () => {
    const s = start(3);
    const old = changeOffer(s, s.board[0].id, { variant: 'pipes-9999' });
    const next = fillBoard(old, CATALOGUE, new Rng(2));
    checkBoard(next, 'after dropping one');
    expect(next.board.some((o) => o.variant === 'pipes-9999')).toBe(false);
  });

  it('taking a job needs every piece of its equipment', () => {
    const need = makeKit({ cone: 200, lightTowers: 1 });
    expect(canTake(need, makeKit({ cone: 200, lightTowers: 1 }))).toBe(true);
    expect(canTake(need, makeKit({ cone: 199, lightTowers: 1 }))).toBe(false);
    expect(canTake(need, makeKit({ cone: 500 }))).toBe(false);
    expect(KIT.cone.start).toBeGreaterThan(0);
  });

  it('reads saved contracts back, and refuses damaged ones', () => {
    const [o] = start(1).board;
    expect(parseOffer(JSON.parse(JSON.stringify(o)))).toEqual(o);
    const played: Offer = { ...o, taken: true, best: { cost: 30_000 } };
    expect(parseOffer(JSON.parse(JSON.stringify(played)))).toEqual(played);
    for (const bad of [null, 'x', { ...o, route: 5 }, { ...o, margin: 9 }, { ...o, taken: 'yes' }, { ...o, best: { cost: 'free' } }]) expect(parseOffer(bad)).toBeNull();
  });
});
