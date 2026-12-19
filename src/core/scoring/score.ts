import { DIRS, type Level } from '../model/level';
import { buildPhaseInput, emptyControl, type Plan, type PhaseInput } from '../model/plan';
import { coverage, fixedCosts, phaseDays } from '../model/planEdit';
import { ruleProblems } from '../model/rules';
import { SHIFTS, shiftOf } from '../model/shifts';
import type { SimConfig } from '../sim/config';
import { LaneNetwork } from '../sim/laneNetwork';
import type { PhaseSummary, SafetyEvents } from '../sim/metrics';
import { Rng } from '../sim/rng';
import { PhaseRun, type PhaseRunOptions } from '../sim/runPhase';
import type { IncidentSpec } from '../sim/sim';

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
 * adds phase setup, temporary paving and safety events (hard braking, close following, forced merges) above today's road, priced per event in the level data. A phase fails if a direction gridlocks or
 * too little of its traffic gets through; a failed or incomplete plan earns no stars.
 */

/** How every phase is run when scoring. Same seed for all, so phases compare fairly. */
export function scoringRunOptions(level: Level, period?: number, incidentSeed?: number): PhaseRunOptions {
  const f = period === undefined ? 1 : level.periods[period].demandFactor;
  const opts: PhaseRunOptions = { seed: 1, warmup: 300, duration: 900, demand: [level.demand[0] * f, level.demand[1] * f], truckShare: level.truckShare };
  if (incidentSeed !== undefined) opts.incidents = incidentSpecs(incidentSeed, opts.warmup ?? 300);
  return opts;
}

/** One breakdown in each direction, a minute or two into the measured part of the run, each lasting five to nine minutes. */
export function incidentSpecs(seed: number, warmup: number): IncidentSpec[] {
  const rng = new Rng(seed);
  return ([1, -1] as const).map((dir) => ({ dir, time: warmup + rng.uniform(60, 180), duration: rng.uniform(300, 540), pick: rng.next() }));
}

/** The seed that decides where an incident test lands: fixed per phase and period, so a plan scores the same each time. */
export const incidentSeedFor = (phase: number | null, period: number): number => 1000 + (phase === null ? 99 : phase) * 10 + period;

export const existingConditions = (): PhaseInput => ({ activeZones: [], builtPatches: [], control: emptyControl() });

/** Today's road at the traffic level of a period of the day (the design hour if none is given). */
export function baselineRun(level: Level, cfg: SimConfig, period?: number, incident = false): PhaseRun {
  const seed = incident ? incidentSeedFor(null, period ?? 0) : undefined;
  return new PhaseRun(new LaneNetwork(level, existingConditions(), cfg), cfg, scoringRunOptions(level, period, seed));
}

/** A phase at the traffic level of a period of the day (the design hour if none is given). */
export function phaseRun(level: Level, plan: Plan, phase: number, cfg: SimConfig, period?: number, incident = false): PhaseRun {
  const seed = incident ? incidentSeedFor(phase, period ?? 0) : undefined;
  return new PhaseRun(new LaneNetwork(level, buildPhaseInput(level, plan, phase), cfg), cfg, scoringRunOptions(level, period, seed));
}

/** The periods of the day a phase's crew is working in, and for how many hours of each. */
export function phasePeriods(level: Level, plan: Plan, phase: number): { period: number; hours: number }[] {
  const hours = level.periods.map(() => 0);
  for (const h of SHIFTS[shiftOf(plan.phases[phase])].hours) hours[level.hourPeriod[h]]++;
  return hours.flatMap((n, period) => (n > 0 ? [{ period, hours: n }] : []));
}

/** Indices of the phases that have work in them; empty phases are not played or charged. */
export function playablePhases(plan: Plan): number[] {
  return plan.phases.flatMap((p, i) => (p.workZoneIds.length > 0 ? [i] : []));
}

/** What the existing road produces, by direction: seconds of delay per vehicle, and safety events as dollars per hour. */
export interface PeriodBaseline {
  delay: [number, number];
  safety: [number, number];
  /** What one breakdown per direction costs the existing road: extra vehicle-hours of delay, and extra safety dollars. */
  incident?: IncidentBurden;
}

export interface IncidentBurden {
  vehHours: [number, number];
  safety: [number, number];
}

/** What a breakdown adds: the incident run against the same run without one, by direction. */
export function incidentBurden(level: Level, normal: PhaseSummary, incident: PhaseSummary): IncidentBurden {
  const dir = (i: 0 | 1): [number, number] => [
    Math.max(0, incident.dirs[i].vehHoursDelay - normal.dirs[i].vehHoursDelay),
    Math.max(0, eventValue(level, incident.dirs[i].events) - eventValue(level, normal.dirs[i].events)),
  ];
  const [a, b] = [dir(0), dir(1)];
  return { vehHours: [a[0], b[0]], safety: [a[1], b[1]] };
}

/** The design hour's figures, plus the same for each period of the day when they have been measured. */
export interface Baseline extends PeriodBaseline {
  periods?: PeriodBaseline[];
}

const baselineFor = (b: Baseline, period: number | null): PeriodBaseline => (period === null ? b : (b.periods?.[period] ?? b));

/** Combine the existing road's runs for every period of the day; the rush hour is the design hour. */
export function baselineAll(level: Level, summaries: { normal: PhaseSummary; incident?: PhaseSummary }[]): Baseline {
  const periods = summaries.map((s) => ({ ...baselineOf(s.normal, level), ...(s.incident ? { incident: incidentBurden(level, s.normal, s.incident) } : {}) }));
  const design = Math.max(0, level.periods.findIndex((p) => p.demandFactor === 1));
  return { ...periods[design], periods };
}

export function runBaseline(level: Level, cfg: SimConfig): Baseline {
  return baselineAll(
    level,
    level.periods.map((_, p) => ({ normal: baselineRun(level, cfg, p).finish(), incident: baselineRun(level, cfg, p, true).finish() })),
  );
}

/** The events of one direction, priced per the level, as dollars per design hour. */
export const eventValue = (level: Level, e: SafetyEvents): number =>
  e.hardBraking * level.costs.safetyPerEvent.hardBraking +
  e.closeFollowing * level.costs.safetyPerEvent.closeFollowing +
  e.mergeConflicts * level.costs.safetyPerEvent.mergeConflict;

export const baselineOf = (summary: PhaseSummary, level: Level): Baseline => ({
  delay: [summary.dirs[0].avgDelay, summary.dirs[1].avgDelay],
  safety: [eventValue(level, summary.dirs[0].events), eventValue(level, summary.dirs[1].events)],
});

export const noBaseline = (): Baseline => ({ delay: [0, 0], safety: [0, 0] });

/** One simulated run of a phase: the period of the day it stands for (null: the design hour). */
export interface PeriodResult {
  period: number | null;
  summary: PhaseSummary;
  /** The same run with a breakdown in each direction. */
  incident?: PhaseSummary;
}

export interface PhaseOutcome {
  /** Index in plan.phases */
  phase: number;
  days: number;
  /** The busiest period the crew works in; the figures shown for the phase. */
  summary: PhaseSummary;
  /** Every simulated period, with the hours of each day it stands for. */
  periods: { period: number | null; hours: number; summary: PhaseSummary }[];
  /** Seconds per vehicle above the existing road, by direction. */
  addedDelay: [number, number];
  delayCost: number;
  /** What breakdowns are expected to cost over the phase, above what they cost on today's road. */
  incidentCost: number;
  /** Breakdowns in the test runs that could pull off the road, out of all of them. */
  pulledOff: { yes: number; total: number };
  /** Safety events above today's road, priced and scaled to the whole phase. */
  safetyCost: number;
  /** Weighted vehicle-km beside workers in the measured hour, both directions. */
  exposure: number;
  /** Events in the measured hour, both directions together. */
  events: SafetyEvents;
  /** Why this phase fails, if it does. */
  problems: string[];
}

export function phaseOutcome(level: Level, plan: Plan, phase: number, input: PhaseSummary | PeriodResult[], baseline: Baseline): PhaseOutcome {
  const days = phaseDays(level, plan, phase);
  const results: PeriodResult[] = Array.isArray(input) ? input : [{ period: null, summary: input }];
  const hoursOf = new Map(phasePeriods(level, plan, phase).map((p) => [p.period, p.hours]));
  const sims = results.map((r) => ({
    ...r,
    // A period stands for the hours of the shift that fall in it; the design hour stands for a day's worth of such hours.
    hours: r.period === null ? 1 / level.costs.designHourShare : (hoursOf.get(r.period) ?? 0),
    factor: r.period === null ? 1 : level.periods[r.period].demandFactor,
    base: baselineFor(baseline, r.period),
  }));

  let delayCost = 0;
  let incidentCost = 0;
  const pulledOff = { yes: 0, total: 0 };
  let safetyCost = 0;
  let exposure = 0;
  const weight: [number, number] = [0, 0];
  const weighted: [number, number] = [0, 0];
  const events: SafetyEvents = { hardBraking: 0, closeFollowing: 0, mergeConflicts: 0 };
  for (const s of sims) {
    if (s.incident?.incidents) for (const r of s.incident.incidents) { pulledOff.total++; if (r.pulledOff) pulledOff.yes++; }
    if (s.incident) {
      const burden = incidentBurden(level, s.summary, s.incident);
      const baseBurden = s.base.incident ?? { vehHours: [0, 0], safety: [0, 0] };
      const rate = level.incidents.perHourAtDesign * s.factor;
      for (const i of [0, 1] as const) {
        // Per hour, each direction sees half the incidents. Work makes them more likely; today's road has them too.
        const withWork = (rate / 2) * level.incidents.workZoneFactor;
        const without = rate / 2;
        const hourly =
          withWork * (burden.vehHours[i] * level.costs.valueOfTimePerVehHour + burden.safety[i]) -
          without * (baseBurden.vehHours[i] * level.costs.valueOfTimePerVehHour + baseBurden.safety[i]);
        incidentCost += Math.max(0, hourly) * s.hours * days;
      }
    }
    const added = [0, 1].map((i) => Math.max(0, s.summary.dirs[i].avgDelay - s.base.delay[i])) as [number, number];
    for (const i of [0, 1] as const) {
      const vehicles = level.demand[i] * s.factor * s.hours;
      delayCost += (added[i] / 3600) * vehicles * days * level.costs.valueOfTimePerVehHour;
      weighted[i] += added[i] * vehicles;
      weight[i] += vehicles;
      const d = s.summary.dirs[i];
      safetyCost += (Math.max(0, eventValue(level, d.events) - s.base.safety[i]) + d.exposure * level.costs.workerExposurePerVehKm) * s.hours * days;
      exposure += d.exposure;
      events.hardBraking += d.events.hardBraking;
      events.closeFollowing += d.events.closeFollowing;
      events.mergeConflicts += d.events.mergeConflicts;
    }
  }
  const addedDelay = [weighted[0] / Math.max(1, weight[0]), weighted[1] / Math.max(1, weight[1])] as [number, number];

  const problems: string[] = [];
  for (const s of sims) {
    const when = s.period === null ? '' : ` in the ${level.periods[s.period].label.toLowerCase()}`;
    DIRS.forEach((_, i) => {
      const d = s.summary.dirs[i];
      const name = level.directionNames[i].toLowerCase();
      if (d.gridlock) problems.push(`${name} traffic gridlocked${when}`);
      else if (d.throughput < level.scoring.minThroughput) problems.push(`only ${Math.floor(d.throughput * 100)}% of ${name} traffic got through${when}`);
    });
  }
  const busiest = sims.reduce((best, s) => (s.factor > best.factor ? s : best), sims[0]);
  return {
    phase,
    days,
    summary: busiest.summary,
    periods: sims.map((s) => ({ period: s.period, hours: s.hours, summary: s.summary })),
    addedDelay,
    delayCost: Math.round(delayCost),
    incidentCost: Math.round(incidentCost),
    pulledOff,
    safetyCost: Math.round(safetyCost),
    exposure,
    events,
    problems,
  };
}

export interface PlanScore {
  outcomes: PhaseOutcome[];
  baseline: Baseline;
  costs: { setup: number; paving: number; devices: number; signs: number; lines: number; delay: number; safety: number; incidents: number; total: number };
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
  const safety = outcomes.reduce((sum, o) => sum + o.safetyCost, 0);
  const incidents = outcomes.reduce((sum, o) => sum + o.incidentCost, 0);
  const total = fixed.setup + fixed.paving + fixed.devices + fixed.signs + fixed.lines + delay + safety + incidents;
  const cov = coverage(level, plan);
  const problems: string[] = [];
  if (outcomes.length === 0) problems.push('No phase has any work in it.');
  if (cov.unassigned.length) problems.push(`${cov.unassigned.length} of ${cov.total} work zones are not in any phase, so the project is not finished.`);
  problems.push(...ruleProblems(level, plan, playablePhases(plan)));
  for (const o of outcomes) for (const p of o.problems) problems.push(`${plan.phases[o.phase].name}: ${p}.`);
  const passed = problems.length === 0;
  const [one, two, three] = level.scoring.starCosts;
  const stars = !passed ? 0 : total <= three ? 3 : total <= two ? 2 : total <= one ? 1 : 0;
  return {
    outcomes,
    baseline,
    costs: { setup: fixed.setup, paving: fixed.paving, devices: fixed.devices, signs: fixed.signs, lines: fixed.lines, delay, safety, incidents, total },
    days: outcomes.reduce((sum, o) => sum + o.days, 0),
    unassigned: cov.unassigned.length,
    problems,
    passed,
    stars,
  };
}

/** Score a plan without drawing anything: the existing road, then every phase with work in each period its crew works. */
export function evaluatePlan(level: Level, plan: Plan, cfg: SimConfig, baseline?: Baseline): PlanScore {
  const base = baseline ?? runBaseline(level, cfg);
  const outcomes = playablePhases(plan).map((i) => {
    const results = phasePeriods(level, plan, i).map(({ period }) => ({
      period,
      summary: phaseRun(level, plan, i, cfg, period).finish(),
      incident: phaseRun(level, plan, i, cfg, period, true).finish(),
    }));
    return phaseOutcome(level, plan, i, results, base);
  });
  return scorePlan(level, plan, outcomes, base);
}
