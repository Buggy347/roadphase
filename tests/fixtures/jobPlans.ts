import type { DeviceKind } from '../../src/core/model/devices';
import type { Dir, Level } from '../../src/core/model/level';
import { groundAt, pavePolygonsUnderLane } from '../../src/core/model/paving';
import type { ConeLine, LaneControl, Phase, Plan } from '../../src/core/model/plan';
import type { ShiftKind } from '../../src/core/model/shifts';
import type { GuardrailSpec, JobSpec, PipesSpec, ResurfaceSpec, SqueezeSpec } from '../../src/levels/careerLevels';
import type { Stretch } from '../../src/levels/level01';
import type { WidenPlace } from '../../src/levels/level01Example';
import { level01Example, level01Staged, level01TwoPhase } from './level01Plans';

/**
 * Reference plans for the career's five kinds of job, fitted to any version of
 * them. scripts/makeJobs.ts simulates the good one to set what each version pays and
 * the equipment it requires. The others are for comparing (npm run score -- --job).
 * They live with the tests so the game does not ship its answers.
 */

/**
 * Cones closing one lane of a direction between sFrom and sTo: a taper from `dFrom` (where the
 * closed lane's traffic starts out) across to `dLine` (the lane line it merges over), then a line
 * along the work. For westbound traffic (dir -1) everything is mirrored and runs toward -s.
 */
export function closure(dir: Dir, dFrom: number, dLine: number, sFrom: number, sTo: number, taper: number): ConeLine[] {
  if (dir > 0) {
    return [
      { a: { s: sFrom - taper, d: dFrom }, b: { s: sFrom, d: dLine } },
      { a: { s: sFrom, d: dLine }, b: { s: sTo, d: dLine } },
    ];
  }
  return [
    { a: { s: sTo + taper, d: -dFrom }, b: { s: sTo, d: -dLine } },
    { a: { s: sTo, d: -dLine }, b: { s: sFrom, d: -dLine } },
  ];
}

export function phase(n: number, workZoneIds: string[], cones: ConeLine[] = [], shift: ShiftKind = 'day'): Phase {
  return { id: `phase-${n}`, name: `Phase ${n}`, ...(shift !== 'day' ? { shift } : {}), workZoneIds, control: { lanes: [], cones, paving: [] } };
}

const id = (dir: Dir): string => (dir > 0 ? 'eb' : 'wb');

/** Closing one lane: the inside lane's traffic (and median shoulder) moves out, or the outside lane's moves in. */
const closeLane = (dir: Dir, lane: 'in' | 'out', on: Stretch, taper: number): ConeLine[] => closure(dir, lane === 'in' ? 7.2 : 14.4, 10.8, on.sMin, on.sMax, taper);

const wider = (on: Stretch, by: number): Stretch => ({ sMin: on.sMin - by, sMax: on.sMax + by });

/** How far lanes move out to clear one-lane work (m). A wide shoulder has room for it. */
const MOVE_OUT = 4.4;

/** Lanes moved outward past the work over 150 m transitions: both of each direction's, or only the outside one. */
function movedOut(level: Level, dirs: Dir[], lanes: 'both' | 'out', on: Stretch): LaneControl[] {
  const [a, b, c, e] = [on.sMin - 190, on.sMin - 40, on.sMax + 40, on.sMax + 190];
  return level.lanes
    .filter((l) => dirs.includes(l.dir) && (lanes === 'both' || l.id.endsWith('out')))
    .map((l) => {
      const d = l.d + Math.sign(l.d) * MOVE_OUT;
      return { laneId: l.id, handles: [{ s: 0, d: l.d }, { s: a, d: l.d }, { s: b, d }, { s: c, d }, { s: e, d: l.d }, { s: 2600, d: l.d }] };
    });
}

/** Cones along the edge of the work, 30 m past each end. */
const edgeCones = (dirs: Dir[], d: number, on: Stretch): ConeLine[] => dirs.map((dir) => ({ a: { s: on.sMin - 30, d: dir * d }, b: { s: on.sMax + 30, d: dir * d } }));

// ---------- pipe repair ----------

const pipeZones = (spec: PipesSpec, half: 'in' | 'out', dirs = spec.dirs): string[] =>
  spec.at.flatMap((_, i) => dirs.map((dir) => `${id(dir)}-pipe${spec.at.length > 1 ? i + 1 : ''}-${half}@0`));
const pipeCones = (spec: PipesSpec, half: 'in' | 'out', dirs = spec.dirs): ConeLine[] =>
  spec.at.flatMap((s) => dirs.flatMap((dir) => closeLane(dir, half, { sMin: s - 15, sMax: s + 15 }, 135)));

/** Every inside half, then every outside half, each behind cone tapers. */
const pipesTapers = (levelId: string, spec: PipesSpec, shift: ShiftKind = 'day'): Plan => ({
  levelId,
  splits: [],
  phases: [phase(1, pipeZones(spec, 'in'), pipeCones(spec, 'in'), shift), phase(2, pipeZones(spec, 'out'), pipeCones(spec, 'out'), shift)],
});

/** The same two phases with cones only along the trench, not closing the lane ahead of it: drivers find it late. */
function pipesFlat(levelId: string, spec: PipesSpec): Plan {
  const plan = pipesTapers(levelId, spec);
  for (const p of plan.phases) p.control.cones = p.control.cones.filter((c) => c.a.d === c.b.d);
  return plan;
}

/** One side at a time: twice the setups. */
const pipesFour = (levelId: string, spec: PipesSpec): Plan => ({
  levelId,
  splits: [],
  phases: spec.dirs.flatMap((dir, i) => (['in', 'out'] as const).map((half, j) => phase(i * 2 + j + 1, pipeZones(spec, half, [dir]), pipeCones(spec, half, [dir])))),
});

// ---------- resurfacing ----------

/** The lane closed over the whole stretch in one phase, behind 270 m tapers. */
const resurfaceOne = (levelId: string, spec: ResurfaceSpec, shift: ShiftKind): Plan => ({
  levelId,
  splits: [],
  phases: [phase(1, spec.dirs.map((dir) => `${id(dir)}-resurface@0`), spec.dirs.flatMap((dir) => closeLane(dir, spec.lane, wider(spec, 30), 270)), shift)],
});

/** Two night phases: one side each, or on a one-sided job one half of the stretch each. */
function resurfaceTwo(levelId: string, spec: ResurfaceSpec): Plan {
  if (spec.dirs.length === 2) {
    return { levelId, splits: [], phases: spec.dirs.map((dir, i) => phase(i + 1, [`${id(dir)}-resurface@0`], closeLane(dir, spec.lane, wider(spec, 30), 270), 'night')) };
  }
  const [dir] = spec.dirs;
  const mid = Math.round((spec.sMin + spec.sMax) / 2);
  const halves: Stretch[] = [{ sMin: spec.sMin, sMax: mid }, { sMin: mid, sMax: spec.sMax }];
  return { levelId, splits: [mid], phases: halves.map((h, i) => phase(i + 1, [`${id(dir)}-resurface@${i}`], closeLane(dir, spec.lane, wider(h, 30), 270), 'night')) };
}

/** By day with every lane open: lanes moved out past the work, the outside one onto a wide shoulder. */
function resurfaceShoulder(level: Level, spec: ResurfaceSpec): Plan {
  const inside = spec.lane === 'in';
  const cones = inside ? edgeCones(spec.dirs, 11.35, spec) : [...edgeCones(spec.dirs, 10.35, spec), ...edgeCones(spec.dirs, 14.95, spec)];
  const p = phase(1, spec.dirs.map((dir) => `${id(dir)}-resurface@0`), cones);
  p.control.lanes = movedOut(level, spec.dirs, inside ? 'both' : 'out', spec);
  return { levelId: level.id, splits: [], phases: [p] };
}

// ---------- rebuild inside lanes (tight squeeze) ----------

const rebuildZones = (spec: SqueezeSpec): string[] => spec.dirs.map((dir) => `${id(dir)}-rebuild@0`);

/** The inside lanes closed behind 270 m tapers; traffic squeezes into the outside lane. */
const squeezeClose = (levelId: string, spec: SqueezeSpec, shift: ShiftKind): Plan => ({
  levelId,
  splits: [],
  phases: [phase(1, rebuildZones(spec), spec.dirs.flatMap((dir) => closure(dir, 7.2, 11.25, spec.sMin, spec.sMax, 270)), shift)],
});

/**
 * Both lanes of each direction moved out, with cones along the edge of the work: onto a wide shoulder,
 * or else onto temporary paving laid under them ("Pave under").
 */
function squeezeShift(level: Level, spec: SqueezeSpec): Plan {
  const p: Plan = { levelId: level.id, splits: [], phases: [phase(1, rebuildZones(spec), edgeCones(spec.dirs, 11.4, spec))] };
  const lanes = movedOut(level, spec.dirs, 'both', spec);
  p.phases[0].control.lanes = lanes;
  if (spec.wideShoulder) return p;
  const ground = groundAt(level, p, 0);
  for (const lc of lanes) {
    const def = level.lanes.find((l) => l.id === lc.laneId)!;
    p.phases[0].control.paving.push(...pavePolygonsUnderLane(ground, def.d, def.width, lc.handles, 2600));
  }
  return p;
}

// ---------- replace guardrail (workers at risk) ----------

const railZones = (spec: GuardrailSpec): string[] => spec.dirs.map((dir) => `${id(dir)}-guardrail@0`);

/** A line of devices on the shoulder, between the outside lane and the work, 20 m past each end. */
function railLine(dir: Dir, spec: GuardrailSpec, d: number, device: DeviceKind): ConeLine {
  const { sMin, sMax } = wider(spec, 20);
  return { a: { s: sMin, d: dir * d }, b: { s: sMax, d: dir * d }, device };
}

const railBarrier = (levelId: string, spec: GuardrailSpec): Plan => ({ levelId, splits: [], phases: [phase(1, railZones(spec), spec.dirs.map((dir) => railLine(dir, spec, 14.9, 'barrier')))] });

/** Nothing between the traffic and the workers. */
const railBare = (levelId: string, spec: GuardrailSpec): Plan => ({ levelId, splits: [], phases: [phase(1, railZones(spec))] });

/** The outside lanes closed past the work, so traffic passes a lane away. */
const railClose = (levelId: string, spec: GuardrailSpec, shift: ShiftKind): Plan => ({
  levelId,
  splits: [],
  phases: [phase(1, railZones(spec), spec.dirs.flatMap((dir) => closeLane(dir, 'out', wider(spec, 20), 270)), shift)],
});

// ---------- all of them ----------

/**
 * What a reference plan is for: `good` is what the job teaches, and sets its pay and equipment.
 * `other` plans are what else a player might do, good or bad.
 */
export type PlanRole = 'good' | 'other';

export interface ReferencePlan {
  role: PlanRole;
  name: string;
  plan: Plan;
}

/** Every reference plan for one version of a job, the good one first. */
export function referencePlans(level: Level, spec: JobSpec): ReferencePlan[] {
  const on = level.id;
  switch (spec.kind) {
    case 'pipes':
      return [
        { role: 'good', name: 'inside halves then outside halves, behind cone tapers', plan: pipesTapers(on, spec) },
        { role: 'other', name: 'the same with no tapers', plan: pipesFlat(on, spec) },
        ...(spec.dirs.length === 2 ? [{ role: 'other' as const, name: 'one side at a time', plan: pipesFour(on, spec) }] : []),
      ];
    case 'resurface':
      return [
        // With a wide shoulder, working by day with every lane open is the idea; the night phase costs about the same.
        ...(spec.wideShoulder ? [{ role: 'good' as const, name: 'lanes shifted onto the shoulder, by day', plan: resurfaceShoulder(level, spec) }] : []),
        { role: spec.wideShoulder ? 'other' : 'good', name: 'one night phase', plan: resurfaceOne(on, spec, 'night') },
        { role: 'other', name: 'two night phases', plan: resurfaceTwo(on, spec) },
        { role: 'other', name: 'closed in the daytime', plan: resurfaceOne(on, spec, 'day') },
      ];
    case 'widen': {
      const place: WidenPlace = { levelId: on, on: { sMin: spec.sMin, sMax: spec.sMax }, pipeAt: spec.pipeAt };
      return [
        { role: 'good', name: 'lanes shifted for the tie-ins', plan: level01TwoPhase(place) },
        { role: 'other', name: 'tie-ins in segments', plan: level01Staged(place) },
        { role: 'other', name: 'lanes closed for the tie-ins', plan: level01Example(place) },
      ];
    }
    case 'squeeze':
      return [
        { role: 'good', name: `lanes shifted onto ${spec.wideShoulder ? 'the shoulder' : 'temporary paving'}`, plan: squeezeShift(level, spec) },
        { role: 'other', name: 'inside lanes closed at night', plan: squeezeClose(on, spec, 'night') },
        { role: 'other', name: 'inside lanes closed by day', plan: squeezeClose(on, spec, 'day') },
      ];
    case 'guardrail':
      return [
        { role: 'good', name: 'concrete barrier beside the work', plan: railBarrier(on, spec) },
        { role: 'other', name: 'outside lanes closed at night', plan: railClose(on, spec, 'night') },
        { role: 'other', name: 'no protection', plan: railBare(on, spec) },
      ];
  }
}
