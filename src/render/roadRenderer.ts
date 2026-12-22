import { deviceOf, signD } from '../core/model/devices';
import type { Centerline } from '../core/geometry/centerline';
import type { Rect, WorkItem } from '../core/model/level';
import type { LaneNetwork, NetLane } from '../core/sim/laneNetwork';
import type { Camera } from './camera';
import { COLORS, stripColor, surfaceColor } from './colors';

/** The part of the road on screen, as a range of s. */
export interface RoadView {
  s0: number;
  s1: number;
  /** pixels per meter */
  scale: number;
}

export function visibleRange(net: LaneNetwork, cam: Camera, pad = 60): RoadView {
  let s0 = Infinity;
  let s1 = -Infinity;
  for (const c of cam.corners()) {
    const { s } = net.centerline.project(c);
    s0 = Math.min(s0, s);
    s1 = Math.max(s1, s);
  }
  return { s0: s0 - pad, s1: s1 + pad, scale: cam.scale };
}

/** Fill the band dMin..dMax between stations a and b (follows the centerline, so bends work). */
export function fillBand(ctx: CanvasRenderingContext2D, cl: Centerline, a: number, b: number, dMin: number, dMax: number): void {
  if (b <= a) return;
  const step = Math.max(2, (b - a) / 120);
  ctx.beginPath();
  for (let s = a; ; s += step) {
    const t = Math.min(s, b);
    const p = cl.toWorld(t, dMin);
    if (t === a) ctx.moveTo(p.x, p.y);
    else ctx.lineTo(p.x, p.y);
    if (t >= b) break;
  }
  for (let s = b; ; s -= step) {
    const t = Math.max(s, a);
    const p = cl.toWorld(t, dMax);
    ctx.lineTo(p.x, p.y);
    if (t <= a) break;
  }
  ctx.closePath();
  ctx.fill();
}

/**
 * Draw the road for one phase. While a plan plays, `opts.work` draws the work in
 * progress, under the lane lines, cones and signs. Without it, work zones are shown
 * as dug-up ground with parked machines.
 */
export function drawRoad(ctx: CanvasRenderingContext2D, net: LaneNetwork, view: RoadView, opts: { work?: () => void } = {}): void {
  const cl = net.centerline;
  const a = Math.max(-200, view.s0);
  const b = Math.min(net.length + 200, view.s1);

  for (const st of net.level.strips) {
    ctx.fillStyle = stripColor(st.role, st.surface);
    fillBand(ctx, cl, a, b, st.dMin, st.dMax);
  }
  for (const p of net.surface.patches) {
    ctx.fillStyle = p.surface === 'pavement' ? COLORS.newPavement : surfaceColor(p.surface);
    fillBand(ctx, cl, Math.max(a, p.sMin), Math.min(b, p.sMax), p.dMin, p.dMax);
  }
  ctx.fillStyle = surfaceColor('temp');
  for (const t of net.pavePatches) {
    if (t.bounds.sMax < a || t.bounds.sMin > b) continue;
    ctx.beginPath();
    t.points.forEach((pt, i) => {
      const w = cl.toWorld(pt.s, pt.d);
      if (i === 0) ctx.moveTo(w.x, w.y);
      else ctx.lineTo(w.x, w.y);
    });
    ctx.closePath();
    ctx.fill();
  }
  if (opts.work) {
    opts.work();
    for (const z of net.input.activeZones) drawZoneEdge(ctx, cl, z, view);
  } else for (const z of net.input.activeZones) drawWorkZone(ctx, cl, z, view);
  drawStandingRails(ctx, net, view);
  drawMarkings(ctx, net, view);
  drawPullOffPaint(ctx, net, view);
  drawCones(ctx, net, view);
  drawSigns(ctx, net, view);
}

function outlineRect(ctx: CanvasRenderingContext2D, cl: Centerline, r: Rect, view: RoadView): void {
  const a = Math.max(r.sMin, view.s0);
  const b = Math.min(r.sMax, view.s1);
  if (b <= a) return;
  ctx.beginPath();
  for (const d of [r.dMin, r.dMax]) {
    const p = cl.toWorld(a, d);
    const q = cl.toWorld(b, d);
    ctx.moveTo(p.x, p.y);
    ctx.lineTo(q.x, q.y);
  }
  for (const s of [r.sMin, r.sMax]) {
    if (s < view.s0 || s > view.s1) continue;
    const p = cl.toWorld(s, r.dMin);
    const q = cl.toWorld(s, r.dMax);
    ctx.moveTo(p.x, p.y);
    ctx.lineTo(q.x, q.y);
  }
  ctx.stroke();
}

function drawWorkZone(ctx: CanvasRenderingContext2D, cl: Centerline, z: Rect, view: RoadView): void {
  const a = Math.max(z.sMin, view.s0);
  const b = Math.min(z.sMax, view.s1);
  if (b <= a) return;
  ctx.fillStyle = COLORS.workFill;
  fillBand(ctx, cl, a, b, z.dMin, z.dMax);

  ctx.save();
  ctx.clip();
  ctx.strokeStyle = COLORS.workHatch;
  ctx.lineWidth = 0.6;
  ctx.beginPath();
  const w = z.dMax - z.dMin;
  const start = z.sMin + Math.floor((a - w - z.sMin) / 4) * 4;
  for (let s = start; s < b; s += 4) {
    const p = cl.toWorld(s, z.dMin);
    const q = cl.toWorld(s + w, z.dMax);
    ctx.moveTo(p.x, p.y);
    ctx.lineTo(q.x, q.y);
  }
  ctx.stroke();
  ctx.restore();

  // Some equipment, at fixed spots so it does not jump around while panning.
  const mid = (z.dMin + z.dMax) / 2;
  for (let s = z.sMin + 70; s < z.sMax - 20; s += 160) {
    if (s < a - 10 || s > b + 10) continue;
    const p = cl.toWorld(s, mid);
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(cl.headingAt(s));
    ctx.fillStyle = COLORS.equipment;
    ctx.fillRect(-4, -1.4, 8, 2.8);
    ctx.fillStyle = COLORS.equipmentDark;
    ctx.fillRect(1.5, -1.1, 2, 2.2);
    ctx.restore();
  }

  drawZoneEdge(ctx, cl, z, view);
}

function drawZoneEdge(ctx: CanvasRenderingContext2D, cl: Centerline, z: Rect, view: RoadView): void {
  ctx.strokeStyle = COLORS.workEdge;
  ctx.lineWidth = Math.max(0.2, 1.2 / view.scale);
  outlineRect(ctx, cl, z, view);
}

/** Where the guardrail stands for a guardrail job: just inside the work's outer edge. */
export function railD(item: WorkItem): number {
  const { dMin, dMax } = item.footprint;
  return item.dir > 0 ? dMax - 0.35 : dMin + 0.35;
}

/** A length of guardrail: rusty if old, bright if new. */
export function drawRail(ctx: CanvasRenderingContext2D, cl: Centerline, a: number, b: number, d: number, age: 'old' | 'new', view: RoadView): void {
  if (b <= a) return;
  const p = cl.toWorld(a, d);
  const q = cl.toWorld(b, d);
  ctx.save();
  ctx.strokeStyle = age === 'old' ? '#8b7a68' : '#e8ecef';
  ctx.lineWidth = Math.max(0.25, 1.4 / view.scale);
  ctx.beginPath();
  ctx.moveTo(p.x, p.y);
  ctx.lineTo(q.x, q.y);
  ctx.stroke();
  ctx.restore();
}

/** Guardrails a job replaces, where nobody is working on them now: new where already replaced. */
function drawStandingRails(ctx: CanvasRenderingContext2D, net: LaneNetwork, view: RoadView): void {
  for (const item of net.level.workItems) {
    if (item.crew !== 'guardrail') continue;
    const { sMin, sMax } = item.footprint;
    const d = railD(item);
    const here = (r: Rect): boolean => r.dMin <= d && r.dMax >= d && r.sMax > sMin && r.sMin < sMax;
    const active = net.input.activeZones.filter(here);
    const built = net.input.builtPatches.filter(here);
    const cuts = [...new Set([sMin, sMax, ...[...active, ...built].flatMap((r) => [r.sMin, r.sMax])])].sort((x, y) => x - y);
    for (let i = 0; i + 1 < cuts.length; i++) {
      const mid = (cuts[i] + cuts[i + 1]) / 2;
      const covers = (r: Rect): boolean => r.sMin < mid && r.sMax > mid;
      if (active.some(covers)) continue;
      drawRail(ctx, net.centerline, Math.max(cuts[i], view.s0), Math.min(cuts[i + 1], view.s1), d, built.some(covers) ? 'new' : 'old', view);
    }
  }
}

/**
 * Lane lines follow the lane paths of this phase: dashed white between lanes
 * of one direction, solid white on the right edge, solid yellow on the left.
 */
function drawMarkings(ctx: CanvasRenderingContext2D, net: LaneNetwork, view: RoadView): void {
  const k0 = net.kOfS(view.s0);
  const k1 = net.kOfS(view.s1);
  const ds = net.ds;
  ctx.save();
  ctx.lineWidth = Math.max(0.15, 1.4 / view.scale);
  const adjacent = (lane: NetLane, other: NetLane | null, k: number, d: number): boolean =>
    !!other && other.open[k] === 1 && Math.abs(d - other.path.dAt(k * ds)) <= lane.width * 1.6;

  for (const lane of net.lanes) {
    const right = lane.right >= 0 ? net.lanes[lane.right] : null;
    const left = lane.left >= 0 ? net.lanes[lane.left] : null;
    const half = (lane.width / 2) * lane.dir;

    ctx.setLineDash([]);
    ctx.strokeStyle = COLORS.white;
    strokeRuns(ctx, net, k0, k1, (k) => {
      const d = lane.path.dAt(k * ds);
      return lane.open[k] && !adjacent(lane, right, k, d) ? d + half : null;
    });
    ctx.strokeStyle = COLORS.yellow;
    strokeRuns(ctx, net, k0, k1, (k) => {
      const d = lane.path.dAt(k * ds);
      return lane.open[k] && !adjacent(lane, left, k, d) ? d - half : null;
    });
    if (right) {
      ctx.setLineDash([3, 9]);
      ctx.strokeStyle = COLORS.white;
      strokeRuns(ctx, net, k0, k1, (k) => {
        const d = lane.path.dAt(k * ds);
        return lane.open[k] && adjacent(lane, right, k, d) ? (d + right.path.dAt(k * ds)) / 2 : null;
      });
    }
  }
  ctx.restore();
}

/** Emergency pull-offs: a white edge line around the bay and lettering on it. */
function drawPullOffPaint(ctx: CanvasRenderingContext2D, net: LaneNetwork, view: RoadView): void {
  const cl = net.centerline;
  for (const patch of net.input.control.paving) {
    if (!patch.bay) continue;
    const ss = patch.points.map((p) => p.s);
    const [sMin, sMax] = [Math.min(...ss), Math.max(...ss)];
    if (sMax < view.s0 || sMin > view.s1) continue;
    ctx.save();
    ctx.strokeStyle = COLORS.white;
    ctx.lineWidth = Math.max(0.15, 1.2 / view.scale);
    ctx.beginPath();
    patch.points.forEach((p, i) => {
      const w = cl.toWorld(p.s, p.d);
      if (i === 0) ctx.moveTo(w.x, w.y);
      else ctx.lineTo(w.x, w.y);
    });
    ctx.closePath();
    ctx.stroke();
    if (view.scale > 2) {
      const ds = patch.points.map((p) => p.d);
      const mid = cl.toWorld((sMin + sMax) / 2, (Math.min(...ds) + Math.max(...ds)) / 2);
      ctx.translate(mid.x, mid.y);
      ctx.rotate(cl.headingAt((sMin + sMax) / 2));
      ctx.fillStyle = 'rgba(236, 236, 236, 0.75)';
      ctx.font = '700 2.2px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('EMERGENCY PULL-OFF', 0, 0.1);
    }
    ctx.restore();
  }
}

/** Stroke a line at offset d(k), broken wherever d(k) is null. */
function strokeRuns(ctx: CanvasRenderingContext2D, net: LaneNetwork, k0: number, k1: number, dOf: (k: number) => number | null): void {
  const cl = net.centerline;
  ctx.beginPath();
  let drawing = false;
  for (let k = k0; k <= k1; k++) {
    const d = dOf(k);
    if (d === null) {
      drawing = false;
      continue;
    }
    const p = cl.toWorld(k * net.ds, d);
    if (drawing) ctx.lineTo(p.x, p.y);
    else ctx.moveTo(p.x, p.y);
    drawing = true;
  }
  ctx.stroke();
}

/** Signs stand beside the road, facing their traffic: a yellow diamond, an arrow board, a speed circle. */
function drawSigns(ctx: CanvasRenderingContext2D, net: LaneNetwork, view: RoadView): void {
  const cl = net.centerline;
  const r = Math.max(1.4, 6 / view.scale);
  for (const g of net.input.control.signs ?? []) {
    if (g.s < view.s0 - 20 || g.s > view.s1 + 20) continue;
    const p = cl.toWorld(g.s, signD(g));
    ctx.save();
    ctx.translate(p.x, p.y);
    // A small pointer on the side the sign faces: toward the traffic coming at it.
    const back = cl.tangentAt(g.s);
    const fx = -back.x * g.dir;
    const fy = -back.y * g.dir;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(fx * r * 2.1, fy * r * 2.1);
    ctx.lineTo(fx * r * 1.4 - fy * r * 0.45, fy * r * 1.4 + fx * r * 0.45);
    ctx.lineTo(fx * r * 1.4 + fy * r * 0.45, fy * r * 1.4 - fx * r * 0.45);
    ctx.closePath();
    ctx.fill();
    if (g.kind === 'warning') {
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = '#f5b800';
      ctx.fillRect(-r * 0.75, -r * 0.75, r * 1.5, r * 1.5);
    } else if (g.kind === 'arrow') {
      ctx.fillStyle = '#15181c';
      ctx.fillRect(-r * 1.3, -r * 0.7, r * 2.6, r * 1.4);
      ctx.fillStyle = '#ffb400';
      for (let i = -1; i <= 1; i++) {
        ctx.beginPath();
        ctx.arc(i * r * 0.7, 0, r * 0.22, 0, Math.PI * 2);
        ctx.fill();
      }
    } else {
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#d6322c';
      ctx.lineWidth = r * 0.28;
      ctx.stroke();
    }
    ctx.restore();
  }
}


function drawCones(ctx: CanvasRenderingContext2D, net: LaneNetwork, view: RoadView): void {
  const cl = net.centerline;
  const r = Math.max(0.3, 1.8 / view.scale);
  const spacing = Math.max(6, 9 / view.scale);
  ctx.fillStyle = COLORS.cone;
  ctx.beginPath();
  for (const c of net.input.control.cones) {
    const dev = deviceOf(c);
    if (dev === 'barrier') continue;
    const rr = dev === 'drum' ? r * 1.5 : r;
    const len = Math.hypot(c.b.s - c.a.s, c.b.d - c.a.d);
    const n = Math.max(1, Math.round(len / spacing));
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const s = c.a.s + (c.b.s - c.a.s) * t;
      if (s < view.s0 || s > view.s1) continue;
      const p = cl.toWorld(s, c.a.d + (c.b.d - c.a.d) * t);
      ctx.moveTo(p.x + rr, p.y);
      ctx.arc(p.x, p.y, rr, 0, Math.PI * 2);
    }
  }
  ctx.fill();
  // Concrete barrier: a solid grey wall.
  ctx.strokeStyle = '#b9bcc2';
  ctx.lineCap = 'butt';
  ctx.lineWidth = Math.max(0.5, 2.2 / view.scale);
  for (const c of net.input.control.cones) {
    if (deviceOf(c) !== 'barrier') continue;
    const p = cl.toWorld(c.a.s, c.a.d);
    const q = cl.toWorld(c.b.s, c.b.d);
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
    ctx.lineTo(q.x, q.y);
    ctx.stroke();
  }
}
