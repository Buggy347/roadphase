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

export interface DirSummary {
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
    for (const veh of sim.vehicles) {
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

  isGridlocked(dir: Dir, sim: Simulation): boolean {
    const i = dirIndex(dir);
    return this.onRoad[i] + sim.pending[i].length > 0 && sim.t - this.lastExit[i] > this.cfg.gridlockTime;
  }

  summary(t: number): PhaseSummary {
    const duration = Math.max(1e-9, t - this.windowStart);
    const dir = (i: 0 | 1): DirSummary => ({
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
