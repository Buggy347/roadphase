import type { Vec2 } from '../core/geometry/centerline';
import type { StationOffset } from '../core/geometry/lanePath';
import type { Level } from '../core/model/level';
import { DEVICES, SIGNS, deviceOf, signD, type DeviceKind, type SignKind } from '../core/model/devices';
import { isSimple, pointInPolygon, polygonBounds, rectPolygon } from '../core/geometry/polygon';
import { MAX_ABS_D, patchArea } from '../core/model/paving';
import { workZones, type ConeLine, type LaneControl, type PavePatch, type Phase, type Sign, type WorkZone } from '../core/model/plan';
import { addSplit, assignZone, moveSplit, phaseOfZone, removeSplit } from '../core/model/planEdit';
import type { SimConfig } from '../core/sim/config';
import type { LaneNetwork } from '../core/sim/laneNetwork';
import { PULL_OFF, pullOffAt, type PullOffSpot } from '../core/sim/pullOff';
import { ftToM, mToFt, msToMph } from '../core/units';
import type { Camera } from '../render/camera';
import { signRadius } from '../render/signs';
import type { PointerTool } from '../render/viewport';
import type { PlanStore } from './store';

export type ToolId = 'look' | 'split' | 'work' | 'lanes' | 'cones' | 'pave' | 'signs';

/** What the pointer is over (or dragging), for highlighting and Delete. */
export type Target =
  | { kind: 'split'; index: number }
  | { kind: 'newSplit'; s: number }
  | { kind: 'zone'; id: string }
  | { kind: 'pin'; laneId: string; index: number }
  | { kind: 'lane'; laneId: string; s: number }
  | { kind: 'cone'; index: number; end: 'a' | 'b' | null }
  | { kind: 'pave'; index: number; corner: number | null }
  | { kind: 'sign'; index: number };

/** Text shown next to the pointer while dragging. */
export interface Readout {
  at: StationOffset;
  lines: string[];
}

/** How far from the centerline the editable road extends (the verge beyond is ignored). */
const ROAD_HALF = 24;
const GRAB_PX = 9;
/** Signs may stand this far out from the centerline at most (the edge of the verge). */
const SIGN_MAX_D = 44;

const snapTo = (v: number, step: number): number => Math.round(v / step) * step;
/** Stations snap to whole feet multiples so they read cleanly in stationing. */
const snapStation = (s: number, ft: number): number => ftToM(snapTo(mToFt(s), ft));
const fmtFt = (m: number): string => `${Math.round(mToFt(Math.abs(m))).toLocaleString()} ft`;
const fmtStation = (s: number): string => {
  const ft = Math.max(0, Math.round(mToFt(s)));
  return `${Math.floor(ft / 100)}+${String(ft % 100).padStart(2, '0')}`;
};

/** Snap d to 0.1 m, pulled onto the nearest magnet within `radius` unless free. */
function snapD(d: number, magnets: number[], radius: number, free: boolean): number {
  if (!free) {
    let best: number | null = null;
    for (const m of magnets) if (Math.abs(m - d) <= radius && (best === null || Math.abs(m - d) < Math.abs(best - d))) best = m;
    if (best !== null) return best;
  }
  return snapTo(d, 0.1);
}

export interface ToolInfo {
  label: string;
  key: string;
  /** SVG path markup for the tool strip icon. */
  icon: string;
  /** One line for the tool options bar. */
  short: string;
  /** What the tool is for, in a sentence. */
  what: string;
  /** How to use it, one step per line. */
  steps: string[];
}

export const TOOL_INFO: Record<ToolId, ToolInfo> = {
  look: {
    label: 'Look',
    key: 'V',
    icon: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    short: 'Drag to move around, scroll to zoom. Nothing changes in this mode.',
    what: 'Move around the road without changing anything.',
    steps: ['Drag to pan.', 'Scroll to zoom in and out.', 'Click the small map above the road to jump along it.'],
  },
  split: {
    label: 'Split',
    key: 'S',
    icon: '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M20 4 8.1 15.9M14.5 14.5 20 20M8.1 8.1 12 12"/>',
    short: 'Click the road to cut the project into segments.',
    what: 'Cut the project into segments that can go into different phases.',
    steps: ['Click the road inside the project to add a split.', 'Drag a split to move it.', 'Right-click a split (or press Delete) to remove it.'],
  },
  work: {
    label: 'Work',
    key: 'W',
    icon: '<path d="M3 18h18M5 18v-3a7 7 0 0 1 14 0v3M10 8.5V5h4v3.5"/>',
    short: 'Click work zones to put them in the selected phase.',
    what: 'Decide which work happens in the selected phase.',
    steps: ['Click a work zone to put it in the selected phase. Click again to take it out.', 'Drag across several zones to change them all at once.', 'Right-click a zone to take it out of its phase.'],
  },
  lanes: {
    label: 'Lanes',
    key: 'L',
    icon: '<path d="M6 3v5c0 4 12 4 12 8v5M6 21v-5M18 3v5"/>',
    short: 'Click a lane to pin it, then drag the pin sideways to shift the lane.',
    what: 'Shift lanes sideways to make room for the work.',
    steps: [
      'Click a lane to drop a pin, then drag the pin sideways.',
      'Put one pin where the shift starts and one where it ends. The lane curves between them.',
      'Hold Shift while dragging to keep the pin at the same spot along the road.',
      'Hold Alt to turn off snapping. Right-click a pin to remove it.',
    ],
  },
  cones: {
    label: 'Cones',
    key: 'C',
    icon: '<path d="M10 3h4l5 16H5z"/><path d="M8.2 10h7.6M6.9 14.5h10.2M3 19h18"/>',
    short: 'Drag to draw a line of cones, or click where it starts and where it ends.',
    what: 'Draw lines of cones, drums or barrier to close lanes and protect workers.',
    steps: [
      'Drag on the road to draw a line. Traffic cannot cross it. At the edge of the screen the road slides along.',
      'Or click where the line starts, move along the road, and click where it ends. Esc or right-click cancels.',
      'Hold Shift for a line straight along the road.',
      'Work in a closed lane needs a line between it and the traffic beside it. If one is missing, testing the plan shows where in red.',
      'Start with a slanted line that closes the lane ahead of the work, so drivers merge early.',
      'Drag an end to adjust it, or the middle to move the whole line.',
      'Click a line to select it and change what it is made of. Right-click removes it.',
    ],
  },
  pave: {
    label: 'Pave',
    key: 'B',
    icon: '<rect x="3" y="4" width="14" height="6" rx="1.5"/><path d="M17 7h3v5h-8v3"/><rect x="10" y="15" width="4" height="6" rx="1"/>',
    short: 'Drag for a rectangle, or click corners to outline any shape.',
    what: 'Lay temporary pavement for traffic, or build emergency pull-offs for broken-down cars.',
    steps: [
      'To build a pull-off, pick Pull-Off beside the tools, then click beside a lane. Drag a pull-off to move it.',
      'Drag to pave a rectangle.',
      'Or click corners to outline any shape. Click the first corner, press Enter or double-click to finish. Esc cancels.',
      'Right-click a patch to delete it, or click it and press Delete.',
      'Drag a corner to move it. Right-click a corner to remove it. Paving made with "Pave Under" shows its corners once selected.',
      'Hold Alt to turn off snapping. Paving only costs money where it covers bare ground.',
    ],
  },
  signs: {
    label: 'Signs',
    key: 'G',
    icon: '<path d="M12 2.5 19.5 10 12 17.5 4.5 10z"/><path d="M12 17.5V22M12 7v3.5M12 13v.01"/>',
    short: 'Click anywhere off the open lanes to put up a sign facing that side\'s traffic.',
    what: 'Put up signs and arrow boards that warn drivers ahead of the work.',
    steps: [
      'Pick a sign beside the tools, then click where it should stand. It can go anywhere except a lane traffic is using.',
      'It faces the traffic on the side you click. Click a sign to select it, then Flip turns it to face the other way.',
      'Drag a sign to move it. Right-click or Delete removes it.',
      'Warning signs and arrow boards make drivers merge earlier where a lane closes without a cone taper.',
      'A reduced speed sign starts the phase\'s lower speed limit at that spot.',
    ],
  },
};

/** What the Pave tool lays: any shape, or an emergency pull-off beside a lane. */
export type PaveMode = 'shape' | 'bay';

/** Why a pull-off can't go somewhere, for the message and the status line. */
export function pullOffProblem(spot: PullOffSpot | null): string | null {
  if (!spot) return 'Point beside a lane that traffic is using to put a pull-off there.';
  switch (spot.problem) {
    case null:
      return null;
    case 'work':
      return 'The work is right beside this lane here, so there is no room for a pull-off. Try the other side of the lanes.';
    case 'cones':
      return 'A line of cones, drums or barrier is in the way here. Leave a gap in it, or try the other side of the lanes.';
    case 'lane':
      return 'Another lane is in the way here.';
    case 'closed':
      return 'This lane is closed along part of this spot, so no car could reach a pull-off here.';
    case 'room':
      return 'Broken-down cars can already pull over here, so a pull-off would add nothing.';
  }
}

export interface EditorHost {
  level: Level;
  cfg: SimConfig;
  store: PlanStore;
  cam: Camera;
  net(): LaneNetwork;
  message(text: string): void;
  /** Why a tool can't be used (a career job without the machine for it), or null if it can. */
  locked?(tool: ToolId): string | null;
}

export class Editor {
  tool: ToolId = 'work';
  /** What the next sign placed with the Signs tool is. */
  signKind: SignKind = 'warning';
  /** What new lines in the Cones tool are made of. */
  coneDevice: DeviceKind = 'cone';
  /** What the Pave tool lays. */
  paveMode: PaveMode = 'shape';
  /** Where a new pull-off would go (Pave tool, pull-offs), and whether it would work there. */
  bayGhost: PullOffSpot | null = null;
  /** The cone line last clicked or drawn in the selected phase, so its device can be changed. */
  selectedCone: number | null = null;
  /** The sign last clicked or placed in the selected phase, so it can be flipped. */
  selectedSign: number | null = null;
  /** The paving patch last clicked in the selected phase, so it can be deleted. */
  selectedPave: number | null = null;
  /** Where a new sign would go (Signs tool), and whether it may stand there. */
  signGhost: { at: StationOffset; ok: boolean } | null = null;
  hover: Target | null = null;
  readout: Readout | null = null;
  private drag: (() => void) | null = null;
  private onMove: ((p: StationOffset, e: PointerEvent) => void) | null = null;

  constructor(private readonly host: EditorHost) {}

  // ---------- geometry helpers ----------

  private get level(): Level {
    return this.host.level;
  }

  private get phase(): Phase {
    return this.host.store.phase;
  }

  private sd(w: Vec2): StationOffset {
    const { s, d } = this.host.net().centerline.project(w);
    return { s, d };
  }

  /** Meters that correspond to n screen pixels. */
  private px(n: number): number {
    return n / this.host.cam.scale;
  }

  private onRoad(p: StationOffset): boolean {
    return Math.abs(p.d) <= ROAD_HALF && p.s >= 0 && p.s <= this.host.net().length;
  }

  /** A sign may stand anywhere beside or between the lanes, but not in a lane traffic is using. */
  signSpotOk(p: StationOffset): boolean {
    const net = this.host.net();
    if (Math.abs(p.d) > SIGN_MAX_D || p.s < 0 || p.s > net.length) return false;
    const k = net.kOfS(p.s);
    return !net.lanes.some((lane) => lane.open[k] === 1 && Math.abs(p.d - lane.path.dAt(p.s)) < lane.width / 2);
  }

  private signSpot(p: StationOffset): StationOffset {
    return { s: Math.min(this.host.net().length, Math.max(0, snapStation(p.s, 25))), d: snapTo(p.d, 0.5) };
  }

  // ---------- hit testing ----------

  private splitAt(p: StationOffset): Target | null {
    if (Math.abs(p.d) > ROAD_HALF) return null;
    const tol = this.px(GRAB_PX);
    let best: Target | null = null;
    let bestDist = tol;
    this.host.store.plan.splits.forEach((s, index) => {
      if (Math.abs(s - p.s) < bestDist) {
        bestDist = Math.abs(s - p.s);
        best = { kind: 'split', index };
      }
    });
    return best;
  }

  zoneAt(p: StationOffset): WorkZone | null {
    let best: WorkZone | null = null;
    let bestDist = Infinity;
    for (const z of workZones(this.level, this.host.store.plan)) {
      const r = z.rect;
      if (p.s < r.sMin || p.s > r.sMax || p.d < r.dMin || p.d > r.dMax) continue;
      // Where footprints overlap, the one whose middle is closest wins.
      const dist = Math.abs(p.d - (r.dMin + r.dMax) / 2);
      if (dist < bestDist) {
        bestDist = dist;
        best = z;
      }
    }
    return best;
  }

  private pinAt(p: StationOffset): Target | null {
    const tol = this.px(GRAB_PX);
    let best: Target | null = null;
    let bestDist = tol;
    for (const lc of this.phase.control.lanes) {
      lc.handles.forEach((h, index) => {
        const dist = Math.hypot(h.s - p.s, h.d - p.d);
        if (dist < bestDist) {
          bestDist = dist;
          best = { kind: 'pin', laneId: lc.laneId, index };
        }
      });
    }
    return best;
  }

  private laneAt(p: StationOffset): Target | null {
    let best: Target | null = null;
    let bestDist = Infinity;
    for (const lane of this.host.net().lanes) {
      const dist = Math.abs(p.d - lane.path.dAt(p.s));
      if (dist <= lane.width / 2 && dist < bestDist) {
        bestDist = dist;
        best = { kind: 'lane', laneId: lane.id, s: p.s };
      }
    }
    return best;
  }

  private coneAt(p: StationOffset): Target | null {
    const tol = this.px(GRAB_PX);
    const cones = this.phase.control.cones;
    for (let i = cones.length - 1; i >= 0; i--) {
      const c = cones[i];
      if (Math.hypot(c.b.s - p.s, c.b.d - p.d) < tol) return { kind: 'cone', index: i, end: 'b' };
      if (Math.hypot(c.a.s - p.s, c.a.d - p.d) < tol) return { kind: 'cone', index: i, end: 'a' };
    }
    for (let i = cones.length - 1; i >= 0; i--) {
      const { a, b } = cones[i];
      const ls = b.s - a.s;
      const ld = b.d - a.d;
      const len2 = ls * ls + ld * ld || 1;
      const t = Math.max(0, Math.min(1, ((p.s - a.s) * ls + (p.d - a.d) * ld) / len2));
      if (Math.hypot(a.s + ls * t - p.s, a.d + ld * t - p.d) < this.px(6)) return { kind: 'cone', index: i, end: null };
    }
    return null;
  }

  private signAt(p: StationOffset): Target | null {
    const signs = this.phase.control.signs ?? [];
    for (let i = signs.length - 1; i >= 0; i--) {
      const g = signs[i];
      const tol = this.px(signRadius(this.host.cam.scale, g.kind));
      if (Math.abs(g.s - p.s) < Math.max(tol, 2) && Math.abs(p.d - signD(g)) < Math.max(tol, 1.5)) return { kind: 'sign', index: i };
    }
    return null;
  }

  private paveAt(p: StationOffset): Target | null {
    const tol = this.px(GRAB_PX);
    const ps = this.phase.control.paving;
    const bays = this.paveMode === 'bay';
    for (let i = ps.length - 1; i >= 0 && !bays; i--) {
      // Paving made for a lane has many corners close together: they are only grabbed once it is selected. Pull-offs too.
      if ((ps[i].lane || ps[i].bay) && this.selectedPave !== i) continue;
      let best = -1;
      let bestDist = tol;
      ps[i].points.forEach((c, k) => {
        const dist = Math.hypot(c.s - p.s, c.d - p.d);
        if (dist < bestDist) {
          bestDist = dist;
          best = k;
        }
      });
      if (best >= 0) return { kind: 'pave', index: i, corner: best };
    }
    for (let i = ps.length - 1; i >= 0; i--) {
      if (bays && !ps[i].bay) continue;
      const b = polygonBounds(ps[i].points);
      if (p.s >= b.sMin && p.s <= b.sMax && p.d >= b.dMin && p.d <= b.dMax && pointInPolygon(ps[i].points, p.s, p.d)) return { kind: 'pave', index: i, corner: null };
    }
    return null;
  }

  private targetAt(p: StationOffset): Target | null {
    switch (this.tool) {
      case 'look':
        return null;
      case 'split': {
        const hit = this.splitAt(p);
        if (hit) return hit;
        const { sMin, sMax } = this.level.projectLimits;
        const s = snapStation(p.s, 25);
        return Math.abs(p.d) <= ROAD_HALF && s > sMin && s < sMax ? { kind: 'newSplit', s } : null;
      }
      case 'work': {
        const z = this.zoneAt(p);
        return z ? { kind: 'zone', id: z.id } : null;
      }
      case 'lanes':
        return this.pinAt(p) ?? this.laneAt(p);
      case 'cones':
        return this.coneAt(p);
      case 'pave':
        return this.paveAt(p);
      case 'signs':
        return this.signAt(p);
    }
  }

  // ---------- snapping ----------

  /** Lateral positions a lane pin likes to sit at: lane centers, old and new. */
  private laneMagnets(): number[] {
    const out = this.level.lanes.map((l) => l.d);
    const half = (this.level.lanes[0]?.width ?? 3.6) / 2;
    // One lane width in from every edge of pavement, existing or to be built.
    const edges = new Set<number>();
    for (const st of this.level.strips) if (st.surface !== 'grass') edges.add(st.dMin).add(st.dMax);
    for (const item of this.level.workItems) for (const r of item.result) edges.add(r.dMin).add(r.dMax);
    for (const e of edges) out.push(e + half, e - half);
    out.push(this.level.median.dMin + half, this.level.median.dMax - half);
    return out;
  }

  /** Lateral positions cones like to sit at: lane edges, pavement edges, work zone edges. */
  private coneMagnets(): number[] {
    const out: number[] = [];
    for (const st of this.level.strips) out.push(st.dMin, st.dMax);
    for (const l of this.level.lanes) out.push(l.d - l.width / 2, l.d + l.width / 2);
    for (const z of this.host.net().input.activeZones) out.push(z.dMin, z.dMax);
    for (const item of this.level.workItems) for (const r of item.result) out.push(r.dMin, r.dMax);
    return out;
  }

  // ---------- control helpers ----------

  /** The lane's control in this phase, created (pinned at both road ends) if missing. */
  private laneControl(laneId: string): LaneControl {
    const ctrl = this.phase.control;
    let lc = ctrl.lanes.find((l) => l.laneId === laneId);
    if (!lc) {
      const def = this.level.lanes.find((l) => l.id === laneId);
      const d = def?.d ?? 0;
      lc = { laneId, handles: [{ s: 0, d }, { s: this.host.net().length, d }] };
      ctrl.lanes.push(lc);
    }
    return lc;
  }

  /**
   * Keep pins sorted, and drop a lane's control once only its two end anchors
   * are left, both on the lane's usual line. Pins the player placed stay even
   * if they do not move the lane yet: they are usually the start of a shift.
   */
  private tidyLane(laneId: string): void {
    const ctrl = this.phase.control;
    const def = this.level.lanes.find((l) => l.id === laneId);
    const lc = ctrl.lanes.find((l) => l.laneId === laneId);
    if (!lc || !def) return;
    lc.handles.sort((a, b) => a.s - b.s);
    if (lc.handles.length <= 2 && lc.handles.every((h) => Math.abs(h.d - def.d) < 1e-6)) ctrl.lanes = ctrl.lanes.filter((l) => l !== lc);
  }

  /** The shift on either side of this pin is steeper than the level allows. */
  private pinTooSharp(laneId: string, pin: StationOffset): boolean {
    const hs = this.phase.control.lanes.find((l) => l.laneId === laneId)?.handles ?? [];
    const i = hs.indexOf(pin);
    if (i < 0) return false;
    return [hs[i - 1], hs[i + 1]].some((o) => o && Math.abs(o.d - pin.d) > 0.15 && Math.abs(o.s - pin.s) < Math.abs(o.d - pin.d) / this.level.maxShiftSlope - 0.5);
  }

  private pinReadout(laneId: string, pin: StationOffset): Readout {
    const def = this.level.lanes.find((l) => l.id === laneId);
    const lc = this.phase.control.lanes.find((l) => l.laneId === laneId);
    const lines = [`${fmtStation(pin.s)}`];
    if (def) {
      const delta = pin.d - def.d;
      if (Math.abs(delta) < 0.05) lines.push('on its usual line');
      else lines.push(`${fmtFt(delta)} to the ${delta * def.dir < 0 ? 'left' : 'right'} of its usual line`);
    }
    if (lc) {
      const hs = lc.handles;
      const i = hs.indexOf(pin);
      for (const j of [i - 1, i + 1]) {
        const other = hs[j];
        if (!other) continue;
        const shift = Math.abs(other.d - pin.d);
        if (shift < 0.05) continue;
        const span = Math.abs(other.s - pin.s);
        // The same curvature limit the simulation uses for its speed caps.
        const v = span * Math.sqrt((2 * this.host.cfg.lateralAccel) / (Math.PI * Math.PI * shift));
        const where = j < i ? 'Shift before' : 'Shift after';
        const needed = shift / this.level.maxShiftSlope;
        if (span < needed - 0.5) lines.push(`${where}: ${fmtFt(shift)} over ${fmtFt(span)}. UNBUILDABLE: too sharp, needs at least ${fmtFt(needed)}`);
        else lines.push(`${where}: ${fmtFt(shift)} over ${fmtFt(span)}, comfortable at ${Math.min(99, Math.round(msToMph(v)))} mph`);
      }
    }
    return { at: pin, lines };
  }

  private coneReadout(c: ConeLine): Readout {
    const along = Math.abs(c.b.s - c.a.s);
    const across = Math.abs(c.b.d - c.a.d);
    const dev = deviceOf(c);
    const length = Math.hypot(along, across);
    const lines = [`${fmtFt(length)} of ${DEVICES[dev].label.toLowerCase()}`];
    const cost = mToFt(length) * this.level.costs.devicePerFt[dev];
    if (cost > 0) lines.push(`about $${(Math.round(cost / 100) * 100).toLocaleString()} to set up and remove`);
    if (across >= 0.3) {
      const mph = msToMph(this.level.speedLimit);
      // MUTCD merging taper: L = W x S (feet, mph) at 45 mph and above.
      const needed = ftToM(mToFt(across) * mph);
      lines.push(`Taper ${fmtFt(along)} for ${fmtFt(across)} across (1:${Math.round(along / across)})`);
      lines.push(`Merging taper at ${Math.round(mph)} mph is usually at least ${fmtFt(needed)}`);
    }
    return { at: c.b, lines };
  }

  /** Lateral positions paving corners like to sit at: pavement and shoulder edges, median edges, lane edges, other corners. */
  private paveMagnets(skip: PavePatch | null): number[] {
    const out = this.coneMagnets();
    out.push(this.level.median.dMin, this.level.median.dMax);
    for (const patch of this.phase.control.paving) if (patch !== skip) for (const c of patch.points) out.push(c.d);
    return out;
  }

  private snapPave(q: StationOffset, magnets: number[], free: boolean): StationOffset {
    const len = this.host.net().length;
    return {
      s: Math.min(len, Math.max(0, free ? snapTo(q.s, 0.5) : snapStation(q.s, 25))),
      d: Math.max(-MAX_ABS_D, Math.min(MAX_ABS_D, snapD(q.d, magnets, 0.45, free))),
    };
  }

  private paveReadout(patch: PavePatch, at: StationOffset): Readout {
    const sqm = patchArea(this.level, this.host.store.plan, this.host.store.active, patch);
    const sqft = mToFt(mToFt(sqm));
    const cost = sqm * this.level.costs.tempPavingPerSqm;
    const b = polygonBounds(patch.points);
    return {
      at,
      lines: [`${fmtFt(b.sMax - b.sMin)} x ${fmtFt(b.dMax - b.dMin)}`, `${Math.round(sqft).toLocaleString()} sq ft of new paving, about $${(Math.round(cost / 100) * 100).toLocaleString()}`],
    };
  }

  private signReadout(sign: Sign): Readout {
    const cost = this.level.costs.signEach[sign.kind];
    const lines = [`${SIGNS[sign.kind].label} at ${fmtStation(sign.s)}, facing ${this.level.directionNames[sign.dir > 0 ? 0 : 1].toLowerCase()} traffic`, `$${cost.toLocaleString()} to set up and take down`];
    if (sign.kind === 'speed' && this.phase.control.speedLimitMph === undefined) lines.push("Does nothing until you set a speed limit in the phase's details.");
    return { at: { s: sign.s, d: signD(sign) }, lines };
  }

  // ---------- emergency pull-offs ----------

  private baySpot(p: StationOffset): PullOffSpot | null {
    return pullOffAt(this.host.net(), { s: snapStation(p.s, 25), d: p.d });
  }

  /** Put down a new pull-off, or pick up the one under the pointer to move it. */
  private pressBay(p: StationOffset, target: Target | null): boolean {
    const store = this.host.store;
    const paving = this.phase.control.paving;
    let patch: PavePatch;
    let grab = 0;
    if (target?.kind === 'pave') {
      store.begin();
      patch = paving[target.index];
      const b = polygonBounds(patch.points);
      grab = (b.sMin + b.sMax) / 2 - p.s;
    } else {
      this.selectedPave = null;
      if (!this.onRoad(p)) return false;
      const spot = this.baySpot(p);
      const problem = pullOffProblem(spot);
      if (!spot || problem) {
        if (problem) this.host.message(problem);
        // Nowhere near a lane: let the press pan the view.
        return spot !== null;
      }
      store.begin();
      patch = spot.patch;
      paving.push(patch);
      store.live();
    }
    this.bayGhost = null;
    this.selectedPave = paving.indexOf(patch);
    this.readout = this.bayReadout(patch);
    return this.startDrag((q) => {
      const spot = this.baySpot({ s: q.s + grab, d: q.d });
      // Room there already may just be this pull-off's own paving.
      if (spot && (spot.problem === null || spot.problem === 'room')) patch.points = spot.patch.points;
      this.readout = this.bayReadout(patch);
      store.live();
    });
  }

  private bayReadout(patch: PavePatch): Readout {
    const paved = this.paveReadout(patch, patch.points[0]);
    return { at: paved.at, lines: [`Emergency pull-off, ${fmtFt(PULL_OFF.flat + 2 * PULL_OFF.taper)} long`, paved.lines[1]] };
  }

  // ---------- paving outline in progress ----------

  /** Corners placed so far while outlining a shape; null when not outlining. */
  draft: StationOffset[] | null = null;
  /** Where the pointer is, for the line from the last corner. */
  cursor: StationOffset | null = null;

  /** Close the outline being drawn (Enter, double-click, or the first corner). */
  finishDraft(): boolean {
    if (!this.draft) return false;
    const points = this.draft;
    if (points.length < 3) {
      this.host.message('Place at least 3 corners, or press Esc to cancel.');
      return true;
    }
    if (!isSimple(points)) {
      this.host.message('The outline crosses itself. Right-click to remove the last corner, then try again.');
      return true;
    }
    this.draft = null;
    this.host.store.edit(() => this.phase.control.paving.push({ points }));
    return true;
  }

  private addCorner(p: StationOffset, free: boolean): void {
    const draft = this.draft;
    if (!draft) return;
    const pt = this.snapPave(p, this.paveMagnets(null), free);
    const first = draft[0];
    const last = draft[draft.length - 1];
    if (draft.length >= 3 && Math.hypot(first.s - p.s, first.d - p.d) < this.px(GRAB_PX)) {
      this.finishDraft();
      return;
    }
    if (Math.hypot(last.s - pt.s, last.d - pt.d) < 0.3) {
      if (draft.length >= 3) this.finishDraft();
      return;
    }
    draft.push(pt);
  }

  // ---------- cone line being placed by clicks ----------

  /** Where the line started with a click begins; null when there is none. It joins the plan once finished. */
  lineStart: StationOffset | null = null;
  /** Where it would end if clicked now; null while the pointer is off the road view. */
  lineEnd: StationOffset | null = null;

  private newLine(a: StationOffset, b: StationOffset): ConeLine {
    return { a: { ...a }, b: { ...b }, ...(this.coneDevice !== 'cone' ? { device: this.coneDevice } : {}) };
  }

  /** Where an end of a cone line goes for the pointer at q. */
  private conePoint(q: StationOffset, magnets: number[], free: boolean): StationOffset {
    return { s: Math.min(this.host.net().length, Math.max(0, snapStation(q.s, 5))), d: snapD(q.d, magnets, 0.35, free) };
  }

  /** Too short to be a line: the press was a click. */
  private tooShort(a: StationOffset, b: StationOffset): boolean {
    return Math.hypot(b.s - a.s, b.d - a.d) < Math.max(2, this.px(4));
  }

  private aimLine(w: Vec2 | null, e: PointerEvent | null): void {
    const start = this.lineStart;
    if (!start) return;
    this.lineEnd = null;
    this.readout = null;
    if (!w || !e) return;
    const end = this.conePoint(this.sd(w), this.coneMagnets(), this.free(e));
    if (this.straight(e)) end.d = start.d;
    this.lineEnd = end;
    if (!this.tooShort(start, end)) this.readout = this.coneReadout(this.newLine(start, end));
  }

  private dropLine(): void {
    if (!this.lineStart) return;
    this.lineStart = null;
    this.lineEnd = null;
    this.readout = null;
  }

  /** The second click. */
  private finishLine(w: Vec2, e: PointerEvent): boolean {
    this.aimLine(w, e);
    const { lineStart: a, lineEnd: b } = this;
    if (!a || !b) return false;
    // Still at the start, as in a double-click: keep going.
    if (this.tooShort(a, b)) return true;
    this.dropLine();
    this.host.store.edit(() => this.phase.control.cones.push(this.newLine(a, b)));
    this.selectedCone = this.phase.control.cones.length - 1;
    return true;
  }

  // ---------- held keys ----------

  /** Shift: keep a line straight along the road, or a pin at its station. */
  private straight(e: PointerEvent): boolean {
    return e.shiftKey;
  }

  /** Alt: no snapping. */
  private free(e: PointerEvent): boolean {
    return e.altKey;
  }

  // ---------- pointer handling ----------

  readonly pointer: PointerTool = {
    hover: (w, e) => {
      this.cursor = w && this.draft ? this.sd(w) : null;
      if (this.drag) return;
      if (this.lineStart) {
        this.hover = null;
        this.aimLine(w, e);
        return;
      }
      this.hover = w ? this.targetAt(this.sd(w)) : null;
      if (this.tool === 'signs' && w && !this.hover) {
        const at = this.signSpot(this.sd(w));
        this.signGhost = { at, ok: this.signSpotOk(at) };
      } else this.signGhost = null;
      this.bayGhost = this.tool === 'pave' && this.paveMode === 'bay' && w && !this.hover && this.onRoad(this.sd(w)) ? this.baySpot(this.sd(w)) : null;
    },
    down: (w, e) => {
      const lock = this.host.locked?.(this.tool);
      if (lock) {
        this.host.message(lock);
        return false;
      }
      return this.press(this.sd(w), e);
    },
    drag: (w, e) => this.onMove?.(this.sd(w), e),
    up: () => {
      const done = this.drag;
      this.drag = null;
      this.onMove = null;
      this.readout = null;
      done?.();
    },
    click: (w, e) => this.finishLine(w, e),
    slide: (from, to) => {
      // With nothing held the pointer may be on its way to the small map or the tools: only slide sideways.
      if (!this.drag && !((this.lineStart || this.draft) && from.y === to.y)) return false;
      return this.pastRoad(to) <= this.pastRoad(from);
    },
  };

  /** How far a spot is past the ends of the road or the outer edge of the verge. */
  private pastRoad(w: Vec2): number {
    const { s, d } = this.sd(w);
    return Math.max(0, -s, s - this.host.net().length) + Math.max(0, Math.abs(d) - SIGN_MAX_D);
  }

  private startDrag(move: (p: StationOffset, e: PointerEvent) => void, done: () => void = () => {}): boolean {
    this.onMove = move;
    this.drag = () => {
      done();
      this.host.store.end();
    };
    return true;
  }

  private press(p: StationOffset, e: PointerEvent): boolean {
    const store = this.host.store;
    if (this.draft && this.tool === 'pave') {
      if (e.button === 2) {
        this.draft.pop();
        if (this.draft.length === 0) this.draft = null;
        return true;
      }
      if (e.button !== 0) return false;
      // The corner goes down on release, wherever the pointer has got to by then.
      let at = p;
      let free = this.free(e);
      this.onMove = (q, ev) => {
        at = q;
        free = this.free(ev);
        this.cursor = q;
      };
      this.drag = () => this.addCorner(at, free);
      return true;
    }
    if (this.lineStart) {
      if (e.button !== 2) return false;
      this.dropLine();
      return true;
    }
    const target = this.targetAt(p);
    this.hover = target;
    if (e.button === 2) {
      if (target) this.remove(target);
      return target !== null;
    }
    if (e.button !== 0) return false;

    switch (this.tool) {
      case 'look':
        return false;

      case 'split': {
        if (!target) return false;
        store.begin();
        let index: number;
        if (target.kind === 'split') index = target.index;
        else if (target.kind === 'newSplit') {
          const made = addSplit(this.level, store.plan, target.s);
          if (made === null) {
            store.cancel();
            this.host.message('Too close to the end of a segment to split here.');
            return true;
          }
          index = made;
          store.live();
        } else return false;
        this.hover = { kind: 'split', index };
        return this.startDrag((q) => {
          const s = moveSplit(this.level, store.plan, index, snapStation(q.s, 25));
          const segs = [index > 0 ? store.plan.splits[index - 1] : this.level.projectLimits.sMin, s, store.plan.splits[index + 1] ?? this.level.projectLimits.sMax];
          this.readout = { at: { s, d: -ROAD_HALF }, lines: [fmtStation(s), `${fmtFt(segs[1] - segs[0])} | ${fmtFt(segs[2] - segs[1])}`] };
          store.live();
        });
      }

      case 'work': {
        if (target?.kind !== 'zone') return false;
        store.begin();
        const add = phaseOfZone(store.plan, target.id) !== store.active;
        const paint = (id: string): void => {
          const inActive = phaseOfZone(store.plan, id) === store.active;
          if (add && !inActive) assignZone(store.plan, id, store.active);
          if (!add && inActive) assignZone(store.plan, id, null);
          store.live();
        };
        paint(target.id);
        return this.startDrag((q) => {
          const z = this.zoneAt(q);
          this.hover = z ? { kind: 'zone', id: z.id } : null;
          if (z) paint(z.id);
        });
      }

      case 'lanes': {
        if (!target || (target.kind !== 'pin' && target.kind !== 'lane')) return false;
        store.begin();
        let pin: StationOffset;
        const laneId = target.laneId;
        if (target.kind === 'pin') {
          pin = this.laneControl(laneId).handles[target.index];
        } else {
          const lc = this.laneControl(laneId);
          const s = Math.min(this.host.net().length, Math.max(0, snapStation(p.s, 10)));
          const near = lc.handles.find((h) => Math.abs(h.s - s) < 1);
          const lane = this.host.net().laneById(laneId);
          pin = near ?? { s, d: snapTo(lane ? lane.path.dAt(s) : p.d, 0.1) };
          if (!near) lc.handles.push(pin);
          lc.handles.sort((a, b) => a.s - b.s);
          store.live();
        }
        const startS = pin.s;
        const magnets = this.laneMagnets();
        this.readout = this.pinReadout(laneId, pin);
        return this.startDrag(
          (q, ev) => {
            pin.s = this.straight(ev) ? startS : Math.min(this.host.net().length, Math.max(0, snapStation(q.s, 10)));
            pin.d = snapD(q.d, magnets, 0.45, this.free(ev));
            const lc = this.laneControl(laneId);
            lc.handles.sort((a, b) => a.s - b.s);
            this.hover = { kind: 'pin', laneId, index: lc.handles.indexOf(pin) };
            this.readout = this.pinReadout(laneId, pin);
            store.live();
          },
          () => {
            if (this.pinTooSharp(laneId, pin)) {
              // Unbuildable: put the pin back where it was.
              store.cancel();
              this.readout = null;
              this.host.message(`Too sharp to build. A lane can move at most 1 ft sideways for every ${Math.round(1 / this.level.maxShiftSlope)} ft along the road. Drag the next pin farther away first.`);
            } else this.tidyLane(laneId);
          },
        );
      }

      case 'cones': {
        const cones = this.phase.control.cones;
        const magnets = this.coneMagnets();
        const place = (q: StationOffset, free: boolean): StationOffset => this.conePoint(q, magnets, free);
        if (target?.kind === 'cone') {
          this.selectedCone = target.index;
          store.begin();
          const line = cones[target.index];
          if (target.end) {
            const end = target.end;
            const other = end === 'a' ? line.b : line.a;
            return this.startDrag((q, ev) => {
              const pt = place(q, this.free(ev));
              if (this.straight(ev)) pt.d = other.d;
              line[end] = pt;
              this.readout = this.coneReadout(line);
              store.live();
            });
          }
          // Drag the whole line.
          const start = { ...p };
          const a0 = { ...line.a };
          const b0 = { ...line.b };
          return this.startDrag((q) => {
            const ds = snapStation(q.s - start.s, 5);
            const dd = snapTo(q.d - start.d, 0.1);
            line.a = { s: a0.s + ds, d: a0.d + dd };
            line.b = { s: b0.s + ds, d: b0.d + dd };
            this.readout = this.coneReadout(line);
            store.live();
          });
        }
        if (!this.onRoad(p)) return false;
        store.begin();
        const a = place(p, this.free(e));
        const line = this.newLine(a, a);
        cones.push(line);
        this.selectedCone = cones.length - 1;
        return this.startDrag(
          (q, ev) => {
            line.b = place(q, this.free(ev));
            if (this.straight(ev)) line.b.d = line.a.d;
            this.readout = this.coneReadout(line);
            store.live();
          },
          () => {
            if (this.tooShort(line.a, line.b)) {
              // A click: the line starts here, and the next click ends it.
              this.phase.control.cones = this.phase.control.cones.filter((c) => c !== line);
              this.selectedCone = null;
              this.lineStart = a;
            }
          },
        );
      }

      case 'signs': {
        store.begin();
        const signs = (this.phase.control.signs ??= []);
        let sign: Sign;
        if (target?.kind === 'sign') sign = signs[target.index];
        else {
          const at = this.signSpot(p);
          if (!this.signSpotOk(at)) {
            store.cancel();
            if (Math.abs(at.d) <= SIGN_MAX_D) this.host.message("A sign can't stand in a lane traffic is using. Put it on a shoulder, the median, a closed lane or beside the road.");
            return Math.abs(at.d) <= SIGN_MAX_D;
          }
          sign = { kind: this.signKind, s: at.s, dir: at.d >= 0 ? 1 : -1, d: at.d };
          signs.push(sign);
          store.live();
        }
        this.selectedSign = signs.indexOf(sign);
        this.signGhost = null;
        this.readout = this.signReadout(sign);
        return this.startDrag(
          (q) => {
            const at = this.signSpot(q);
            // Only moves to spots where a sign may stand.
            if (this.signSpotOk(at)) {
              sign.s = at.s;
              sign.d = at.d;
            }
            this.readout = this.signReadout(sign);
            store.live();
          },
          () => {
            if (this.phase.control.signs?.length === 0) delete this.phase.control.signs;
          },
        );
      }

      case 'pave': {
        if (this.paveMode === 'bay') return this.pressBay(p, target);
        const paving = this.phase.control.paving;
        if (target?.kind === 'pave') this.selectedPave = target.index;
        if (target?.kind === 'pave' && target.corner !== null) {
          store.begin();
          const patch = paving[target.index];
          const k = target.corner;
          const orig = { ...patch.points[k] };
          const magnets = this.paveMagnets(patch);
          return this.startDrag(
            (q, ev) => {
              patch.points[k] = this.snapPave(q, magnets, this.free(ev));
              this.readout = this.paveReadout(patch, patch.points[k]);
              store.live();
            },
            () => {
              if (!isSimple(patch.points)) {
                patch.points[k] = orig;
                this.host.message('That would make the outline cross itself.');
              }
            },
          );
        }
        // A click inside a patch selects it (see the bar above the road to delete it).
        if (target?.kind === 'pave') return true;
        this.selectedPave = null;
        if (!this.onRoad(p)) return false;
        // Press on bare ground: a drag makes a rectangle, a plain click starts an outline.
        store.begin();
        const magnets = this.paveMagnets(null);
        const anchor = this.snapPave(p, magnets, this.free(e));
        const patch: PavePatch = { points: rectPolygon(anchor.s, anchor.s, anchor.d, anchor.d) };
        paving.push(patch);
        return this.startDrag(
          (q, ev) => {
            const c = this.snapPave(q, magnets, this.free(ev));
            patch.points = rectPolygon(Math.min(anchor.s, c.s), Math.max(anchor.s, c.s), Math.min(anchor.d, c.d), Math.max(anchor.d, c.d));
            this.readout = this.paveReadout(patch, c);
            store.live();
          },
          () => {
            const b = polygonBounds(patch.points);
            if (b.sMax - b.sMin >= 4 && b.dMax - b.dMin >= 1) return;
            // Too small to be a rectangle: it was a click, so start outlining from here.
            this.phase.control.paving = this.phase.control.paving.filter((x) => x !== patch);
            this.draft = [anchor];
          },
        );
      }
    }
  }

  /** Delete key: remove the selected paving patch or sign, if the tool has one picked. */
  deleteSelected(): boolean {
    if (this.drag) return false;
    if (this.tool === 'pave' && this.selectedPave !== null && this.phase.control.paving[this.selectedPave]) {
      return this.remove({ kind: 'pave', index: this.selectedPave, corner: null });
    }
    if (this.tool === 'signs' && this.selectedSign !== null && this.phase.control.signs?.[this.selectedSign]) {
      return this.remove({ kind: 'sign', index: this.selectedSign });
    }
    return false;
  }

  /** Remove what a target points at. Returns false if there was nothing to remove. */
  remove(target: Target | null = this.hover): boolean {
    if (!target || this.drag) return false;
    const store = this.host.store;
    const ctrl = this.phase.control;
    switch (target.kind) {
      case 'split':
        store.edit((plan) => removeSplit(this.level, plan, target.index));
        break;
      case 'zone':
        if (phaseOfZone(store.plan, target.id) < 0) return false;
        store.edit((plan) => assignZone(plan, target.id, null));
        break;
      case 'pin':
        store.edit(() => {
          const lc = ctrl.lanes.find((l) => l.laneId === target.laneId);
          if (!lc) return;
          lc.handles.splice(target.index, 1);
          if (lc.handles.length === 0) ctrl.lanes = ctrl.lanes.filter((l) => l !== lc);
          else this.tidyLane(target.laneId);
        });
        break;
      case 'cone':
        this.selectedCone = null;
        store.edit(() => ctrl.cones.splice(target.index, 1));
        break;
      case 'sign':
        this.selectedSign = null;
        store.edit(() => {
          ctrl.signs?.splice(target.index, 1);
          if (ctrl.signs?.length === 0) delete ctrl.signs;
        });
        break;
      case 'pave':
        store.edit(() => {
          const patch = ctrl.paving[target.index];
          this.selectedPave = null;
          // Paving made for a lane goes as a whole: removing one of its many corners is never what is meant. So does a pull-off.
          if (patch && !patch.lane && !patch.bay && target.corner !== null && patch.points.length > 3) {
            const rest = patch.points.filter((_, i) => i !== target.corner);
            if (isSimple(rest)) patch.points = rest;
            else this.host.message('Removing that corner would make the outline cross itself.');
          } else ctrl.paving.splice(target.index, 1);
        });
        break;
      default:
        return false;
    }
    this.hover = null;
    return true;
  }

  /** Stop a drag without keeping it (Escape). Also drops an outline or line being drawn. */
  cancelDrag(): void {
    this.dropLine();
    this.draft = null;
    this.cursor = null;
    if (!this.drag) return;
    this.drag = null;
    this.onMove = null;
    this.readout = null;
    this.host.store.cancel();
  }

  get dragging(): boolean {
    return this.drag !== null;
  }
}
