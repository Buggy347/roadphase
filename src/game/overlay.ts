import type { Centerline } from '../core/geometry/centerline';
import type { Level } from '../core/model/level';
import type { StationOffset } from '../core/geometry/lanePath';
import { workZones, type PhaseControl, type Plan } from '../core/model/plan';
import { phaseOfZone } from '../core/model/planEdit';
import { sharpTransitions } from '../core/model/rules';
import { LanePath } from '../core/geometry/lanePath';
import { mToFt } from '../core/units';
import type { HeadOnRisk } from '../core/sim/headOn';
import type { LaneNetwork } from '../core/sim/laneNetwork';
import type { PullOffSpot } from '../core/sim/pullOff';
import { formatStation } from '../render/annotations';
import type { Camera } from '../render/camera';
import { phaseColor, workItemColor } from '../render/colors';
import { fillBand, type RoadView } from '../render/roadRenderer';
import { signD } from '../core/model/devices';
import type { Readout, Target, ToolId } from './tools';

/** Drawing for the editor: what is assigned where, and handles for the active tool. */

const SPLIT_HALF = 23;
const ACCENT = '#ff8a1f';

export interface EditorDrawState {
  level: Level;
  plan: Plan;
  active: number;
  tool: ToolId;
  hover: Target | null;
  readout: Readout | null;
  /** Paving outline being drawn, with the pointer position. */
  draft: { points: StationOffset[]; cursor: StationOffset | null } | null;
  /** The cone line picked in the Cones tool, drawn highlighted. */
  selectedCone?: number | null;
  /** The sign picked in the Signs tool. */
  selectedSign?: number | null;
  /** The paving patch picked in the Pave tool. */
  selectedPave?: number | null;
  /** Where a new sign would go, and whether it may (Signs tool). */
  signGhost?: { at: StationOffset; ok: boolean } | null;
  /** Pull-offs are being placed (Pave tool): show where cars can already pull off, and where a new one would go. */
  bays?: { ghost: PullOffSpot | null } | null;
  /** Where the phase needs concrete barrier between opposing lanes and has none. */
  headOn?: HeadOnRisk[];
}

function strokeBox(ctx: CanvasRenderingContext2D, cl: Centerline, a: number, b: number, dMin: number, dMax: number): void {
  ctx.beginPath();
  const pts = [cl.toWorld(a, dMin), cl.toWorld(b, dMin), cl.toWorld(b, dMax), cl.toWorld(a, dMax)];
  ctx.moveTo(pts[0].x, pts[0].y);
  for (const p of pts.slice(1)) ctx.lineTo(p.x, p.y);
  ctx.closePath();
  ctx.stroke();
}

/** Every work zone: coloured by its phase, dashed if not yet in any phase. */
export function drawZoneCells(ctx: CanvasRenderingContext2D, cl: Centerline, st: EditorDrawState, view: RoadView): void {
  const items = new Map(st.level.workItems.map((w, i) => [w.id, i]));
  const px = 1 / view.scale;
  ctx.save();
  for (const z of workZones(st.level, st.plan)) {
    const r = z.rect;
    const a = Math.max(r.sMin, view.s0);
    const b = Math.min(r.sMax, view.s1);
    if (b <= a) continue;
    const p = phaseOfZone(st.plan, z.id);
    const hovered = st.hover?.kind === 'zone' && st.hover.id === z.id;
    // Inset so neighbouring cells read as separate.
    const sa = r.sMin + 1.2 * px * 2;
    const sb = r.sMax - 1.2 * px * 2;
    if (p === st.active) {
      ctx.globalAlpha = 1;
      ctx.strokeStyle = phaseColor(p);
      ctx.lineWidth = 2.5 * px;
      ctx.setLineDash([]);
      strokeBox(ctx, cl, sa, sb, r.dMin, r.dMax);
    } else if (p >= 0 && p < st.active) {
      // Finished in an earlier phase: already drawn as built pavement, just mark whose it was.
      ctx.globalAlpha = 0.45;
      ctx.strokeStyle = phaseColor(p);
      ctx.lineWidth = 1 * px;
      ctx.setLineDash([2 * px, 5 * px]);
      strokeBox(ctx, cl, sa, sb, r.dMin, r.dMax);
    } else if (p >= 0) {
      ctx.globalAlpha = 0.22;
      ctx.fillStyle = phaseColor(p);
      fillBand(ctx, cl, a, b, r.dMin, r.dMax);
      ctx.globalAlpha = 0.75;
      ctx.strokeStyle = phaseColor(p);
      ctx.lineWidth = 1.5 * px;
      ctx.setLineDash([6 * px, 4 * px]);
      strokeBox(ctx, cl, sa, sb, r.dMin, r.dMax);
    } else {
      ctx.globalAlpha = st.tool === 'work' ? 0.85 : 0.4;
      ctx.strokeStyle = workItemColor(items.get(z.itemId) ?? 0);
      ctx.lineWidth = 1.4 * px;
      ctx.setLineDash([3 * px, 3 * px]);
      strokeBox(ctx, cl, sa, sb, r.dMin, r.dMax);
    }
    if (hovered) {
      ctx.globalAlpha = 0.18;
      ctx.fillStyle = '#ffffff';
      fillBand(ctx, cl, a, b, r.dMin, r.dMax);
    }
  }
  ctx.restore();
}

export function drawSplits(ctx: CanvasRenderingContext2D, cl: Centerline, st: EditorDrawState, view: RoadView): void {
  const px = 1 / view.scale;
  ctx.save();
  const line = (s: number, color: string, width: number, alpha: number): void => {
    if (s < view.s0 || s > view.s1) return;
    const p = cl.toWorld(s, -SPLIT_HALF);
    const q = cl.toWorld(s, SPLIT_HALF);
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = color;
    ctx.lineWidth = width * px;
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
    ctx.lineTo(q.x, q.y);
    ctx.stroke();
  };
  ctx.setLineDash([5 * px, 4 * px]);
  st.plan.splits.forEach((s, i) => {
    const hot = st.hover?.kind === 'split' && st.hover.index === i;
    line(s, hot ? ACCENT : '#ffffff', hot ? 3 : 1.8, hot ? 1 : 0.85);
  });
  if (st.hover?.kind === 'newSplit') line(st.hover.s, '#ffffff', 1.5, 0.45);
  ctx.restore();
}

/** Lane centre lines and the pins that shape them (Lanes tool). */
export function drawLaneGuides(ctx: CanvasRenderingContext2D, net: LaneNetwork, control: PhaseControl, st: EditorDrawState, view: RoadView): void {
  const cl = net.centerline;
  const px = 1 / view.scale;
  const a = Math.max(0, view.s0);
  const b = Math.min(net.length, view.s1);
  ctx.save();
  for (const lane of net.lanes) {
    const hot = (st.hover?.kind === 'lane' || st.hover?.kind === 'pin') && st.hover.laneId === lane.id;
    ctx.strokeStyle = lane.dir > 0 ? '#7fd6ff' : '#ffb0d0';
    ctx.globalAlpha = hot ? 0.95 : 0.55;
    ctx.lineWidth = (hot ? 2.5 : 1.5) * px;
    ctx.setLineDash([]);
    ctx.beginPath();
    const step = Math.max(1, 4 * px);
    for (let s = a; s <= b; s += step) {
      const p = cl.toWorld(s, lane.path.dAt(s));
      if (s === a) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    }
    ctx.stroke();
    // Direction arrows every so often.
    ctx.fillStyle = ctx.strokeStyle;
    const every = Math.max(40, 160 * px);
    for (let s = Math.ceil(a / every) * every; s <= b; s += every) {
      const p = cl.toWorld(s, lane.path.dAt(s));
      const ang = cl.headingAt(s) + (lane.dir > 0 ? 0 : Math.PI) + Math.atan(lane.path.slopeAt(s) * lane.dir);
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(ang);
      ctx.beginPath();
      ctx.moveTo(5 * px, 0);
      ctx.lineTo(-3 * px, -3.5 * px);
      ctx.lineTo(-3 * px, 3.5 * px);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  }
  ctx.globalAlpha = 1;
  for (const lc of control.lanes) {
    lc.handles.forEach((h, i) => {
      if (h.s < view.s0 || h.s > view.s1) return;
      const hot = st.hover?.kind === 'pin' && st.hover.laneId === lc.laneId && st.hover.index === i;
      const p = cl.toWorld(h.s, h.d);
      ctx.beginPath();
      ctx.arc(p.x, p.y, (hot ? 7 : 5) * px, 0, Math.PI * 2);
      ctx.fillStyle = hot ? ACCENT : '#ffffff';
      ctx.fill();
      ctx.lineWidth = 1.5 * px;
      ctx.strokeStyle = '#1b1f24';
      ctx.stroke();
    });
  }
  ctx.restore();
}

/** The too-sharp stretches of the phase's lane shifts, one entry per stretch. */
function sharpStretches(st: EditorDrawState): { path: LanePath; width: number; s0: number; s1: number; needed: number }[] {
  const control = st.plan.phases[st.active]?.control;
  if (!control) return [];
  return control.lanes.flatMap((lc) => {
    const def = st.level.lanes.find((l) => l.id === lc.laneId);
    if (!def) return [];
    const path = new LanePath(def.d, lc.handles);
    return sharpTransitions(st.level, lc, def.d).map((t) => ({ path, width: def.width, s0: t.s0, s1: t.s1, needed: t.needed }));
  });
}

/** Lane shifts too sharp to build, painted red over the lane (in every editing tool). */
export function drawSharpShifts(ctx: CanvasRenderingContext2D, cl: Centerline, st: EditorDrawState, view: RoadView): void {
  const stretches = sharpStretches(st);
  if (!stretches.length) return;
  ctx.save();
  for (const t of stretches) {
    if (t.s1 < view.s0 || t.s0 > view.s1) continue;
    const step = Math.max(0.5, (t.s1 - t.s0) / 60);
    const half = t.width / 2;
    ctx.beginPath();
    for (let s = t.s0; s <= t.s1 + 1e-6; s += step) {
      const p = cl.toWorld(s, t.path.dAt(s) - half);
      if (s === t.s0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    }
    for (let s = t.s1; s >= t.s0 - 1e-6; s -= step) {
      const p = cl.toWorld(s, t.path.dAt(s) + half);
      ctx.lineTo(p.x, p.y);
    }
    ctx.closePath();
    ctx.fillStyle = 'rgba(255, 50, 50, 0.45)';
    ctx.fill();
    ctx.strokeStyle = '#ff3b3b';
    ctx.lineWidth = 2 / view.scale;
    ctx.stroke();
  }
  ctx.restore();
}

/** Missing barrier between fast opposing lanes, painted red where the barrier should go (in every editing tool). */
export function drawHeadOnRisks(ctx: CanvasRenderingContext2D, cl: Centerline, st: EditorDrawState, view: RoadView): void {
  if (!st.headOn?.length) return;
  // Lanes that touch leave no room between them, so the strip has a width that can always be seen.
  const minHalf = Math.max(0.5, 2.5 / view.scale);
  ctx.save();
  ctx.fillStyle = 'rgba(255, 50, 50, 0.45)';
  ctx.strokeStyle = '#ff3b3b';
  ctx.lineWidth = 2 / view.scale;
  for (const r of st.headOn) {
    const pts = r.strip.filter((p) => p.s >= view.s0 - 5 && p.s <= view.s1 + 5);
    if (pts.length < 2) continue;
    const edge = (p: (typeof pts)[number], side: 1 | -1): { x: number; y: number } => cl.toWorld(p.s, (p.dMin + p.dMax) / 2 + side * Math.max(minHalf, (p.dMax - p.dMin) / 2));
    ctx.beginPath();
    [...pts.map((p) => edge(p, -1)), ...[...pts].reverse().map((p) => edge(p, 1))].forEach((w, i) => (i === 0 ? ctx.moveTo(w.x, w.y) : ctx.lineTo(w.x, w.y)));
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

/** Handles on cone lines (Cones tool). */
export function drawConeHandles(ctx: CanvasRenderingContext2D, cl: Centerline, control: PhaseControl, st: EditorDrawState, view: RoadView): void {
  const px = 1 / view.scale;
  ctx.save();
  control.cones.forEach((c, i) => {
    const hot = st.hover?.kind === 'cone' && st.hover.index === i;
    const picked = st.selectedCone === i;
    const p = cl.toWorld(c.a.s, c.a.d);
    const q = cl.toWorld(c.b.s, c.b.d);
    if (picked) {
      // A soft halo under the selected line.
      ctx.strokeStyle = 'rgba(255,138,31,0.35)';
      ctx.lineWidth = 9 * px;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(q.x, q.y);
      ctx.stroke();
    }
    ctx.strokeStyle = hot || picked ? ACCENT : 'rgba(255,255,255,0.6)';
    ctx.lineWidth = (hot ? 3 : picked ? 2 : 1) * px;
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
    ctx.lineTo(q.x, q.y);
    ctx.stroke();
    for (const [pt, end] of [
      [p, 'a'],
      [q, 'b'],
    ] as const) {
      const hotEnd = hot && st.hover?.kind === 'cone' && st.hover.end === end;
      const r = (hotEnd ? 6 : 4.5) * px;
      ctx.fillStyle = hotEnd ? ACCENT : '#ffffff';
      ctx.fillRect(pt.x - r, pt.y - r, 2 * r, 2 * r);
      ctx.strokeStyle = '#1b1f24';
      ctx.lineWidth = 1.2 * px;
      ctx.strokeRect(pt.x - r, pt.y - r, 2 * r, 2 * r);
    }
  });
  ctx.restore();
}

/** Outlines and corner handles of temporary paving (Pave tool), plus the outline being drawn. */
export function drawPaveHandles(ctx: CanvasRenderingContext2D, cl: Centerline, control: PhaseControl, st: EditorDrawState, view: RoadView): void {
  const px = 1 / view.scale;
  const trace = (pts: readonly { s: number; d: number }[], close: boolean): void => {
    ctx.beginPath();
    pts.forEach((c, k) => {
      const w = cl.toWorld(c.s, c.d);
      if (k === 0) ctx.moveTo(w.x, w.y);
      else ctx.lineTo(w.x, w.y);
    });
    if (close) ctx.closePath();
  };
  const corner = (c: { s: number; d: number }, hot: boolean): void => {
    const w = cl.toWorld(c.s, c.d);
    const r = (hot ? 5 : 3.5) * px;
    ctx.fillStyle = hot ? ACCENT : '#ffffff';
    ctx.fillRect(w.x - r, w.y - r, 2 * r, 2 * r);
    ctx.strokeStyle = '#1b1f24';
    ctx.lineWidth = 1.2 * px;
    ctx.strokeRect(w.x - r, w.y - r, 2 * r, 2 * r);
  };
  ctx.save();
  control.paving.forEach((patch, i) => {
    const hot = st.hover?.kind === 'pave' && st.hover.index === i;
    const selected = st.selectedPave === i;
    if (selected) {
      ctx.fillStyle = 'rgba(255, 138, 31, 0.18)';
      trace(patch.points, true);
      ctx.fill();
    }
    ctx.strokeStyle = hot || selected ? ACCENT : 'rgba(255,255,255,0.7)';
    ctx.lineWidth = (selected ? 2.5 : 1.5) * px;
    ctx.setLineDash(selected ? [] : [4 * px, 3 * px]);
    trace(patch.points, true);
    ctx.stroke();
    ctx.setLineDash([]);
    // Paving made for a lane shows its many corners only once selected. A pull-off moves as a whole.
    if ((patch.lane || patch.bay) && (!selected || st.bays)) return;
    patch.points.forEach((c, k) => corner(c, hot && st.hover?.kind === 'pave' && st.hover.corner === k));
  });
  if (st.draft) {
    const { points, cursor } = st.draft;
    ctx.strokeStyle = ACCENT;
    ctx.lineWidth = 2 * px;
    ctx.setLineDash([]);
    trace(cursor ? [...points, cursor] : points, false);
    ctx.stroke();
    points.forEach((c, k) => corner(c, k === 0 && points.length >= 3));
  }
  ctx.restore();
}

/** Green strips where a broken-down car can get off the road, and the pull-off that a click would build. */
export function drawPullOffs(ctx: CanvasRenderingContext2D, net: LaneNetwork, st: EditorDrawState, view: RoadView): void {
  if (!st.bays) return;
  const cl = net.centerline;
  const px = 1 / view.scale;
  const { side, room } = net.refuges;
  ctx.save();
  ctx.fillStyle = 'rgba(124, 242, 176, 0.4)';
  for (const lane of net.lanes) {
    const [sides, rooms] = [side[lane.idx], room[lane.idx]];
    const at = (j: number, out: number): { x: number; y: number } => {
      const s = net.sOf(lane.dir, j * net.ds);
      return cl.toWorld(s, lane.path.dAt(s) + sides[j] * (lane.width / 2 + out));
    };
    for (let j = 0; j < net.n; ) {
      const j1 = j + Math.max(0, Math.round(rooms[j] / net.ds) - 1);
      const [a, b] = [net.sOf(lane.dir, j * net.ds), net.sOf(lane.dir, j1 * net.ds)];
      if (rooms[j] >= net.cfg.pullOffLength && Math.max(a, b) > view.s0 && Math.min(a, b) < view.s1) {
        ctx.beginPath();
        for (let i = j; i <= j1; i++) {
          const w = at(i, 0);
          if (i === j) ctx.moveTo(w.x, w.y);
          else ctx.lineTo(w.x, w.y);
        }
        for (let i = j1; i >= j; i--) {
          const w = at(i, net.cfg.pullOffWidth);
          ctx.lineTo(w.x, w.y);
        }
        ctx.closePath();
        ctx.fill();
      }
      j = j1 + 1;
    }
  }
  const g = st.bays.ghost;
  if (g) {
    ctx.beginPath();
    g.patch.points.forEach((c, i) => {
      const w = cl.toWorld(c.s, c.d);
      if (i === 0) ctx.moveTo(w.x, w.y);
      else ctx.lineTo(w.x, w.y);
    });
    ctx.closePath();
    ctx.fillStyle = g.problem ? 'rgba(255, 77, 77, 0.25)' : 'rgba(255, 255, 255, 0.25)';
    ctx.fill();
    ctx.strokeStyle = g.problem ? '#ff4d4d' : '#ffffff';
    ctx.lineWidth = 2 * px;
    ctx.setLineDash([5 * px, 4 * px]);
    ctx.stroke();
  }
  ctx.restore();
}

/** A highlight ring on the sign under the pointer (Signs tool). */
export function drawSignHandles(ctx: CanvasRenderingContext2D, cl: Centerline, control: PhaseControl, st: EditorDrawState, view: RoadView): void {
  const px = 1 / view.scale;
  ctx.save();
  (control.signs ?? []).forEach((g, i) => {
    const p = cl.toWorld(g.s, signD(g));
    const hot = (st.hover?.kind === 'sign' && st.hover.index === i) || st.selectedSign === i;
    ctx.strokeStyle = hot ? ACCENT : 'rgba(255,255,255,0.6)';
    ctx.lineWidth = (hot ? 3 : 1.5) * px;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 9 * px, 0, Math.PI * 2);
    ctx.stroke();
  });
  // Where a new sign would go: green if it may stand there, red with a cross if not.
  const g = st.signGhost;
  if (g) {
    const p = cl.toWorld(g.at.s, g.at.d);
    ctx.globalAlpha = 0.85;
    ctx.strokeStyle = g.ok ? '#7cf2b0' : '#ff4d4d';
    ctx.lineWidth = 2 * px;
    ctx.setLineDash(g.ok ? [3 * px, 3 * px] : []);
    ctx.beginPath();
    ctx.arc(p.x, p.y, 8 * px, 0, Math.PI * 2);
    ctx.stroke();
    if (!g.ok) {
      ctx.beginPath();
      ctx.moveTo(p.x - 5 * px, p.y - 5 * px);
      ctx.lineTo(p.x + 5 * px, p.y + 5 * px);
      ctx.moveTo(p.x + 5 * px, p.y - 5 * px);
      ctx.lineTo(p.x - 5 * px, p.y + 5 * px);
      ctx.stroke();
    }
  }
  ctx.restore();
}

/** Screen-space text: phase tags on zones, split stations, and the drag readout. */
export function drawEditorLabels(ctx: CanvasRenderingContext2D, cam: Camera, cl: Centerline, st: EditorDrawState, view: RoadView): void {
  ctx.save();
  cam.applyScreen(ctx);
  ctx.textBaseline = 'middle';
  const pill = (text: string, x: number, y: number, fg: string, bg = 'rgba(15,18,22,0.82)', center = true): void => {
    const w = ctx.measureText(text).width + 10;
    const left = center ? x - w / 2 : x;
    ctx.fillStyle = bg;
    ctx.fillRect(left, y - 9, w, 18);
    ctx.fillStyle = fg;
    ctx.fillText(text, left + 5, y);
  };

  // Phase tags on assigned zones that are wide enough on screen. The selected
  // phase's tags go first so they win when tags would collide.
  ctx.font = '600 11px system-ui, sans-serif';
  const placed: { x: number; y: number }[] = [];
  const zones = workZones(st.level, st.plan)
    .map((z) => ({ z, p: phaseOfZone(st.plan, z.id) }))
    .filter(({ p }) => p >= 0)
    .sort((u, v) => Number(v.p === st.active) - Number(u.p === st.active));
  for (const { z, p } of zones) {
    const a = Math.max(z.rect.sMin, view.s0 + 30 / view.scale);
    const b = Math.min(z.rect.sMax, view.s1 - 30 / view.scale);
    if ((b - a) * view.scale < 60) continue;
    const at = cam.toScreen(cl.toWorld((a + b) / 2, (z.rect.dMin + z.rect.dMax) / 2));
    if (placed.some((q) => Math.abs(q.x - at.x) < 34 && Math.abs(q.y - at.y) < 20)) continue;
    placed.push(at);
    pill(p < st.active ? `P${p + 1} done` : `P${p + 1}`, at.x, at.y, '#111', phaseColor(p));
  }

  // Split stations along the top edge of the road.
  ctx.font = '11px system-ui, sans-serif';
  for (const s of st.plan.splits) {
    if (s < view.s0 || s > view.s1) continue;
    const at = cam.toScreen(cl.toWorld(s, -SPLIT_HALF - 2));
    pill(formatStation(s), at.x, at.y, '#ffffff');
  }

  // "Unbuildable" tags on lane shifts that are too sharp.
  ctx.font = '600 11px system-ui, sans-serif';
  for (const t of sharpStretches(st)) {
    const s = (t.s0 + t.s1) / 2;
    if (s < view.s0 || s > view.s1) continue;
    const at = cam.toScreen(cl.toWorld(s, t.path.dAt(s)));
    pill(`Unbuildable: too sharp, needs ${Math.ceil(mToFt(t.needed))} ft`, at.x, at.y - 16, '#ffffff', '#c62828');
  }

  // Tags where fast opposing lanes have no barrier between them, kept on the part of the stretch in view.
  for (const r of st.headOn ?? []) {
    const a = Math.max(r.s0, view.s0);
    const b = Math.min(r.s1, view.s1);
    if (a > b) continue;
    const mid = (a + b) / 2;
    const p = r.strip.reduce((best, q) => (Math.abs(q.s - mid) < Math.abs(best.s - mid) ? q : best));
    const at = cam.toScreen(cl.toWorld(p.s, (p.dMin + p.dMax) / 2));
    pill(r.overlap ? 'Unsafe: opposite directions share a lane' : 'Unsafe: needs concrete barrier here', at.x, at.y - 18, '#ffffff', '#c62828');
  }

  if (st.readout) {
    const at = cam.toScreen(cl.toWorld(st.readout.at.s, st.readout.at.d));
    ctx.font = '12px system-ui, sans-serif';
    const w = Math.max(...st.readout.lines.map((l) => ctx.measureText(l).width)) + 14;
    const h = st.readout.lines.length * 16 + 8;
    const x = Math.min(cam.width - w - 6, at.x + 16);
    const y = Math.max(6, Math.min(cam.height - h - 6, at.y - h - 12));
    ctx.fillStyle = 'rgba(15,18,22,0.9)';
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = ACCENT;
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
    st.readout.lines.forEach((l, i) => {
      ctx.fillStyle = i === 0 ? '#ffffff' : '#c9d1da';
      ctx.fillText(l, x + 7, y + 12 + i * 16);
    });
  }
  ctx.restore();
}
