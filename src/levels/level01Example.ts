import type { Plan } from '../core/model/plan';

/**
 * A straightforward two-phase plan for level 1, for tests and for checking the
 * editor (dev builds load it with ?example=1). Not a model answer: phase 2
 * closes the outside lanes, so it queues at design-hour demand.
 *
 * Phase 1 builds both new lanes, with traffic nudged 1 m toward the median and
 * cones along the work. Phase 2 does both tie-ins behind cone tapers.
 */
export function level01Example(): Plan {
  const shiftIn = (id: string, d: number, by: number) => ({
    laneId: id,
    handles: [
      { s: 0, d },
      { s: 300, d },
      { s: 520, d: d - by },
      { s: 2080, d: d - by },
      { s: 2300, d },
      { s: 2600, d },
    ],
  });
  return {
    levelId: 'level01',
    splits: [],
    phases: [
      {
        id: 'phase-1',
        name: 'Phase 1',
        workZoneIds: ['eb-widen@0', 'wb-widen@0'],
        control: {
          lanes: [shiftIn('eb-in', 9.0, 1.0), shiftIn('eb-out', 12.6, 1.0), shiftIn('wb-in', -9.0, -1.0), shiftIn('wb-out', -12.6, -1.0)],
          cones: [
            { a: { s: 430, d: 14.4 }, b: { s: 550, d: 13.6 } },
            { a: { s: 550, d: 13.6 }, b: { s: 2050, d: 13.6 } },
            { a: { s: 2170, d: -14.4 }, b: { s: 2050, d: -13.6 } },
            { a: { s: 2050, d: -13.6 }, b: { s: 550, d: -13.6 } },
          ],
          crossovers: [],
        },
      },
      {
        id: 'phase-2',
        name: 'Phase 2',
        workZoneIds: ['eb-tiein@0', 'wb-tiein@0'],
        control: {
          lanes: [],
          cones: [
            { a: { s: 250, d: 14.4 }, b: { s: 520, d: 10.8 } },
            { a: { s: 520, d: 10.8 }, b: { s: 2050, d: 10.8 } },
            { a: { s: 2350, d: -14.4 }, b: { s: 2080, d: -10.8 } },
            { a: { s: 2080, d: -10.8 }, b: { s: 550, d: -10.8 } },
          ],
          crossovers: [],
        },
      },
    ],
  };
}
