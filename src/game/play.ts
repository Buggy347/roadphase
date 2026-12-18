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
 * period of the day its crew works in. Warm-ups and the comparison runs go by
 * fast; the measured part of each run plays at the chosen speed unless skipped.
 * The result is the same however it is watched, and matches evaluatePlan().
 */
export type PlayStage = 'baseline' | 'phase' | 'done';

/** Steps run between checks of the clock while fast-forwarding. */
const CHUNK = 40;

export class PlayRun {
  readonly plan: Plan;
  readonly order: number[];
  stage: PlayStage;
  /** Position in `order` of the phase being run. */
  index = 0;
  /** Which period of the day (within the phase, or the comparison runs) is running. */
  step = 0;
  run: PhaseRun;
  baseline: Baseline | null;
  readonly outcomes: PhaseOutcome[] = [];
  score: PlanScore | null = null;
  /** Fast-forward the current phase, or everything left. */
  skipping: 'phase' | 'all' | null = null;
  private acc = 0;
  private baseSummaries: PhaseSummary[] = [];
  private results: PeriodResult[] = [];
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
    if (baseline) {
      this.stage = 'phase';
      this.run = this.startPhase();
    } else {
      this.stage = 'baseline';
      this.run = baselineRun(level, cfg, 0);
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

  /** How many runs the current stage has, and which one is on. */
  get stepCount(): number {
    return this.stage === 'baseline' ? this.level.periods.length : this.periods.length;
  }

  /** True while the run is going by fast rather than at watching speed. */
  get fast(): boolean {
    return this.stage === 'baseline' || this.skipping !== null || this.run.warmingUp;
  }

  private startPhase(): PhaseRun {
    if (this.order.length === 0) return this.finishAll();
    this.periods = phasePeriods(this.level, this.plan, this.order[this.index]);
    this.step = 0;
    this.results = [];
    return phaseRun(this.level, this.plan, this.order[this.index], this.cfg, this.periods[0].period);
  }

  private finishAll(): PhaseRun {
    this.stage = 'done';
    this.score = scorePlan(this.level, this.plan, this.outcomes, this.baseline ?? noBaseline());
    return this.run;
  }

  /** The current run has reached its end: record it and move on. */
  private next(): void {
    if (this.stage === 'baseline') {
      this.baseSummaries.push(this.run.result());
      this.step++;
      if (this.step < this.level.periods.length) {
        this.run = baselineRun(this.level, this.cfg, this.step);
        return;
      }
      this.baseline = baselineAll(this.level, this.baseSummaries);
      this.onBaseline(this.baseline);
      this.stage = 'phase';
      this.index = 0;
      this.run = this.startPhase();
      return;
    }
    if (this.stage !== 'phase' || !this.baseline) return;
    this.results.push({ period: this.periods[this.step].period, summary: this.run.result() });
    this.step++;
    if (this.step < this.periods.length) {
      this.run = phaseRun(this.level, this.plan, this.order[this.index], this.cfg, this.periods[this.step].period);
      return;
    }
    this.outcomes.push(phaseOutcome(this.level, this.plan, this.order[this.index], this.results, this.baseline));
    if (this.skipping === 'phase') this.skipping = null;
    this.index++;
    if (this.index < this.order.length) this.run = this.startPhase();
    else this.finishAll();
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
