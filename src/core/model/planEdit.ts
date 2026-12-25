import type { Level } from './level';
import { isSimple, rectPolygon } from '../geometry/polygon';
import { mToFt } from '../units';
import { SHIFTS, SHIFT_KINDS, shiftOf, type ShiftKind } from './shifts';
import { DEVICE_KINDS, SIGN_KINDS, deviceOf, signD, type DeviceKind, type SignKind } from './devices';
import { MAX_ABS_D, pavingCost } from './paving';
import { lineCost } from './striping';
import { emptyControl, planSegments, workZoneId, workZones, type PavePatch, type Phase, type Sign, type PhaseControl, type Plan } from './plan';

/**
 * Edits to a plan, as plain functions that change the plan in place. The
 * editor snapshots the plan before each edit for undo. Kept DOM-free so the
 * bookkeeping (especially work-zone ids when segments split and merge) is tested.
 */

/** Shortest segment the player can make, in meters. */
export const MIN_SEGMENT = 20;

export function newPlan(level: Level): Plan {
  return { levelId: level.id, splits: [], phases: [{ id: 'phase-1', name: 'Phase 1', workZoneIds: [], control: emptyControl() }] };
}

export function parseZoneId(id: string): { itemId: string; segment: number } | null {
  const at = id.lastIndexOf('@');
  if (at < 0) return null;
  const segment = Number(id.slice(at + 1));
  return Number.isInteger(segment) && segment >= 0 ? { itemId: id.slice(0, at), segment } : null;
}

/** Index of the phase a work zone is assigned to, or -1. */
export function phaseOfZone(plan: Plan, zoneId: string): number {
  return plan.phases.findIndex((p) => p.workZoneIds.includes(zoneId));
}

/** Put a work zone in a phase (taking it out of any other), or unassign it with null. */
export function assignZone(plan: Plan, zoneId: string, phase: number | null): void {
  for (const p of plan.phases) p.workZoneIds = p.workZoneIds.filter((id) => id !== zoneId);
  if (phase !== null && plan.phases[phase]) plan.phases[phase].workZoneIds.push(zoneId);
}

/** Drop out-of-range and duplicate splits and sort them. */
function normalizeSplits(level: Level, plan: Plan): void {
  plan.splits = planSegments(level, plan)
    .slice(1)
    .map((g) => g.sMin);
}

/** Rewrite every work-zone id through a segment mapping (old segment -> new segments). */
function remapSegments(plan: Plan, map: (segment: number) => number[]): void {
  for (const p of plan.phases) {
    const out: string[] = [];
    for (const id of p.workZoneIds) {
      const z = parseZoneId(id);
      if (!z) continue;
      for (const seg of map(z.segment)) {
        const nid = workZoneId(z.itemId, seg);
        if (!out.includes(nid)) out.push(nid);
      }
    }
    p.workZoneIds = out;
  }
}

/**
 * Split the segment containing s. Both halves keep the phase the segment had.
 * Returns the new split's index, or null if s is outside the project or too
 * close to an existing edge.
 */
export function addSplit(level: Level, plan: Plan, s: number): number | null {
  normalizeSplits(level, plan);
  const segs = planSegments(level, plan);
  const k = segs.findIndex((g) => s > g.sMin && s < g.sMax);
  if (k < 0 || s - segs[k].sMin < MIN_SEGMENT || segs[k].sMax - s < MIN_SEGMENT) return null;
  plan.splits.splice(k, 0, s);
  remapSegments(plan, (seg) => (seg < k ? [seg] : seg === k ? [k, k + 1] : [seg + 1]));
  return k;
}

/**
 * Remove split i, merging the segments on either side. Where the two halves of
 * a work item were in different phases, the merged zone takes the first half's
 * phase (or the second's, if the first was unassigned).
 */
export function removeSplit(level: Level, plan: Plan, i: number): void {
  normalizeSplits(level, plan);
  if (i < 0 || i >= plan.splits.length) return;
  const keep = new Map<string, number>();
  for (const item of level.workItems) {
    const a = phaseOfZone(plan, workZoneId(item.id, i));
    const b = phaseOfZone(plan, workZoneId(item.id, i + 1));
    const p = a >= 0 ? a : b;
    if (p >= 0) keep.set(item.id, p);
  }
  plan.splits.splice(i, 1);
  remapSegments(plan, (seg) => (seg < i ? [seg] : seg <= i + 1 ? [] : [seg - 1]));
  for (const [itemId, p] of keep) plan.phases[p].workZoneIds.push(workZoneId(itemId, i));
}

/** Move split i to s, kept at least MIN_SEGMENT from its neighbours. Returns where it ended up. */
export function moveSplit(level: Level, plan: Plan, i: number, s: number): number {
  const lo = (i > 0 ? plan.splits[i - 1] : level.projectLimits.sMin) + MIN_SEGMENT;
  const hi = (i + 1 < plan.splits.length ? plan.splits[i + 1] : level.projectLimits.sMax) - MIN_SEGMENT;
  const clamped = Math.min(hi, Math.max(lo, s));
  plan.splits[i] = clamped;
  return clamped;
}

function renumber(plan: Plan): void {
  plan.phases.forEach((p, i) => (p.name = `Phase ${i + 1}`));
}

const cloneControl = (c: PhaseControl): PhaseControl => JSON.parse(JSON.stringify(c)) as PhaseControl;

/**
 * Add an empty phase after `after` (default: at the end). With copyControlFrom,
 * the new phase starts with that phase's lane shifts, cones and paving.
 * Returns the new phase's index.
 */
export function addPhase(plan: Plan, after = plan.phases.length - 1, copyControlFrom: number | null = null): number {
  let n = plan.phases.length + 1;
  while (plan.phases.some((p) => p.id === `phase-${n}`)) n++;
  const src = copyControlFrom !== null ? plan.phases[copyControlFrom] : undefined;
  const phase: Phase = { id: `phase-${n}`, name: '', workZoneIds: [], control: src ? cloneControl(src.control) : emptyControl() };
  const at = Math.min(plan.phases.length, Math.max(0, after + 1));
  plan.phases.splice(at, 0, phase);
  renumber(plan);
  return at;
}

/** Remove a phase; its work goes back to unassigned. The last phase cannot be removed. */
export function removePhase(plan: Plan, i: number): boolean {
  if (plan.phases.length <= 1 || !plan.phases[i]) return false;
  plan.phases.splice(i, 1);
  renumber(plan);
  return true;
}

export function movePhase(plan: Plan, from: number, to: number): void {
  if (!plan.phases[from] || to < 0 || to >= plan.phases.length || from === to) return;
  const [p] = plan.phases.splice(from, 1);
  plan.phases.splice(to, 0, p);
  renumber(plan);
}

/** Copy another phase's traffic control into this one, replacing what it had. */
export function copyControl(plan: Plan, from: number, to: number): void {
  if (!plan.phases[from] || !plan.phases[to]) return;
  plan.phases[to].control = cloneControl(plan.phases[from].control);
}

// ---------- summaries ----------

/**
 * Working days of each crew in a phase. Each work item has one crew: different
 * items in a phase are built at the same time, but one item's zones are built one
 * after another. (So splitting work into more segments never makes it faster.)
 */
function daysByCrew(level: Level, plan: Plan, i: number): number[] {
  const zones = new Map(workZones(level, plan).map((z) => [z.id, z]));
  const lengthByItem = new Map<string, number>();
  for (const id of plan.phases[i]?.workZoneIds ?? []) {
    const z = zones.get(id);
    if (z) lengthByItem.set(z.itemId, (lengthByItem.get(z.itemId) ?? 0) + z.length);
  }
  return level.workItems.flatMap((item) => {
    const len = lengthByItem.get(item.id);
    return len ? [Math.ceil(len / (item.ratePerDay * SHIFTS[shiftOf(plan.phases[i])].crew) - 1e-9)] : [];
  });
}

/** Working days for a phase: as long as its slowest crew takes. */
export const phaseDays = (level: Level, plan: Plan, i: number): number => Math.max(0, ...daysByCrew(level, plan, i));

/** Days of work to pay for in a phase: every crew's days added up. */
export const crewDays = (level: Level, plan: Plan, i: number): number => daysByCrew(level, plan, i).reduce((sum, d) => sum + d, 0);

/** What a phase costs whatever the traffic does: setting it up (nothing if it has no work), and its crews' wages. */
export function phaseCosts(level: Level, plan: Plan, i: number): { setup: number; crews: number } {
  const { costs } = level;
  const shift = SHIFTS[shiftOf(plan.phases[i])];
  const premium = 1 + (shift.premium ? costs.nightPremium : 0);
  return {
    setup: plan.phases[i].workZoneIds.length > 0 ? costs.setupPerPhase * premium : 0,
    crews: crewDays(level, plan, i) * shift.wages * costs.crewPerDay * premium,
  };
}

export interface Coverage {
  total: number;
  assigned: number;
  unassigned: string[];
}

export function coverage(level: Level, plan: Plan): Coverage {
  const all = workZones(level, plan);
  const unassigned = all.filter((z) => phaseOfZone(plan, z.id) < 0).map((z) => z.id);
  return { total: all.length, assigned: all.length - unassigned.length, unassigned };
}

/** Lines made of the same device between the same points (to the nearest meter) are bought once, however many phases use them. */
export function deviceCost(level: Level, plan: Plan): number {
  const seen = new Map<string, number>();
  for (const p of plan.phases) {
    for (const c of p.control.cones) {
      const device = deviceOf(c);
      const [a, b] = [c.a, c.b].map((q) => `${Math.round(q.s)},${Math.round(q.d)}`).sort();
      seen.set(`${device}|${a}|${b}`, mToFt(Math.hypot(c.b.s - c.a.s, c.b.d - c.a.d)) * level.costs.devicePerFt[device]);
    }
  }
  let total = 0;
  for (const v of seen.values()) total += v;
  return Math.round(total);
}

/** The same sign in the same place in several phases is bought once. */
export function signCost(level: Level, plan: Plan): number {
  const seen = new Map<string, number>();
  for (const p of plan.phases) {
    for (const s of p.control.signs ?? []) seen.set(`${s.kind}|${Math.round(s.s)}|${s.dir}|${Math.round(signD(s))}`, level.costs.signEach[s.kind]);
  }
  let total = 0;
  for (const v of seen.values()) total += v;
  return total;
}

/** The costs that do not depend on traffic, by what they are for. */
export interface FixedCosts {
  setup: number;
  crews: number;
  paving: number;
  devices: number;
  signs: number;
  lines: number;
  /** All of them added up. */
  total: number;
  phasesWithWork: number;
}

/** Costs that do not depend on traffic: setting up each phase that has work, crew wages, temporary paving, devices, signs and moving lane lines. */
export function fixedCosts(level: Level, plan: Plan): FixedCosts {
  const phases = plan.phases.map((_, i) => phaseCosts(level, plan, i));
  const parts = {
    setup: Math.round(phases.reduce((sum, p) => sum + p.setup, 0)),
    crews: Math.round(phases.reduce((sum, p) => sum + p.crews, 0)),
    paving: pavingCost(level, plan),
    devices: deviceCost(level, plan),
    signs: signCost(level, plan),
    lines: lineCost(level, plan),
  };
  return { ...parts, total: Object.values(parts).reduce((sum, c) => sum + c, 0), phasesWithWork: plan.phases.filter((p) => p.workZoneIds.length > 0).length };
}

// ---------- files ----------

/** The game's name before RoadPhaser. Keep it: saved plan files carry it. */
export const PLAN_FORMAT = 'road-work-zone-plan';

export function serializePlan(plan: Plan): string {
  return JSON.stringify({ format: PLAN_FORMAT, version: 6, plan }, null, 2);
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

function parsePoint(v: unknown, where: string): { s: number; d: number } {
  if (!isObj(v) || !isNum(v.s) || !isNum(v.d)) throw new Error(`${where}: expected {s, d} numbers`);
  return { s: v.s, d: v.d };
}

function parseShift(p: Record<string, unknown>, where: string): { shift?: ShiftKind } {
  if (p.shift === undefined || p.shift === null || p.shift === 'day') return {};
  if (!SHIFT_KINDS.includes(p.shift as ShiftKind)) throw new Error(`${where}: unknown work hours`);
  return { shift: p.shift as ShiftKind };
}

function parseSigns(c: Record<string, unknown>, where: string): { signs?: Sign[] } {
  if (c.signs === undefined || c.signs === null) return {};
  if (!Array.isArray(c.signs)) throw new Error(`${where}: signs must be a list`);
  const signs = c.signs.map((x: unknown) => {
    if (!isObj(x) || !SIGN_KINDS.includes(x.kind as SignKind) || !isNum(x.s) || (x.dir !== 1 && x.dir !== -1)) throw new Error(`${where}: bad sign`);
    const sign: Sign = { kind: x.kind as SignKind, s: x.s, dir: x.dir as 1 | -1 };
    // Version 6 adds where the sign stands sideways.
    if (x.d !== undefined) {
      if (!isNum(x.d) || Math.abs(x.d) > MAX_ABS_D) throw new Error(`${where}: bad sign position`);
      sign.d = x.d;
    }
    return sign;
  });
  return signs.length ? { signs } : {};
}

function parseSpeedLimit(c: Record<string, unknown>, where: string): { speedLimitMph?: number } {
  if (c.speedLimitMph === undefined || c.speedLimitMph === null) return {};
  if (!isNum(c.speedLimitMph) || c.speedLimitMph < 5 || c.speedLimitMph > 100) throw new Error(`${where}: speed limit must be between 5 and 100 mph`);
  return { speedLimitMph: c.speedLimitMph };
}

function parsePaving(c: Record<string, unknown>, level: Level, where: string): PavePatch[] {
  // Version 1 files have crossovers {sMin, sMax}: rectangles across the median.
  if (Array.isArray(c.crossovers) && !Array.isArray(c.paving)) {
    return c.crossovers.map((x: unknown) => {
      if (!isObj(x) || !isNum(x.sMin) || !isNum(x.sMax)) throw new Error(`${where}: bad crossover`);
      return { points: rectPolygon(Math.min(x.sMin, x.sMax), Math.max(x.sMin, x.sMax), level.median.dMin, level.median.dMax) };
    });
  }
  if (!Array.isArray(c.paving)) throw new Error(`${where}: control is incomplete`);
  return c.paving.map((x: unknown) => {
    if (!isObj(x) || !Array.isArray(x.points) || x.points.length < 3) throw new Error(`${where}: paving needs at least 3 corners`);
    const points = x.points.map((p) => parsePoint(p, `${where} paving`));
    if (points.some((p) => Math.abs(p.d) > MAX_ABS_D)) throw new Error(`${where}: paving is too far from the road`);
    if (!isSimple(points)) throw new Error(`${where}: paving outline crosses itself`);
    // Version 6: paving made for one lane ("Pave under") remembers it, and so does an emergency pull-off.
    if (typeof x.lane === 'string' && level.lanes.some((l) => l.id === x.lane)) return { points, lane: x.lane };
    return x.bay === true ? { points, bay: true } : { points };
  });
}

/** Read a plan from JSON (a saved file or the raw plan object), checking every field. */
export function parsePlan(text: string, level: Level): Plan {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('This is not a JSON file.');
  }
  const body = isObj(raw) && raw.format === PLAN_FORMAT ? raw.plan : raw;
  if (!isObj(body)) throw new Error('No plan found in the file.');
  if (body.levelId !== level.id) throw new Error(`This plan is for "${String(body.levelId)}", not ${level.name}.`);
  if (!Array.isArray(body.splits) || !body.splits.every(isNum)) throw new Error('splits: expected a list of numbers');
  if (!Array.isArray(body.phases) || body.phases.length === 0) throw new Error('phases: expected at least one phase');
  const laneIds = new Set(level.lanes.map((l) => l.id));

  const phases: Phase[] = body.phases.map((p: unknown, i: number) => {
    const where = `phase ${i + 1}`;
    if (!isObj(p) || typeof p.id !== 'string') throw new Error(`${where}: missing id`);
    if (!Array.isArray(p.workZoneIds) || !p.workZoneIds.every((z) => typeof z === 'string')) throw new Error(`${where}: workZoneIds must be strings`);
    const c = p.control;
    if (!isObj(c) || !Array.isArray(c.lanes) || !Array.isArray(c.cones)) throw new Error(`${where}: control is incomplete`);
    return {
      id: p.id,
      name: `Phase ${i + 1}`,
      workZoneIds: [...new Set(p.workZoneIds as string[])],
      ...parseShift(p, where),
      control: {
        lanes: c.lanes.map((l: unknown) => {
          if (!isObj(l) || typeof l.laneId !== 'string' || !laneIds.has(l.laneId)) throw new Error(`${where}: unknown lane`);
          if (!Array.isArray(l.handles)) throw new Error(`${where}: lane ${l.laneId} has no handles`);
          return { laneId: l.laneId, handles: l.handles.map((h) => parsePoint(h, `${where} lane ${l.laneId}`)) };
        }),
        cones: c.cones.map((k: unknown) => {
          if (!isObj(k)) throw new Error(`${where}: bad cone line`);
          const line: { a: { s: number; d: number }; b: { s: number; d: number }; device?: DeviceKind } = { a: parsePoint(k.a, `${where} cones`), b: parsePoint(k.b, `${where} cones`) };
          if (k.device !== undefined && k.device !== 'cone') {
            if (!DEVICE_KINDS.includes(k.device as DeviceKind)) throw new Error(`${where}: unknown device`);
            line.device = k.device as DeviceKind;
          }
          return line;
        }),
        paving: parsePaving(c, level, where),
        ...parseSpeedLimit(c, where),
        ...parseSigns(c, where),
      },
    };
  });
  // A zone may only be in one phase: the first one wins.
  const seen = new Set<string>();
  for (const p of phases) {
    p.workZoneIds = p.workZoneIds.filter((id) => !seen.has(id) && (seen.add(id), true));
  }
  const plan: Plan = { levelId: level.id, splits: [...body.splits], phases };
  normalizeSplits(level, plan);
  return plan;
}
