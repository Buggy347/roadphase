import type { Centerline } from '../core/geometry/centerline';
import type { Rect } from '../core/model/level';
import { workZones } from '../core/model/plan';
import { phaseOfZone } from '../core/model/planEdit';
import { TAG_HEIGHT, drawTag, roadFont, tagWidth, type Box } from '../render/annotations';
import type { Camera } from '../render/camera';
import { COLORS, phaseColor } from '../render/colors';
import { phaseHatch } from '../render/phasePattern';
import { fillBand, type RoadView } from '../render/roadRenderer';
import type { EditorDrawState } from './overlay';
import { sideWords } from './phaseWords';

/** The work while planning: hatched by phase, and named on a tag beside the road with a line pointing at it. */

/** Work on the plan and its phase (0-based), or -1 while it is in none. */
interface Cell {
  id: string;
  itemId: string;
  dir: 1 | -1;
  rect: Rect;
  phase: number;
}

function cells(st: EditorDrawState): Cell[] {
  const dirs = new Map(st.level.workItems.map((w) => [w.id, w.dir]));
  return workZones(st.level, st.plan).map((z) => ({
    id: z.id,
    itemId: z.itemId,
    dir: dirs.get(z.itemId) ?? 1,
    rect: z.rect,
    phase: phaseOfZone(st.plan, z.id),
  }));
}

/** Work in no phase is white, which no phase is. */
export const cellColor = (phase: number): string => (phase < 0 ? COLORS.white : phaseColor(phase));

/** Hatch every piece of work: solid outline for the selected phase, dashed for later ones, empty once built. */
export function drawPlanCells(ctx: CanvasRenderingContext2D, cl: Centerline, st: EditorDrawState, view: RoadView, dpr: number): void {
  const px = 1 / view.scale;
  // Pieces can overlap: the selected phase goes over the others, and outlines of unplaced work over everything.
  const rank = (c: Cell): number => (c.phase < 0 ? 3 : c.phase === st.active ? 2 : c.phase < st.active ? 1 : 0);
  ctx.save();
  for (const c of cells(st).sort((u, v) => rank(u) - rank(v))) {
    const r = c.rect;
    const a = Math.max(r.sMin, view.s0);
    const b = Math.min(r.sMax, view.s1);
    if (b <= a) continue;
    const kind = rank(c);
    if (kind === 0 || kind === 2) {
      ctx.globalAlpha = kind === 2 ? 1 : 0.75;
      ctx.fillStyle = phaseHatch(ctx, c.phase, view.scale, dpr);
      fillBand(ctx, cl, a, b, r.dMin, r.dMax);
    } else if (kind === 3 && st.tool === 'work') {
      ctx.globalAlpha = 0.18;
      ctx.fillStyle = COLORS.white;
      fillBand(ctx, cl, a, b, r.dMin, r.dMax);
    }
    if (st.hover?.kind === 'zone' && st.hover.id === c.id) {
      ctx.globalAlpha = 0.25;
      ctx.fillStyle = '#ffffff';
      fillBand(ctx, cl, a, b, r.dMin, r.dMax);
    }
    ctx.globalAlpha = 1;
    const width = kind === 2 ? 2.6 : kind === 1 ? 1.4 : 2;
    // Inset, so pieces side by side read as separate.
    const [ds, dd] = [Math.min(1.5 * px, (r.sMax - r.sMin) / 4), Math.min((kind === 3 ? 2.5 : 1) * px, (r.dMax - r.dMin) / 4)];
    ctx.beginPath();
    for (const d of [r.dMin + dd, r.dMax - dd]) line(ctx, cl, a === r.sMin ? a + ds : a, b === r.sMax ? b - ds : b, d);
    for (const s of [r.sMin + ds, r.sMax - ds]) {
      if (s < view.s0 || s > view.s1) continue;
      const p = cl.toWorld(s, r.dMin + dd);
      const q = cl.toWorld(s, r.dMax - dd);
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(q.x, q.y);
    }
    // Ink under the color, so it shows on grass and dirt too.
    ctx.setLineDash([]);
    if (kind !== 1) {
      ctx.strokeStyle = COLORS.ink;
      ctx.globalAlpha = kind === 3 ? 0.45 : 1;
      ctx.lineWidth = (width + 1.6) * px;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    ctx.strokeStyle = cellColor(c.phase);
    ctx.lineWidth = width * px;
    ctx.setLineDash(kind === 2 ? [] : kind === 1 ? [2 * px, 5 * px] : [7 * px, 4 * px]);
    ctx.stroke();
  }
  ctx.restore();
}

/** Along the road from a to b at offset d. */
function line(ctx: CanvasRenderingContext2D, cl: Centerline, a: number, b: number, d: number): void {
  const step = Math.max(2, (b - a) / 60);
  for (let s = a; ; s += step) {
    const p = cl.toWorld(Math.min(s, b), d);
    if (s === a) ctx.moveTo(p.x, p.y);
    else ctx.lineTo(p.x, p.y);
    if (s >= b) break;
  }
}

/** A name to put beside the road. */
export interface Callout {
  text: string;
  /** 0-based, or -1 for work in none. */
  phase: number;
  /** Width of the tag (px). */
  w: number;
  /** The stretch of work in view (px across the screen), and its middle (px down). */
  x0: number;
  x1: number;
  y: number;
  /** Above the road or below it. */
  up: boolean;
  /** Placed first, so it gets the best spot. */
  first: boolean;
}

export interface PlacedCallout extends Callout {
  /** Where the tag is. */
  box: Box;
  /** The point on the work, and where the line meets the tag. */
  dot: { x: number; y: number };
  tail: { x: number; y: number };
}

const ROW = TAG_HEIGHT + 4;
/** Between a tag and the spot it points at, along the road. */
const GAPS = [34, 70, 110];
/** Between tags and the edge of the view. */
const MARGIN = 10;

const overlap = (a: Box, b: Box, room: number): boolean => a.x < b.x + b.w + room && b.x < a.x + a.w + room && a.y < b.y + b.h && b.y < a.y + a.h;

/**
 * Put each name beside the road, in the first free row out from it, clear of
 * everything in `taken`. Names with no room left are dropped (their card and
 * hatching still say which phase they are).
 */
export function placeCallouts(list: Callout[], size: { w: number; h: number }, road: { top: number; bottom: number }, taken: Box[]): PlacedCallout[] {
  const [left, right, top, bottom] = [MARGIN, size.w - MARGIN, MARGIN, size.h - MARGIN];
  const used = [...taken];
  const placed: PlacedCallout[] = [];
  // Names over the same stretch point at different spots along it.
  const sameStretch = (c: Callout): Callout[] => list.filter((o) => o.up === c.up && o.x0 < c.x1 && c.x0 < o.x1);
  const spots = new Map(
    list.map((c) => {
      const same = sameStretch(c);
      return [c, c.x1 - ((c.x1 - c.x0) * (same.indexOf(c) + 1)) / (same.length + 1)];
    }),
  );
  const spotOf = (c: Callout): number => spots.get(c) ?? c.x0;
  for (const c of [...list].sort((a, b) => Number(b.first) - Number(a.first))) {
    const dotX = spotOf(c);
    // The ones pointing furthest right go to the right, so their lines don't cross.
    const others = sameStretch(c).filter((o) => o !== c);
    const rightHalf = others.filter((o) => spotOf(o) <= dotX).length >= others.length / 2;
    const toRight = GAPS.map((gap) => dotX + gap);
    const toLeft = GAPS.map((gap) => dotX - gap - c.w);
    // Beside its spot, or straight above or below it if there is no room.
    const over = Math.max(left, Math.min(right - c.w, dotX - c.w / 2));
    const xs = [...(rightHalf ? [...toRight, ...toLeft] : [...toLeft, ...toRight]), over];
    const start = c.up ? Math.min(bottom, road.top) - TAG_HEIGHT : Math.max(top, road.bottom);
    search: for (let row = 0; row < 12; row++) {
      const y = start + (c.up ? -1 : 1) * row * ROW;
      if (y < top || y + TAG_HEIGHT > bottom) continue;
      for (const x of xs) {
        const box = { x, y, w: c.w, h: TAG_HEIGHT };
        if (x < left || x + c.w > right || used.some((u) => overlap(box, u, 16))) continue;
        const beside = x > dotX || x + c.w < dotX;
        const tail = beside ? { x: x > dotX ? x : x + c.w, y: y + TAG_HEIGHT / 2 } : { x: dotX, y: c.up ? y + TAG_HEIGHT : y };
        used.push(box);
        placed.push({ ...c, box, dot: { x: dotX, y: c.y }, tail });
        break search;
      }
    }
  }
  return placed;
}

/** The names of the work in view, one for each phase's stretch on each side of the road. */
function callouts(ctx: CanvasRenderingContext2D, cam: Camera, cl: Centerline, st: EditorDrawState, view: RoadView): Callout[] {
  const groups: Cell[][] = [];
  for (const c of cells(st).sort((a, b) => a.rect.sMin - b.rect.sMin)) {
    // Work that touches along the road shares a name. Two pipes far apart each get their own.
    const near = groups.find((g) => g[0].phase === c.phase && g[0].dir === c.dir && c.rect.sMin <= Math.max(...g.map((o) => o.rect.sMax)) + 1);
    if (near) near.push(c);
    else groups.push([c]);
  }
  const out: Callout[] = [];
  // The view reaches past the screen, so nothing pops in while panning.
  const [seen0, seen1] = [cam.toWorld(MARGIN + 24, 0), cam.toWorld(cam.width - MARGIN - 24, 0)].map((p) => cl.project(p).s);
  const [lo, hi] = [Math.min(seen0, seen1), Math.max(seen0, seen1)];
  for (const g of groups.sort((a, b) => (a[0].phase < 0 ? 99 : a[0].phase) - (b[0].phase < 0 ? 99 : b[0].phase))) {
    const { phase, dir } = g[0];
    const a = Math.max(lo, Math.min(...g.map((c) => c.rect.sMin)));
    const b = Math.min(hi, Math.max(...g.map((c) => c.rect.sMax)));
    if (b <= a || b < view.s0) continue;
    // Point at the widest piece: thin ones are hard to hit with a dot.
    const widest = g.reduce((m, c) => (c.rect.dMax - c.rect.dMin > m.rect.dMax - m.rect.dMin ? c : m)).rect;
    const d = (widest.dMin + widest.dMax) / 2;
    const [p, q, mid] = [cl.toWorld(a, d), cl.toWorld(b, d), cl.toWorld((a + b) / 2, d)].map((w) => cam.toScreen(w));
    const text = `${phase < 0 ? 'Not in a Phase' : `Phase ${phase + 1}${phase < st.active ? ' (Done)' : ''}`}: ${sideWords(st.level, g.map((c) => c.itemId), dir)}`;
    out.push({
      text,
      phase,
      w: tagWidth(ctx, text, phase >= 0),
      x0: Math.min(p.x, q.x),
      x1: Math.max(p.x, q.x),
      y: mid.y,
      up: mid.y < cam.toScreen(cl.toWorld((a + b) / 2, 0)).y,
      first: phase === st.active,
    });
  }
  return out;
}

/** Tag the work beside the road. `taken` is where other things are on screen. */
export function drawCallouts(ctx: CanvasRenderingContext2D, cam: Camera, cl: Centerline, st: EditorDrawState, view: RoadView, edge: number, taken: Box[]): void {
  ctx.save();
  cam.applyScreen(ctx);
  ctx.font = roadFont(15);
  const mid = cl.project(cam.toWorld(cam.width / 2, cam.height / 2)).s;
  const ys = [-1, 1].map((side) => cam.toScreen(cl.toWorld(mid, side * (edge + 3))).y);
  // Station numbers take a line of their own below the road.
  const road = { top: Math.min(...ys) - 8, bottom: Math.max(...ys) + 22 };
  const placed = placeCallouts(callouts(ctx, cam, cl, st, view), { w: cam.width, h: cam.height }, road, taken);
  ctx.lineJoin = 'round';
  ctx.strokeStyle = ctx.fillStyle = COLORS.ink;
  ctx.lineWidth = 1.8;
  for (const c of placed) {
    ctx.beginPath();
    ctx.moveTo(c.tail.x, c.tail.y);
    if (c.tail.x !== c.dot.x) ctx.lineTo(c.tail.x + (c.tail.x > c.dot.x ? -14 : 14), c.tail.y);
    ctx.lineTo(c.dot.x, c.dot.y);
    ctx.stroke();
  }
  for (const c of placed) {
    ctx.beginPath();
    ctx.arc(c.dot.x, c.dot.y, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = COLORS.paper;
    ctx.fill();
    ctx.stroke();
    drawTag(ctx, c.text, c.box.x, c.box.y, c.phase < 0 ? {} : { swatch: phaseHatch(ctx, c.phase, 1, cam.dpr) });
    ctx.lineWidth = 1.8;
  }
  ctx.restore();
}
