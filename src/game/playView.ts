import type { Level } from '../core/model/level';
import type { Plan } from '../core/model/plan';
import type { PhaseOutcome, PlanScore } from '../core/scoring/score';
import type { PlayResult } from '../core/career/money';
import { mToFt } from '../core/units';
import { phaseColor } from '../render/colors';
import { el, tip, tooltip } from '../ui/dom';
import type { PlayRun } from './play';

/** DOM for playing a plan: progress in the side panel, a banner, and the results card. */

const fmtFt = (m: number): string => `${Math.round(mToFt(m)).toLocaleString()} ft`;
const fmtLen = (m: number): string => (m <= 0 ? '–' : mToFt(m) >= 2640 ? `${(mToFt(m) / 5280).toFixed(2)} mi` : fmtFt(m));
const fmtMoney = (n: number): string => `$${Math.round(n).toLocaleString()}`;
/** Star limits: to the nearest $100, so a limit of $30,500 does not read as $31k. */
const fmtK = (n: number): string => `$${(Math.round(n / 100) / 10).toLocaleString()}k`;
const fmtClock = (t: number): string => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
/** A share as a percentage, never rounded up to a certainty it isn't. */
export const fmtShare = (x: number): string => `${x < 0.995 ? Math.min(99, Math.round(x * 100)) : 100}%`;
const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

export function starsText(stars: number): string {
  return '★'.repeat(stars) + '☆'.repeat(3 - stars);
}

/** One line for a finished phase: added delay, queues, cost. */
function outcomeLine(o: PhaseOutcome): string {
  const d = o.summary.dirs;
  const queue = Math.max(d[0].maxQueue, d[1].maxQueue);
  const q = queue > 0 ? `longest queue ${fmtLen(queue)}` : 'no queue';
  return `+${Math.round(o.addedDelay[0])} s / +${Math.round(o.addedDelay[1])} s per car · ${q} · ${fmtMoney(o.delayCost)}`;
}

const basePercent = (play: PlayRun): number => play.groupProgress * 100;

/** How each direction's breakdown is getting on, for the banner. */
function breakdownNews(play: PlayRun): string {
  const words = { limping: 'is limping along, looking for somewhere to pull off', pulledOff: 'got off the road', blocking: 'is stuck in a lane' };
  const log = play.run.sim.incidentLog.map((r) => `${play.level.directionNames[r.dir > 0 ? 0 : 1].toLowerCase()} car ${words[r.outcome]}`);
  return log.length ? `. Breakdowns: ${log.join('; ')}` : '';
}

/** Where the play is up to, in words, for the banner over the road. */
export function bannerText(play: PlayRun): string {
  if (play.stage === 'baseline') return `Measuring today's traffic for comparison (${play.periodLabel.toLowerCase()})… ${Math.round(basePercent(play))}%`;
  if (play.stage === 'done') return 'Done';
  const name = play.plan.phases[play.order[play.index]].name;
  const of = `${name} (${play.index + 1} of ${play.order.length})`;
  const run = play.run;
  if (play.test === 'stuck') return `${of}: working out what a car stuck in a lane would cost… ${Math.round(run.progress * 100)}%`;
  if (run.warmingUp) return `${of}: filling the road with traffic… ${Math.round((run.sim.steps / run.warmSteps) * 100)}%`;
  const measured = (run.sim.steps - run.warmSteps) * run.cfg.dt;
  const total = (run.totalSteps - run.warmSteps) * run.cfg.dt;
  const where = play.stepCount > 1 ? `${play.periodLabel.toLowerCase()} (${play.step + 1} of ${play.stepCount})` : play.periodLabel.toLowerCase();
  const when = play.test === 'typical' ? `${where}, with a breakdown in each direction` : where;
  return `${of}: ${when}, ${fmtClock(measured)} of ${fmtClock(total)}${play.skipping ? ' (skipping)' : ''}${play.test === 'typical' ? breakdownNews(play) : ''}`;
}

/** Progress for the side panel: the comparison run, then each phase. */
export function renderPlayProgress(container: HTMLElement, play: PlayRun): void {
  const rows: HTMLElement[] = [];
  const row = (swatch: string, title: string, status: string, cls: string): HTMLElement =>
    el('div', { class: `play-row ${cls}` }, el('span', { class: 'swatch', style: swatch }), el('span', { class: 'grow' }, el('b', {}, title), el('br'), el('span', { class: 'muted' }, status)));

  rows.push(
    row(
      'background:#5d6066',
      "Today's traffic",
      play.stage === 'baseline' ? `measuring ${Math.round(basePercent(play))}%` : `delay ${play.baseline?.delay.map((b) => `${b.toFixed(0)} s`).join(' / ')} per car (not charged)`,
      play.stage === 'baseline' ? 'running' : 'done',
    ),
  );
  play.order.forEach((p, i) => {
    const phase = play.plan.phases[p];
    const done = play.outcomes.find((o) => o.phase === p);
    const running = play.stage === 'phase' && play.index === i;
    const status = done
      ? `${done.problems.length ? '✗ ' : '✓ '}${outcomeLine(done)}`
      : running
        ? `${play.stepCount > 1 ? `${play.periodLabel.toLowerCase()}: ` : ''}${play.test === 'normal' ? '' : 'breakdown test, '}${play.run.warmingUp ? 'filling the road' : 'measuring'} ${Math.round(play.groupProgress * 100)}%`
        : 'waiting';
    rows.push(row(`background:${phaseColor(p)}`, phase.name, status, done ? (done.problems.length ? 'failed' : 'done') : running ? 'running' : 'waiting'));
  });
  const skipped = play.plan.phases.length - play.order.length;
  if (skipped > 0) rows.push(el('p', { class: 'muted' }, `${plural(skipped, 'phase')} with no work ${skipped === 1 ? 'is' : 'are'} skipped.`));
  container.replaceChildren(...rows);
}

/** What each part of the score means and how it is worked out, from the level's prices. */
export function costTips(level: Level): Record<keyof PlanScore['costs'], { label: string; tip: () => HTMLElement }> {
  const c = level.costs;
  const s = c.safetyPerEvent;
  const perSqFt = (c.tempPavingPerSqm / 10.7639).toFixed(2);
  return {
    setup: {
      label: 'Phase setup',
      tip: () =>
        tip('Phase setup', [
          `Each phase with work costs ${fmtMoney(c.setupPerPhase)} to set up: moving crews and equipment, and putting out and picking up traffic control.`,
          `Night and round-the-clock phases cost ${Math.round(c.nightPremium * 100)}% more.`,
          'Phases with no work are free.',
        ]),
    },
    paving: {
      label: 'Temporary paving',
      tip: () =>
        tip('Temporary paving', [
          `${fmtMoney(c.tempPavingPerSqm)} per square meter (about $${perSqFt} per sq ft), to build it and take it away again.`,
          'Only bare ground is charged: paving over road or shoulder that is already there is free.',
        ]),
    },
    devices: {
      label: 'Drums and barriers',
      tip: () =>
        tip('Drums and barriers', [
          `Drums cost ${fmtMoney(c.devicePerFt.drum)} and concrete barrier ${fmtMoney(c.devicePerFt.barrier)} per foot of line. Cones are free.`,
          'A line kept in the same place through several phases is only bought once.',
        ]),
    },
    signs: {
      label: 'Signs and boards',
      tip: () =>
        tip('Signs and boards', [
          `Road work ahead sign ${fmtMoney(c.signEach.warning)}, arrow board ${fmtMoney(c.signEach.arrow)}, reduced speed sign ${fmtMoney(c.signEach.speed)}.`,
          'The same sign in the same place in several phases is only bought once.',
        ]),
    },
    lines: {
      label: 'Line painting',
      tip: () =>
        tip('Line painting', [
          `Moving a lane means painting temporary lines along its new path and grinding off the old ones: $${c.lineMovePerFt.toFixed(2)} per foot of line, about ${fmtMoney(c.lineMovePerFt * 5280)} per mile.`,
          'Charged each time a lane moves: when a phase shifts it, when a later phase moves it again, and when it goes back at the end.',
          'A lane kept in the same place from one phase to the next needs no new lines.',
        ]),
    },
    delay: {
      label: 'Driver delay',
      tip: () =>
        tip('Driver delay', [
          `Extra time drivers lose compared with today's road, at ${fmtMoney(c.valueOfTimePerVehHour)} per vehicle-hour.`,
          'Counted for every vehicle on every working day, hour by hour: rush hours count the most, nights the least.',
        ]),
    },
    safety: {
      label: 'Safety',
      tip: () =>
        tip('Safety', [
          "Near misses the work zone causes, above what today's road already has:",
          [`Hard braking: ${fmtMoney(s.hardBraking)} each`, `Last-moment forced merge: ${fmtMoney(s.mergeConflict)} each`, `Tailgating: $${s.closeFollowing.toFixed(2)} each`],
          `Also the danger to workers from traffic passing close by: $${c.workerExposurePerVehKm.toFixed(2)} per vehicle-km, less behind drums or barrier and at lower speeds.`,
        ]),
    },
    incidents: {
      label: 'Breakdowns',
      tip: () =>
        tip('Breakdowns', [
          `The expected cost of vehicles breaking down. About ${level.incidents.perHourAtDesign} breakdowns an hour at busy times, ${level.incidents.workZoneFactor}× as often where work is going on.`,
          'A failing car limps along looking for room to get off the road: a shoulder or an emergency pull-off. One that makes it causes little trouble and costs nothing here.',
          `One that doesn't blocks its lane until it is towed. That costs ${fmtMoney(c.stuckCar)} for the tow, police and crash risk, plus the delay behind it.`,
          'Add pull-offs with the Pave tool where work takes away the shoulder.',
        ]),
    },
    total: {
      label: 'Total',
      tip: () => tip('Total', ['Everything above added up. Lower is better: it decides your stars.']),
    },
  };
}

/** A two-column table of the score's costs, each row explained in a tooltip. */
export function costTable(level: Level, costs: PlanScore['costs'], withTotal = false): HTMLElement {
  const tips = costTips(level);
  const keys: (keyof PlanScore['costs'])[] = ['setup', 'paving', 'devices', 'signs', 'lines', 'delay', 'safety', 'incidents'];
  if (withTotal) keys.push('total');
  return el(
    'table',
    { class: 'facts' },
    el(
      'tbody',
      {},
      ...keys.map((k) => el('tr', { class: k === 'total' ? 'total-row' : '' }, tooltip(el('th', {}, tips[k].label), tips[k].tip, 'left'), el('td', {}, fmtMoney(costs[k])))),
    ),
  );
}

/** What handing the contract in pays after this play, or why there is nothing to hand in yet. */
function payoutBox(r: PlayResult): HTMLElement {
  const why =
    r.outcome === 'failed'
      ? 'This plan did not get the job done, so the client would not pay for it. It cost you nothing: change the plan and play again.'
      : r.outcome === 'noStars'
        ? 'The job got done, but it cost more than the 1-star limit, so the client would not pay for it. It cost you nothing: try a cheaper plan.'
        : r.outcome === 'notBest'
          ? 'An earlier play did better, so that one still counts.'
          : '';
  if (!r.best || !r.payout) return el('div', { class: 'payout none' }, el('h3', {}, 'Nothing to hand in yet'), el('p', {}, why));
  const p = r.payout;
  const line = (label: string, value: string, cls = ''): HTMLElement => el('tr', { class: cls }, el('th', {}, label), el('td', {}, value));
  const rows = [
    line('Contract pay', fmtMoney(p.pay)),
    line('Your plan cost', `− ${fmtMoney(p.cost)}`),
    line('Profit', fmtMoney(p.profit)),
    ...p.bonuses.map((b) => line(`${starsText(b.stars)} bonus`, `+ ${fmtMoney(b.amount)}`)),
    line('Paid if you hand in now', fmtMoney(p.earned), 'total-row'),
  ];
  return el(
    'div',
    { class: 'payout' },
    el('h3', {}, r.outcome === 'newBest' ? 'Ready to hand in' : `Your best play still counts: ${starsText(r.best.stars)}`),
    ...(why ? [el('p', {}, why)] : []),
    el('table', { class: 'facts' }, el('tbody', {}, ...rows)),
    el('p', { class: 'muted' }, 'A contract pays once. Hand it in now, or keep improving first: your best play is the one that counts.'),
  );
}

/** The results card shown over the road when a play finishes. In a career job it also shows what handing it in pays. */
export function renderResults(
  level: Level,
  plan: Plan,
  score: PlanScore,
  best: { stars: number; total: number } | null,
  actions: { back: () => void; again: () => void; /** Career jobs with a play worth handing in. */ handIn?: () => void },
  career?: PlayResult,
): HTMLElement {
  const [one, two, three] = level.scoring.starCosts;
  const title = score.passed ? (score.stars > 0 ? 'Project complete' : 'Project complete, but too costly for a star') : score.unassigned > 0 ? 'Project not finished' : 'Plan failed';

  const dirs = level.directionNames.map((n) => n.slice(0, 1) + 'B');
  const pair = (f: (i: 0 | 1) => string, bad?: (i: 0 | 1) => boolean): HTMLElement[] =>
    [0, 1].map((i) => el('td', { class: bad?.(i as 0 | 1) ? 'bad' : '' }, f(i as 0 | 1)));
  const table = el(
    'table',
    { class: 'readout results-table' },
    el(
      'thead',
      {},
      el(
        'tr',
        {},
        el('th', {}, 'Phase'),
        el('th', {}, 'Days'),
        ...dirs.map((d) => el('th', {}, `Delay ${d}`)),
        ...dirs.map((d) => el('th', {}, `Queue ${d}`)),
        ...dirs.map((d) => el('th', {}, `Through ${d}`)),
        el('th', {}, 'Delay cost'),
        tooltip(el('th', {}, 'Off road'), () => tip('Breakdowns that get off the road', [`Of cars that break down, the share that reach a shoulder or a pull-off instead of getting stuck in a lane: ${level.directionNames.map((n) => n.toLowerCase()).join(' / ')}.`])),
      ),
    ),
    el(
      'tbody',
      {},
      ...score.outcomes.map((o) => {
        const d = o.summary.dirs;
        return el(
          'tr',
          {},
          el('th', {}, el('span', { class: 'swatch', style: `background:${phaseColor(o.phase)}` }), ` ${plan.phases[o.phase].name}`),
          el('td', {}, `${o.days}`),
          ...pair((i) => `+${Math.round(o.addedDelay[i])} s`),
          ...pair((i) => fmtLen(d[i].maxQueue)),
          ...pair(
            (i) => (d[i].gridlock ? 'GRIDLOCK' : `${Math.floor(d[i].throughput * 100)}%`),
            (i) => d[i].gridlock || d[i].throughput < level.scoring.minThroughput,
          ),
          el('td', {}, fmtMoney(o.delayCost)),
          el('td', {}, o.refuge.map(fmtShare).join(' / ')),
        );
      }),
    ),
  );

  const back = el('button', { class: 'btn' }, actions.handIn ? 'Keep improving' : 'Back to planning');
  back.addEventListener('click', actions.back);
  const again = el('button', { class: 'btn' }, 'Watch again');
  again.addEventListener('click', actions.again);
  const handIn = el('button', { class: 'btn primary' }, `Hand in and get paid ${fmtMoney(career?.payout?.earned ?? 0)}`);
  if (actions.handIn) handIn.addEventListener('click', actions.handIn);

  return el(
    'div',
    { class: 'results' },
    el('div', { class: `stars${score.passed ? '' : ' none'}` }, starsText(score.stars)),
    el('h2', {}, title),
    el('div', { class: 'total' }, fmtMoney(score.costs.total), el('span', { class: 'muted' }, ` total · ${plural(score.days, 'working day')}`)),
    ...(career ? [payoutBox(career)] : []),
    ...(actions.handIn ? [el('div', { class: 'row hand-in' }, handIn)] : []),
    costTable(level, score.costs),
    el('p', { class: 'muted' }, 'Hover a cost to see how it is worked out.'),
    el('p', { class: 'muted' }, `★ up to ${fmtK(one)} · ★★ up to ${fmtK(two)} · ★★★ up to ${fmtK(three)}. Delay is counted above what today's road already causes, for every vehicle on every working day.`),
    ...(score.problems.length ? [el('ul', { class: 'problems' }, ...score.problems.map((p) => el('li', {}, p)))] : []),
    score.outcomes.length ? table : el('p', {}, 'Nothing was played.'),
    ...(best ? [el('p', { class: 'muted' }, `Your best on this ${career ? 'job' : 'level'}: ${starsText(best.stars)} ${fmtMoney(best.total)}`)] : []),
    el('div', { class: 'row' }, back, again),
  );
}
