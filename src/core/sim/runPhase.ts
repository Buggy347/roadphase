import type { SimConfig } from './config';
import type { LaneNetwork } from './laneNetwork';
import type { PhaseSummary } from './metrics';
import { Simulation, type IncidentSpec, type SimStats } from './sim';

export interface PhaseRunOptions {
  seed?: number;
  /** Seconds simulated before measuring starts, so the road fills with traffic. */
  warmup?: number;
  /** Seconds measured. */
  duration?: number;
  demand?: [number, number];
  truckShare?: number;
  /** Vehicles that break down during the run (times in seconds from the start of the warm-up). */
  incidents?: IncidentSpec[];
}

export interface PhaseRunResult extends PhaseSummary {
  stats: SimStats;
}

/**
 * One measured run of a phase: a warm-up, then a measured window. It can be
 * stepped a little at a time (to watch it) or all at once; either way the
 * result is the same, because the simulation is deterministic.
 */
export class PhaseRun {
  readonly sim: Simulation;
  readonly warmSteps: number;
  readonly totalSteps: number;

  constructor(
    readonly net: LaneNetwork,
    readonly cfg: SimConfig,
    opts: PhaseRunOptions = {},
  ) {
    this.sim = new Simulation(net, cfg, {
      seed: opts.seed ?? 1,
      demand: opts.demand ?? net.level.demand,
      truckShare: opts.truckShare ?? net.level.truckShare,
      incidents: opts.incidents,
    });
    this.warmSteps = Math.round((opts.warmup ?? 300) / cfg.dt);
    this.totalSteps = this.warmSteps + Math.round((opts.duration ?? 900) / cfg.dt);
    if (this.warmSteps === 0) this.sim.metrics.beginWindow(this.sim.t);
  }

  get warmingUp(): boolean {
    return this.sim.steps < this.warmSteps;
  }

  get done(): boolean {
    return this.sim.steps >= this.totalSteps;
  }

  /** 0..1 over the whole run, warm-up included. */
  get progress(): number {
    return Math.min(1, this.sim.steps / this.totalSteps);
  }

  step(): void {
    if (this.done) return;
    this.sim.step();
    if (this.sim.steps === this.warmSteps) this.sim.metrics.beginWindow(this.sim.t);
  }

  /** Step up to n times (stopping early when the run ends). */
  advance(n: number): void {
    for (let i = 0; i < n && !this.done; i++) this.step();
  }

  finish(): PhaseRunResult {
    while (!this.done) this.step();
    return this.result();
  }

  result(): PhaseRunResult {
    const incidents = this.sim.incidentLog.map((r) => ({ dir: r.dir, pulledOff: r.pulledOff }));
    return { ...this.sim.metrics.summary(this.sim.t), ...(incidents.length ? { incidents } : {}), stats: { ...this.sim.stats } };
  }
}

/** Simulate one phase without drawing anything, and measure it. */
export function runPhase(net: LaneNetwork, cfg: SimConfig, opts: PhaseRunOptions = {}): PhaseRunResult {
  return new PhaseRun(net, cfg, opts).finish();
}
