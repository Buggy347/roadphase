import type { Plan } from '../core/model/plan';
import { LEVEL01_PIPE, LEVEL01_PROJECT, type Stretch } from './level01';

/** Where an "Add a lane" plan goes: which level, the stretch widened, and the drainage pipe's station (null: none). */
export interface WidenPlace {
  levelId: string;
  on: Stretch;
  pipeAt: number | null;
}

export const LEVEL01_PLACE: WidenPlace = { levelId: 'level01', on: LEVEL01_PROJECT, pipeAt: (LEVEL01_PIPE.sMin + LEVEL01_PIPE.sMax) / 2 };

/**
 * A straightforward plan for level 1, for tests and for checking the editor
 * (dev builds load it with ?example=1). Not a model answer: phase 2 closes the
 * outside lanes, so it queues at design-hour demand.
 *
 * Phase 1 builds both new lanes, with traffic nudged 1 m toward the median and
 * cones along the work. Phase 2 does both tie-ins behind cone tapers, and with
 * the outside lanes closed anyway, the outside halves of the drainage pipes and
 * the final lane lines. Phase 3 digs the inside halves of the pipes at night,
 * behind short cone tapers.
 *
 * It fits any "Add a lane" job: `on` is the stretch being widened and `pipeAt` the
 * station of the drainage pipe (null: no pipe, so no phase 3).
 */
export function level01Example({ levelId, on, pipeAt }: WidenPlace = LEVEL01_PLACE): Plan {
  const { sMin, sMax } = on;
  const shiftIn = (id: string, d: number, by: number) => ({
    laneId: id,
    handles: [
      { s: 0, d },
      { s: sMin - 250, d },
      { s: sMin - 30, d: d - by },
      { s: sMax + 30, d: d - by },
      { s: sMax + 250, d },
      { s: 2600, d },
    ],
  });
  return {
    levelId,
    splits: [],
    phases: [
      {
        id: 'phase-1',
        name: 'Phase 1',
        workZoneIds: ['eb-widen@0', 'wb-widen@0'],
        control: {
          lanes: [shiftIn('eb-in', 9.0, 1.0), shiftIn('eb-out', 12.6, 1.0), shiftIn('wb-in', -9.0, -1.0), shiftIn('wb-out', -12.6, -1.0)],
          cones: [
            { a: { s: sMin - 120, d: 14.4 }, b: { s: sMin, d: 13.6 } },
            { a: { s: sMin, d: 13.6 }, b: { s: sMax, d: 13.6 } },
            { a: { s: sMax + 120, d: -14.4 }, b: { s: sMax, d: -13.6 } },
            { a: { s: sMax, d: -13.6 }, b: { s: sMin, d: -13.6 } },
          ],
          paving: [],
        },
      },
      {
        id: 'phase-2',
        name: 'Phase 2',
        workZoneIds: ['eb-tiein@0', 'wb-tiein@0', ...(pipeAt === null ? [] : ['eb-pipe-out@0', 'wb-pipe-out@0']), 'eb-lines@0', 'wb-lines@0'],
        control: {
          lanes: [],
          cones: [
            { a: { s: sMin - 300, d: 14.4 }, b: { s: sMin - 30, d: 10.8 } },
            { a: { s: sMin - 30, d: 10.8 }, b: { s: sMax, d: 10.8 } },
            { a: { s: sMax + 300, d: -14.4 }, b: { s: sMax + 30, d: -10.8 } },
            { a: { s: sMax + 30, d: -10.8 }, b: { s: sMin, d: -10.8 } },
          ],
          paving: [],
        },
      },
      ...(pipeAt === null ? [] : [pipePhase('phase-3', 'Phase 3', ['eb-pipe-in@0', 'wb-pipe-in@0'], pipeAt)]),
    ],
  };
}

/**
 * A night phase digging the inside halves of the drainage pipes: a cone taper
 * moves each direction's traffic into its outside lane past the trench.
 */
export function pipePhase(id: string, name: string, workZoneIds: string[], at = 1300): Plan['phases'][number] {
  return {
    id,
    name,
    shift: 'night',
    workZoneIds,
    control: {
      lanes: [],
      cones: [
        { a: { s: at - 150, d: 7.2 }, b: { s: at - 15, d: 10.8 } },
        { a: { s: at - 15, d: 10.8 }, b: { s: at + 15, d: 10.8 } },
        { a: { s: at + 150, d: -7.2 }, b: { s: at + 15, d: -10.8 } },
        { a: { s: at + 15, d: -10.8 }, b: { s: at - 15, d: -10.8 } },
      ],
      paving: [],
    },
  };
}
