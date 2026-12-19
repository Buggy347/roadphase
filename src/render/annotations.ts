import type { Level } from '../core/model/level';
import type { Centerline } from '../core/geometry/centerline';
import { mToFt } from '../core/units';
import type { Camera } from './camera';
import { fillBand, type RoadView } from './roadRenderer';
import { workItemColor } from './colors';

/** US highway stationing: feet along the road, written hundreds+tens, e.g. 12+50. */
export function formatStation(s: number): string {
  const ft = Math.max(0, Math.round(mToFt(s)));
  return `${Math.floor(ft / 100)}+${String(ft % 100).padStart(2, '0')}`;
}

/** Translucent outlines of the work the level requires. */
export function drawPlannedWork(ctx: CanvasRenderingContext2D, cl: Centerline, level: Level, view: RoadView, highlight: string | null): void {
  ctx.save();
  level.workItems.forEach((item, i) => {
    const r = item.footprint;
    const a = Math.max(r.sMin, view.s0);
    const b = Math.min(r.sMax, view.s1);
    if (b <= a) return;
    const color = workItemColor(i);
    const on = highlight === null || highlight === item.id;
    ctx.globalAlpha = on ? (highlight ? 0.32 : 0.14) : 0.04;
    ctx.fillStyle = color;
    fillBand(ctx, cl, a, b, r.dMin, r.dMax);
    ctx.globalAlpha = on ? 0.9 : 0.25;
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(0.15, 1.4 / view.scale);
    ctx.setLineDash([2.5, 2]);
    ctx.stroke();
  });
  ctx.restore();
}

/** Project limit lines and stationing ticks along the outside of the road. */
export function drawStationing(ctx: CanvasRenderingContext2D, cl: Centerline, level: Level, view: RoadView, edge: number): void {
  ctx.save();
  ctx.strokeStyle = 'rgba(255,255,255,0.55)';
  ctx.lineWidth = Math.max(0.1, 1 / view.scale);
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

  ctx.strokeStyle = 'rgba(255,255,255,0.8)';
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

/** Screen-space text for stations, project limits and work items. */
export function drawLabels(
  ctx: CanvasRenderingContext2D,
  cam: Camera,
  cl: Centerline,
  level: Level,
  view: RoadView,
  edge: number,
  opts: { workItems: boolean; highlight: string | null },
): void {
  ctx.save();
  cam.applyScreen(ctx);
  ctx.textBaseline = 'middle';

  // Station numbers under the road.
  ctx.font = '11px system-ui, sans-serif';
  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  const stepFt = view.scale > 3 ? 500 : 2500;
  const step = stepFt * 0.3048;
  for (let s = Math.ceil(Math.max(0, view.s0) / step) * step; s <= Math.min(cl.length, view.s1); s += step) {
    const p = cam.toScreen(cl.toWorld(s, edge + 3));
    const text = formatStation(s);
    ctx.fillText(text, p.x - ctx.measureText(text).width / 2, p.y + 9);
  }

  ctx.font = '600 12px system-ui, sans-serif';
  const pill = (text: string, x: number, y: number, color: string): void => {
    const w = ctx.measureText(text).width + 12;
    ctx.fillStyle = 'rgba(15,18,22,0.78)';
    ctx.fillRect(x, y - 10, w, 20);
    ctx.fillStyle = color;
    ctx.fillText(text, x + 6, y);
  };
  for (const [s, text] of [
    [level.projectLimits.sMin, 'Begin project'],
    [level.projectLimits.sMax, 'End project'],
  ] as const) {
    if (s < view.s0 || s > view.s1) continue;
    const p = cam.toScreen(cl.toWorld(s, -edge - 6));
    pill(`${text} · ${formatStation(s)}`, p.x - 60, Math.max(14, p.y), '#ffffff');
  }

  if (opts.workItems) {
    // Labels that would land on one already placed move further out from the centerline.
    const placed: { x: number; y: number; w: number }[] = [];
    level.workItems.forEach((item, i) => {
      if (opts.highlight && opts.highlight !== item.id) return;
      const r = item.footprint;
      const a = Math.max(r.sMin, view.s0 + 40);
      if (a > Math.min(r.sMax, view.s1)) return;
      // Labels sit just outside the item, on its own side of the road.
      const outer = Math.abs(r.dMax) > Math.abs(r.dMin) ? r.dMax : r.dMin;
      const inner = outer === r.dMax ? r.dMin : r.dMax;
      const isOuterMost = Math.abs(outer) > 18;
      const d = isOuterMost ? outer + Math.sign(outer) * 2.5 : inner - Math.sign(inner) * 0.5;
      const p = cam.toScreen(cl.toWorld(a + 10, d));
      const x = Math.max(6, p.x);
      let y = p.y + (isOuterMost ? 0 : Math.sign(inner) * -12);
      const w = ctx.measureText(item.label).width + 12;
      const away = cam.toScreen(cl.toWorld(a, outer * 2)).y > cam.toScreen(cl.toWorld(a, 0)).y ? 1 : -1;
      for (let tries = 0; tries < 8 && placed.some((q) => Math.abs(q.y - y) < 20 && x < q.x + q.w && q.x < x + w); tries++) y += away * 21;
      placed.push({ x, y, w });
      pill(item.label, x, y, workItemColor(i));
    });
  }
  ctx.restore();
}
