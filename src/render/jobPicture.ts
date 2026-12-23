import type { Level } from '../core/model/level';
import { COLORS } from './colors';
import { grassFill } from './grass';

/** The road of a job from above, in daylight, with the places to work dug up. For the contract page. */

/** Pixels per meter across the road, less if a low picture would cut off the shoulders. Along it, a long job is squeezed to fit. */
const SCALE = 3.9;
/** How far the bare dirt reaches past the pavement (m). */
const VERGE_WIDTH = 3.6;
/** Work thinner than this (px) is widened, so a guardrail still shows. */
const MIN_WORK = 8;

export function drawJobPicture(canvas: HTMLCanvasElement, level: Level, width: number, height: number): void {
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const work = level.workItems.map((i) => i.footprint);
  const [from, to] = [Math.min(...work.map((r) => r.sMin)), Math.max(...work.map((r) => r.sMax))];
  const span = Math.max(width / SCALE, (to - from) * 1.35);
  const a = (from + to - span) / 2;
  const paved = level.strips.filter((st) => st.surface !== 'grass');
  const [top, bottom] = [Math.min(...paved.map((st) => st.dMin)), Math.max(...paved.map((st) => st.dMax))];
  const across = Math.min(SCALE, height / (2 * (Math.max(-top, bottom) + 0.8)));
  const X = (s: number): number => ((s - a) / span) * width;
  const Y = (d: number): number => height / 2 + d * across;
  const band = (d0: number, d1: number, color: string): void => {
    ctx.fillStyle = color;
    // A hair of overlap, so no seam shows between two bands.
    ctx.fillRect(0, Y(d0) - 0.3, width, (d1 - d0) * across + 0.6);
  };

  ctx.save();
  ctx.scale(SCALE, SCALE);
  ctx.fillStyle = grassFill(ctx, SCALE);
  ctx.fillRect(0, 0, width / SCALE, height / SCALE);
  ctx.restore();

  band(top - VERGE_WIDTH, top, COLORS.dirt);
  band(bottom, bottom + VERGE_WIDTH, COLORS.dirt);
  for (const st of paved) band(st.dMin, st.dMax, st.surface === 'shoulder' ? COLORS.shoulder : COLORS.pavement);

  const line = (d: number, color: string, dash: number[] = []): void => {
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.6;
    ctx.setLineDash(dash);
    ctx.beginPath();
    ctx.moveTo(0, Y(d));
    ctx.lineTo(width, Y(d));
    ctx.stroke();
  };
  for (const dir of [1, -1] as const) {
    const side = level.lanes.filter((l) => l.dir === dir).sort((p, q) => Math.abs(p.d) - Math.abs(q.d));
    if (!side.length) continue;
    const [inner, outer] = [side[0], side[side.length - 1]];
    line(inner.d - (dir * inner.width) / 2, COLORS.yellow);
    line(outer.d + (dir * outer.width) / 2, '#fff');
    for (let i = 1; i < side.length; i++) line((side[i - 1].d + side[i].d) / 2, '#fff', [12, 27]);
  }
  ctx.setLineDash([]);

  const boxes = work.map((r) => {
    const [w, h] = [Math.max(MIN_WORK, X(r.sMax) - X(r.sMin)), Math.max(MIN_WORK, (r.dMax - r.dMin) * across)];
    return [X((r.sMin + r.sMax) / 2) - w / 2, Y((r.dMin + r.dMax) / 2) - h / 2, w, h] as const;
  });
  // Outlines first and fills on top: pieces that touch read as one shape.
  ctx.strokeStyle = COLORS.workEdge;
  ctx.lineWidth = 5;
  for (const box of boxes) ctx.strokeRect(...box);
  ctx.fillStyle = COLORS.workFill;
  for (const box of boxes) ctx.fillRect(...box);
}
