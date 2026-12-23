import type { Level, Rect } from '../core/model/level';
import { emptyControl, type ConeLine, type LaneControl, type PavePatch, type PhaseInput } from '../core/model/plan';
import { rectPolygon } from '../core/geometry/polygon';
import { level01 } from './level01';

/** Temporary paving across the median over an s range. */
const crossover = (sMin: number, sMax: number): PavePatch => ({
  points: rectPolygon(sMin, sMax, level01.median.dMin, level01.median.dMax),
});

/**
 * Hand-built single phases on level 1, used by the traffic sandbox, the
 * headless runner and the calibration tests. Each one shows off one behaviour.
 */
export interface Scenario {
  id: string;
  name: string;
  description: string;
  level: Level;
  input: PhaseInput;
}

const cones = (s0: number, d0: number, s1: number, d1: number): ConeLine => ({ a: { s: s0, d: d0 }, b: { s: s1, d: d1 } });
const shift = (laneId: string, ...pts: [number, number][]): LaneControl => ({
  laneId,
  handles: pts.map(([s, d]) => ({ s, d })),
});

const ebOutsideClosed: Rect = { sMin: 1000, sMax: 1700, dMin: 11.3, dMax: 17.4 };
const ebWidening: Rect = { sMin: 700, sMax: 1900, dMin: 13.8, dMax: 21.0 };
const wbWidening: Rect = { sMin: 700, sMax: 1900, dMin: -21.0, dMax: -13.8 };

export const SCENARIOS: Scenario[] = [
  {
    id: 'closure-cones',
    name: 'Lane closure, cone taper',
    description:
      'The eastbound outside lane is closed for 2,300 ft, behind an 800 ft line of cones that closes it bit by bit. Drivers see the cones early and merge before the closure.',
    level: level01,
    input: {
      activeZones: [ebOutsideClosed],
      builtPatches: [],
      control: {
        ...emptyControl(),
        cones: [cones(760, 14.4, 1000, 11.0), cones(1000, 11.0, 1700, 11.0), cones(1700, 11.0, 1730, 14.4)],
      },
    },
  },
  {
    id: 'closure-bare',
    name: 'Lane closure, no cones',
    description: 'The same closed lane with no cones. Drivers only notice the work up close, then merge late and brake hard.',
    level: level01,
    input: { activeZones: [ebOutsideClosed], builtPatches: [], control: emptyControl() },
  },
  {
    id: 'widen-noshift',
    name: 'Widening, traffic not shifted',
    description:
      'Both new outside lanes are being built. Traffic stays where it is, so the outside lanes are squeezed against the work.',
    level: level01,
    input: { activeZones: [ebWidening, wbWidening], builtPatches: [], control: emptyControl() },
  },
  {
    id: 'widen-shift',
    name: 'Widening, traffic shifted to the median',
    description:
      'Both new outside lanes are being built. Both directions shift 4 ft toward the median, onto the inside shoulder, behind a line of cones.',
    level: level01,
    input: {
      activeZones: [ebWidening, wbWidening],
      builtPatches: [],
      control: {
        lanes: [
          shift('eb-in', [450, 9.0], [650, 7.8], [1950, 7.8], [2150, 9.0]),
          shift('eb-out', [450, 12.6], [650, 11.4], [1950, 11.4], [2150, 12.6]),
          shift('wb-in', [450, -9.0], [650, -7.8], [1950, -7.8], [2150, -9.0]),
          shift('wb-out', [450, -12.6], [650, -11.4], [1950, -11.4], [2150, -12.6]),
        ],
        cones: [
          cones(550, 17.4, 700, 13.6),
          cones(700, 13.6, 1900, 13.6),
          cones(1900, 13.6, 1950, 17.4),
          cones(2050, -17.4, 1900, -13.6),
          cones(1900, -13.6, 700, -13.6),
          cones(700, -13.6, 650, -17.4),
        ],
        paving: [],
      },
    },
  },
  {
    id: 'crossover',
    name: 'Crossover, two lanes and one',
    description:
      'The whole eastbound side is closed for work. Both eastbound lanes cross the median and share the westbound side, ' +
      'which drops to one lane on its outside edge.',
    level: level01,
    input: {
      activeZones: [{ sMin: 900, sMax: 1700, dMin: 6.0, dMax: 17.4 }],
      builtPatches: [],
      control: {
        lanes: [
          shift('eb-in', [500, 9.0], [750, -11.2], [1850, -11.2], [2100, 9.0]),
          shift('eb-out', [500, 12.6], [750, -7.8], [1850, -7.8], [2100, 12.6]),
          shift('wb-in', [250, -9.0], [450, -15.4], [2150, -15.4], [2350, -9.0]),
          shift('wb-out', [150, -12.6], [300, -15.4], [2350, -15.4], [2500, -12.6]),
        ],
        cones: [cones(800, -13.3, 1800, -13.3)],
        paving: [crossover(480, 780), crossover(1820, 2120)],
      },
    },
  },
  {
    id: 'opposing-overlap',
    name: 'Bad crossover: lanes overlap',
    description:
      'One eastbound lane is crossed onto the westbound inside lane without moving westbound traffic out of the way. ' +
      'Both directions now have to take turns on the same pavement.',
    level: level01,
    input: {
      activeZones: [],
      builtPatches: [],
      control: {
        lanes: [shift('eb-in', [850, 9.0], [1000, -9.0], [1300, -9.0], [1450, 9.0])],
        cones: [],
        paving: [crossover(820, 1030), crossover(1270, 1480)],
      },
    },
  },
  {
    id: 'grass-shift',
    name: 'Bad shift: lane onto grass',
    description: 'The eastbound outside lane is shifted onto unbuilt ground, where cars can only crawl.',
    level: level01,
    input: {
      activeZones: [],
      builtPatches: [],
      control: { ...emptyControl(), lanes: [shift('eb-out', [900, 12.6], [1000, 19.2], [1400, 19.2], [1500, 12.6])] },
    },
  },
  {
    id: 'baseline',
    name: 'No work',
    description: 'The highway as it is today.',
    level: level01,
    input: { activeZones: [], builtPatches: [], control: emptyControl() },
  },
];

export const scenarioById = (id: string): Scenario | undefined => SCENARIOS.find((s) => s.id === id);
