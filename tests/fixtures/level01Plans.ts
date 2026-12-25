import type { Plan } from '../../src/core/model/plan';
import { groundAt, pavePolygonsUnderLane } from '../../src/core/model/paving';
import { rectPolygon } from '../../src/core/geometry/polygon';
import { level01 } from '../../src/levels/level01';
import { LEVEL01_PLACE, level01Example, pipePhase, type WidenPlace } from '../../src/levels/level01Example';

/**
 * Reference plans for level 1, for comparing what different ideas cost. They
 * live with the tests so the game does not ship its answers.
 *
 *   level01Example()   outside lanes closed for the tie-ins                  the dearest
 *   level01Staged()    tie-ins in segments, ends done under closure
 *   level01TwoPhase()  outside lane moved onto the new pavement for tie-ins  the cheapest
 *
 * Each also puts the outside pipe halves and the lane lines in with the tie-ins
 * (that lane is closed anyway) and digs the inside pipe halves in a night phase.
 * See tests/score.test.ts for the totals. These three fit any "Add a lane" job (see WidenPlace).
 */

export { level01Example };

type Pin = { s: number; d: number };

/** Lane pins: on `from` at the road ends and up to a, on `to` from b to c, back on `from` from d. */
function shifted(laneId: string, from: number, to: number, [a, b, c, d]: [number, number, number, number]): { laneId: string; handles: Pin[] } {
  return {
    laneId,
    handles: [
      { s: 0, d: from },
      { s: a, d: from },
      { s: b, d: to },
      { s: c, d: to },
      { s: d, d: from },
      { s: 2600, d: from },
    ],
  };
}

/** The four lanes nudged toward the median by `inner`, with the outside lanes moved out to `outer`. */
function tieInControl(stations: [number, number, number, number], outer: number, inner: number, coneFrom: number, coneTo: number) {
  return {
    lanes: [
      shifted('eb-in', 9.0, inner, stations),
      shifted('eb-out', 12.6, outer, stations),
      shifted('wb-in', -9.0, -inner, stations),
      shifted('wb-out', -12.6, -outer, stations),
    ],
    cones: [10.4, 14.75, -10.4, -14.75].map((d) => ({ a: { s: coneFrom, d }, b: { s: coneTo, d } })),
    paving: [],
  };
}

export function level01Staged(place: WidenPlace = LEVEL01_PLACE): Plan {
  const { sMin, sMax } = place.on;
  const plan = level01Example(place);
  const [a, b] = [sMin + 150, sMax - 150];
  plan.splits = [a, b];
  const all = (item: string): string[] => [0, 1, 2].map((i) => `${item}@${i}`);
  plan.phases[0].workZoneIds = [...all('eb-widen'), ...all('wb-widen')];
  plan.phases[1] = {
    id: 'phase-2',
    name: 'Phase 2',
    workZoneIds: ['eb-tiein@1', 'wb-tiein@1', ...(place.pipeAt === null ? [] : ['eb-pipe-out@1', 'wb-pipe-out@1'])],
    control: tieInControl([sMin, a, b, sMax], 16.6, 8.4, a, b),
  };
  plan.phases[2] = {
    id: 'phase-3',
    name: 'Phase 3',
    workZoneIds: ['eb-tiein@0', 'eb-tiein@2', 'wb-tiein@0', 'wb-tiein@2', ...all('eb-lines'), ...all('wb-lines')],
    control: level01Example(place).phases[1].control,
  };
  if (place.pipeAt !== null) plan.phases.push(pipePhase('phase-4', 'Phase 4', ['eb-pipe-in@1', 'wb-pipe-in@1'], place.pipeAt));
  return plan;
}

export function level01TwoPhase(place: WidenPlace = LEVEL01_PLACE): Plan {
  const { sMin, sMax } = place.on;
  const plan = level01Example(place);
  // The outside lane leaves its line before the project and squeezes past the
  // tie-in on the shoulder edge until the new pavement starts.
  plan.phases[1].control = tieInControl([sMin - 200, sMin - 10, sMax + 10, sMax + 200], 16.4, 8.4, sMin, sMax);
  return plan;
}

/** Temporary paving across the median over an s range. */
const crossover = (sMin: number, sMax: number) => ({ points: rectPolygon(sMin, sMax, level01.median.dMin, level01.median.dMax) });

/**
 * Eastbound traffic crossed over onto the westbound pavement for the eastbound
 * work. The same crossovers serve phases 1 and 2, so they are built once. Concrete
 * barrier separates the two directions wherever they are close (a plan rule).
 * Phase 3 does the westbound work with the road back to normal and the westbound
 * outside lane closed behind cones.
 */
export function level01Crossover(): Plan {
  const lane = (laneId: string, ...pts: [number, number][]) => ({ laneId, handles: pts.map(([s, d]) => ({ s, d })) });
  const control = () => ({
    lanes: [
      lane('eb-in', [330, 9.0], [750, -11.2], [1850, -11.2], [2270, 9.0]),
      lane('eb-out', [330, 12.6], [750, -7.8], [1850, -7.8], [2270, 12.6]),
      lane('wb-in', [250, -9.0], [450, -15.4], [2150, -15.4], [2350, -9.0]),
      lane('wb-out', [150, -12.6], [300, -15.4], [2350, -15.4], [2500, -12.6]),
    ],
    cones: [{ a: { s: 620, d: -13.3 }, b: { s: 1980, d: -13.3 }, device: 'barrier' as const }],
    paving: [crossover(320, 770), crossover(1830, 2280)],
  });
  return {
    levelId: 'level01',
    splits: [],
    phases: [
      // With eastbound traffic over on the westbound side, both eastbound pipe halves can be dug in phase 1.
      { id: 'phase-1', name: 'Phase 1', workZoneIds: ['eb-widen@0', 'eb-pipe-in@0', 'eb-pipe-out@0'], control: control() },
      { id: 'phase-2', name: 'Phase 2', workZoneIds: ['eb-tiein@0', 'eb-lines@0'], control: control() },
      { id: 'phase-3', name: 'Phase 3', workZoneIds: ['wb-widen@0', 'wb-tiein@0', 'wb-pipe-out@0', 'wb-lines@0'], control: { lanes: [], cones: level01Example().phases[1].control.cones.filter((c) => c.a.d < 0), paving: [] } },
      pipePhase('phase-4', 'Phase 4', ['wb-pipe-in@0']),
    ],
  };
}

/** One eastbound lane crossed onto the westbound inside lane with nothing done for westbound traffic. */
export function level01OpposingOverlap(): Plan {
  const plan = level01Example();
  plan.phases = [
    {
      id: 'phase-1',
      name: 'Phase 1',
      workZoneIds: ['eb-widen@0', 'wb-widen@0', 'eb-tiein@0', 'wb-tiein@0'],
      control: {
        lanes: [
          { laneId: 'eb-in', handles: [{ s: 640, d: 9.0 }, { s: 1000, d: -9.0 }, { s: 1300, d: -9.0 }, { s: 1660, d: 9.0 }] },
        ],
        cones: [],
        paving: [crossover(620, 1020), crossover(1280, 1680)],
      },
    },
  ];
  return plan;
}

/**
 * The two-phase plan, but phase 1 moves all four lanes 3.6 m toward the median onto
 * temporary paving (the "pave under lane" shape). Temporary pavement caps speed at 45 mph
 * and costs ~$67k, so it works but costs more than the plain shift (~$217k).
 */
export function level01PavedShift(): Plan {
  const plan = level01TwoPhase();
  const lanes = level01.lanes.map((l) => {
    const d = l.d - Math.sign(l.d) * 3.6;
    return { laneId: l.id, handles: [{ s: 0, d: l.d }, { s: 300, d: l.d }, { s: 520, d }, { s: 2080, d }, { s: 2300, d: l.d }, { s: 2600, d: l.d }] };
  });
  plan.phases[0].control.lanes = lanes;
  const ground = groundAt(level01, plan, 0);
  for (const lc of lanes) {
    const def = level01.lanes.find((l) => l.id === lc.laneId)!;
    plan.phases[0].control.paving.push(...pavePolygonsUnderLane(ground, def.d, def.width, lc.handles, 2600));
  }
  return plan;
}
