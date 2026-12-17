import { DIRS, type Level } from '../model/level';
import { buildPhaseInput, emptyControl, type Plan, type PhaseInput } from '../model/plan';
import { coverage, fixedCosts, phaseDays } from '../model/planEdit';
import type { SimConfig } from '../sim/config';
import { LaneNetwork } from '../sim/laneNetwork';
import type { PhaseSummary } from '../sim/metrics';
import { PhaseRun, type PhaseRunOptions } from '../sim/runPhase';

/**
 * Turning simulated phases into a score.
 *
 * Each phase with work is simulated for the design hour (a warm-up, then 15
 * measured minutes). The delay a phase adds is measured against the road as it
 * is today, run with the same random traffic, so only delay the plan causes is
 * charged:
 *
 *   delay cost = added seconds per vehicle x daily vehicles x working days x value of time
 *
 * with daily vehicles = design-hour demand / design-hour share. The total cost
 * adds phase setup and crossovers. A phase fails if a direction gridlocks or
 * too little of its traffic gets through; a failed or incomplete plan earns no stars.
 */

/** How every phase is run when scoring. Same seed for all, so phases compare fairly. */
export function scoringRunOptions(level: Level): PhaseRunOptions {
  return { seed: 1, warmup: 300, duration: 900, demand: [...level.demand], truckShare: level.truckShare };
}

export const existingConditions = (): PhaseInput => ({ activeZones: [], builtPatches: [], control: emptyControl() });

export function baselineRun(level: Level, cfg: SimConfig): PhaseRun {
  return new PhaseRun(new LaneNetwork(level, existingConditions(), cfg), cfg, scoringRunOptions(level));
}

export function phaseRun(level: Level, plan: Plan, phase: number, cfg: SimConfig): PhaseRun {
  return new PhaseRun(new LaneNetwork(level, buildPhaseInput(level, plan, phase), cfg), cfg, scoringRunOptions(level));
}

/** Indices of the phases that have work in them; empty phases are not played or charged. */
export function playablePhases(plan: Plan): number[] {
  return plan.phases.flatMap((p, i) => (p.workZoneIds.length > 0 ? [i] : []));
}

/** Seconds of delay per vehicle the existing road causes, by direction. */
export type Baseline = [number, number];

export const baselineOf = (summary: PhaseSummary): Baseline => [summary.dirs[0].avgDelay, summary.dirs[1].avgDelay];

export interface PhaseOutcome {
  /** Index in plan.phases */
  phase: number;
  days: number;
  summary: PhaseSummary;
  /** Seconds per vehicle above the existing road, by direction. */
  addedDelay: [number, number];
  delayCost: number;
  /** Why this phase fails, if it does. */
  problems: string[];
}

export function phaseOutcome(level: Level, plan: Plan, phase: number, summary: PhaseSummary, baseline: Baseline): PhaseOutcome {
  const days = phaseDays(level, plan, phase);
  const addedDelay = [0, 1].map((i) => Math.max(0, summary.dirs[i].avgDelay - baseline[i])) as [number, number];
  const daily = level.demand.map((d) => d / level.costs.designHourShare);
  const delayCost = addedDelay.reduce((sum, sec, i) => sum + (sec / 3600) * daily[i] * days * level.costs.valueOfTimePerVehHour, 0);
  const problems: string[] = [];
  DIRS.forEach((_, i) => {
    const d = summary.dirs[i];
    const name = level.directionNames[i].toLowerCase();
    if (d.gridlock) problems.push(`${name} traffic gridlocked`);
    else if (d.throughput < level.scoring.minThroughput) problems.push(`only ${Math.floor(d.throughput * 100)}% of ${name} traffic got through`);
  });
  return { phase, days, summary, addedDelay, delayCost: Math.round(delayCost), problems };
}

export interface PlanScore {
  outcomes: PhaseOutcome[];
  baseline: Baseline;
  costs: { setup: number; crossovers: number; delay: number; total: number };
  days: number;
  /** Work zones not in any phase. */
  unassigned: number;
  /** Everything that stops the plan earning stars. */
  problems: string[];
  passed: boolean;
  stars: 0 | 1 | 2 | 3;
}

export function scorePlan(level: Level, plan: Plan, outcomes: PhaseOutcome[], baseline: Baseline): PlanScore {
  const fixed = fixedCosts(level, plan);
  const delay = outcomes.reduce((sum, o) => sum + o.delayCost, 0);
  const total = fixed.setup + fixed.crossovers + delay;
  const cov = coverage(level, plan);
  const problems: string[] = [];
  if (outcomes.length === 0) problems.push('No phase has any work in it.');
  if (cov.unassigned.length) problems.push(`${cov.unassigned.length} of ${cov.total} work zones are not in any phase, so the project is not finished.`);
  for (const o of outcomes) for (const p of o.problems) problems.push(`${plan.phases[o.phase].name}: ${p}.`);
  const passed = problems.length === 0;
  const [one, two, three] = level.scoring.starCosts;
  const stars = !passed ? 0 : total <= three ? 3 : total <= two ? 2 : total <= one ? 1 : 0;
  return {
    outcomes,
    baseline,
    costs: { setup: fixed.setup, crossovers: fixed.crossovers, delay, total },
    days: outcomes.reduce((sum, o) => sum + o.days, 0),
    unassigned: cov.unassigned.length,
    problems,
    passed,
    stars,
  };
}

/** Score a plan without drawing anything: the baseline, then every phase with work. */
export function evaluatePlan(level: Level, plan: Plan, cfg: SimConfig, baseline?: Baseline): PlanScore {
  const base = baseline ?? baselineOf(baselineRun(level, cfg).finish());
  const outcomes = playablePhases(plan).map((i) => phaseOutcome(level, plan, i, phaseRun(level, plan, i, cfg).finish(), base));
  return scorePlan(level, plan, outcomes, base);
}
