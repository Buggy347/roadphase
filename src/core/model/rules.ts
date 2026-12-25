import { LanePath } from '../geometry/lanePath';
import { coneGaps, type ConeGap } from '../sim/coneGaps';
import { makeConfig } from '../sim/config';
import { FAST_MPH, HEAD_ON_GAP, SLOW_MPH, headOnRisks, type HeadOnRisk } from '../sim/headOn';
import { LaneNetwork } from '../sim/laneNetwork';
import { mToFt } from '../units';
import type { Level } from './level';
import { buildPhaseInput, workZones, type LaneControl, type Plan } from './plan';

/**
 * The few things a plan cannot do at all, checked before it is played.
 * Everything else is left to the traffic simulation.
 */

/** Shifts smaller than this (m) are ignored: they are nudges, not moves. */
const MIN_SHIFT = 0.15;

/** A lane shift that moves sideways too fast for crews to build or drivers to follow. */
export interface SharpShift {
  phase: number;
  laneId: string;
  /** Stations where the shift starts and ends. */
  s0: number;
  s1: number;
  /** How far it moves sideways (m). */
  delta: number;
  /** The shortest it may be (m). */
  needed: number;
}

/** The too-sharp transitions in one lane's shift, against the level's limit. */
export function sharpTransitions(level: Level, lc: LaneControl, baseD: number): { s0: number; s1: number; delta: number; needed: number }[] {
  const out: { s0: number; s1: number; delta: number; needed: number }[] = [];
  for (const tr of new LanePath(baseD, lc.handles).transitions()) {
    const delta = Math.abs(tr.d1 - tr.d0);
    if (delta <= MIN_SHIFT) continue;
    const needed = delta / level.maxShiftSlope;
    if (tr.s1 - tr.s0 < needed - 0.5) out.push({ s0: tr.s0, s1: tr.s1, delta, needed });
  }
  return out;
}

/** Every too-sharp lane shift in the plan, phase by phase. */
export function sharpShifts(level: Level, plan: Plan, phases: number[] = plan.phases.map((_, i) => i)): SharpShift[] {
  const out: SharpShift[] = [];
  for (const phase of phases) {
    for (const lc of plan.phases[phase]?.control.lanes ?? []) {
      const def = level.lanes.find((l) => l.id === lc.laneId);
      if (!def) continue;
      for (const t of sharpTransitions(level, lc, def.d)) out.push({ phase, laneId: lc.laneId, ...t });
    }
  }
  return out;
}

/** A work zone placed in a phase before work it has to wait for. */
export interface OrderProblem {
  /** The zone that is too early, and its phase. */
  zoneId: string;
  phase: number;
  /** The work it waits for, and the phase that work is in. */
  waitsFor: string;
  waitsPhase: number;
}

/**
 * Work items with `after` must not be in an earlier phase than the listed work
 * over the same stretch of road. The same phase is fine: the crews follow one another.
 */
export function orderProblems(level: Level, plan: Plan): OrderProblem[] {
  const zones = workZones(level, plan);
  const phaseOf = new Map<string, number>();
  plan.phases.forEach((p, i) => p.workZoneIds.forEach((id) => phaseOf.set(id, i)));
  const items = new Map(level.workItems.map((w) => [w.id, w]));
  const out: OrderProblem[] = [];
  for (const z of zones) {
    const after = items.get(z.itemId)?.after;
    const phase = phaseOf.get(z.id);
    if (!after?.length || phase === undefined) continue;
    for (const other of zones) {
      if (!after.includes(other.itemId)) continue;
      if (other.rect.sMax <= z.rect.sMin + 0.5 || other.rect.sMin >= z.rect.sMax - 0.5) continue;
      const otherPhase = phaseOf.get(other.id);
      if (otherPhase !== undefined && otherPhase > phase) out.push({ zoneId: z.id, phase, waitsFor: other.id, waitsPhase: otherPhase });
    }
  }
  return out;
}

const laneWords = (level: Level, laneId: string): string => {
  const def = level.lanes.find((l) => l.id === laneId);
  if (!def) return laneId;
  const dir = level.directionNames[def.dir > 0 ? 0 : 1].toLowerCase();
  const sameDir = level.lanes.filter((l) => l.dir === def.dir).sort((a, b) => Math.abs(a.d) - Math.abs(b.d));
  const pos = sameDir.length < 2 ? '' : sameDir[0] === def ? 'inside ' : sameDir[sameDir.length - 1] === def ? 'outside ' : 'middle ';
  return `${dir} ${pos}lane`;
};

const fmtStation = (s: number): string => {
  const ft = Math.max(0, Math.round(s / 0.3048));
  return `${Math.floor(ft / 100)}+${String(ft % 100).padStart(2, '0')}`;
};

/** What is wrong with a stretch where fast opposing traffic has no barrier in between, and how to fix it. */
function headOnSentence(level: Level, plan: Plan, phase: number, r: HeadOnRisk): string {
  const { name, control } = plan.phases[phase];
  const where = `from ${fmtStation(r.s0)} to ${fmtStation(r.s1)}`;
  if (r.overlap) {
    const [a, b] = level.directionNames.map((n) => n.toLowerCase());
    return `${name}: ${a} and ${b} traffic would meet head-on in the same lane ${where}. Move the lanes apart and put concrete barrier between them.`;
  }
  const feet = Math.round(mToFt(r.gap));
  const apart = feet >= 1 ? `only ${feet} ft apart` : 'right next to each other';
  const safe = `${Math.round(mToFt(HEAD_ON_GAP))} ft`;
  // Posting a lower limit is no use to someone who already has one: it does not reach this stretch.
  const posted = control.speedLimitMph;
  const fix =
    posted !== undefined && posted < FAST_MPH
      ? `Put concrete barrier between them, or keep them ${safe} apart. (The ${posted} mph limit does not cover both directions there.)`
      : `Put concrete barrier between them, keep them ${safe} apart, or lower the speed limit to ${SLOW_MPH} mph.`;
  return `${name}: fast traffic going opposite ways is ${apart} ${where}. ${fix}`;
}

/** Where a closed lane has nothing between the work and moving traffic, and how to fix it. */
const coneGapSentence = (level: Level, plan: Plan, phase: number, g: ConeGap): string =>
  `${plan.phases[phase].name}: cones are missing between the work in the ${laneWords(level, g.laneId)} and moving traffic, from ${fmtStation(g.s0)} to ${fmtStation(g.s1)}. ` +
  'Draw a line of cones, drums or concrete barrier there.';

/** Sentences for where traffic control is missing: barrier between fast opposing lanes, cones beside a closed lane. */
export function unsafeProblems(level: Level, plan: Plan, phases?: number[]): string[] {
  const out: string[] = [];
  const cfg = makeConfig();
  for (const i of phases ?? plan.phases.keys()) {
    const p = plan.phases[i];
    if (!p || (!p.control.lanes.length && !p.workZoneIds.length)) continue;
    const net = new LaneNetwork(level, buildPhaseInput(level, plan, i), cfg);
    for (const r of headOnRisks(net)) out.push(headOnSentence(level, plan, i, r));
    // Work with traffic on both sides can miss a line on each: one sentence says it.
    out.push(...new Set(coneGaps(net).map((g) => coneGapSentence(level, plan, i, g))));
  }
  return out;
}

/**
 * Sentences for everything that makes a plan unbuildable, for the player and the score.
 * With `unsafe` false it leaves out missing traffic control, which the player only hears about on testing the plan.
 */
export function ruleProblems(level: Level, plan: Plan, phases?: number[], unsafe = true): string[] {
  const out: string[] = [];
  for (const s of sharpShifts(level, plan, phases)) {
    out.push(
      `${plan.phases[s.phase].name}: the ${laneWords(level, s.laneId)}'s shift at ${fmtStation(s.s0)} is too sharp to build. ` +
        `It needs at least ${Math.ceil(s.needed / 0.3048)} ft, not ${Math.round((s.s1 - s.s0) / 0.3048)} ft.`,
    );
  }
  if (unsafe) out.push(...unsafeProblems(level, plan, phases));
  const items = new Map(level.workItems.map((w) => [w.id, w]));
  const zoneItem = new Map(workZones(level, plan).map((z) => [z.id, z.itemId]));
  const seen = new Set<string>();
  for (const o of orderProblems(level, plan)) {
    const a = items.get(zoneItem.get(o.zoneId) ?? '')?.label ?? o.zoneId;
    const b = items.get(zoneItem.get(o.waitsFor) ?? '')?.label ?? o.waitsFor;
    const key = `${a}|${b}|${o.phase}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(`${plan.phases[o.phase].name}: "${a}" comes before "${b.toLowerCase()}" (${plan.phases[o.waitsPhase].name}). It has to wait until that is done.`);
  }
  return out;
}
