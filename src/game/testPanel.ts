import type { PhaseOutcome } from '../core/scoring/score';
import { coverage, fixedCosts, phaseDays } from '../core/model/planEdit';
import { phaseBackground } from '../render/phasePattern';
import { el, tip, tooltip } from '../ui/dom';
import { binderClip, checkBox } from '../ui/paper';
import { titleCase } from '../ui/words';
import type { PlayRun } from './play';
import { fmtClock, fmtLen, fmtMoney, plural } from './playView';
import { workWords } from './phaseWords';

/** The papers under the road while a plan is tested: what is running now, the cost so far, and the list of phases. */

/** What is being run right now. */
export interface TestNow {
  title: string;
  /** The time of day: "Rush Hour". */
  period: string;
  /** Typed under the bar: the clock, or what is being got ready. */
  clock: string;
  /** How far the bar is (0-1). */
  share: number;
  about: string;
}

export function testNow(play: PlayRun): TestNow {
  const { run } = play;
  const period = titleCase(play.periodLabel);
  if (play.stage === 'done') return { title: 'Test Finished', period: '', clock: '', share: 1, about: '' };
  if (play.stage === 'baseline') {
    return { title: "Today's Traffic", period, clock: `${Math.round(play.groupProgress * 100)}% Done`, share: play.groupProgress, about: 'Measuring the road before any work, to compare your plan with. This goes by fast.' };
  }
  const phase = play.order[play.index];
  const name = play.order.length === play.plan.phases.length ? `Phase ${phase + 1} of ${play.order.length}` : play.plan.phases[phase].name;
  const here = { title: name, period };
  if (play.test === 'stuck') return { ...here, clock: 'Breakdown Check', share: run.progress, about: 'Working out what a car stuck in a lane would cost. This goes by fast.' };
  if (run.warmingUp) return { ...here, clock: 'Filling the Road', share: run.sim.steps / run.warmSteps, about: 'Letting traffic build up first. This is not measured, and goes by fast.' };
  const [done, all] = [run.sim.steps - run.warmSteps, run.totalSteps - run.warmSteps];
  const about = play.skipping ? 'Skipping ahead.' : play.test === 'typical' ? breakdowns(play) : `${workWords(play.level, play.plan, phase)}. ${plural(phaseDays(play.level, play.plan, phase), 'working day')}.`;
  return { ...here, clock: `${fmtClock(done * run.cfg.dt)} of ${fmtClock(all * run.cfg.dt)}`, share: done / all, about };
}

/** How each direction's breakdown is getting on. */
function breakdowns(play: PlayRun): string {
  const words = { limping: 'is looking for somewhere to pull off', pulledOff: 'got off the road', blocking: 'is stuck in a lane' };
  const log = play.run.sim.incidentLog.map((r) => `${play.level.directionNames[r.dir > 0 ? 0 : 1]} car ${words[r.outcome]}.`);
  return log.length ? log.join(' ') : 'The same again, with a car breaking down in each direction.';
}

/** The cost so far: what the plan costs to set up, plus what the finished phases added. */
export function costSoFar(play: PlayRun): number {
  return fixedCosts(play.level, play.plan).total + play.outcomes.reduce((sum, o) => sum + o.delayCost + o.safetyCost + o.incidentCost, 0);
}

/** What would be left of the job's pay, after upkeep, if nothing more were charged, in a sentence. */
export function leftToEarn(play: PlayRun, upkeep = 0): string {
  if (play.outcomes.some((o) => o.problems.length)) return 'A phase failed, so this plan earns nothing.';
  if (coverage(play.level, play.plan).unassigned.length) return 'Some work is in no phase, so this plan earns nothing.';
  const { pay } = play.level.scoring;
  const left = pay - costSoFar(play) - upkeep;
  const pays = `The job pays ${fmtMoney(pay)}${upkeep > 0 ? ` and upkeep is ${fmtMoney(upkeep)}` : ''}`;
  return left > 0 ? `${pays}, so ${fmtMoney(left)} is left for you so far.` : upkeep > 0 ? `${pays}, so nothing is left for you.` : `That is more than the ${fmtMoney(pay)} the job pays.`;
}

/** Both directions' numbers for a finished phase. */
const outcomeLines = (play: PlayRun, o: PhaseOutcome): string[] => [
  ...play.level.directionNames.map((name, i) => `${name}: ${Math.round(o.addedDelay[i])} seconds more delay per car, longest queue ${o.summary.dirs[i].maxQueue > 0 ? fmtLen(o.summary.dirs[i].maxQueue) : 'none'}.`),
  `Delay, safety and breakdowns: ${fmtMoney(o.delayCost + o.safetyCost + o.incidentCost)}.`,
  ...o.problems.map((p) => `Failed: ${p}.`),
];

export class TestPanel {
  readonly root: HTMLElement;
  private readonly title = el('h2');
  private readonly period = el('span', { class: 'handwritten' });
  private readonly bar = el('div', { class: 'bar-fill' });
  private readonly clock = el('div', { class: 'handwritten test-clock' });
  private readonly about = el('p');
  private readonly cost = el('div', { class: 'handwritten test-total' });
  private readonly left = el('p');
  private readonly list = el('ol', { class: 'test-list' });
  /** What the list shows, so it is only rebuilt when that changes (a tooltip on it stays open). */
  private shown = '';

  constructor(skipPhase: HTMLElement, skipAll: HTMLElement) {
    const costPaper = el('section', { class: 'paper yellow test-cost' }, el('h2', {}, 'Cost So Far'), this.cost, this.left);
    tooltip(costPaper, () => tip('Cost So Far', ['What the plan costs to build is counted from the start.', 'Driver delay, safety and breakdowns are added as each phase finishes.']));
    this.root = el(
      'div',
      { class: 'test-papers on-paper play-only' },
      el('section', { class: 'paper test-now', 'aria-label': 'Running now' }, el('div', { class: 'test-head' }, this.title, this.period), el('div', { class: 'bar' }, this.bar), this.clock, this.about),
      costPaper,
      el('section', { class: 'test-board', 'aria-label': 'Progress' }, binderClip(), el('div', { class: 'paper' }, this.list, el('div', { class: 'test-skip' }, skipPhase, skipAll))),
    );
  }

  update(play: PlayRun, upkeep = 0): void {
    const now = testNow(play);
    this.title.textContent = now.title;
    this.period.textContent = now.period;
    this.bar.style.width = `${(Math.min(1, now.share) * 100).toFixed(1)}%`;
    this.clock.textContent = now.clock;
    this.about.textContent = now.about;
    this.cost.textContent = fmtMoney(costSoFar(play));
    this.left.textContent = leftToEarn(play, upkeep);
    this.updateList(play);
  }

  private updateList(play: PlayRun): void {
    const percent = `${Math.round(play.groupProgress * 100)}% Done`;
    const base = play.stage === 'baseline' ? null : play.baseline;
    const rows: { name: string; swatch?: string; detail: string; state: 'running' | 'done' | 'failed' | 'waiting'; about: string[] }[] = [
      {
        name: "Today's Traffic",
        detail: base ? `${Math.round(Math.max(...base.delay))} Seconds Delay per Car` : percent,
        state: base ? 'done' : 'running',
        about: ['The road as it is now. Only delay your plan adds to this is charged.'],
      },
      ...play.order.map((p, i) => {
        const o = play.outcomes.find((x) => x.phase === p);
        const running = play.stage === 'phase' && play.index === i;
        return {
          name: play.plan.phases[p].name,
          swatch: phaseBackground(p),
          detail: o ? (o.problems.length ? '✗ Failed' : `+${Math.round(Math.max(...o.addedDelay))} Seconds per Car`) : running ? `${titleCase(play.periodLabel)}, ${percent}` : 'Waiting',
          state: o ? (o.problems.length ? ('failed' as const) : ('done' as const)) : running ? ('running' as const) : ('waiting' as const),
          about: o ? outcomeLines(play, o) : [workWords(play.level, play.plan, p)],
        };
      }),
    ];
    const states = rows.map((r) => r.state).join();
    if (states !== this.shown) {
      this.shown = states;
      this.list.replaceChildren(
        ...rows.map((r) =>
          tooltip(
            el('li', { class: r.state, ...(r.state === 'running' ? { 'aria-current': 'step' } : {}) }, checkBox(r.state === 'done'), ...(r.swatch ? [el('span', { class: 'swatch', style: `background:${r.swatch}` })] : []), el('b', {}, r.name), el('span', { class: 'detail' })),
            () => tip(r.name, r.about),
            'left',
          ),
        ),
      );
      // Keep the running phase in view on a long list.
      const now = this.list.querySelector<HTMLElement>('.running');
      if (now) this.list.scrollTop = now.offsetTop - this.list.offsetTop - now.offsetHeight;
    }
    this.list.querySelectorAll('.detail').forEach((d, i) => (d.textContent = rows[i].detail));
  }
}
