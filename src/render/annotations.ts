import type { Level } from '../core/model/level';
import type { Centerline } from '../core/geometry/centerline';
import { mToFt } from '../core/units';
import type { Camera } from './camera';
import { COLORS } from './colors';
import type { RoadView } from './roadRenderer';

/** US highway stationing: feet along the road, written hundreds+tens, e.g. 12+50. */
export function formatStation(s: number): string {
  const ft = Math.max(0, Math.round(mToFt(s)));
  return `${Math.floor(ft / 100)}+${String(ft % 100).padStart(2, '0')}`;
}

/** Project limit lines and stationing ticks along the outside of the road. */
export function drawStationing(ctx: CanvasRenderingContext2D, cl: Centerline, level: Level, view: RoadView, edge: number): void {
  ctx.save();
  ctx.strokeStyle = COLORS.ink;
  ctx.lineWidth = Math.max(0.1, 1.4 / view.scale);
  const stepFt = view.scale > 3 ? 100 : 500;
  const step = stepFt * 0.3048;
  ctx.beginPath();
  for (let s = Math.ceil(Math.max(0, view.s0) / step) * step; s <= Math.min(cl.length, view.s1); s += step) {
    const major = Math.round(mToFt(s)) % (stepFt * 5) === 0;
    for (const side of [1, -1]) {
      const p = cl.toWorld(s, side * edge);
      const q = cl.toWorld(s, side * (edge + (major ? 3 : 1.5)));
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(q.x, q.y);
    }
  }
  ctx.stroke();

  ctx.setLineDash([3, 3]);
  ctx.beginPath();
  for (const s of [level.projectLimits.sMin, level.projectLimits.sMax]) {
    if (s < view.s0 || s > view.s1) continue;
    const p = cl.toWorld(s, -edge - 4);
    const q = cl.toWorld(s, edge + 4);
    ctx.moveTo(p.x, p.y);
    ctx.lineTo(q.x, q.y);
  }
  ctx.stroke();
  ctx.restore();
}

/** The lettering of everything written on the road. */
export const roadFont = (size: number): string => `600 ${size}px "Archivo Narrow", "Arial Narrow", Arial, sans-serif`;

export const TAG_HEIGHT = 27;
const TAG_PAD = 8;
const SWATCH = 22;

/** How wide a tag is. Set the font first. */
export const tagWidth = (ctx: CanvasRenderingContext2D, text: string, swatch = false): number => ctx.measureText(text).width + 2 * TAG_PAD + (swatch ? SWATCH + 7 : 0);

/** A paper tag with its top left corner at (x, y), in ink unless told otherwise. A phase's tag starts with its pattern. */
export function drawTag(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, look: { paper?: string; ink?: string; swatch?: CanvasPattern | string } = {}): void {
  const { paper = COLORS.paper, ink = COLORS.ink, swatch } = look;
  ctx.fillStyle = paper;
  ctx.fillRect(x, y, tagWidth(ctx, text, !!swatch), TAG_HEIGHT);
  ctx.strokeStyle = COLORS.ink;
  ctx.lineWidth = 1.5;
  if (paper === COLORS.paper) ctx.strokeRect(x, y, tagWidth(ctx, text, !!swatch), TAG_HEIGHT);
  if (swatch) {
    ctx.fillStyle = swatch;
    ctx.fillRect(x + 6, y + 6, SWATCH, TAG_HEIGHT - 12);
    ctx.strokeRect(x + 6, y + 6, SWATCH, TAG_HEIGHT - 12);
  }
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = ink;
  ctx.fillText(text, x + TAG_PAD + (swatch ? SWATCH + 7 : 0), y + TAG_HEIGHT / 2 + 1);
}

/** A rectangle on screen (px). */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Station numbers under the road and the names of the project limits. Returns where the limits' names are. */
export function drawLabels(ctx: CanvasRenderingContext2D, cam: Camera, cl: Centerline, level: Level, view: RoadView, edge: number): Box[] {
  ctx.save();
  cam.applyScreen(ctx);
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';

  ctx.font = roadFont(15);
  // As many numbers as fit without crowding.
  const step = 0.3048 * ([100, 500, 1000, 2500, 5000].find((ft) => ft * 0.3048 * view.scale >= 90) ?? 10_000);
  for (let s = Math.ceil(Math.max(0, view.s0) / step) * step; s <= Math.min(cl.length, view.s1); s += step) {
    const p = cam.toScreen(cl.toWorld(s, edge + 3));
    if (p.x < 34 || p.x > cam.width - 34) continue; // half a number is no use
    ctx.fillStyle = COLORS.ink;
    ctx.fillText(formatStation(s), p.x, p.y + 11);
  }

  const boxes: Box[] = [];
  for (const [s, name] of [
    [level.projectLimits.sMin, 'Begin Project'],
    [level.projectLimits.sMax, 'End Project'],
  ] as const) {
    if (s < view.s0 || s > view.s1) continue;
    const p = cam.toScreen(cl.toWorld(s, -edge - 4));
    const w = tagWidth(ctx, name);
    const box = { x: p.x - w / 2, y: Math.max(10, p.y - TAG_HEIGHT), w, h: TAG_HEIGHT };
    drawTag(ctx, name, box.x, box.y);
    boxes.push(box);
  }
  ctx.restore();
  return boxes;
}
