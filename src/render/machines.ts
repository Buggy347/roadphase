import { COLORS } from './colors';

/**
 * Road machines seen from above, drawn in meters around (0, 0) with the work
 * going toward +x: ground ahead (x > 0) is still to do, ground behind is done.
 * `t` is a clock in seconds that keeps the moving parts moving.
 */

type Ctx = CanvasRenderingContext2D;

const TRACK = '#2b2d31';
const STEEL = '#9aa0a6';
const GLASS = '#27323c';
const ASPHALT = '#17181a';

function box(ctx: Ctx, color: string, x: number, y: number, w: number, h: number): void {
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w, h);
}

function dot(ctx: Ctx, color: string, x: number, y: number, r: number): void {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}

const wrap = (x: number): number => x - Math.floor(x);

/** A dump truck facing +x, its bed centered on x. `load` is how full it is (0-1). */
function dumpTruck(ctx: Ctx, x: number, load: number, color: string): void {
  box(ctx, TRACK, x - 3.4, -1.3, 7.4, 2.6);
  box(ctx, '#c9ced4', x - 3.6, -1.2, 5.2, 2.4);
  box(ctx, '#7d838a', x - 3.3, -0.95, 4.6, 1.9);
  if (load > 0.02) box(ctx, color, x - 3.3, -0.95 * Math.min(1, 0.5 + load / 2), 4.6 * load, 1.9 * Math.min(1, 0.5 + load / 2));
  box(ctx, '#d9dde2', x + 1.9, -1.15, 2.2, 2.3);
  box(ctx, GLASS, x + 3, -0.95, 0.6, 1.9);
}

/**
 * Trucks taking turns at a machine: one stands at `x` filling up (or emptying),
 * drives off ahead, and the next one backs in. `room` is how much work zone is
 * left ahead (m); with too little, no truck is drawn.
 */
function trucks(ctx: Ctx, t: number, x: number, room: number, fills: boolean, color: string): void {
  if (x + 4.5 > room) return;
  const u = wrap(t / 16);
  const away = u < 0.72 ? 0 : u < 0.86 ? (u - 0.72) / 0.14 : (1 - u) / 0.14;
  const full = u < 0.72 ? u / 0.72 : u < 0.86 ? 1 : 0;
  ctx.save();
  ctx.globalAlpha *= 1 - away;
  dumpTruck(ctx, x + Math.min(12, room - x - 4.5) * away, fills ? full : 1 - full, color);
  ctx.restore();
}

/** A milling machine: a toothed drum grinds the road up and a belt throws it into the truck ahead. */
export function mill(ctx: Ctx, t: number, room: number): void {
  trucks(ctx, t, 13.5, room, true, '#55565a');
  box(ctx, TRACK, -3.6, -1.35, 1.8, 2.7);
  box(ctx, TRACK, 2.4, -1.35, 1.8, 2.7);
  box(ctx, COLORS.equipment, -3.4, -1.15, 7.4, 2.3);
  box(ctx, COLORS.equipmentDark, -0.6, -1.4, 1.3, 2.8);
  box(ctx, STEEL, -2.8, -0.8, 1.2, 1.6);
  // The belt, with millings running up it.
  box(ctx, '#3c3f44', 3.4, -0.45, 6.6, 0.9);
  for (let i = 0; i < 6; i++) box(ctx, '#8b8c8e', 3.5 + wrap(i / 6 + t * 0.7) * 6.2, -0.25, 0.45, 0.5);
}

/** A sweeper brushing the milled road clean, and a tank truck spraying sticky tar behind it. */
export function tack(ctx: Ctx, t: number, room: number): void {
  if (room > 12) {
    box(ctx, '#e9edf1', 7, -1.1, 4.4, 2.2);
    box(ctx, GLASS, 10, -0.9, 0.6, 1.8);
    for (const y of [-1.2, 1.2]) {
      ctx.save();
      ctx.translate(6.8, y * 0.7);
      ctx.rotate(t * 5);
      for (let i = 0; i < 4; i++) {
        ctx.rotate(Math.PI / 4);
        box(ctx, '#d6a13a', -0.8, -0.08, 1.6, 0.16);
      }
      ctx.restore();
    }
  }
  box(ctx, TRACK, 0.8, -1.2, 5, 2.4);
  box(ctx, '#3a3d42', 0.4, -1, 3.6, 2);
  box(ctx, STEEL, 0.8, -0.2, 2.8, 0.4);
  box(ctx, '#d9dde2', 4.2, -1.1, 1.8, 2.2);
  box(ctx, GLASS, 5.1, -0.9, 0.5, 1.8);
  // The spray bar.
  box(ctx, STEEL, 0, -1.7, 0.3, 3.4);
  ctx.fillStyle = 'rgba(10, 10, 12, 0.55)';
  for (let i = 0; i < 7; i++) ctx.fillRect(-0.5 - wrap(t * 3 + i * 0.37) * 0.5, -1.6 + i * 0.5, 0.5, 0.2);
}

/** A paver: the truck ahead tips hot asphalt into its hopper and the screed at the back lays it flat. */
export function paver(ctx: Ctx, t: number, room: number): void {
  trucks(ctx, t, 8.4, room, false, ASPHALT);
  box(ctx, TRACK, 0.4, -1.3, 3.2, 2.6);
  box(ctx, COLORS.equipment, 0.3, -1.05, 2.5, 2.1);
  box(ctx, COLORS.equipmentDark, 0.9, -0.95, 0.9, 1.9);
  box(ctx, STEEL, 2.8, -1.45, 2, 2.9);
  box(ctx, ASPHALT, 3, -1.15, 1.7, 2.3);
  box(ctx, '#50545a', -0.4, -1.75, 0.8, 3.5);
  // Steam off the fresh mat.
  for (let i = 0; i < 4; i++) {
    const u = wrap(t * 0.35 + i / 4);
    dot(ctx, `rgba(235, 235, 235, ${(0.16 * (1 - u)).toFixed(3)})`, -1 - u * 2.5, (i - 1.5) * 0.8, 0.4 + u * 0.6);
  }
}

/** A steel-drum roller going back and forth over the hot asphalt just behind it. */
export function roller(ctx: Ctx, t: number): void {
  const x = 3 + Math.sin(t * 0.8) * 3.5;
  box(ctx, COLORS.equipment, x - 1.6, -0.9, 3.2, 1.8);
  box(ctx, GLASS, x - 0.6, -0.65, 1.2, 1.3);
  box(ctx, STEEL, x - 2.5, -1.1, 1.1, 2.2);
  box(ctx, STEEL, x + 1.4, -1.1, 1.1, 2.2);
}

/** A bulldozer shoving topsoil ahead of its blade. */
export function dozer(ctx: Ctx, t: number, width: number): void {
  const x = -1 + Math.sin(t * 0.9) * 0.9;
  const w = Math.min(4, width) / 2;
  dot(ctx, '#5f4526', x + 3.6, -w * 0.45, 1.1);
  dot(ctx, '#6e4f2c', x + 3.8, w * 0.35, 1.2);
  box(ctx, TRACK, x - 2.4, -1.5, 4.4, 0.75);
  box(ctx, TRACK, x - 2.4, 0.75, 4.4, 0.75);
  box(ctx, COLORS.equipment, x - 2, -0.9, 3.8, 1.8);
  box(ctx, COLORS.equipmentDark, x - 1.3, -0.65, 1.4, 1.3);
  box(ctx, STEEL, x + 2.3, -w, 0.5, w * 2);
}

/** An excavator's cab, tracks and arm; `angle` is where the arm points and `reach` how far. */
function excavator(ctx: Ctx, x: number, y: number, angle: number, reach: number, bucket: string | null, tracks = 0): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.save();
  ctx.rotate(tracks);
  box(ctx, TRACK, -2, -1.4, 4, 0.7);
  box(ctx, TRACK, -2, 0.7, 4, 0.7);
  ctx.restore();
  ctx.rotate(angle);
  box(ctx, COLORS.equipment, -1.5, -1.1, 2.7, 2.2);
  box(ctx, GLASS, 0.2, -1.05, 0.95, 0.85);
  box(ctx, '#d9a91c', 0.8, 0, reach - 0.8, 0.5);
  if (bucket) {
    box(ctx, COLORS.equipmentDark, reach - 0.2, -0.45, 0.9, 1.4);
    box(ctx, bucket, reach, -0.25, 0.55, 1);
  }
  ctx.restore();
}

/** Digging out: scoop behind, swing round with the arm tucked in, tip into the truck ahead. */
export function digger(ctx: Ctx, t: number, room: number): void {
  trucks(ctx, t, 11.5, room, true, '#6e4f2c');
  const u = wrap(t / 5);
  // Half the time digging, then a swing to the truck and back.
  const turn = u < 0.45 ? 0 : u < 0.62 ? (u - 0.45) / 0.17 : u < 0.8 ? 1 : (1 - u) / 0.2;
  const angle = Math.PI * (1 - turn);
  const dig = u < 0.45 ? Math.sin((u / 0.45) * Math.PI) * 1.1 : 0;
  const reach = 1.9 + 2.6 * Math.abs(Math.cos(angle)) - dig;
  excavator(ctx, 3.2, 0, angle, reach, u > 0.3 && u < 0.72 ? '#6e4f2c' : COLORS.equipmentDark);
}

/** An excavator with a hammer instead of a bucket, breaking up the old road. */
export function breaker(ctx: Ctx, t: number): void {
  const side = Math.sin(t * 0.6) * 0.3;
  const jab = Math.sin(t * 28) > 0 ? 0.18 : 0;
  excavator(ctx, 4, 0, Math.PI + side, 3.7 + jab, null);
  const hx = 4 - Math.cos(side) * (4.2 + jab);
  const hy = -Math.sin(side) * (4.2 + jab);
  box(ctx, STEEL, hx - 0.6, hy - 0.25, 1.1, 0.5);
  for (let i = 0; i < 4; i++) {
    const u = wrap(t * 2.3 + i / 4);
    const a = i * 1.7 + 1;
    dot(ctx, `rgba(200, 195, 185, ${(0.6 * (1 - u)).toFixed(3)})`, hx - 0.6 + Math.cos(a) * u * 1.2, hy + Math.sin(a) * u * 1.2, 0.16);
  }
}

/** A grader with its long slanted blade smoothing gravel tipped by the truck ahead. */
export function grader(ctx: Ctx, t: number, room: number, width: number): void {
  trucks(ctx, t, 14, room, false, '#a8a294');
  if (room > 10) {
    dot(ctx, '#b3ad9f', 8.8, 0.3, 1.1);
    dot(ctx, '#9c9687', 8.2, -0.6, 0.8);
  }
  const w = Math.min(3.8, width);
  const x = -1.5 + Math.sin(t * 0.5) * 0.6;
  for (const wx of [0, 1.4, 6.6]) box(ctx, TRACK, x + wx - 0.5, -1.2, 1, 2.4);
  box(ctx, COLORS.equipment, x - 0.8, -0.8, 3.4, 1.6);
  box(ctx, GLASS, x + 1.7, -0.6, 0.9, 1.2);
  box(ctx, COLORS.equipment, x + 2.6, -0.25, 4.4, 0.5);
  ctx.save();
  ctx.translate(x + 4.2, 0);
  ctx.rotate(-0.35);
  box(ctx, STEEL, -0.2, -w / 2, 0.4, w);
  ctx.restore();
}

/** A flatbed with a crane arm handling lengths of rail. `y` is the rail line, sideways from the truck. */
export function crane(ctx: Ctx, t: number, y: number, rail: string): void {
  box(ctx, TRACK, -1, -1, 7, 2);
  box(ctx, '#8a6d47', -1.2, -0.9, 5, 1.8);
  for (let i = 0; i < 3; i++) box(ctx, rail, -1, -0.65 + i * 0.5, 4.4, 0.22);
  box(ctx, '#f0f2f4', 4, -0.95, 2, 1.9);
  box(ctx, GLASS, 5, -0.75, 0.5, 1.5);
  const lift = 0.5 + 0.5 * Math.sin(t * 1.1);
  const ry = y * lift;
  ctx.strokeStyle = COLORS.equipment;
  ctx.lineWidth = 0.3;
  ctx.beginPath();
  ctx.moveTo(3.7, 0);
  ctx.lineTo(1, ry);
  ctx.stroke();
  box(ctx, rail, -1.2, ry - 0.14, 4.4, 0.28);
}

/** A drill rig boring post holes along the rail line at `y`. */
export function auger(ctx: Ctx, t: number, y: number): void {
  box(ctx, TRACK, 0.8, -0.95, 4, 1.9);
  box(ctx, COLORS.equipment, 0.8, -0.75, 3.8, 1.5);
  box(ctx, GLASS, 3.2, -0.6, 0.8, 1.2);
  ctx.strokeStyle = COLORS.equipmentDark;
  ctx.lineWidth = 0.4;
  ctx.beginPath();
  ctx.moveTo(1.2, 0);
  ctx.lineTo(0, y);
  ctx.stroke();
  dot(ctx, '#6e4f2c', 0, y, 0.65);
  ctx.save();
  ctx.translate(0, y);
  ctx.rotate(t * 6);
  box(ctx, STEEL, -0.45, -0.1, 0.9, 0.2);
  box(ctx, STEEL, -0.1, -0.45, 0.2, 0.9);
  ctx.restore();
}

/** A concrete mixer, its drum turning, pouring down a chute at `y`. */
export function mixer(ctx: Ctx, t: number, y: number): void {
  box(ctx, TRACK, 0.6, -1, 7, 2);
  box(ctx, '#e4e7ea', 1, -0.9, 4.2, 1.8);
  ctx.fillStyle = '#c2452d';
  for (let i = 0; i < 3; i++) {
    const x = 1 + wrap(i / 3 + t * 0.25) * 3.6;
    ctx.fillRect(x, -0.9, 0.5, 1.8);
  }
  box(ctx, '#f0f2f4', 5.6, -1, 2, 2);
  box(ctx, GLASS, 6.6, -0.8, 0.5, 1.6);
  ctx.strokeStyle = STEEL;
  ctx.lineWidth = 0.35;
  ctx.beginPath();
  ctx.moveTo(1, 0);
  ctx.lineTo(0, y);
  ctx.stroke();
}

/** A crew pickup, with somebody working off the back of it. */
export function pickup(ctx: Ctx): void {
  box(ctx, TRACK, 1, -0.95, 5, 1.9);
  box(ctx, '#f0f2f4', 0.8, -0.9, 5.2, 1.8);
  box(ctx, '#6a7078', 1, -0.7, 2, 1.4);
  box(ctx, GLASS, 4.2, -0.75, 0.6, 1.5);
}

/** A line-painting truck: an arrow board on the back, and a paint gun out to each side. */
export function painter(ctx: Ctx, t: number, half: number): void {
  box(ctx, TRACK, 0.6, -1.2, 6, 2.4);
  box(ctx, '#e9edf1', 0.4, -1.1, 6.4, 2.2);
  dot(ctx, '#ffffff', 2, 0, 0.7);
  dot(ctx, '#f2c418', 3.6, 0, 0.7);
  box(ctx, GLASS, 5.6, -0.9, 0.6, 1.8);
  box(ctx, STEEL, 0.2, -half, 0.25, half * 2);
  box(ctx, '#15181c', -0.3, -1.2, 0.5, 2.4);
  const lit = Math.floor(t * 3) % 4;
  for (let i = 0; i < 3; i++) if (i < lit) box(ctx, '#ffb400', -0.25, (i - 1) * 0.7 - 0.15, 0.4, 0.3);
}

// ---------- pipe trenches: here x is along the road, y across it, and the trench runs along y at x = 0 ----------

/** A walk-behind saw cutting the pavement at (x, y). */
export function saw(ctx: Ctx, t: number, x: number, y: number): void {
  box(ctx, '#d8602a', x - 0.5, y - 0.9, 1, 1.5);
  box(ctx, STEEL, x - 0.08, y - 0.2, 0.16, 1.2);
  for (let i = 0; i < 3; i++) {
    const u = wrap(t * 2.5 + i / 3);
    dot(ctx, `rgba(215, 215, 210, ${(0.5 * (1 - u)).toFixed(3)})`, x + (i - 1) * 0.3 * u, y - 0.9 - u * 1.2, 0.15 + u * 0.25);
  }
}

/** An excavator standing beside the trench at `y`. Its arm goes between the trench and `far` (m beyond it). */
export function trenchDigger(ctx: Ctx, t: number, y: number, far: number, carries: string): void {
  const u = 0.5 + 0.5 * Math.sin(t * 1.4);
  excavator(ctx, 5.2, y, Math.PI, 4.7 + u * far, carries, Math.PI / 2);
}

/** An excavator lowering a length of pipe into the trench at `y`. */
export function pipeLayer(ctx: Ctx, t: number, y: number): void {
  const u = 0.5 + 0.5 * Math.sin(t * 1.1);
  excavator(ctx, 5.2, y, Math.PI, 4.7 - u * 1.4, null, Math.PI / 2);
  box(ctx, '#d5d2c8', 0.1 + u * 1.4, y - 0.6, 0.8, 1.2);
}

/** Workers in orange vests, shuffling about. Spots are where each one stands. */
export function workers(ctx: Ctx, t: number, spots: [number, number][], r: number): void {
  spots.forEach(([x, y], i) => {
    const wx = x + Math.sin(t * (0.9 + i * 0.37) + i * 2) * 0.5;
    const wy = y + Math.cos(t * (0.7 + i * 0.29) + i) * 0.3;
    dot(ctx, COLORS.cone, wx, wy, r);
    if (r < 0.5) dot(ctx, '#ffe9a8', wx, wy, r * 0.5);
  });
}
