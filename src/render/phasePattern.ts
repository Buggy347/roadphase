import { phaseColor } from './colors';

/** Each phase has its own pattern as well as its color, so phases can be told apart without color. */

/** Lines of each pattern on a 12 by 12 tile, and how thick they are. */
const PATTERNS: [path: string, width: number][] = [
  ['M-3 3L3-3M-3 15L15-3M9 15L15 9', 3], // diagonal
  ['M0 0L12 12M12 0L0 12', 1.7], // crossed diagonals
  ['M3 3h.01M9 9h.01', 4], // dots
  ['M0 3h12M0 9h12', 2.6], // level lines
  ['M-3 9L3 15M-3-3L15 15M9-3L15 3', 3], // diagonal the other way
  ['M0 6h12M6 0v12', 1.8], // grid
  ['M0 8L3 4L9 10L12 6M0 2L3-2M9 4L12 0', 2], // zigzag
  ['M3 0v12M9 0v12', 2.6], // upright lines
];

/** Dark enough that the lines stand out: a quarter of the phase's color on dark asphalt. */
function backing(color: string): string {
  const asphalt = [0x2e, 0x2c, 0x2a];
  const mix = asphalt.map((n, i) => Math.round(n * 0.75 + parseInt(color.slice(1 + i * 2, 3 + i * 2), 16) * 0.25));
  return `rgb(${mix.join(',')})`;
}

/** A CSS background with phase i's pattern (0-based). */
export function phaseBackground(i: number): string {
  const color = phaseColor(i);
  const n = PATTERNS.length;
  const [path, width] = PATTERNS[((i % n) + n) % n];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12"><rect width="12" height="12" fill="${backing(color)}"/><path d="${path}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="${path.includes('.01') ? 'round' : 'butt'}"/></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}

/** The same pattern as a square picture, to fill shapes on the road with. */
function patternTile(i: number, size: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  const color = phaseColor(i);
  const n = PATTERNS.length;
  const [path, width] = PATTERNS[((i % n) + n) % n];
  ctx.scale(size / 12, size / 12);
  ctx.fillStyle = backing(color);
  ctx.fillRect(0, 0, 12, 12);
  ctx.strokeStyle = color;
  // Finer than on a card: here the pattern covers a lot of road.
  ctx.lineWidth = width * 0.6;
  ctx.lineCap = path.includes('.01') ? 'round' : 'butt';
  ctx.stroke(new Path2D(path));
  return canvas;
}

/** Side of a tile on the road (px). */
const TILE = 15;
const hatches = new Map<string, CanvasPattern | null>();

/** Phase i's pattern as a fill, the same as on its card. The lines keep their thickness at every zoom (`scale`: canvas units per px). */
export function phaseHatch(ctx: CanvasRenderingContext2D, i: number, scale: number, dpr: number): CanvasPattern | string {
  const key = `${i}/${dpr}`;
  if (!hatches.has(key)) hatches.set(key, ctx.createPattern(patternTile(i, Math.round(TILE * dpr)), 'repeat'));
  const hatch = hatches.get(key);
  if (!hatch) return phaseColor(i);
  hatch.setTransform(new DOMMatrix().scale(1 / (scale * dpr)));
  return hatch;
}
