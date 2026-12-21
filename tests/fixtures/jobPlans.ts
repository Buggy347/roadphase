import type { DeviceKind } from '../../src/core/model/devices';
import type { Dir } from '../../src/core/model/level';
import { groundAt, pavePolygonsUnderLane } from '../../src/core/model/paving';
import type { ConeLine, LaneControl, Phase, Plan, Sign } from '../../src/core/model/plan';
import type { ShiftKind } from '../../src/core/model/shifts';
import { GUARDRAIL, SQUEEZE, jobNight, jobPipes, jobRisk, jobSqueeze } from '../../src/levels/careerLevels';

/**
 * Reference plans for the career jobs, used to calibrate their star targets
 * (checked in tests/jobs.test.ts) and to work out each job's recommended kit
 * (the 3-star plan; checked in tests/kit.test.ts). Like the level 1 plans, they
 * live with the tests so the game does not ship its answers.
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

/** A road work ahead sign beside the road, `ahead` meters upstream of where a closure starts. */
export const warningAhead = (dir: Dir, sFrom: number, sTo: number, ahead: number): Sign =>
  dir > 0 ? { kind: 'warning', s: sFrom - ahead, dir: 1, d: 19.5 } : { kind: 'warning', s: sTo + ahead, dir: -1, d: -19.5 };

export function phase(n: number, workZoneIds: string[], cones: ConeLine[] = [], extra: { shift?: ShiftKind; signs?: Sign[] } = {}): Phase {
  return {
    id: `phase-${n}`,
    name: `Phase ${n}`,
    ...(extra.shift && extra.shift !== 'day' ? { shift: extra.shift } : {}),
    workZoneIds,
    control: { lanes: [], cones, paving: [], ...(extra.signs ? { signs: extra.signs } : {}) },
  };
}

const plan = (levelId: string, ...phases: Phase[]): Plan => ({ levelId, splits: [], phases });

// ---------- job 1: pipe repair ----------

const PIPE = { sFrom: 1285, sTo: 1315, taper: 135 };
/** Inside half: traffic moves from the inside lane (and median shoulder) to the outside lane. */
const pipeIn = (dir: Dir): ConeLine[] => closure(dir, 7.2, 10.8, PIPE.sFrom, PIPE.sTo, PIPE.taper);
/** Outside half: traffic moves from the outside lane to the inside lane. */
const pipeOut = (dir: Dir): ConeLine[] => closure(dir, 14.4, 10.8, PIPE.sFrom, PIPE.sTo, PIPE.taper);

/** Both inside halves, then both outside halves, each behind cone tapers. */
export function pipesTapers(): Plan {
  return plan(
    jobPipes.id,
    phase(1, ['eb-pipe-in@0', 'wb-pipe-in@0'], [...pipeIn(1), ...pipeIn(-1)]),
    phase(2, ['eb-pipe-out@0', 'wb-pipe-out@0'], [...pipeOut(1), ...pipeOut(-1)]),
  );
}

/** The same two phases with no cones: drivers find the trench late. */
export function pipesBare(): Plan {
  return plan(jobPipes.id, phase(1, ['eb-pipe-in@0', 'wb-pipe-in@0']), phase(2, ['eb-pipe-out@0', 'wb-pipe-out@0']));
}

/** No cones, but a road work ahead sign for each direction (the starting kit has two). */
export function pipesSigns(): Plan {
  const signs = [warningAhead(1, PIPE.sFrom, PIPE.sTo, 300), warningAhead(-1, PIPE.sFrom, PIPE.sTo, 300)];
  return plan(jobPipes.id, phase(1, ['eb-pipe-in@0', 'wb-pipe-in@0'], [], { signs }), phase(2, ['eb-pipe-out@0', 'wb-pipe-out@0'], [], { signs }));
}

/** One half at a time, each behind a cone taper: four setups. */
export function pipesFour(): Plan {
  return plan(
    jobPipes.id,
    phase(1, ['eb-pipe-in@0'], pipeIn(1)),
    phase(2, ['eb-pipe-out@0'], pipeOut(1)),
    phase(3, ['wb-pipe-in@0'], pipeIn(-1)),
    phase(4, ['wb-pipe-out@0'], pipeOut(-1)),
  );
}

// ---------- job 2: resurface at night ----------

/** The outside lane closed over the whole project, behind a 270 m taper. */
const resurfaceCones = (dir: Dir): ConeLine[] => closure(dir, 14.4, 10.8, 520, 2080, 270);

export function nightOne(shift: ShiftKind = 'night'): Plan {
  return plan(jobNight.id, phase(1, ['eb-resurface@0', 'wb-resurface@0'], [...resurfaceCones(1), ...resurfaceCones(-1)], { shift }));
}

/** One direction a night: half the cones, but two setups. */
export function nightTwo(): Plan {
  return plan(jobNight.id, phase(1, ['eb-resurface@0'], resurfaceCones(1), { shift: 'night' }), phase(2, ['wb-resurface@0'], resurfaceCones(-1), { shift: 'night' }));
}

// ---------- job 4: tight squeeze ----------

/** Both inside lanes closed behind 270 m tapers; traffic squeezes into the outside lane. */
export function squeezeClose(shift: ShiftKind = 'night'): Plan {
  const cones = (dir: Dir) => closure(dir, 7.2, 11.25, SQUEEZE.sMin, SQUEEZE.sMax, 270);
  return plan(jobSqueeze.id, phase(1, ['eb-rebuild@0', 'wb-rebuild@0'], [...cones(1), ...cones(-1)], { shift }));
}

/**
 * Both lanes of each direction moved 4.4 m outward over 150 m transitions, onto temporary paving
 * laid under them ("Pave under"), with cones along the edge of the work.
 */
export function squeezePaved(shift: ShiftKind = 'day'): Plan {
  const edge = (dir: Dir): ConeLine => ({ a: { s: SQUEEZE.sMin - 30, d: dir * 11.4 }, b: { s: SQUEEZE.sMax + 30, d: dir * 11.4 } });
  const p = plan(jobSqueeze.id, phase(1, ['eb-rebuild@0', 'wb-rebuild@0'], [edge(1), edge(-1)], { shift }));
  const [a, b, c, e] = [SQUEEZE.sMin - 190, SQUEEZE.sMin - 40, SQUEEZE.sMax + 40, SQUEEZE.sMax + 190];
  const lanes: LaneControl[] = jobSqueeze.lanes.map((l) => {
    const d = l.d + Math.sign(l.d) * 4.4;
    return { laneId: l.id, handles: [{ s: 0, d: l.d }, { s: a, d: l.d }, { s: b, d }, { s: c, d }, { s: e, d: l.d }, { s: 2600, d: l.d }] };
  });
  p.phases[0].control.lanes = lanes;
  const ground = groundAt(jobSqueeze, p, 0);
  for (const lc of lanes) {
    const def = jobSqueeze.lanes.find((l) => l.id === lc.laneId)!;
    p.phases[0].control.paving.push(...pavePolygonsUnderLane(ground, def.d, def.width, lc.handles, 2600));
  }
  return p;
}

// ---------- job 5: workers at risk ----------

/** A line of devices at offset |d| beside the guardrail work, 20 m past each end. */
const railLine = (dir: Dir, d: number, device?: DeviceKind): ConeLine => ({
  a: { s: GUARDRAIL.sMin - 20, d: dir * d },
  b: { s: GUARDRAIL.sMax + 20, d: dir * d },
  ...(device && device !== 'cone' ? { device } : {}),
});
const RAIL_WORK = ['eb-guardrail@0', 'wb-guardrail@0'];

/** Concrete barrier on the shoulder, between the outside lane and the work. */
export function riskBarrier(shift: ShiftKind = 'day'): Plan {
  return plan(jobRisk.id, phase(1, RAIL_WORK, [railLine(1, 14.9, 'barrier'), railLine(-1, 14.9, 'barrier')], { shift }));
}

/** Nothing between the traffic and the workers. */
export function riskBare(shift: ShiftKind = 'day'): Plan {
  return plan(jobRisk.id, phase(1, RAIL_WORK, [], { shift }));
}

/** Drums on the shoulder: they keep drivers off it but stop little. */
export function riskDrums(): Plan {
  return plan(jobRisk.id, phase(1, RAIL_WORK, [railLine(1, 14.85, 'drum'), railLine(-1, 14.85, 'drum')]));
}

/** The outside lanes closed past the work, so traffic passes a lane away. */
export function riskClose(shift: ShiftKind = 'night'): Plan {
  const cones = (dir: Dir) => closure(dir, 14.4, 10.8, GUARDRAIL.sMin - 20, GUARDRAIL.sMax + 20, 270);
  return plan(jobRisk.id, phase(1, RAIL_WORK, [...cones(1), ...cones(-1)], { shift }));
}

/** Every reference plan by job, for `npm run score -- --job <id>`. */
export const JOB_PLANS: Record<string, { name: string; plan: () => Plan }[]> = {
  'pipe-repair': [
    { name: 'tapers: two phases behind cone tapers', plan: pipesTapers },
    { name: 'bare: two phases, no cones', plan: pipesBare },
    { name: 'signs: two phases, warning signs, no cones', plan: pipesSigns },
    { name: 'four: one half per phase', plan: pipesFour },
  ],
  'night-resurface': [
    { name: 'night: both directions in one night phase', plan: () => nightOne('night') },
    { name: 'day: both directions closed in the daytime', plan: () => nightOne('day') },
    { name: 'round the clock', plan: () => nightOne('allDay') },
    { name: 'two nights: one direction per phase', plan: nightTwo },
  ],
  'tight-squeeze': [
    { name: 'paved: lanes shifted onto temporary paving, day shift', plan: () => squeezePaved('day') },
    { name: 'paved at night', plan: () => squeezePaved('night') },
    { name: 'close at night: inside lanes closed', plan: () => squeezeClose('night') },
    { name: 'close by day', plan: () => squeezeClose('day') },
  ],
  'workers-at-risk': [
    { name: 'barrier: concrete barrier beside the work, day shift', plan: () => riskBarrier('day') },
    { name: 'barrier at night', plan: () => riskBarrier('night') },
    { name: 'close at night: outside lanes closed', plan: () => riskClose('night') },
    { name: 'bare at night: no protection', plan: () => riskBare('night') },
    { name: 'drums by day', plan: riskDrums },
    { name: 'bare by day: no protection', plan: () => riskBare('day') },
    { name: 'close by day', plan: () => riskClose('day') },
  ],
};
