import { COLORS } from './colors';

/** The grass around the road: ragged patches of lighter and darker green that run into each other. */

/** Side of the tile that repeats (px), and how much ground it covers (m). */
const SIZE = 1024;
const COVERS = 170;

/** Smooth random hills, `cells` across the tile, that match up at its edges. */
function hills(cellsX: number, cellsY: number, seed: number): (x: number, y: number) => number {
  const at = (i: number, j: number): number => {
    const v = Math.sin((i % cellsX) * 127.1 + (j % cellsY) * 311.7 + seed * 74.7) * 43758.5453;
    return v - Math.floor(v);
  };
  const ease = (t: number): number => t * t * (3 - 2 * t);
  return (x, y) => {
    const [u, v] = [x * cellsX, y * cellsY];
    const [i, j] = [Math.floor(u), Math.floor(v)];
    const [a, b] = [ease(u - i), ease(v - j)];
    const top = at(i, j) + (at(i + 1, j) - at(i, j)) * a;
    const bottom = at(i, j + 1) + (at(i + 1, j + 1) - at(i, j + 1)) * a;
    return top + (bottom - top) * b;
  };
}

const rgb = (hex: string): number[] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

function makeTile(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  // Patches are longer along the road than across it. The finer layers make their edges ragged.
  const layers = [
    { of: hills(7, 11, 1), much: 1 },
    { of: hills(17, 26, 2), much: 0.5 },
    { of: hills(43, 60, 3), much: 0.24 },
    { of: hills(120, 150, 4), much: 0.12 },
  ];
  const total = layers.reduce((sum, l) => sum + l.much, 0);
  const [base, light, dark] = [COLORS.background, COLORS.grassLight, COLORS.grassDark].map(rgb);
  const image = ctx.createImageData(SIZE, SIZE);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const n = layers.reduce((sum, l) => sum + l.of(x / SIZE, y / SIZE) * l.much, 0) / total;
      const [to, far] = n > 0.5 ? [light, n - 0.545] : [dark, 0.455 - n];
      const mix = Math.max(0, Math.min(1, far / 0.012));
      for (let c = 0; c < 3; c++) image.data[(y * SIZE + x) * 4 + c] = base[c] + (to[c] - base[c]) * mix;
      image.data[(y * SIZE + x) * 4 + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
}

let tile: HTMLCanvasElement | null = null;

/** Grass to fill the ground with, on a canvas measured in meters. Zoomed out, the patches grow so they don't turn into specks. */
export function grassFill(ctx: CanvasRenderingContext2D, pxPerMeter: number): CanvasPattern | string {
  tile ??= makeTile();
  const pattern = ctx.createPattern(tile, 'repeat');
  if (!pattern) return COLORS.background;
  let grow = 1;
  while (grow * pxPerMeter < 3) grow *= 2;
  pattern.setTransform(new DOMMatrix().scale((COVERS * grow) / SIZE));
  return pattern;
}
