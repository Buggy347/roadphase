import type { StripRole, Surface } from '../core/geometry/crossSection';

export const COLORS = {
  background: '#4a6f40',
  verge: '#4a6f40',
  median: '#467039',
  unbuilt: '#6d7a45',
  pavement: '#4a4d52',
  shoulder: '#5d6066',
  temp: '#3b3e42',
  newPavement: '#3f4247',
  workFill: '#8a6942',
  workHatch: 'rgba(40, 25, 10, 0.25)',
  workEdge: '#ff8a1f',
  equipment: '#f2c230',
  equipmentDark: '#6b5510',
  white: '#ececec',
  yellow: '#f2c418',
  cone: '#ff7417',
  queue: 'rgba(235, 45, 45, 0.85)',
  brake: '#ff2a2a',
  select: '#5ec8ff',
};

export function stripColor(role: StripRole, surface: Surface): string {
  if (role === 'median') return COLORS.median;
  if (role === 'unbuilt') return COLORS.unbuilt;
  if (role === 'verge') return COLORS.verge;
  return surfaceColor(surface);
}

export function surfaceColor(surface: Surface): string {
  switch (surface) {
    case 'pavement':
      return COLORS.pavement;
    case 'shoulder':
      return COLORS.shoulder;
    case 'temp':
      return COLORS.temp;
    case 'grass':
      return COLORS.verge;
  }
}

// Level 1 order: new lanes, tie-ins, eastbound pipe halves, westbound pipe halves, lane lines.
const WORK_ITEM_COLORS = ['#5ec8ff', '#5ec8ff', '#d58cff', '#d58cff', '#7cf2b0', '#ffd166', '#7cf2b0', '#ffd166', '#f4f4f4', '#f4f4f4'];

/** Outline colour for the level's i-th work item (same kind of work, same colour). */
export function workItemColor(i: number): string {
  return WORK_ITEM_COLORS[i % WORK_ITEM_COLORS.length];
}

const PHASE_COLORS = ['#ffb347', '#5ec8ff', '#d58cff', '#7cf2b0', '#ff7a90', '#ffe066', '#9fb3ff', '#c3e88d'];

/** Colour that marks phase i (0-based) wherever its work appears. */
export function phaseColor(i: number): string {
  return PHASE_COLORS[((i % PHASE_COLORS.length) + PHASE_COLORS.length) % PHASE_COLORS.length];
}

const SPEED_STEPS = 48;
const speedPalette = Array.from({ length: SPEED_STEPS + 1 }, (_, i) => {
  const t = i / SPEED_STEPS;
  const hue = 4 + 118 * t;
  const light = 50 + 6 * (1 - t);
  return `hsl(${hue.toFixed(0)}, 78%, ${light.toFixed(0)}%)`;
});

/** Green at full speed through yellow to red when stopped. `ratio` = speed / speed limit. */
export function speedColor(ratio: number): string {
  const t = Math.min(1, Math.max(0, (ratio - 0.08) / 0.77));
  return speedPalette[Math.round(t * SPEED_STEPS)];
}
