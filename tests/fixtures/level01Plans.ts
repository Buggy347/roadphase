import type { Plan } from '../../src/core/model/plan';
import { level01Example } from '../../src/levels/level01Example';

/**
 * Reference plans for level 1, used to calibrate and check the star
 * thresholds. They live with the tests so the game does not ship its answers.
 *
 *   level01Example()   two phases, outside lanes closed for the tie-ins      ~$277k  1 star
 *   level01Staged()    three phases with segments, ends done under closure   ~$183k  2 stars
 *   level01TwoPhase()  two phases, outside lane moved onto the new pavement  ~$115k  3 stars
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
    crossovers: [],
  };
}

export function level01Staged(): Plan {
  const plan = level01Example();
  plan.splits = [700, 1900];
  const all = (item: string): string[] => [0, 1, 2].map((i) => `${item}@${i}`);
  plan.phases[0].workZoneIds = [...all('eb-widen'), ...all('wb-widen')];
  plan.phases[1] = {
    id: 'phase-2',
    name: 'Phase 2',
    workZoneIds: ['eb-tiein@1', 'wb-tiein@1'],
    control: tieInControl([550, 700, 1900, 2050], 16.6, 8.4, 700, 1900),
  };
  plan.phases.push({
    id: 'phase-3',
    name: 'Phase 3',
    workZoneIds: ['eb-tiein@0', 'eb-tiein@2', 'wb-tiein@0', 'wb-tiein@2'],
    control: level01Example().phases[1].control,
  });
  return plan;
}

export function level01TwoPhase(): Plan {
  const plan = level01Example();
  // The outside lane leaves its line before the project and squeezes past the
  // tie-in on the shoulder edge until the new pavement starts.
  plan.phases[1].control = tieInControl([350, 540, 2060, 2250], 16.4, 8.4, 550, 2050);
  return plan;
}
