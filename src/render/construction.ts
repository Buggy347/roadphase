import type { Centerline } from '../core/geometry/centerline';
import type { WorkItem } from '../core/model/level';
import type { Camera } from './camera';
import { titleCase } from '../ui/words';
import { TAG_HEIGHT, drawTag, roadFont, tagWidth, type Box } from './annotations';
import { COLORS, surfaceColor } from './colors';
import * as machines from './machines';
import { drawRail, fillBand, railD, type RoadView } from './roadRenderer';
import { covered, crewOf, stationAt, type Ground, type JobState, type Span, type StepState } from './workSteps';

/**
 * The work going on while a phase plays. Each item goes through its steps (see
 * workSteps.ts): every step has its own machine and leaves the ground looking
 * different, so a long job shows several crews following one another, and a pipe
 * trench is cut, dug, filled and patched on the spot. Only for show: the score
 * does not depend on it.
 */

type Ctx = CanvasRenderingContext2D;

const GROUND: Partial<Record<Ground, string>> = {
  milled: '#74726d',
  tack: '#2a2623',
  hot: '#1d1e20',
  dirt: '#8f6d45',
  rubble: '#7b7770',
  subgrade: '#64482a',
  gravel: '#aaa393',
};

/** How much of the road a pipe trench opens up, each side of the pipe (m). */
const TRENCH_HALF = 1.4;
/** Zoomed in past this (pixels per meter), the ground gets texture. */
const DETAIL = 4;

/** Everything the crews of this phase have done and are doing, on the road. `time` drives the machines (s). */
export function drawConstruction(ctx: Ctx, cl: Centerline, jobs: JobState[], time: number, view: RoadView): void {
  // All the ground first, so no crew is buried under its neighbour's work.
  for (const job of jobs) {
    if (crewOf(job.item) === 'pipe') drawTrench(ctx, cl, job, view);
    else for (const st of job.steps) for (const span of covered(job, workedTo(job, st))) drawGround(ctx, cl, job, st.step.leaves, span, view);
    if (crewOf(job.item) === 'guardrail') drawOldRail(ctx, cl, job, view);
  }
  for (const job of jobs) for (const st of job.steps) if (st.active) drawCrew(ctx, cl, job, st, time, view);
}

/** The side-to-side extent of the ground an item changes (painting changes none: its whole lane). */
function bandOf(item: WorkItem): { dMin: number; dMax: number } {
  if (!item.result.length) return item.footprint;
  return { dMin: Math.min(...item.result.map((r) => r.dMin)), dMax: Math.max(...item.result.map((r) => r.dMax)) };
}

/** Machines that stand still to work, then move up: the length of ground they do from one spot (m). */
const HOPS: Partial<Record<StepState['step']['machine'], number>> = { digger: 4, breaker: 3, auger: 4, crane: 4 };

/** How far a step has got as drawn, moving in hops where its machine does. */
function workedTo(job: JobState, st: StepState): number {
  const hop = HOPS[st.step.machine];
  if (!hop || st.reach >= job.length) return st.reach;
  const n = Math.floor(st.reach / hop);
  const u = Math.max(0, (st.reach / hop - n - 0.7) / 0.3);
  return Math.min(st.reach, hop * (n + u * u * (3 - 2 * u)));
}

// ---------- ground ----------

function drawGround(ctx: Ctx, cl: Centerline, job: JobState, ground: Ground, span: Span, view: RoadView): void {
  const a = Math.max(span.sMin, view.s0);
  const b = Math.min(span.sMax, view.s1);
  if (b <= a) return;
  const { item } = job;
  const band = bandOf(item);
  if (ground === 'done') return finish(ctx, cl, item, a, b);
  const color = GROUND[ground];
  if (color) {
    ctx.fillStyle = color;
    fillBand(ctx, cl, a, b, band.dMin, band.dMax);
    if (view.scale > DETAIL) drawTexture(ctx, cl, ground, a, b, band.dMin, band.dMax);
    return;
  }
  const rail = railD(item);
  const lineDs = [item.footprint.dMin + 0.3, item.footprint.dMax - 0.3];
  switch (ground) {
    case 'holes':
      return posts(ctx, cl, a, b, rail, '#2c2118', 0.3);
    case 'posts':
      posts(ctx, cl, a, b, rail, '#c9c7c0', 0.45);
      return posts(ctx, cl, a, b, rail, '#6f757c', 0.2);
    case 'rail':
      return drawRail(ctx, cl, a, b, rail, 'new', view);
    case 'dots':
      ctx.fillStyle = COLORS.white;
      for (let s = Math.ceil(a / 3) * 3; s < b; s += 3) for (const d of lineDs) square(ctx, cl, s, d, Math.max(0.12, 1 / view.scale));
      return;
    case 'lines': {
      ctx.save();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = Math.max(0.15, 1.6 / view.scale);
      ctx.beginPath();
      for (const d of lineDs) {
        for (let s = Math.floor(a / 12) * 12; s < b; s += 12) {
          const [p, q] = [Math.max(a, s), Math.min(b, s + 4)];
          if (q <= p) continue;
          const from = cl.toWorld(p, d);
          const to = cl.toWorld(q, d);
          ctx.moveTo(from.x, from.y);
          ctx.lineTo(to.x, to.y);
        }
      }
      ctx.stroke();
      ctx.restore();
      return;
    }
    case 'reflectors':
      ctx.fillStyle = '#ffd24a';
      for (let s = Math.ceil((a - 8) / 12) * 12 + 8; s < b; s += 12) for (const d of lineDs) square(ctx, cl, s, d, Math.max(0.16, 1.2 / view.scale));
      return;
    default:
      return;
  }
}

/** The finished surface, as later phases will show it. */
function finish(ctx: Ctx, cl: Centerline, item: WorkItem, a: number, b: number): void {
  for (const r of item.result) {
    ctx.fillStyle = r.surface === 'pavement' ? COLORS.newPavement : surfaceColor(r.surface);
    fillBand(ctx, cl, a, b, r.dMin, r.dMax);
  }
}

function square(ctx: Ctx, cl: Centerline, s: number, d: number, half: number): void {
  const p = cl.toWorld(s, d);
  ctx.fillRect(p.x - half, p.y - half, half * 2, half * 2);
}

const POST_SPACING = 2;

function posts(ctx: Ctx, cl: Centerline, a: number, b: number, d: number, color: string, half: number): void {
  ctx.fillStyle = color;
  for (let s = Math.ceil(a / POST_SPACING) * POST_SPACING; s <= b; s += POST_SPACING) square(ctx, cl, s, d, half);
}

/** The rail that has not been taken down yet. */
function drawOldRail(ctx: Ctx, cl: Centerline, job: JobState, view: RoadView): void {
  let gone = workedTo(job, job.steps[0]);
  for (const span of job.spans) {
    const len = span.sMax - span.sMin;
    const off = Math.min(len, gone);
    gone -= off;
    const [a, b] = job.item.dir > 0 ? [span.sMin + off, span.sMax] : [span.sMin, span.sMax - off];
    drawRail(ctx, cl, Math.max(a, view.s0), Math.min(b, view.s1), railD(job.item), 'old', view);
  }
}

/** A repeatable random number (0-1) for a grid spot, so textures stay put while panning. */
function noise(i: number, j: number): number {
  const x = Math.sin(i * 127.1 + j * 311.7) * 43758.5453;
  return x - Math.floor(x);
}

function drawTexture(ctx: Ctx, cl: Centerline, ground: Ground, a: number, b: number, dMin: number, dMax: number): void {
  if (ground === 'milled') {
    // Grooves left by the milling drum's teeth.
    ctx.save();
    ctx.strokeStyle = 'rgba(30, 28, 26, 0.35)';
    ctx.lineWidth = 0.08;
    ctx.beginPath();
    for (let d = dMin + 0.2; d < dMax; d += 0.3) {
      const p = cl.toWorld(a, d);
      const q = cl.toWorld(b, d);
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(q.x, q.y);
    }
    ctx.stroke();
    ctx.restore();
    return;
  }
  const grain: Partial<Record<Ground, { step: number; size: number; dark: string; light: string }>> = {
    dirt: { step: 1.1, size: 0.16, dark: 'rgba(60, 40, 18, 0.5)', light: 'rgba(190, 155, 105, 0.4)' },
    subgrade: { step: 1.1, size: 0.18, dark: 'rgba(35, 22, 10, 0.5)', light: 'rgba(130, 95, 55, 0.4)' },
    gravel: { step: 0.7, size: 0.11, dark: 'rgba(95, 90, 78, 0.6)', light: 'rgba(225, 220, 208, 0.6)' },
    rubble: { step: 1, size: 0.34, dark: '#4a4d52', light: '#96918a' },
  };
  const g = grain[ground];
  if (!g) return;
  // Two passes, one per colour.
  for (const dark of [true, false]) {
    ctx.fillStyle = dark ? g.dark : g.light;
    for (let i = Math.ceil(a / g.step); i * g.step < b; i++) {
      for (let j = Math.ceil(dMin / g.step); j * g.step < dMax; j++) {
        const n = noise(i, j);
        if (n < 0.5 !== dark) continue;
        const d = Math.min(dMax - g.size, Math.max(dMin + g.size, (j + n * 0.8) * g.step));
        square(ctx, cl, Math.min(b, Math.max(a, (i + noise(j, i) * 0.8) * g.step)), d, g.size * (0.6 + 0.5 * noise(i + 7, j)));
      }
    }
  }
}

// ---------- crews ----------

/** Draw in the crew's own frame: origin on the road at (s, d), +x the way the work goes. */
function inFrame(ctx: Ctx, cl: Centerline, s: number, d: number, flip: boolean, scale: number, body: () => void): void {
  const p = cl.toWorld(s, d);
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.rotate(cl.headingAt(s) + (flip ? Math.PI : 0));
  ctx.scale(scale, scale);
  body();
  ctx.restore();
}

function drawCrew(ctx: Ctx, cl: Centerline, job: JobState, st: StepState, time: number, view: RoadView): void {
  const { item } = job;
  if (crewOf(item) === 'pipe') return drawPipeCrew(ctx, cl, job, st, time, view);
  const { s, span } = stationAt(job, workedTo(job, st));
  if (s < view.s0 - 30 || s > view.s1 + 30) return;
  const zone = item.footprint;
  const width = zone.dMax - zone.dMin;
  // Narrow work gets a compact machine. Machines are about 3 m wide with their working room.
  const k = Math.max(0.8, Math.min(1, width / 3.4));
  const flip = item.dir < 0;
  // Offsets are measured from the middle of the zone, to the crew's right when positive.
  const mid = (zone.dMin + zone.dMax) / 2;
  const side = ((railD(item) - mid) * item.dir) / k;
  const room = (item.dir > 0 ? span.sMax - s : s - span.sMin) / k;
  const behind = (item.dir > 0 ? s - span.sMin : span.sMax - s) / k;
  const t = time + (flip ? 3.1 : 0);
  inFrame(ctx, cl, s, mid, flip, k, () => {
    const w = width / k;
    // Keep machines from rolling out of the work zone at its end.
    ctx.save();
    ctx.translate(Math.min(0, Math.max(-7, room - 7)), 0);
    switch (st.step.machine) {
      case 'mill':
        machines.mill(ctx, t, room);
        break;
      case 'tack':
        machines.tack(ctx, t, room);
        break;
      case 'paver':
        machines.paver(ctx, t, room);
        break;
      case 'roller':
        machines.roller(ctx, t);
        break;
      case 'dozer':
        machines.dozer(ctx, t, w - 0.4);
        break;
      case 'breaker':
        machines.breaker(ctx, t);
        break;
      case 'digger':
        machines.digger(ctx, t, room);
        break;
      case 'grader':
        machines.grader(ctx, t, room, w - 0.4);
        break;
      case 'crane':
        machines.crane(ctx, t, side, st.step.leaves === 'rail' ? '#e8ecef' : '#8b7a68');
        break;
      case 'auger':
        machines.auger(ctx, t, side);
        break;
      case 'mixer':
        machines.mixer(ctx, t, side);
        break;
      case 'painter':
        machines.painter(ctx, t, w / 2 - 0.3 / k);
        break;
      case 'pickup':
        machines.pickup(ctx);
        break;
    }
    ctx.restore();
    if (behind > 7) {
      const y = Math.min(1.5, w / 2 - 0.5);
      machines.workers(ctx, t, [[-2.5, y], [-4, -y], [-5.8, y * 0.4]], workerSize(view));
    }
  });
}

const workerSize = (view: RoadView): number => Math.max(0.32, 2 / view.scale);

// ---------- pipe trenches ----------

/** Where a pipe crosses the road, and the part of the trench dug in this job. */
function trenchOf(job: JobState): { s: number; dMin: number; dMax: number } {
  const { item } = job;
  const span = job.spans[0];
  const mid = (item.footprint.sMin + item.footprint.sMax) / 2;
  // If the player split the zone at the pipe, it goes in the part this phase digs.
  const s = Math.max(span.sMin + TRENCH_HALF, Math.min(span.sMax - TRENCH_HALF, mid));
  return { s, ...bandOf(item) };
}

const shareOf = (job: JobState, i: number): number => job.steps[i].reach / job.length;

function drawTrench(ctx: Ctx, cl: Centerline, job: JobState, view: RoadView): void {
  const { s, dMin, dMax } = trenchOf(job);
  if (s < view.s0 - 20 || s > view.s1 + 20) return;
  const [cut, dug, laid, filled, patched] = [0, 1, 2, 3, 4].map((i) => shareOf(job, i));
  const len = dMax - dMin;
  const part = (color: string, half: number, share: number): void => {
    ctx.fillStyle = color;
    if (share > 0) fillBand(ctx, cl, s - half, s + half, dMin, dMin + len * share);
  };
  // The spoil heap grows as the trench is dug and goes back in when it is filled.
  const heap = dug * (1 - filled * 0.95);
  if (heap > 0.05) {
    const r = Math.min(1.6, len * 0.33) * Math.sqrt(heap);
    ctx.fillStyle = '#6e4f2c';
    for (const [ds, f, q] of [[-4.6, 0.36, 1], [-4.2, 0.66, 0.85]] as const) {
      const p = cl.toWorld(s + ds, dMin + len * f);
      ctx.beginPath();
      ctx.arc(p.x, p.y, r * q, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  if (cut > 0 && dug < 1) {
    // Two saw cuts, one after the other.
    ctx.fillStyle = '#1b1c1e';
    for (const [i, side] of [-1, 1].entries()) {
      const share = Math.max(0, Math.min(1, cut * 2 - i));
      const c = s + side * TRENCH_HALF;
      if (share > 0) fillBand(ctx, cl, c - 0.08, c + 0.08, dMin, dMin + len * share);
    }
  }
  part('#5a4024', TRENCH_HALF, dug);
  part('#2e2013', TRENCH_HALF - 0.35, dug);
  if (laid > 0) {
    part('#d5d2c8', 0.5, laid);
    ctx.fillStyle = '#8f8c82';
    // Joints between lengths of pipe.
    for (let d = 1.2; d < len * laid; d += 1.2) fillBand(ctx, cl, s - 0.55, s + 0.55, dMin + d - 0.06, dMin + d + 0.06);
  }
  part(GROUND.gravel as string, TRENCH_HALF, filled);
  part(GROUND.hot as string, TRENCH_HALF, patched);
  const { sMin, sMax } = job.spans[0];
  const rolled = shareOf(job, 5);
  if (rolled > 0) finish(ctx, cl, job.item, sMin, sMin + (sMax - sMin) * rolled);
  if (rolled >= 1) for (const span of job.spans.slice(1)) finish(ctx, cl, job.item, span.sMin, span.sMax);
}

function drawPipeCrew(ctx: Ctx, cl: Centerline, job: JobState, st: StepState, t: number, view: RoadView): void {
  const { s, dMin, dMax } = trenchOf(job);
  if (s < view.s0 - 30 || s > view.s1 + 30) return;
  const len = dMax - dMin;
  const share = st.reach / job.length;
  /** Where along the trench the crew is; machines keep clear of the traffic either side. */
  const y = len * share;
  const margin = Math.min(2, len / 2);
  const clear = Math.max(margin, Math.min(len - margin, y));
  const { sMin, sMax } = job.spans[0];
  inFrame(ctx, cl, s, dMin, false, 1, () => {
    switch (st.step.machine) {
      case 'saw': {
        const second = share >= 0.5;
        machines.saw(ctx, t, second ? TRENCH_HALF : -TRENCH_HALF, Math.max(0.9, len * (share * 2 - (second ? 1 : 0))));
        break;
      }
      case 'trench':
        machines.trenchDigger(ctx, t, clear, 4.6, '#6e4f2c');
        break;
      case 'pipelayer':
        machines.pipeLayer(ctx, t, clear);
        for (let i = 0; i < Math.ceil((1 - share) * 3); i++) {
          ctx.fillStyle = '#d5d2c8';
          ctx.fillRect(-7.4 + i * 0.8, len / 2 - 0.8, 0.6, 1.6);
        }
        break;
      case 'backfill':
        machines.trenchDigger(ctx, t, clear, 4.2, '#aaa393');
        break;
      case 'patch':
        // A small paver crossing the trench.
        ctx.translate(0, Math.min(len - 2, Math.max(0.4, y)));
        ctx.rotate(Math.PI / 2);
        ctx.scale(0.75, 0.75);
        machines.paver(ctx, t, 0);
        break;
      case 'smooth':
        ctx.translate(Math.max(sMin + 6, Math.min(sMax - 9, sMin + (sMax - sMin) * share)) - s, len / 2);
        machines.roller(ctx, t);
        break;
    }
  });
  inFrame(ctx, cl, s, (dMin + dMax) / 2, false, 1, () => machines.workers(ctx, t, [[-2.4, -len * 0.3], [2.3, len * 0.34], [-2.6, len * 0.25]], workerSize(view)));
}

// ---------- labels ----------

/** What each crew in view is doing, in words beside the road. `edge` is how far out the road's own markings go (m), `taken` where other tags are. */
export function drawCrewLabels(ctx: Ctx, cam: Camera, cl: Centerline, jobs: JobState[], edge: number, taken: Box[]): void {
  ctx.save();
  cam.applyScreen(ctx);
  ctx.font = roadFont(15);
  // By their middles, down the screen.
  const placed = taken.map((b) => ({ x: b.x, y: b.y + b.h / 2, w: b.w }));
  for (const job of jobs) {
    for (const st of job.steps) {
      if (!st.active) continue;
      const { item } = job;
      const pipe = crewOf(item) === 'pipe';
      const s = pipe ? trenchOf(job).s : stationAt(job, workedTo(job, st)).s;
      const at = cam.toScreen(cl.toWorld(s, (item.footprint.dMin + item.footprint.dMax) / 2));
      if (at.x < 0 || at.x > cam.width) continue;
      const out = cam.toScreen(cl.toWorld(s, item.dir * (edge + 5)));
      const w = tagWidth(ctx, titleCase(st.step.label));
      const x = Math.max(10, Math.min(cam.width - w - 10, out.x - w / 2));
      const away = out.y > at.y ? 1 : -1;
      // Labels keep clear of the road, and of each other.
      // They also stay inside the window while the crew does: with no room left further out, they go nearer the road.
      const inside = at.y > 0 && at.y < cam.height;
      const furthest = away > 0 ? cam.height - TAG_HEIGHT / 2 - 3 : TAG_HEIGHT / 2 + 3;
      const past = (v: number): boolean => inside && (v - furthest) * away > 0;
      const first = out.y + (away > 0 ? 26 : -14); // clear of the station numbers
      let y = past(first) ? furthest : first;
      let step = away * (TAG_HEIGHT + 5);
      for (let tries = 0; tries < 12 && placed.some((q) => Math.abs(q.y - y) < TAG_HEIGHT + 4 && x < q.x + q.w + 4 && q.x < x + w + 4); tries++) {
        if (past(y + step)) step = -step;
        y += step;
      }
      placed.push({ x, y, w });
      ctx.strokeStyle = COLORS.ink;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(at.x, at.y + away * 6);
      ctx.lineTo(at.x, y);
      ctx.stroke();
      drawTag(ctx, titleCase(st.step.label), x, y - TAG_HEIGHT / 2);
    }
  }
  ctx.restore();
}
