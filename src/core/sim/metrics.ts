import { dirIndex, type Dir } from '../model/level';
import type { SimConfig } from './config';
import type { Simulation, Vehicle } from './sim';

/** A run of slow or stopped vehicles, in travel coordinates. */
export interface QueueCluster {
  dir: Dir;
  xHead: number;
  xTail: number;
  vehicles: number;
  /** Extra queue length waiting off the upstream edge of the map. */
  spill: number;
}

/** Near-miss style events, counted over the measured window. */
export interface SafetyEvents {
  hardBraking: number;
  closeFollowing: number;
  mergeConflicts: number;
}

export interface DirSummary {
  events: SafetyEvents;
  /** Vehicle-kilometers driven beside workers, weighted by shielding and by speed squared against the limit. */
  exposure: number;
  arrivals: number;
  exits: number;
  /** veh/h leaving the road */
  flowOut: number;
  /** seconds of delay per arriving vehicle */
  avgDelay: number;
  vehHoursDelay: number;
  /** meters */
  maxQueue: number;
  /** exits / arrivals */
  throughput: number;
  gridlock: boolean;
  /** m/s, averaged over vehicles on the road */
  meanSpeed: number;
}

export interface PhaseSummary {
  duration: number;
  dirs: [DirSummary, DirSummary];
}

/**
 * Measures a run: delay against each driver's own free-flow speed, queue
 * lengths (including traffic backed up off the map), throughput and gridlock.
 */
const noEvents = (): SafetyEvents => ({ hardBraking: 0, closeFollowing: 0, mergeConflicts: 0 });

export class Metrics {
  windowStart = 0;
  arrivals: [number, number] = [0, 0];
  exits: [number, number] = [0, 0];
  delay: [number, number] = [0, 0];
  maxQueue: [number, number] = [0, 0];
  gridlock: [boolean, boolean] = [false, false];
  lastExit: [number, number] = [0, 0];
  readonly recentExits: [number[], number[]] = [[], []];
  clusters: QueueCluster[] = [];
  currentQueue: [number, number] = [0, 0];
  currentSpeed: [number, number] = [NaN, NaN];
  onRoad: [number, number] = [0, 0];
  private speedSum: [number, number] = [0, 0];
  private speedSamples: [number, number] = [0, 0];
  private sinceSample = 0;
  events: [SafetyEvents, SafetyEvents] = [noEvents(), noEvents()];
  workerExposure: [number, number] = [0, 0];
  private readonly braking = new WeakSet<Vehicle>();
  private readonly tailgating = new WeakSet<Vehicle>();

  constructor(private readonly cfg: SimConfig) {}

  beginWindow(t: number): void {
    this.windowStart = t;
    this.arrivals = [0, 0];
    this.exits = [0, 0];
    this.delay = [0, 0];
    this.maxQueue = [0, 0];
    this.gridlock = [false, false];
    this.speedSum = [0, 0];
    this.speedSamples = [0, 0];
    this.events = [noEvents(), noEvents()];
    this.workerExposure = [0, 0];
  }

  /** A lane change that made the car behind brake hard. */
  onMergeConflict(dir: Dir): void {
    this.events[dirIndex(dir)].mergeConflicts++;
  }

  onArrival(dir: Dir): void {
    this.arrivals[dirIndex(dir)]++;
  }

  onExit(veh: Vehicle, t: number): void {
    const i = dirIndex(veh.dir);
    this.exits[i]++;
    this.lastExit[i] = t;
    const r = this.recentExits[i];
    r.push(t);
    while (r.length && r[0] < t - 600) r.shift();
  }

  afterStep(sim: Simulation, dt: number): void {
    const { cfg } = this;
    for (const veh of sim.vehicles) {
      if (veh.stalled) continue;
      const ev = this.events[dirIndex(veh.dir)];
      const near = sim.net.exposureAt(sim.net.lanes[veh.lane], veh.x);
      if (near > 0) this.workerExposure[dirIndex(veh.dir)] += (near * (veh.v / sim.net.speedLimit) ** 2 * veh.v * dt) / 1000;
      // Each event is counted once when it starts, and again only after it has ended.
      if (veh.acc < -cfg.hardBrakeDecel) {
        if (!this.braking.has(veh)) {
          this.braking.add(veh);
          ev.hardBraking++;
        }
      } else if (veh.acc > -cfg.hardBrakeDecel / 2) this.braking.delete(veh);
      const lead = sim.laneVeh[veh.lane][veh.li + 1];
      const close = lead !== undefined && veh.v >= cfg.closeFollowMinSpeed && (lead.x - lead.length - veh.x) / veh.v < cfg.closeFollowGap;
      if (close) {
        if (!this.tailgating.has(veh)) {
          this.tailgating.add(veh);
          ev.closeFollowing++;
        }
      } else if (!lead || veh.v < cfg.closeFollowMinSpeed || (lead.x - lead.length - veh.x) / Math.max(veh.v, 0.1) > cfg.closeFollowGap * 1.3) this.tailgating.delete(veh);

      const loss = dt * Math.max(0, 1 - veh.v / veh.v0);
      veh.delay += loss;
      this.delay[dirIndex(veh.dir)] += loss;
    }
    this.delay[0] += dt * sim.pending[0].length;
    this.delay[1] += dt * sim.pending[1].length;
    this.sinceSample += dt;
    if (this.sinceSample >= 1 - 1e-9) {
      this.sinceSample = 0;
      this.sample(sim);
    }
  }

  /** veh/h that left the road during the last `window` seconds. */
  recentFlow(dir: Dir, t: number, window = 300): number {
    const r = this.recentExits[dirIndex(dir)];
    let count = 0;
    for (let k = r.length - 1; k >= 0 && r[k] >= t - window; k--) count++;
    const span = Math.min(window, t);
    return span > 0 ? (count / span) * 3600 : 0;
  }

  /** No car has left the road for a while, and the first in line is not moving. On a quiet road at night, long gaps alone are normal. */
  isGridlocked(dir: Dir, sim: Simulation): boolean {
    const i = dirIndex(dir);
    if (sim.t - this.lastExit[i] <= this.cfg.gridlockTime) return false;
    let first: Vehicle | null = null;
    for (const v of sim.vehicles) if (v.dir === dir && !v.stalled && (!first || v.x > first.x)) first = v;
    return first ? first.v < this.cfg.queueSpeed : sim.pending[i].length > 0;
  }

  summary(t: number): PhaseSummary {
    const duration = Math.max(1e-9, t - this.windowStart);
    const dir = (i: 0 | 1): DirSummary => ({
      events: { ...this.events[i] },
      exposure: this.workerExposure[i],
      arrivals: this.arrivals[i],
      exits: this.exits[i],
      flowOut: (this.exits[i] / duration) * 3600,
      avgDelay: this.delay[i] / Math.max(1, this.arrivals[i]),
      vehHoursDelay: this.delay[i] / 3600,
      maxQueue: this.maxQueue[i],
      throughput: this.arrivals[i] > 0 ? Math.min(1, this.exits[i] / this.arrivals[i]) : 1,
      gridlock: this.gridlock[i],
      meanSpeed: this.speedSamples[i] ? this.speedSum[i] / this.speedSamples[i] : NaN,
    });
    return { duration, dirs: [dir(0), dir(1)] };
  }

  private sample(sim: Simulation): void {
    const { cfg } = this;
    const byDir: [Vehicle[], Vehicle[]] = [[], []];
    for (const v of sim.vehicles) byDir[dirIndex(v.dir)].push(v);
    this.clusters = [];
    for (const i of [0, 1] as const) {
      const dir: Dir = i === 0 ? 1 : -1;
      const list = byDir[i].sort((a, b) => b.x - a.x);
      this.onRoad[i] = list.length;
      let sum = 0;
      for (const v of list) sum += v.v;
      this.currentSpeed[i] = list.length ? sum / list.length : NaN;
      if (list.length) {
        this.speedSum[i] += this.currentSpeed[i];
        this.speedSamples[i]++;
      }

      // Slow vehicles close behind one another (in any lane) form one queue.
      const found: QueueCluster[] = [];
      let cur: QueueCluster | null = null;
      for (const v of list) {
        if (v.v >= cfg.queueSpeed) continue;
        if (cur && cur.xTail - v.x <= cfg.queueJoinGap) {
          cur.xTail = Math.min(cur.xTail, v.x - v.length);
          cur.vehicles++;
        } else {
          if (cur) found.push(cur);
          cur = { dir, xHead: v.x, xTail: v.x - v.length, vehicles: 1, spill: 0 };
        }
      }
      if (cur) found.push(cur);

      // A few cars arriving together and briefly waiting for a gap is not a queue;
      // a backlog that has persisted for several seconds is.
      const pend = sim.pending[i];
      const waiting = pend.length >= cfg.queueMinVehicles && sim.t - pend[0].time > 5 ? pend.length : 0;
      const entryLanes = Math.max(1, sim.net.lanesByDir[i].filter((l) => sim.net.isOpen(sim.net.lanes[l], 0)).length);
      const spill = (waiting * cfg.spillSpacing) / entryLanes;
      let longest = 0;
      let spillAttached = false;
      for (const c of found) {
        if (c.vehicles < cfg.queueMinVehicles) continue;
        if (c.xTail < 40 && waiting > 0) {
          c.spill = spill;
          spillAttached = true;
        }
        longest = Math.max(longest, c.xHead - c.xTail + c.spill);
        this.clusters.push(c);
      }
      if (!spillAttached && waiting > 0) {
        longest = Math.max(longest, spill);
        this.clusters.push({ dir, xHead: 0, xTail: 0, vehicles: 0, spill });
      }
      this.currentQueue[i] = longest;
      if (longest > this.maxQueue[i]) this.maxQueue[i] = longest;
      if (this.isGridlocked(dir, sim)) this.gridlock[i] = true;
    }
  }
}
