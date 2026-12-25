import { UPKEEP, type PlayResult } from '../core/career/money';
import type { Level } from '../core/model/level';
import type { Plan } from '../core/model/plan';
import type { PlanScore } from '../core/scoring/score';
import { phaseBackground } from '../render/phasePattern';
import { el, tip, tooltip } from '../ui/dom';
import { ask, binderClip } from '../ui/paper';
import { costTips, fmtLen, fmtMoney, fmtShare, plural } from './playView';

/** The results of a test, as papers on the desk: the bill, what to do next, and how each phase went. */

type CostKey = Exclude<keyof PlanScore['costs'], 'total'>;

/** What the job was charged for: setting up first, then the biggest first. What cost nothing is left out. */
export function costLines(costs: PlanScore['costs']): { key: CostKey; amount: number }[] {
  const keys: CostKey[] = ['setup', 'crews', 'paving', 'devices', 'signs', 'lines', 'delay', 'safety', 'incidents'];
  return keys
    .map((key) => ({ key, amount: Math.round(costs[key]) }))
    .filter((c) => c.amount > 0)
    .sort((a, b) => Number(b.key === 'setup') - Number(a.key === 'setup') || b.amount - a.amount);
}

/** How the test went, in a couple of words and one sentence. `upkeep` is what a career's equipment costs to keep for this job. */
export function verdict(level: Level, score: PlanScore, upkeep = 0): { title: string; line: string } {
  if (!score.passed) return { title: score.unassigned > 0 ? 'Not Finished' : 'Plan Failed', line: "A plan that doesn't work earns nothing. Here is why:" };
  const pay = fmtMoney(level.scoring.pay);
  const makes = score.profit - upkeep;
  if (makes > 0) return { title: `You Make ${fmtMoney(makes)}`, line: `The job pays ${pay} and this plan costs ${fmtMoney(score.costs.total)}${upkeep > 0 ? `, plus ${fmtMoney(upkeep)} upkeep` : ''}. Make it cheaper to keep more.` };
  if (upkeep > 0) return { title: 'No Profit', line: `This plan costs ${fmtMoney(score.costs.total)}, plus ${fmtMoney(upkeep)} upkeep, and the job only pays ${pay}.` };
  return { title: 'No Profit', line: `This plan costs ${fmtMoney(score.costs.total)}, and the job only pays ${pay}.` };
}

export interface ResultActions {
  back: () => void;
  again: () => void;
  /** Career jobs with a test that works. It may lose money. */
  handIn?: () => void;
}

/** The career job a result is for: the number on its form, and what the test means for the contract. */
export interface ResultJob {
  number: string;
  result: PlayResult;
  /** What your equipment costs to keep, for this job. */
  upkeep: number;
}

type Row = [label: HTMLElement | string, amount: string, cls?: string];
const bill = (...rows: Row[]): HTMLElement => el('table', { class: 'bill' }, el('tbody', {}, ...rows.map(([label, amount, cls]) => el('tr', { class: cls ?? '' }, el('th', { scope: 'row' }, label), el('td', { class: 'handwritten' }, amount)))));

const upkeepTip = (): HTMLElement => tip('Upkeep', [`Keeping your equipment running costs ${UPKEEP * 100}% of its price for every job you hand in.`, 'What you started with is free to keep. Sell what you do not use to pay less.']);

/** What handing the contract in pays now, or why it doesn't pay yet. */
function paidPart({ result: r }: ResultJob, score: PlanScore): HTMLElement[] {
  const head = el('h3', {}, 'What You Are Paid');
  const p = r.payout;
  if (!p) return [head, el('p', {}, "Nothing yet. A plan that fails can't be handed in, but testing costs you nothing.")];
  // The same plan tested again is not a new best, but it isn't worth less either.
  const earlier = r.outcome !== 'newBest' && !(score.passed && p.cost === Math.round(score.costs.total));
  return [
    head,
    ...(earlier ? [el('p', {}, 'Your cheapest test still counts. This is what that one pays.')] : []),
    bill(
      ['Contract Pays', fmtMoney(p.pay)],
      [earlier ? 'Your Cheapest Plan Cost' : 'Your Plan Cost', `− ${fmtMoney(p.cost)}`],
      ...(p.upkeep > 0 ? [[tooltip(el('span', { class: 'explained', tabindex: '0' }, 'Upkeep'), upkeepTip, 'left'), `− ${fmtMoney(p.upkeep)}`] as Row] : []),
      [p.earned < 0 ? 'You Lose' : 'You Get', fmtMoney(Math.abs(p.earned)), 'grand'],
    ),
  ];
}

/** What to do now. One main button: hand it in if it pays, otherwise back to planning. */
function nextPaper(score: PlanScore, best: number | null, actions: ResultActions, job?: ResultJob): HTMLElement {
  const button = (label: string, cls: string, run: () => void): HTMLElement => {
    const b = el('button', { class: cls }, label);
    b.addEventListener('click', run);
    return b;
  };
  let title: string;
  let about: string;
  const earned = job?.result.payout?.earned ?? 0;
  const losing = actions.handIn !== undefined && earned <= 0;
  if (losing) {
    title = 'Make It Cheaper';
    about = `This contract ${earned < 0 ? `would lose you ${fmtMoney(-earned)}` : 'would make you nothing'} as it stands. Change the plan and test it again, or hand it in anyway to get it off the board.`;
  } else if (actions.handIn) {
    title = 'Hand It In, or Make It Cheaper';
    about = 'You can test as often as you like. Your cheapest test counts, and a contract pays once.';
  } else {
    title = score.passed ? 'Make It Cheaper' : 'Fix the Plan';
    about = `Change the plan and test it again${job ? ', as often as you like. You lost nothing' : ''}.`;
  }
  return el(
    'section',
    { class: 'paper yellow result-next' },
    el('h2', {}, title),
    el('p', {}, about),
    ...(actions.handIn && !losing ? [button('Hand In and Get Paid', 'paper-btn main', actions.handIn)] : []),
    button('Back to Planning', `paper-btn${actions.handIn && !losing ? '' : ' main'}`, actions.back),
    ...(actions.handIn && losing ? [button(earned < 0 ? 'Hand In at a Loss' : 'Hand In Anyway', 'paper-btn', actions.handIn)] : []),
    button('Watch Again', 'text-btn', actions.again),
    ...(!job && best !== null ? [el('p', { class: 'result-best' }, 'The most you have made on this job: ', el('b', {}, fmtMoney(best)))] : []),
  );
}

/** Every number of every phase, for those who want them. */
function phaseTable(level: Level, plan: Plan, score: PlanScore): HTMLElement {
  const both = (f: (i: 0 | 1) => string, bad?: (i: 0 | 1) => boolean): HTMLElement[] => ([0, 1] as const).map((i) => el('td', { class: `handwritten${bad?.(i) ? ' bad' : ''}` }, f(i)));
  const heads = (...labels: string[]): HTMLElement[] => labels.map((l) => el('th', { scope: 'col' }, l));
  const short = level.directionNames.map((n) => `${n.slice(0, 1)}B`);
  return el(
    'table',
    { class: 'phase-table' },
    el('thead', {}, el('tr', {}, ...heads('Phase', 'Days', ...short.map((d) => `Delay ${d}`), ...short.map((d) => `Queue ${d}`), ...short.map((d) => `Through ${d}`), 'Delay Cost', ...short.map((d) => `Off Road ${d}`)))),
    el(
      'tbody',
      {},
      ...score.outcomes.map((o) => {
        const d = o.summary.dirs;
        return el(
          'tr',
          {},
          el('th', { scope: 'row' }, el('span', { class: 'swatch', style: `background:${phaseBackground(o.phase)}` }), plan.phases[o.phase].name),
          el('td', { class: 'handwritten' }, `${o.days}`),
          ...both((i) => `+${Math.round(o.addedDelay[i])} s`),
          ...both((i) => fmtLen(d[i].maxQueue)),
          ...both(
            (i) => (d[i].gridlock ? 'Stuck' : `${Math.floor(d[i].throughput * 100)}%`),
            (i) => d[i].gridlock || d[i].throughput < level.scoring.minThroughput,
          ),
          el('td', { class: 'handwritten' }, fmtMoney(o.delayCost)),
          ...both((i) => fmtShare(o.refuge[i])),
        );
      }),
    ),
  );
}

function phasesPaper(level: Level, plan: Plan, score: PlanScore): HTMLElement {
  const [biggest] = costLines(score.costs).filter((c) => c.key !== 'setup');
  const more = el('button', { class: 'text-btn' }, 'More Details');
  more.addEventListener('click', () =>
    ask(
      'Every Phase in Numbers',
      [
        phaseTable(level, plan, score),
        el('ul', {}, el('li', {}, 'Delay is added to each car, above today\'s road. Queue is the longest line of cars at the busiest time.'), el('li', {}, 'Through is the share of traffic that got past.'), el('li', {}, 'Off Road is the share of broken-down cars that reach a shoulder or a pull-off.')),
      ],
      { label: 'Close', run: () => {} },
      undefined,
      'wide',
    ),
  );
  return el(
    'section',
    { class: 'paper result-phases' },
    el('div', { class: 'result-head' }, el('h2', {}, 'How the Phases Went'), more),
    el(
      'table',
      {},
      el('thead', {}, el('tr', {}, ...['Phase', 'Added Delay per Car', 'Longest Queue'].map((h) => el('th', { scope: 'col' }, h)))),
      el(
        'tbody',
        {},
        ...score.outcomes.map((o) =>
          el(
            'tr',
            { class: o.problems.length ? 'bad' : '' },
            el('th', { scope: 'row' }, el('span', { class: 'swatch', style: `background:${phaseBackground(o.phase)}` }), `${o.phase + 1}${o.problems.length ? ' ✗ Failed' : ''}`),
            el('td', { class: 'handwritten' }, `${Math.round(Math.max(...o.addedDelay))} s`),
            el('td', { class: 'handwritten' }, Math.max(...o.summary.dirs.map((d) => d.maxQueue)) > 0 ? fmtLen(Math.max(...o.summary.dirs.map((d) => d.maxQueue))) : 'None'),
          ),
        ),
      ),
    ),
    ...(biggest ? [el('p', {}, 'Biggest cost after setup: ', el('b', {}, `${costTips(level)[biggest.key].label.toLowerCase()}, ${fmtMoney(biggest.amount)}`), '.')] : []),
  );
}

export function renderResults(level: Level, plan: Plan, score: PlanScore, best: number | null, actions: ResultActions, job?: ResultJob): HTMLElement {
  const { title, line } = verdict(level, score, job?.upkeep);
  const tips = costTips(level);
  const label = (key: keyof PlanScore['costs'], text: string): HTMLElement => tooltip(el('span', { class: 'explained', tabindex: '0' }, text), tips[key].tip, 'left');
  return el(
    'div',
    { class: `results on-paper${job ? '' : ' short'}` },
    el(
      'section',
      { class: 'paper result-bill', 'aria-label': 'Results' },
      binderClip(),
      el('div', { class: 'paper-head' }, el('span', {}, job ? 'Invoice' : 'Test Results'), el('span', { class: 'handwritten' }, job ? job.number : 'Free Play')),
      el('div', { class: 'result-verdict' }, el('h2', {}, title), el('p', {}, line)),
      ...(score.problems.length ? [el('ul', { class: 'result-problems' }, ...score.problems.map((p) => el('li', {}, p)))] : []),
      el('h3', {}, 'What the Job Cost'),
      bill(
        ...costLines(score.costs).map((c): Row => [label(c.key, c.key === 'setup' ? `Setting Up ${plural(score.outcomes.length, 'Phase')}` : tips[c.key].label), fmtMoney(c.amount)]),
        [label('total', `Total, ${plural(score.days, 'Working Day')}`), fmtMoney(score.costs.total), 'total'],
      ),
      ...(job ? paidPart(job, score) : []),
    ),
    el('div', { class: 'result-side' }, nextPaper(score, best, actions, job), ...(score.outcomes.length ? [phasesPaper(level, plan, score)] : [])),
  );
}
