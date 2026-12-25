import type { Centerline } from '../core/geometry/centerline';
import type { Level } from '../core/model/level';
import type { StationOffset } from '../core/geometry/lanePath';
import { workZones, type PhaseControl, type Plan } from '../core/model/plan';
import { phaseOfZone } from '../core/model/planEdit';
import { sharpTransitions } from '../core/model/rules';
import { LanePath } from '../core/geometry/lanePath';
import { mToFt } from '../core/units';
import type { ConeGap } from '../core/sim/coneGaps';
import type { HeadOnRisk } from '../core/sim/headOn';
import type { LaneNetwork } from '../core/sim/laneNetwork';
import type { PullOffSpot } from '../core/sim/pullOff';
import { TAG_HEIGHT, drawTag, formatStation, roadFont, tagWidth } from '../render/annotations';
import type { Camera } from '../render/camera';
import { COLORS, phaseColor } from '../render/colors';
import type { RoadView } from '../render/roadRenderer';
import { drawSign, signRadius } from '../render/signs';
import { signD, type SignKind } from '../core/model/devices';
import type { Readout, Target, ToolId } from './tools';

/** Drawing for the editor: what is assigned where, and handles for the active tool. */

const SPLIT_HALF = 23;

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
  /** The cone line being placed by clicks; no end while the pointer is elsewhere. */
  newLine?: { a: StationOffset; b: StationOffset | null } | null;
  /** The sign picked in the Signs tool. */
  selectedSign?: number | null;
  /** The paving patch picked in the Pave tool. */
  selectedPave?: number | null;
  /** Where a new sign would go, and whether it may (Signs tool). */
  signGhost?: { at: StationOffset; ok: boolean } | null;
  /** What that sign would be. */
  signKind?: SignKind;
  /** Pull-offs are being placed (Pave tool): show where cars can already pull off, and where a new one would go. */
  bays?: { ghost: PullOffSpot | null } | null;
  /** Where the phase needs concrete barrier between opposing lanes and has none. */
  headOn?: HeadOnRisk[];
  /** Where work in a closed lane has nothing between it and moving traffic. */
  coneGaps?: ConeGap[];
}

function strokeBox(ctx: CanvasRenderingContext2D, cl: Centerline, a: number, b: number, dMin: number, dMax: number): void {
  ctx.beginPath();
  const pts = [cl.toWorld(a, dMin), cl.toWorld(b, dMin), cl.toWorld(b, dMax), cl.toWorld(a, dMax)];
  ctx.moveTo(pts[0].x, pts[0].y);
  for (const p of pts.slice(1)) ctx.lineTo(p.x, p.y);
  ctx.closePath();
  ctx.stroke();
}

/** Work still to come while a plan plays, in a dashed outline of its phase's color. */
export function drawWaitingWork(ctx: CanvasRenderingContext2D, cl: Centerline, st: EditorDrawState, view: RoadView): void {
  const px = 1 / view.scale;
  ctx.save();
  ctx.lineWidth = 1.6 * px;
  ctx.setLineDash([5 * px, 5 * px]);
  for (const { id, rect: r } of workZones(st.level, st.plan)) {
    const phase = phaseOfZone(st.plan, id);
    if (r.sMin > view.s1 || r.sMax < view.s0 || phase <= st.active) continue;
    ctx.strokeStyle = phaseColor(phase);
    strokeBox(ctx, cl, r.sMin, r.sMax, r.dMin, r.dMax);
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
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
    ctx.lineTo(q.x, q.y);
    ctx.strokeStyle = COLORS.ink;
    ctx.lineWidth = (width + 2) * px;
    ctx.stroke();
    ctx.strokeStyle = color;
    ctx.lineWidth = width * px;
    ctx.stroke();
  };
  ctx.setLineDash([5 * px, 4 * px]);
  st.plan.splits.forEach((s, i) => {
    const hot = st.hover?.kind === 'split' && st.hover.index === i;
    line(s, hot ? COLORS.picked : COLORS.white, hot ? 3 : 1.8, hot ? 1 : 0.85);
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
      ctx.fillStyle = hot ? COLORS.picked : '#ffffff';
      ctx.fill();
      ctx.lineWidth = 1.5 * px;
      ctx.strokeStyle = COLORS.ink;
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

/** Missing lines (barrier between fast opposing lanes, cones beside a closed lane), painted red where they should go. */
export function drawMissingLines(ctx: CanvasRenderingContext2D, cl: Centerline, st: EditorDrawState, view: RoadView): void {
  const missing = [...(st.headOn ?? []), ...(st.coneGaps ?? [])];
  if (!missing.length) return;
  // Lanes that touch leave no room between them, so the strip has a width that can always be seen.
  const minHalf = Math.max(0.5, 2.5 / view.scale);
  ctx.save();
  ctx.fillStyle = 'rgba(255, 50, 50, 0.45)';
  ctx.strokeStyle = '#ff3b3b';
  ctx.lineWidth = 2 / view.scale;
  for (const r of missing) {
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
      ctx.strokeStyle = 'rgba(32, 36, 43, 0.75)';
      ctx.lineWidth = 9 * px;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(q.x, q.y);
      ctx.stroke();
    }
    ctx.strokeStyle = hot || picked ? COLORS.pickedLine : 'rgba(255,255,255,0.6)';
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
      ctx.fillStyle = hotEnd ? COLORS.pickedLine : '#ffffff';
      ctx.fillRect(pt.x - r, pt.y - r, 2 * r, 2 * r);
      ctx.strokeStyle = COLORS.ink;
      ctx.lineWidth = 1.2 * px;
      ctx.strokeRect(pt.x - r, pt.y - r, 2 * r, 2 * r);
    }
  });
  if (st.newLine) {
    const a = cl.toWorld(st.newLine.a.s, st.newLine.a.d);
    if (st.newLine.b) {
      const b = cl.toWorld(st.newLine.b.s, st.newLine.b.d);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      for (const [color, width] of [
        ['rgba(32, 36, 43, 0.75)', 7],
        [COLORS.pickedLine, 3],
      ] as const) {
        ctx.strokeStyle = color;
        ctx.lineWidth = width * px;
        ctx.stroke();
      }
    }
    const r = 6 * px;
    ctx.fillStyle = COLORS.pickedLine;
    ctx.fillRect(a.x - r, a.y - r, 2 * r, 2 * r);
    ctx.strokeStyle = COLORS.ink;
    ctx.lineWidth = 1.2 * px;
    ctx.strokeRect(a.x - r, a.y - r, 2 * r, 2 * r);
  }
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
    ctx.fillStyle = hot ? COLORS.pickedLine : '#ffffff';
    ctx.fillRect(w.x - r, w.y - r, 2 * r, 2 * r);
    ctx.strokeStyle = COLORS.ink;
    ctx.lineWidth = 1.2 * px;
    ctx.strokeRect(w.x - r, w.y - r, 2 * r, 2 * r);
  };
  ctx.save();
  control.paving.forEach((patch, i) => {
    const hot = st.hover?.kind === 'pave' && st.hover.index === i;
    const selected = st.selectedPave === i;
    if (selected) {
      ctx.fillStyle = 'rgba(255, 138, 31, 0.3)';
      trace(patch.points, true);
      ctx.fill();
    }
    ctx.strokeStyle = hot || selected ? COLORS.pickedLine : 'rgba(255,255,255,0.7)';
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
    ctx.strokeStyle = COLORS.pickedLine;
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

/** A ring on the sign picked or under the pointer, and a preview of a new one (Signs tool). */
export function drawSignHandles(ctx: CanvasRenderingContext2D, cl: Centerline, control: PhaseControl, st: EditorDrawState, view: RoadView): void {
  const px = 1 / view.scale;
  ctx.save();
  (control.signs ?? []).forEach((g, i) => {
    const p = cl.toWorld(g.s, signD(g));
    const hot = (st.hover?.kind === 'sign' && st.hover.index === i) || st.selectedSign === i;
    if (!hot) return;
    ctx.beginPath();
    ctx.arc(p.x, p.y, (signRadius(view.scale, g.kind) * 1.15 + 3) * px, 0, Math.PI * 2);
    ctx.strokeStyle = COLORS.ink;
    ctx.lineWidth = 6 * px;
    ctx.stroke();
    ctx.strokeStyle = COLORS.picked;
    ctx.lineWidth = 3 * px;
    ctx.stroke();
  });
  // Where a new sign would go: a faint one if it may stand there, crossed out in red if not.
  const g = st.signGhost;
  if (g) {
    const p = cl.toWorld(g.at.s, g.at.d);
    const kind = st.signKind ?? 'warning';
    const r = signRadius(view.scale, kind);
    // Like a new sign, it faces the traffic on its side of the road.
    const ahead = cl.tangentAt(g.at.s);
    const dir = g.at.d > 0 ? 1 : -1;
    ctx.translate(p.x, p.y);
    ctx.scale(px, px);
    ctx.globalAlpha = 0.55;
    drawSign(ctx, kind, r, { mph: control.speedLimitMph ?? null, arrow: g.at.d > 0 ? -Math.PI / 2 : Math.PI / 2, facing: Math.atan2(-ahead.y * dir, -ahead.x * dir) });
    ctx.globalAlpha = 1;
    ctx.strokeStyle = g.ok ? '#7cf2b0' : '#ff5a4f';
    ctx.lineWidth = g.ok ? 2 : 3;
    ctx.setLineDash(g.ok ? [4, 4] : []);
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.15 + 3, 0, Math.PI * 2);
    if (!g.ok) {
      ctx.moveTo(-r * 0.8, -r * 0.8);
      ctx.lineTo(r * 0.8, r * 0.8);
    }
    ctx.stroke();
  }
  ctx.restore();
}

/** Screen-space text: split stations, what is wrong, and the drag readout. */
export function drawEditorLabels(ctx: CanvasRenderingContext2D, cam: Camera, cl: Centerline, st: EditorDrawState, view: RoadView): void {
  ctx.save();
  cam.applyScreen(ctx);
  ctx.textBaseline = 'middle';
  const red = (text: string, x: number, y: number): void => {
    const w = tagWidth(ctx, text);
    // Stays on the screen when its spot is at the edge.
    drawTag(ctx, text, Math.max(10, Math.min(cam.width - w - 10, x - w / 2)), y - TAG_HEIGHT / 2, { paper: '#b3261e', ink: '#ffffff' });
  };
  ctx.font = roadFont(15);

  // Split stations along the top edge of the road.
  for (const s of st.plan.splits) {
    if (s < view.s0 || s > view.s1) continue;
    const at = cam.toScreen(cl.toWorld(s, -SPLIT_HALF - 2));
    const text = `Split ${formatStation(s)}`;
    drawTag(ctx, text, at.x - tagWidth(ctx, text) / 2, at.y - TAG_HEIGHT);
  }

  // "Unbuildable" tags on lane shifts that are too sharp.
  for (const t of sharpStretches(st)) {
    const s = (t.s0 + t.s1) / 2;
    if (s < view.s0 || s > view.s1) continue;
    const at = cam.toScreen(cl.toWorld(s, t.path.dAt(s)));
    red(`Can't Be Built: Too Sharp, Needs ${Math.ceil(mToFt(t.needed))} ft`, at.x, at.y - 20);
  }

  // Tags where a line is missing, kept on the part of the stretch in view.
  const missing = [
    ...(st.headOn ?? []).map((r) => ({ r, text: r.overlap ? 'Unsafe: Opposite Directions Share a Lane' : 'Unsafe: Needs Concrete Barrier Here' })),
    ...(st.coneGaps ?? []).map((r) => ({ r, text: 'Unsafe: Needs Cones Here' })),
  ];
  for (const { r, text } of missing) {
    const a = Math.max(r.s0, view.s0);
    const b = Math.min(r.s1, view.s1);
    if (a > b) continue;
    const mid = (a + b) / 2;
    const p = r.strip.reduce((best, q) => (Math.abs(q.s - mid) < Math.abs(best.s - mid) ? q : best));
    const at = cam.toScreen(cl.toWorld(p.s, (p.dMin + p.dMax) / 2));
    red(text, at.x, at.y - 22);
  }

  if (st.readout) {
    const at = cam.toScreen(cl.toWorld(st.readout.at.s, st.readout.at.d));
    ctx.textBaseline = 'middle';
    const w = Math.max(...st.readout.lines.map((l) => ctx.measureText(l).width)) + 20;
    const h = st.readout.lines.length * 20 + 10;
    const x = Math.min(cam.width - w - 6, at.x + 16);
    const y = Math.max(6, Math.min(cam.height - h - 6, at.y - h - 12));
    ctx.fillStyle = COLORS.paper;
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = COLORS.ink;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
    st.readout.lines.forEach((l, i) => {
      ctx.fillStyle = i === 0 ? COLORS.ink : '#4b515a';
      ctx.fillText(l, x + 10, y + 15 + i * 20);
    });
  }
  ctx.restore();
}
