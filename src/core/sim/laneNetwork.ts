import { DEVICES, EXPOSURE_REACH, SIGNS, SIGN_REACH, deviceOf } from '../model/devices';
import { mphToMs } from '../units';
import { Centerline } from '../geometry/centerline';
import { SurfaceMap, tempPatch, type TempPatch } from '../geometry/crossSection';
import { LanePath } from '../geometry/lanePath';
import { dirIndex, type Dir, type Level } from '../model/level';
import type { ConeLine, PhaseInput } from '../model/plan';
import { clamp, lerp } from '../units';
import type { SimConfig } from './config';
import { Refuges } from './refuge';

/**
 * Compiles one phase (road, work zones, cones, lane shifts, temporary paving) into
 * what the one-dimensional traffic simulation reads: for every lane, where it
 * is open, how fast it can be driven, where cars may change lanes, and where
 * opposing traffic has to share the pavement.
 *
 * Nothing here is a "rule": a closed lane is closed because something
 * physically blocks it, a slow stretch is slow because it is narrow, unpaved,
 * hugging a work zone, or bending hard.
 *
 * Two coordinates are used:
 *  - s: distance along the centerline; per-s arrays are indexed k = s / ds.
 *  - x: distance travelled by a lane's own traffic (x = s eastbound, L - s
 *    westbound); per-x arrays are indexed j = x / ds.
 */

export type BlockKind = 'cone' | 'work' | 'merge';

/** A stretch of a lane cars cannot drive, in travel coordinates. */
export interface BlockInterval {
  x0: number;
  x1: number;
  /** What closes it, which decides how early drivers notice (see perceiveDistance). */
  kind: BlockKind;
}

/** How far ahead drivers realise a closure of this kind means they must merge out. */
export function perceiveDistance(cfg: SimConfig, kind: BlockKind): number {
  return kind === 'cone' ? cfg.conePerceive : kind === 'merge' ? cfg.mergePerceive : cfg.workPerceive;
}

/** How far ahead drivers can see a closure of this kind at all. */
export function sightDistance(cfg: SimConfig, kind: BlockKind): number {
  return kind === 'cone' ? cfg.coneSight : kind === 'merge' ? cfg.mergeSight : cfg.workSight;
}

export interface ZoneEntry {
  zone: number;
  x0: number;
  x1: number;
}

/** Pavement that opposing lanes overlap: one direction at a time may use it. */
export interface ConflictZone {
  id: number;
  sMin: number;
  sMax: number;
  lanes: number[];
}

export interface NetLane {
  readonly idx: number;
  readonly id: string;
  readonly dir: Dir;
  /** 0 = innermost (nearest the median), counting outward. */
  order: number;
  readonly width: number;
  readonly path: LanePath;
  left: number;
  right: number;
  /** Per s-sample. */
  readonly open: Uint8Array;
  readonly lcLeft: Uint8Array;
  readonly lcRight: Uint8Array;
  /** 1 where work or cones are close enough that drivers leave longer gaps. */
  readonly workNear: Uint8Array;
  /** 1 where the lanes beside it are closed, so its traffic goes past single file. */
  readonly singleFile: Uint8Array;
  readonly cap: Float32Array;
  /** Per s-sample: how exposed workers beside the lane are to its traffic (0 none, 1 fully). */
  readonly exposure: Float32Array;
  /** Per travel sample: speed cap including braking ahead of slower stretches. */
  readonly capAhead: Float32Array;
  blocks: BlockInterval[];
  zones: ZoneEntry[];
}

interface Obstacle {
  dMin: number;
  dMax: number;
  kind: 'work' | 'cone';
  /** For lines of devices: how much of the danger to workers behind them still gets through. */
  shield?: number;
}

interface LaneScan {
  d: Float64Array;
  lo: Float64Array;
  hi: Float64Array;
  obstBlocked: Uint8Array;
  mergeBlocked: Uint8Array;
  clearance: Float64Array;
  /** 1 where cones alone leave too little of the lane to drive in: a taper closing it. */
  coneClosed: Uint8Array;
  workNear: Uint8Array;
  oppAdj: Uint8Array;
  /** 0 = no workers near this lane; otherwise the share of danger left after any devices in between. */
  exposure: Float32Array;
}

/** The reduced limit a phase posts over the stretch its work zones cover, or null if there is none. */
function workZoneLimit(level: Level, input: PhaseInput, cfg: SimConfig): ZoneLimit | null {
  const mph = input.control.speedLimitMph;
  if (mph === undefined || input.activeZones.length === 0) return null;
  const v = mphToMs(mph) * cfg.workZoneSpeedMargin;
  if (v >= level.speedLimit) return null;
  const sMin = Math.min(...input.activeZones.map((z) => z.sMin));
  const sMax = Math.max(...input.activeZones.map((z) => z.sMax));
  // A speed sign upstream moves where the limit starts for the traffic it faces.
  const signs = (input.control.signs ?? []).filter((s) => s.kind === 'speed');
  const eb = signs.filter((s) => s.dir > 0 && s.s < sMin).map((s) => s.s);
  const wb = signs.filter((s) => s.dir < 0 && s.s > sMax).map((s) => s.s);
  return { v, sMin, sMax, startEb: eb.length ? Math.min(...eb) : sMin, startWb: wb.length ? Math.max(...wb) : sMax };
}

interface ZoneLimit {
  v: number;
  sMin: number;
  sMax: number;
  /** Where the limit begins for eastbound traffic (s) and for westbound traffic. */
  startEb: number;
  startWb: number;
}

export class LaneNetwork {
  readonly length: number;
  readonly ds: number;
  readonly n: number;
  readonly speedLimit: number;
  /** Reduced posted limit (m/s) and the stretch of road it applies to, if any. */
  readonly zoneLimit: ZoneLimit | null;
  readonly centerline: Centerline;
  readonly surface: SurfaceMap;
  readonly pavePatches: TempPatch[];
  readonly lanes: NetLane[];
  readonly lanesByDir: [number[], number[]];
  readonly zones: ConflictZone[];

  constructor(
    readonly level: Level,
    readonly input: PhaseInput,
    /** Kept for the few settings read live (time gaps near work); geometry is baked in at build. */
    readonly cfg: SimConfig,
  ) {
    this.centerline = new Centerline(level.centerline);
    const L = this.centerline.length;
    const n = Math.max(2, Math.ceil(L / cfg.sampleSpacing) + 1);
    const ds = L / (n - 1);
    this.length = L;
    this.n = n;
    this.ds = ds;
    this.speedLimit = level.speedLimit;
    this.zoneLimit = workZoneLimit(level, input, cfg);

    this.pavePatches = input.control.paving.map((p) => tempPatch(p.points));
    this.surface = new SurfaceMap(level.strips, input.builtPatches, this.pavePatches);

    const obstacles = sampleObstacles(input, n, ds, cfg);
    this.lanes = level.lanes.map((def, idx) => {
      const ctrl = input.control.lanes.find((l) => l.laneId === def.id);
      return {
        idx,
        id: def.id,
        dir: def.dir,
        order: 0,
        width: def.width,
        path: new LanePath(def.d, ctrl?.handles ?? []),
        left: -1,
        right: -1,
        open: new Uint8Array(n),
        lcLeft: new Uint8Array(n),
        lcRight: new Uint8Array(n),
        workNear: new Uint8Array(n),
        singleFile: new Uint8Array(n),
        cap: new Float32Array(n).fill(Infinity),
        exposure: new Float32Array(n),
        capAhead: new Float32Array(n).fill(Infinity),
        blocks: [],
        zones: [],
      };
    });

    // Order lanes inside-out within each direction, by their striped position.
    this.lanesByDir = [[], []];
    for (const lane of this.lanes) this.lanesByDir[dirIndex(lane.dir)].push(lane.idx);
    for (const list of this.lanesByDir) {
      list.sort((a, b) => level.lanes[a].d * level.lanes[a].dir - level.lanes[b].d * level.lanes[b].dir);
      list.forEach((idx, order) => {
        const lane = this.lanes[idx];
        lane.order = order;
        lane.left = order > 0 ? list[order - 1] : -1;
        lane.right = order + 1 < list.length ? list[order + 1] : -1;
      });
    }

    const scans = this.lanes.map((lane) => this.scanLane(lane, obstacles, cfg));
    this.applyMerges(scans, cfg);
    for (const lane of this.lanes) {
      const sc = scans[lane.idx];
      for (let k = 0; k < n; k++) lane.open[k] = sc.obstBlocked[k] || sc.mergeBlocked[k] ? 0 : 1;
    }
    this.zones = this.findOpposing(scans, cfg);
    for (const lane of this.lanes) {
      this.computeCaps(lane, scans, cfg);
      this.computeBlocks(lane, scans[lane.idx]);
    }
    this.computeLaneChanges(scans, obstacles, cfg);
    for (const lane of this.lanes) this.closePockets(lane);
    for (const zone of this.zones) {
      for (const li of zone.lanes) {
        const lane = this.lanes[li];
        const x0 = lane.dir > 0 ? zone.sMin : L - zone.sMax;
        const x1 = lane.dir > 0 ? zone.sMax : L - zone.sMin;
        lane.zones.push({ zone: zone.id, x0, x1 });
      }
    }
    for (const lane of this.lanes) lane.zones.sort((a, b) => a.x0 - b.x0);
  }

  // ---------- lookups used every simulation step ----------

  sOf(dir: Dir, x: number): number {
    return dir > 0 ? x : this.length - x;
  }

  xOf(dir: Dir, s: number): number {
    return dir > 0 ? s : this.length - s;
  }

  /** Whether the phase's reduced speed limit applies to this direction's traffic at s. */
  inZoneLimit(dir: Dir, s: number): boolean {
    const zl = this.zoneLimit;
    return zl !== null && (dir > 0 ? s >= zl.startEb && s <= zl.sMax : s >= zl.sMin && s <= zl.startWb);
  }

  kOfS(s: number): number {
    const k = Math.round(s / this.ds);
    return k < 0 ? 0 : k >= this.n ? this.n - 1 : k;
  }

  kAt(lane: NetLane, x: number): number {
    return this.kOfS(this.sOf(lane.dir, x));
  }

  isOpen(lane: NetLane, x: number): boolean {
    return lane.open[this.kAt(lane, x)] === 1;
  }

  capAt(lane: NetLane, x: number): number {
    return lane.capAhead[this.kOfS(x)];
  }

  /**
   * How many times earlier than usual a driver at x notices a closure that starts at blockX0,
   * because of the warning signs and arrow boards they have passed. Only closures with no
   * cone taper in front (a bare work zone) are noticed earlier.
   */
  signBoost(lane: NetLane, x: number, blk: BlockInterval): number {
    // A cone taper already tells drivers what is coming; signs matter where the closure is abrupt.
    if (blk.kind !== 'work') return 1;
    const blockX0 = blk.x0;
    let boost = 1;
    for (const sg of this.input.control.signs ?? []) {
      if (sg.dir !== lane.dir || sg.kind === 'speed') continue;
      const sx = sg.dir > 0 ? sg.s : this.length - sg.s;
      if (x >= sx && blockX0 - sx >= 0 && blockX0 - sx <= SIGN_REACH) boost = Math.max(boost, SIGNS[sg.kind].perceive);
    }
    return boost;
  }

  private refugeCache: Refuges | null = null;

  /** Where broken-down cars can get off the road. Worked out the first time it is asked for. */
  get refuges(): Refuges {
    return (this.refugeCache ??= new Refuges(this));
  }

  /** Whether any line of cones, drums or barrier comes into the box s0..s1 x lo..hi. */
  conesWithin(s0: number, s1: number, lo: number, hi: number): boolean {
    return this.input.control.cones.some((c) => {
      const r = clipCone(c, s0, s1);
      return r !== null && r[1] + this.cfg.conePad > lo && r[0] - this.cfg.conePad < hi;
    });
  }

  /** How exposed workers beside the lane are to a vehicle at x (0 = none). */
  exposureAt(lane: NetLane, x: number): number {
    return lane.exposure[this.kAt(lane, x)];
  }

  /** Multiplier on drivers' time gap: they hang back more beside work and cones, and most of all single file past a closed lane. */
  headwayAt(lane: NetLane, x: number): number {
    const k = this.kAt(lane, x);
    if (lane.singleFile[k]) return this.cfg.singleFileHeadwayFactor;
    return lane.workNear[k] ? this.cfg.workZoneHeadwayFactor : 1;
  }

  canChange(lane: NetLane, side: -1 | 1, x: number): boolean {
    return (side < 0 ? lane.lcLeft : lane.lcRight)[this.kAt(lane, x)] === 1;
  }

  /** The first blocked stretch that ends ahead of x (it may already contain x). */
  nextBlock(lane: NetLane, x: number): BlockInterval | null {
    for (const b of lane.blocks) if (b.x1 > x) return b;
    return null;
  }

  laneById(id: string): NetLane | undefined {
    return this.lanes.find((l) => l.id === id);
  }

  // ---------- construction ----------

  /** Walk the lane in its direction of travel, tracking the part of it reachable from upstream. */
  private scanLane(lane: NetLane, obstacles: Obstacle[][], cfg: SimConfig): LaneScan {
    const { n, ds } = this;
    const sc: LaneScan = {
      d: new Float64Array(n),
      lo: new Float64Array(n),
      hi: new Float64Array(n),
      obstBlocked: new Uint8Array(n),
      mergeBlocked: new Uint8Array(n),
      clearance: new Float64Array(n),
      coneClosed: new Uint8Array(n),
      workNear: new Uint8Array(n),
      oppAdj: new Uint8Array(n),
      exposure: new Float32Array(n),
    };
    const half = lane.width / 2;
    let prev: [number, number] | null = null;
    for (let t = 0; t < n; t++) {
      const k = lane.dir > 0 ? t : n - 1 - t;
      const d = lane.path.dAt(k * ds);
      sc.d[k] = d;
      const bLo = d - half;
      const bHi = d + half;
      const obs = obstacles[k];
      const comps = freeComponents(bLo, bHi, obs);

      let pick: [number, number] | null = null;
      if (t === 0) {
        for (const c of comps) if (!pick || c[1] - c[0] > pick[1] - pick[0]) pick = c;
      } else if (prev === null) {
        // Reopening after a closed stretch: only once nothing obstructs the lane at all.
        // (The wedge behind a taper is free pavement, but no car can get into it.)
        if (comps.length === 1 && comps[0][0] <= bLo + 1e-6 && comps[0][1] >= bHi - 1e-6) pick = comps[0];
      } else {
        let best = cfg.minReachOverlap;
        for (const c of comps) {
          const ov = Math.min(c[1], prev[1]) - Math.max(c[0], prev[0]);
          if (ov >= best) {
            best = ov;
            pick = c;
          }
        }
      }
      if (!pick || pick[1] - pick[0] < cfg.minPassWidth) {
        sc.obstBlocked[k] = 1;
        sc.lo[k] = bLo;
        sc.hi[k] = bHi;
        prev = null;
        const work = obs.filter((o) => o.kind === 'work');
        if (freeComponents(bLo, bHi, work).some((c) => c[1] - c[0] >= cfg.minPassWidth)) sc.coneClosed[k] = 1;
      } else {
        sc.lo[k] = pick[0];
        sc.hi[k] = pick[1];
        prev = pick;
      }

      let clearance = Infinity;
      for (const o of obs) {
        const gap = Math.max(0, o.dMin - sc.hi[k], sc.lo[k] - o.dMax);
        if (gap < clearance) clearance = gap;
        if (gap <= cfg.workInfluence) sc.workNear[k] = 1;
      }
      sc.clearance[k] = clearance;

      // Workers within reach of this lane, less whatever devices stand between.
      for (const w of obs) {
        if (w.kind !== 'work') continue;
        const gap = Math.max(0, w.dMin - bHi, bLo - w.dMax);
        if (gap > EXPOSURE_REACH) continue;
        let shield = 1;
        for (const c of obs) {
          if (c.kind !== 'cone' || c.shield === undefined) continue;
          const between = w.dMin >= bHi ? c.dMin >= bHi - 0.5 && c.dMax <= w.dMin + 0.5 : w.dMax <= bLo ? c.dMax <= bLo + 0.5 && c.dMin >= w.dMax - 0.5 : false;
          if (between) shield = Math.min(shield, c.shield);
        }
        sc.exposure[k] = Math.max(sc.exposure[k], shield);
      }
    }
    return sc;
  }

  /** Two same-direction lanes squeezed on top of each other become one: the outer one ends. */
  private applyMerges(scans: LaneScan[], cfg: SimConfig): void {
    for (const list of this.lanesByDir) {
      for (let p = 0; p + 1 < list.length; p++) {
        const a = scans[list[p]];
        const b = scans[list[p + 1]];
        for (let k = 0; k < this.n; k++) {
          if (a.obstBlocked[k] || b.obstBlocked[k]) continue;
          if (Math.abs(a.d[k] - b.d[k]) < cfg.minPassWidth) b.mergeBlocked[k] = 1;
        }
      }
    }
  }

  /** Opposing lanes that touch slow each other down; lanes that overlap must take turns. */
  private findOpposing(scans: LaneScan[], cfg: SimConfig): ConflictZone[] {
    const raw: { sMin: number; sMax: number; lanes: Set<number> }[] = [];
    const [pos, neg] = this.lanesByDir;
    for (const a of pos) {
      for (const b of neg) {
        const A = this.lanes[a];
        const B = this.lanes[b];
        const sa = scans[a];
        const sb = scans[b];
        let runStart = -1;
        for (let k = 0; k <= this.n; k++) {
          let conflict = false;
          if (k < this.n && A.open[k] && B.open[k]) {
            const ov = Math.min(sa.hi[k], sb.hi[k]) - Math.max(sa.lo[k], sb.lo[k]);
            if (ov > -cfg.opposingShy) {
              sa.oppAdj[k] = 1;
              sb.oppAdj[k] = 1;
            }
            conflict = ov > cfg.conflictOverlap;
          }
          if (conflict && runStart < 0) runStart = k;
          if (!conflict && runStart >= 0) {
            raw.push({
              sMin: Math.max(0, (runStart - 0.5) * this.ds),
              sMax: Math.min(this.length, (k - 0.5) * this.ds),
              lanes: new Set([a, b]),
            });
            runStart = -1;
          }
        }
      }
    }
    // Merge zones that overlap along the road and share a lane.
    let merged = true;
    while (merged) {
      merged = false;
      outer: for (let i = 0; i < raw.length; i++) {
        for (let j = i + 1; j < raw.length; j++) {
          const zi = raw[i];
          const zj = raw[j];
          const touch = zi.sMin <= zj.sMax && zj.sMin <= zi.sMax;
          const share = [...zi.lanes].some((l) => zj.lanes.has(l));
          if (touch && share) {
            zi.sMin = Math.min(zi.sMin, zj.sMin);
            zi.sMax = Math.max(zi.sMax, zj.sMax);
            for (const l of zj.lanes) zi.lanes.add(l);
            raw.splice(j, 1);
            merged = true;
            break outer;
          }
        }
      }
    }
    return raw.map((z, id) => ({ id, sMin: z.sMin, sMax: z.sMax, lanes: [...z.lanes].sort((p, q) => p - q) }));
  }

  private computeCaps(lane: NetLane, scans: LaneScan[], cfg: SimConfig): void {
    const { n, ds } = this;
    const sc = scans[lane.idx];
    const limit = this.speedLimit;

    // Lateral acceleration through each lane shift (a cosine S-curve).
    const shiftCap = new Float64Array(n).fill(Infinity);
    for (const tr of lane.path.transitions()) {
      const delta = Math.abs(tr.d1 - tr.d0);
      const span = Math.max(1, tr.s1 - tr.s0);
      const v = span * Math.sqrt((2 * cfg.lateralAccel) / (Math.PI * Math.PI * delta));
      const k0 = Math.max(0, Math.ceil(tr.s0 / ds));
      const k1 = Math.min(n - 1, Math.floor(tr.s1 / ds));
      for (let k = k0; k <= k1; k++) shiftCap[k] = Math.min(shiftCap[k], v);
    }

    const left = lane.left >= 0 ? this.lanes[lane.left] : null;
    const right = lane.right >= 0 ? this.lanes[lane.right] : null;
    for (let k = 0; k < n; k++) {
      if (!lane.open[k]) continue;
      let f = 1;
      let abs = shiftCap[k];

      let width = sc.hi[k] - sc.lo[k];
      if (left && left.open[k]) width = Math.min(width, Math.abs(sc.d[k] - scans[left.idx].d[k]));
      if (right && right.open[k]) width = Math.min(width, Math.abs(sc.d[k] - scans[right.idx].d[k]));
      if (width < cfg.fullLaneWidth) {
        const t = clamp((width - cfg.minPassWidth) / (cfg.fullLaneWidth - cfg.minPassWidth), 0, 1);
        f *= lerp(cfg.narrowestFactor, 1, t);
      }
      const c = sc.clearance[k];
      if (c < cfg.shyDistance) f *= lerp(cfg.zeroClearanceFactor, 1, c / cfg.shyDistance);
      if (sc.oppAdj[k]) f *= cfg.opposingFactor;

      const s = k * ds;
      const center = this.surface.surfaceAt(s, sc.d[k]);
      const wheelL = this.surface.surfaceAt(s, sc.d[k] - 0.8);
      const wheelR = this.surface.surfaceAt(s, sc.d[k] + 0.8);
      if (center === 'grass') abs = Math.min(abs, cfg.grassSpeed);
      else if (wheelL === 'grass' || wheelR === 'grass') abs = Math.min(abs, cfg.edgeDropSpeed);
      if (center === 'temp') abs = Math.min(abs, cfg.tempSurfaceSpeed);
      if (center === 'shoulder') f *= cfg.shoulderFactor;
      const zl = this.zoneLimit;
      if (zl && this.inZoneLimit(lane.dir, s)) abs = Math.min(abs, zl.v);

      lane.cap[k] = f < 0.999 ? Math.min(abs, limit * cfg.capReference * f) : abs;
      lane.workNear[k] = sc.workNear[k];
      lane.singleFile[k] = (left || right) && !left?.open[k] && !right?.open[k] ? 1 : 0;
      lane.exposure[k] = sc.exposure[k];
    }

    // Drivers ease off ahead of a slower stretch instead of braking at its edge.
    let next = Infinity;
    for (let j = n - 1; j >= 0; j--) {
      const k = lane.dir > 0 ? j : n - 1 - j;
      const c = lane.open[k] ? lane.cap[k] : Infinity;
      next = Math.min(c, Math.sqrt(next * next + 2 * cfg.anticipationDecel * ds));
      lane.capAhead[j] = next;
    }
  }

  private computeBlocks(lane: NetLane, sc: LaneScan): void {
    const { n, ds } = this;
    const kOf = (j: number): number => (lane.dir > 0 ? j : n - 1 - j);
    const lookBack = Math.round(300 / ds);
    let j = 0;
    while (j < n) {
      if (lane.open[kOf(j)]) {
        j++;
        continue;
      }
      const j0 = j;
      while (j < n && !lane.open[kOf(j)]) j++;
      const j1 = j - 1;
      const k0 = kOf(j0);
      let kind: BlockKind;
      if (sc.mergeBlocked[k0] && !sc.obstBlocked[k0]) {
        kind = 'merge';
      } else {
        // Cones warn drivers where they close the lane ahead of the work. A line that only runs
        // along the work does not: drivers find out when they see the work itself.
        kind = 'work';
        for (let jj = Math.max(0, j0 - lookBack); jj <= j0; jj++) {
          if (sc.coneClosed[kOf(jj)]) {
            kind = 'cone';
            break;
          }
        }
      }
      lane.blocks.push({
        x0: Math.max(0, (j0 - 0.5) * ds),
        x1: j1 === n - 1 ? this.length + 1e6 : (j1 + 0.5) * ds,
        kind,
      });
    }
  }

  /**
   * A line of cones beside a lane that work closes farther on makes a pocket with no way out.
   * Drivers move over before the line starts instead of driving in, so the closure starts there.
   */
  private closePockets(lane: NetLane): void {
    let from = 0;
    for (const b of lane.blocks) {
      if (b.kind === 'work') {
        let j = Math.ceil(b.x0 / this.ds) - 1;
        const walled = (): boolean => {
          const k = lane.dir > 0 ? j : this.n - 1 - j;
          return lane.open[k] === 1 && !lane.lcLeft[k] && !lane.lcRight[k];
        };
        while (j > 0 && walled()) j--;
        // With no way out all the way back to the last closure (or the start of the road), it is no pocket.
        if (j * this.ds > from) b.x0 = Math.min(b.x0, (j + 0.5) * this.ds);
      }
      from = b.x1;
    }
  }

  /** Cars may change between neighbouring lanes that are close together with nothing in between. */
  private computeLaneChanges(scans: LaneScan[], obstacles: Obstacle[][], cfg: SimConfig): void {
    for (const list of this.lanesByDir) {
      for (let p = 0; p + 1 < list.length; p++) {
        const a = this.lanes[list[p]];
        const b = this.lanes[list[p + 1]];
        const da = scans[a.idx].d;
        const db = scans[b.idx].d;
        for (let k = 0; k < this.n; k++) {
          if (!a.open[k] || !b.open[k]) continue;
          if (Math.abs(da[k] - db[k]) > cfg.maxLcSeparation) continue;
          const lo = Math.min(da[k], db[k]) + 0.2;
          const hi = Math.max(da[k], db[k]) - 0.2;
          let clear = true;
          for (const o of obstacles[k]) {
            if (o.dMax > lo && o.dMin < hi) {
              clear = false;
              break;
            }
          }
          if (clear) {
            a.lcRight[k] = 1;
            b.lcLeft[k] = 1;
          }
        }
      }
    }
  }
}

function sampleObstacles(input: PhaseInput, n: number, ds: number, cfg: SimConfig): Obstacle[][] {
  const out: Obstacle[][] = [];
  for (let k = 0; k < n; k++) {
    const lo = (k - 0.5) * ds;
    const hi = (k + 0.5) * ds;
    const list: Obstacle[] = [];
    for (const z of input.activeZones) {
      if (z.sMax > lo && z.sMin < hi) list.push({ dMin: z.dMin, dMax: z.dMax, kind: 'work' });
    }
    for (const c of input.control.cones) {
      const r = clipCone(c, lo, hi);
      if (!r) continue;
      const dev = DEVICES[deviceOf(c)];
      const pad = dev.pad ?? cfg.conePad;
      list.push({ dMin: r[0] - pad, dMax: r[1] + pad, kind: 'cone', shield: dev.shield });
    }
    out.push(list);
  }
  return out;
}

/** Lateral extent of a cone line within the slab lo <= s <= hi. */
function clipCone(c: ConeLine, lo: number, hi: number): [number, number] | null {
  const a = c.a.s <= c.b.s ? c.a : c.b;
  const b = a === c.a ? c.b : c.a;
  if (b.s < lo || a.s > hi) return null;
  const span = b.s - a.s;
  if (span < 1e-6) return [Math.min(a.d, b.d), Math.max(a.d, b.d)];
  const t0 = clamp((lo - a.s) / span, 0, 1);
  const t1 = clamp((hi - a.s) / span, 0, 1);
  const d0 = a.d + (b.d - a.d) * t0;
  const d1 = a.d + (b.d - a.d) * t1;
  return [Math.min(d0, d1), Math.max(d0, d1)];
}

/** The interval [lo, hi] with every obstacle cut out of it. */
function freeComponents(lo: number, hi: number, obs: Obstacle[]): [number, number][] {
  let comps: [number, number][] = [[lo, hi]];
  for (const o of obs) {
    if (o.dMax <= lo || o.dMin >= hi) continue;
    const next: [number, number][] = [];
    for (const [a, b] of comps) {
      if (o.dMax <= a || o.dMin >= b) {
        next.push([a, b]);
        continue;
      }
      if (o.dMin > a) next.push([a, o.dMin]);
      if (o.dMax < b) next.push([o.dMax, b]);
    }
    comps = next;
  }
  return comps;
}
