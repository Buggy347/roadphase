import type { Level } from '../core/model/level';
import type { Plan } from '../core/model/plan';
import {
  baselineAll,
  baselineRun,
  canGetStuck,
  noBaseline,
  phaseNet,
  phaseOutcome,
  phasePeriods,
  phaseRun,
  playablePhases,
  refugeChance,
  scorePlan,
  todaysNet,
  type Baseline,
  type IncidentTest,
  type PeriodResult,
  type PhaseOutcome,
  type PlanScore,
} from '../core/scoring/score';
import type { SimConfig } from '../core/sim/config';
import type { PhaseSummary } from '../core/sim/metrics';
import type { PhaseRun } from '../core/sim/runPhase';

/**
 * Playing a plan: measure the existing road at each traffic level of the day
 * (for comparison), then run each phase that has work, in order, once for every
 * period of the day its crew works in. Each of those is run normally, then again
 * with a vehicle breaking down in each direction and limping for somewhere to
 * pull off (to watch; dropped when skipping), then, where cars can get stuck,
 * once more with one stuck in a lane each way, to price breakdowns. Warm-ups,
 * the comparison and stuck runs go by fast; the measured part of the others
 * plays at the chosen speed unless skipped. The result is the same however it
 * is watched, and matches evaluatePlan().
 */
export type PlayStage = 'baseline' | 'phase' | 'done';

/** Steps run between checks of the clock while fast-forwarding. */
const CHUNK = 40;

interface Job {
  stage: 'baseline' | 'phase';
  /** Position in `order` (phases only). */
  index: number;
  /** Position among the periods of this stage's group. */
  step: number;
  period: number;
  test: RunKind;
  /** Position among the runs of this period, and how many there are. */
  sub: number;
  subs: number;
}

/** A normal run, one with a breakdown to watch, or one with a car stuck in a lane. */
export type RunKind = 'normal' | IncidentTest;

export class PlayRun {
  readonly plan: Plan;
  readonly order: number[];
  stage: PlayStage;
  /** Position in `order` of the phase being run. */
  index = 0;
  /** Which period of the day (within the phase, or the comparison runs) is running. */
  step = 0;
  /** Which run of the period this is. */
  test: RunKind = 'normal';
  run: PhaseRun;
  baseline: Baseline | null;
  readonly outcomes: PhaseOutcome[] = [];
  score: PlanScore | null = null;
  /** Fast-forward the current phase, or everything left. */
  skipping: 'phase' | 'all' | null = null;
  private acc = 0;
  private jobs: Job[] = [];
  private jobIndex = 0;
  private baseSummaries: { normal: PhaseSummary; incident?: PhaseSummary }[] = [];
  private results: PeriodResult[] = [];
  /** Share of breakdowns that get off the road: today, and in each phase of `order`. */
  private baseRefuge: [number, number] = [1, 1];
  private refuges: [number, number][] = [];
  private periods: { period: number; hours: number }[] = [];

  constructor(
    readonly level: Level,
    plan: Plan,
    readonly cfg: SimConfig,
    baseline: Baseline | null = null,
    /** Told the comparison result once it is known, so it can be cached. */
    private readonly onBaseline: (b: Baseline) => void = () => {},
  ) {
    this.plan = JSON.parse(JSON.stringify(plan)) as Plan;
    this.order = playablePhases(this.plan);
    this.baseline = baseline;
    this.stage = 'baseline';
    this.run = baselineRun(level, cfg, 0);
    if (!baseline) {
      this.baseRefuge = refugeChance(todaysNet(level, cfg));
      const tests: RunKind[] = canGetStuck(this.baseRefuge) ? ['normal', 'stuck'] : ['normal'];
      this.jobs = level.periods.flatMap((_, step) => tests.map((test, sub) => ({ stage: 'baseline' as const, index: 0, step, period: step, test, sub, subs: tests.length })));
    } else {
      this.stage = 'phase';
    }
    this.jobs.push(...this.phaseJobs());
    if (this.jobs.length === 0) {
      this.run = this.finishAll();
      return;
    }
    this.begin(this.jobs[0]);
  }

  private phaseJobs(): Job[] {
    this.refuges = this.order.map((phase) => refugeChance(phaseNet(this.level, this.plan, phase, this.cfg)));
    return this.order.flatMap((phase, index) => {
      const tests: RunKind[] = canGetStuck(this.refuges[index]) ? ['normal', 'typical', 'stuck'] : ['normal', 'typical'];
      return phasePeriods(this.level, this.plan, phase).flatMap(({ period }, step) => tests.map((test, sub) => ({ stage: 'phase' as const, index, step, period, test, sub, subs: tests.length })));
    });
  }

  /** Start the run a job describes. */
  private begin(job: Job): void {
    this.stage = job.stage;
    this.index = job.index;
    this.step = job.step;
    this.test = job.test;
    if (job.stage === 'baseline') {
      this.run = baselineRun(this.level, this.cfg, job.period, job.test === 'stuck');
    } else {
      this.periods = phasePeriods(this.level, this.plan, this.order[job.index]);
      this.run = phaseRun(this.level, this.plan, this.order[job.index], this.cfg, job.period, job.test === 'normal' ? undefined : job.test);
    }
  }

  /** Index in plan.phases of the phase running now, or null before or after. */
  get phaseIndex(): number | null {
    return this.stage === 'phase' ? this.order[this.index] : null;
  }

  /** The period of the day running now (a name for the banner), if any. */
  get periodLabel(): string {
    if (this.stage === 'baseline') return this.level.periods[this.step]?.label ?? '';
    if (this.stage === 'phase') return this.level.periods[this.periods[this.step]?.period]?.label ?? '';
    return '';
  }

  /** How many periods of the day the current stage's group has. */
  get stepCount(): number {
    return this.stage === 'baseline' ? this.level.periods.length : this.periods.length;
  }

  /** How far through the current group of runs (0-1), counting every run of each period. */
  get groupProgress(): number {
    const job = this.jobs[this.jobIndex];
    return job ? (this.step + (job.sub + this.run.progress) / job.subs) / Math.max(1, this.stepCount) : 1;
  }

  /**
   * How far through the phase's work the play is (0-1), for drawing the crews. Only
   * time spent watching counts, so no step of the work goes by during a fast-forward.
   */
  get workProgress(): number {
    if (this.stage !== 'phase') return this.stage === 'done' ? 1 : 0;
    const watched = (j: Job): boolean => j.stage === 'phase' && j.index === this.index && j.test !== 'stuck';
    const all = this.jobs.filter(watched).length;
    const done = this.jobs.slice(0, this.jobIndex).filter(watched).length;
    const { sim, warmSteps, totalSteps } = this.run;
    const now = this.test === 'stuck' ? 0 : Math.max(0, sim.steps - warmSteps) / (totalSteps - warmSteps);
    return Math.min(1, (done + now) / all);
  }

  /** How far the clock is toward the next simulation step (0-1), for drawing cars between steps. */
  get alpha(): number {
    return this.fast || this.stage === 'done' ? 1 : Math.min(1, Math.max(0, this.acc / this.cfg.dt));
  }

  /** True while the run is going by fast rather than at watching speed. */
  get fast(): boolean {
    return this.stage === 'baseline' || this.test === 'stuck' || this.skipping !== null || this.run.warmingUp;
  }

  private finishAll(): PhaseRun {
    this.stage = 'done';
    this.score = scorePlan(this.level, this.plan, this.outcomes, this.baseline ?? noBaseline());
    return this.run;
  }

  /** The current run has reached its end: record it and move on. */
  private next(): void {
    const job = this.jobs[this.jobIndex];
    const summary = this.run.result();
    // The run with typical breakdowns is only for watching: nothing in it is scored.
    if (job.stage === 'baseline') {
      if (job.test === 'normal') this.baseSummaries.push({ normal: summary });
      else this.baseSummaries[this.baseSummaries.length - 1].incident = summary;
    } else if (job.test === 'normal') this.results.push({ period: job.period, summary });
    else if (job.test === 'stuck') this.results[this.results.length - 1].incident = summary;
    const upcoming = this.jobs[this.jobIndex + 1];
    // The comparison is complete once the last baseline job is done.
    if (job.stage === 'baseline' && upcoming?.stage !== 'baseline') {
      this.baseline = baselineAll(this.level, this.baseSummaries, this.baseRefuge);
      this.onBaseline(this.baseline);
    }
    // A phase is complete once its last period's last run is done.
    if (job.stage === 'phase' && (!upcoming || upcoming.stage !== 'phase' || upcoming.index !== job.index)) {
      this.outcomes.push(phaseOutcome(this.level, this.plan, this.order[job.index], this.results, this.baseline as Baseline, this.refuges[job.index]));
      this.results = [];
      if (this.skipping === 'phase') this.skipping = null;
    }
    this.jobIndex++;
    if (!upcoming) {
      this.finishAll();
      return;
    }
    this.begin(upcoming);
  }

  /**
   * Move things along. `simSeconds` is how much simulated time to play at
   * watching speed (real time x speed); fast-forwarding uses up to `budgetMs`
   * of real time instead.
   */
  tick(simSeconds: number, budgetMs: number, now: () => number = () => performance.now()): void {
    const deadline = now() + budgetMs;
    this.acc += simSeconds;
    while (this.stage !== 'done') {
      if (this.run.done || (this.skipping && this.test === 'typical')) {
        this.next();
        continue;
      }
      if (this.fast) {
        this.run.advance(CHUNK);
        this.acc = 0;
        if (now() >= deadline) return;
        continue;
      }
      const steps = Math.floor(this.acc / this.cfg.dt + 1e-9);
      if (steps <= 0) return;
      this.acc -= steps * this.cfg.dt;
      this.run.advance(steps);
      if (!this.run.done) return;
    }
  }

  /** Run everything to the end without returning (tests, headless). */
  finish(): PlanScore {
    this.skipping = 'all';
    while (this.stage !== 'done') this.tick(0, 1e9);
    return this.score as PlanScore;
  }
}
