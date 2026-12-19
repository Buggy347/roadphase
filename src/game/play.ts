import type { Level } from '../core/model/level';
import type { Plan } from '../core/model/plan';
import {
  baselineAll,
  baselineRun,
  noBaseline,
  phaseOutcome,
  phasePeriods,
  phaseRun,
  playablePhases,
  scorePlan,
  type Baseline,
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
 * period of the day its crew works in. Each of those is run twice: normally, and
 * again with a vehicle breaking down in each direction, to see what breakdowns
 * would cost. Warm-ups and the comparison runs go by fast; the measured part of
 * each run plays at the chosen speed unless skipped. The result is the same
 * however it is watched, and matches evaluatePlan().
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
  incident: boolean;
}

export class PlayRun {
  readonly plan: Plan;
  readonly order: number[];
  stage: PlayStage;
  /** Position in `order` of the phase being run. */
  index = 0;
  /** Which period of the day (within the phase, or the comparison runs) is running. */
  step = 0;
  /** The current run is the one with breakdowns in it. */
  incident = false;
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
  private pendingNormal: PhaseSummary | null = null;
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
      this.jobs = level.periods.flatMap((_, step) => [false, true].map((incident) => ({ stage: 'baseline' as const, index: 0, step, period: step, incident })));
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
    return this.order.flatMap((phase, index) =>
      phasePeriods(this.level, this.plan, phase).flatMap(({ period }, step) => [false, true].map((incident) => ({ stage: 'phase' as const, index, step, period, incident }))),
    );
  }

  /** Start the run a job describes. */
  private begin(job: Job): void {
    this.stage = job.stage;
    this.index = job.index;
    this.step = job.step;
    this.incident = job.incident;
    if (job.stage === 'baseline') {
      this.run = baselineRun(this.level, this.cfg, job.period, job.incident);
    } else {
      this.periods = phasePeriods(this.level, this.plan, this.order[job.index]);
      this.run = phaseRun(this.level, this.plan, this.order[job.index], this.cfg, job.period, job.incident);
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

  /** How far through the current group of runs (0-1), counting both runs of each period. */
  get groupProgress(): number {
    return (this.step + ((this.incident ? 1 : 0) + this.run.progress) / 2) / Math.max(1, this.stepCount);
  }

  /** How far the clock is toward the next simulation step (0-1), for drawing cars between steps. */
  get alpha(): number {
    return this.fast || this.stage === 'done' ? 1 : Math.min(1, Math.max(0, this.acc / this.cfg.dt));
  }

  /** True while the run is going by fast rather than at watching speed. */
  get fast(): boolean {
    return this.stage === 'baseline' || this.skipping !== null || this.run.warmingUp;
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
    if (job.stage === 'baseline') {
      if (!job.incident) this.baseSummaries.push({ normal: summary });
      else this.baseSummaries[this.baseSummaries.length - 1].incident = summary;
    } else if (!job.incident) {
      this.pendingNormal = summary;
    } else if (this.pendingNormal && this.baseline) {
      this.results.push({ period: job.period, summary: this.pendingNormal, incident: summary });
    }
    const upcoming = this.jobs[this.jobIndex + 1];
    // The comparison is complete once the last baseline job is done.
    if (job.stage === 'baseline' && upcoming?.stage !== 'baseline') {
      this.baseline = baselineAll(this.level, this.baseSummaries);
      this.onBaseline(this.baseline);
    }
    // A phase is complete once its last period's incident run is done.
    if (job.stage === 'phase' && (!upcoming || upcoming.stage !== 'phase' || upcoming.index !== job.index)) {
      this.outcomes.push(phaseOutcome(this.level, this.plan, this.order[job.index], this.results, this.baseline as Baseline));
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
      if (this.run.done) {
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
