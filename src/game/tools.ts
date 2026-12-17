import type { Vec2 } from '../core/geometry/centerline';
import type { StationOffset } from '../core/geometry/lanePath';
import type { Level } from '../core/model/level';
import { workZones, type ConeLine, type Crossover, type LaneControl, type Phase, type WorkZone } from '../core/model/plan';
import { addSplit, assignZone, moveSplit, phaseOfZone, removeSplit } from '../core/model/planEdit';
import type { SimConfig } from '../core/sim/config';
import type { LaneNetwork } from '../core/sim/laneNetwork';
import { ftToM, mToFt, msToMph } from '../core/units';
import type { Camera } from '../render/camera';
import type { PointerTool } from '../render/viewport';
import type { PlanStore } from './store';

export type ToolId = 'look' | 'split' | 'work' | 'lanes' | 'cones' | 'crossover';

/** What the pointer is over (or dragging), for highlighting and Delete. */
export type Target =
  | { kind: 'split'; index: number }
  | { kind: 'newSplit'; s: number }
  | { kind: 'zone'; id: string }
  | { kind: 'pin'; laneId: string; index: number }
  | { kind: 'lane'; laneId: string; s: number }
  | { kind: 'cone'; index: number; end: 'a' | 'b' | null }
  | { kind: 'crossover'; index: number; end: 'sMin' | 'sMax' | null };

/** Text shown next to the pointer while dragging. */
export interface Readout {
  at: StationOffset;
  lines: string[];
}

/** How far from the centerline the editable road extends (the verge beyond is ignored). */
const ROAD_HALF = 24;
const GRAB_PX = 9;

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

export const TOOL_INFO: Record<ToolId, { label: string; key: string; help: string }> = {
  look: { label: 'Look', key: 'V', help: 'Drag to pan and scroll to zoom. Nothing changes in this mode.' },
  split: {
    label: 'Split',
    key: 'S',
    help: 'Click the road inside the project to split it into segments. Drag a split to move it. Right-click or press Delete to remove one.',
  },
  work: {
    label: 'Work',
    key: 'W',
    help: 'Click a work zone to put it in the selected phase, or click again to take it out. Drag across several zones to paint them. Right-click removes.',
  },
  lanes: {
    label: 'Lanes',
    key: 'L',
    help:
      'Click a lane to pin it, then drag the pin sideways to shift the lane. The lane curves smoothly between pins, so add a pin where the shift starts and one where it is complete. ' +
      'Shift-drag keeps the station; Alt turns off snapping. Right-click a pin to remove it.',
  },
  cones: {
    label: 'Cones',
    key: 'C',
    help: 'Drag to place a line of cones; traffic cannot cross it. Hold Shift for a line along the road. Drag an end to adjust it; right-click a line to remove it.',
  },
  crossover: {
    label: 'Crossover',
    key: 'X',
    help: 'Drag along the road to pave a temporary crossover through the median, then shift lanes across it. Drag an end to resize; right-click to remove.',
  },
};

export interface EditorHost {
  level: Level;
  cfg: SimConfig;
  store: PlanStore;
  cam: Camera;
  net(): LaneNetwork;
  message(text: string): void;
}

export class Editor {
  tool: ToolId = 'work';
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

  private crossoverAt(p: StationOffset): Target | null {
    const { median } = this.level;
    if (p.d < median.dMin - 4 || p.d > median.dMax + 4) return null;
    const tol = this.px(GRAB_PX);
    const xs = this.phase.control.crossovers;
    for (let i = xs.length - 1; i >= 0; i--) {
      if (Math.abs(xs[i].sMin - p.s) < tol) return { kind: 'crossover', index: i, end: 'sMin' };
      if (Math.abs(xs[i].sMax - p.s) < tol) return { kind: 'crossover', index: i, end: 'sMax' };
    }
    for (let i = xs.length - 1; i >= 0; i--) {
      if (p.s > Math.min(xs[i].sMin, xs[i].sMax) && p.s < Math.max(xs[i].sMin, xs[i].sMax)) return { kind: 'crossover', index: i, end: null };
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
      case 'crossover':
        return this.crossoverAt(p);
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
        lines.push(`${where}: ${fmtFt(shift)} over ${fmtFt(span)}, comfortable at ${Math.min(99, Math.round(msToMph(v)))} mph`);
      }
    }
    return { at: pin, lines };
  }

  private coneReadout(c: ConeLine): Readout {
    const along = Math.abs(c.b.s - c.a.s);
    const across = Math.abs(c.b.d - c.a.d);
    const lines = [`${fmtFt(Math.hypot(along, across))} of cones`];
    if (across >= 0.3) {
      const mph = msToMph(this.level.speedLimit);
      // MUTCD merging taper: L = W x S (feet, mph) at 45 mph and above.
      const needed = ftToM(mToFt(across) * mph);
      lines.push(`Taper ${fmtFt(along)} for ${fmtFt(across)} across (1:${Math.round(along / across)})`);
      lines.push(`Merging taper at ${Math.round(mph)} mph is usually at least ${fmtFt(needed)}`);
    }
    return { at: c.b, lines };
  }

  private crossoverReadout(x: Crossover): Readout {
    return {
      at: { s: x.sMax, d: this.level.median.dMax },
      lines: [`Crossover ${fmtStation(Math.min(x.sMin, x.sMax))} to ${fmtStation(Math.max(x.sMin, x.sMax))}`, `${fmtFt(Math.abs(x.sMax - x.sMin))} · $${this.level.costs.crossoverEach.toLocaleString()} to build`],
    };
  }

  // ---------- pointer handling ----------

  readonly pointer: PointerTool = {
    hover: (w) => {
      if (this.drag) return;
      this.hover = w ? this.targetAt(this.sd(w)) : null;
    },
    down: (w, e) => this.press(this.sd(w), e),
    drag: (w, e) => this.onMove?.(this.sd(w), e),
    up: () => {
      const done = this.drag;
      this.drag = null;
      this.onMove = null;
      this.readout = null;
      done?.();
    },
  };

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
            pin.s = ev.shiftKey ? startS : Math.min(this.host.net().length, Math.max(0, snapStation(q.s, 10)));
            pin.d = snapD(q.d, magnets, 0.45, ev.altKey);
            const lc = this.laneControl(laneId);
            lc.handles.sort((a, b) => a.s - b.s);
            this.hover = { kind: 'pin', laneId, index: lc.handles.indexOf(pin) };
            this.readout = this.pinReadout(laneId, pin);
            store.live();
          },
          () => this.tidyLane(laneId),
        );
      }

      case 'cones': {
        const cones = this.phase.control.cones;
        const magnets = this.coneMagnets();
        const place = (q: StationOffset, free: boolean): StationOffset => ({ s: snapStation(q.s, 5), d: snapD(q.d, magnets, 0.35, free) });
        if (target?.kind === 'cone') {
          store.begin();
          const line = cones[target.index];
          if (target.end) {
            const end = target.end;
            const other = end === 'a' ? line.b : line.a;
            return this.startDrag((q, ev) => {
              const pt = place(q, ev.altKey);
              if (ev.shiftKey) pt.d = other.d;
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
        const a = place(p, e.altKey);
        const line: ConeLine = { a, b: { ...a } };
        cones.push(line);
        return this.startDrag(
          (q, ev) => {
            line.b = place(q, ev.altKey);
            if (ev.shiftKey) line.b.d = line.a.d;
            this.readout = this.coneReadout(line);
            store.live();
          },
          () => {
            if (Math.hypot(line.b.s - line.a.s, line.b.d - line.a.d) < 2) this.phase.control.cones = this.phase.control.cones.filter((c) => c !== line);
          },
        );
      }

      case 'crossover': {
        const xs = this.phase.control.crossovers;
        let x: Crossover;
        let end: 'sMin' | 'sMax';
        if (target?.kind === 'crossover' && target.end) {
          store.begin();
          x = xs[target.index];
          end = target.end;
        } else if (target?.kind === 'crossover') {
          return false;
        } else {
          if (!this.onRoad(p)) return false;
          store.begin();
          const s = snapStation(p.s, 25);
          x = { sMin: s, sMax: s };
          xs.push(x);
          end = 'sMax';
        }
        return this.startDrag(
          (q) => {
            x[end] = Math.min(this.host.net().length, Math.max(0, snapStation(q.s, 25)));
            this.readout = this.crossoverReadout(x);
            store.live();
          },
          () => {
            const a = Math.min(x.sMin, x.sMax);
            const b = Math.max(x.sMin, x.sMax);
            x.sMin = a;
            x.sMax = b;
            if (b - a < 20) this.phase.control.crossovers = this.phase.control.crossovers.filter((c) => c !== x);
          },
        );
      }
    }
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
        store.edit(() => ctrl.cones.splice(target.index, 1));
        break;
      case 'crossover':
        store.edit(() => ctrl.crossovers.splice(target.index, 1));
        break;
      default:
        return false;
    }
    this.hover = null;
    return true;
  }

  /** Stop a drag without keeping it (Escape). */
  cancelDrag(): void {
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
