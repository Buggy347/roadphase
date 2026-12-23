import type { StripRole, Surface } from '../core/geometry/crossSection';

/** The road in daylight, and the paper and ink that go with it. */
export const COLORS = {
  background: '#9aa878',
  grassLight: '#a3b081',
  grassDark: '#91a06f',
  dirt: '#b9a878',
  pavement: '#6a6c6b',
  shoulder: '#8b8b84',
  temp: '#505253',
  newPavement: '#5f6160',
  workFill: '#94683a',
  workHatch: 'rgba(40, 25, 10, 0.25)',
  workEdge: '#d2500f',
  equipment: '#f2b52a',
  equipmentDark: '#3a2c1c',
  white: '#ffffff',
  yellow: '#f5c93c',
  cone: '#ff6a13',
  coneEdge: '#8f3006',
  barrier: '#dedbd2',
  railOld: '#6e5a45',
  railNew: '#f4f6f7',
  queue: '#c4261d',
  brake: '#ff2a1a',
  parked: '#c9ced6',
  window: 'rgba(16, 20, 26, 0.55)',
  select: '#1c5aa6',
  /** Whatever is picked or under the pointer in the editor. Drawn over ink, so it shows on any ground. */
  picked: '#ffe14d',
  /** The same for cone lines and paving, which in yellow would look like painted lines. */
  pickedLine: '#ff8a1f',
  paper: '#f1e8d3',
  ink: '#20242b',
};

export function stripColor(role: StripRole, surface: Surface): string {
  // Bare dirt beside the pavement, then grass.
  if (role === 'unbuilt') return COLORS.dirt;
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
      return COLORS.background;
  }
}

const PHASE_COLORS = ['#ffb347', '#5ec8ff', '#d58cff', '#7cf2b0', '#ff7a90', '#ffe066', '#9fb3ff', '#c3e88d'];

/** Colour that marks phase i (0-based) wherever its work appears. */
export function phaseColor(i: number): string {
  return PHASE_COLORS[((i % PHASE_COLORS.length) + PHASE_COLORS.length) % PHASE_COLORS.length];
}

const CAR_COLORS = ['#f1f1ee', '#a23a33', '#34628f', '#d6c391'];

/** A car's paint. It keeps the same one all the way. */
export function carColor(id: number): string {
  return CAR_COLORS[(id * 7 + (id >> 2)) % CAR_COLORS.length];
}

const SPEED_STEPS = 48;
const speedPalette = Array.from({ length: SPEED_STEPS + 1 }, (_, i) => {
  const u = i / SPEED_STEPS;
  return `hsl(${(2 + 120 * u).toFixed(0)}, 90%, ${(56 + 6 * (1 - u)).toFixed(0)}%)`;
});

/** Green at full speed, through yellow and orange, to red when stopped. `ratio` = speed / speed limit. */
export function speedColor(ratio: number): string {
  const u = Math.min(1, Math.max(0, (ratio - 0.08) / 0.77));
  return speedPalette[Math.round(u * SPEED_STEPS)];
}
