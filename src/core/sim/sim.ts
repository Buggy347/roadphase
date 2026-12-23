import { DIRS, dirIndex, type Dir } from '../model/level';
import { clamp, lerp } from '../units';
import type { SimConfig } from './config';
import { driverParams, rollDriver, type DriverParams, type DriverRolls } from './driver';
import { idmAccel } from './idm';
import { perceiveDistance, sightDistance, type BlockInterval, type LaneNetwork, type NetLane } from './laneNetwork';
import { Metrics } from './metrics';
import { Rng } from './rng';

/**
 * Traffic simulation. Everything is one-dimensional: a vehicle is a lane index
 * plus a distance x travelled along the road. Lateral positions, curves and
 * lane-change animation are drawing concerns only.
 *
 * Fixed time step, seeded random numbers: the same inputs always give the
 * same run.
 */

export interface Vehicle extends DriverParams {
  readonly id: number;
  readonly dir: Dir;
  readonly rolls: DriverRolls;
  readonly truck: boolean;
  lane: number;
  /** Index within its lane's sorted vehicle list. */
  li: number;
  /** Front bumper position in travel coordinates. */
  x: number;
  /** x at the start of the current step. */
  px: number;
  v: number;
  acc: number;
  /** When the vehicle arrived at the edge of the map (it may have waited to enter). */
  arrival: number;
  cooldown: number;
  /** Its last lane change, for drawing: the sim itself moves cars across at once. */
  laneSwitch: LaneSwitch | null;
  /** Knows its lane is closing ahead and is trying to merge out. */
  mandatory: boolean;
  mergeTarget: number;
  dEnd: number;
  /** A merging car this driver is easing off to let in. */
  yieldTo: Vehicle | null;
  /** The car in the open lane this merging driver is lining up behind. */
  lineUpWith: Vehicle | null;
  /** The closure where this driver has already let a car in: one each, then it is their turn. */
  gaveTurn: BlockInterval | null;
  /** When a merge last left this driver closer to the car ahead than they like. */
  squeezedAt: number;
  claims: number[];
  delay: number;
  removed: boolean;
  /** Set once it starts to break down: hazards on, limping along to find somewhere to pull off. */
  failing: Failure | null;
  /** Died in its lane: braking to a stop and staying there until it is towed. */
  stalled: boolean;
  stalledUntil: number;
}

/** The curved path a vehicle steers along from one lane to the next. It is a place on the road, so a stopped car stays put. */
export interface LaneSwitch {
  /** The lane it came from. */
  from: number;
  /** Where the path starts (travel coordinates) and how long it is (m). */
  x: number;
  length: number;
  /** The change before, if the vehicle was not done with it yet. */
  before: LaneSwitch | null;
}

/** Shortest path (m) into the next lane at a crawl, and where they have to turn in sharply. */
const SWITCH_MIN = { car: 15, truck: 28 };
const SWITCH_SHARP = 0.6;
/** Share of that path after which the part of the vehicle there is clear of the old lane. */
const SWITCH_CLEAR = 0.6;

export interface Failure {
  record: IncidentRecord;
  /** Meters it can still roll. */
  coastLeft: number;
  /** The most it can do now (m/s), easing down to limping speed. */
  cap: number;
  /** Seconds until it is towed, once it has stopped. */
  duration: number;
}

/** A vehicle that is due to break down. */
export interface IncidentSpec {
  dir: Dir;
  /** Seconds from the start. */
  time: number;
  /** Seconds from when it stops until it is towed. */
  duration: number;
  /** 0-1: how far along the project (by s) it happens; the nearest vehicle to that spot breaks down. */
  pick: number;
  /** 0-1 roll for how far it can still limp: 0 (or absent) is the least any car manages. */
  coast?: number;
  /** Stops dead in its lane, somewhere it might really not have reached a place to pull off. */
  stuck?: boolean;
}

/** What happened to an incident once it started. */
export interface IncidentRecord {
  dir: Dir;
  time: number;
  /** Where the vehicle is or stopped, in travel coordinates. */
  x: number;
  /** Still limping along, safely off the road, or stopped in a lane. */
  outcome: 'limping' | 'pulledOff' | 'blocking';
}

/** A broken-down vehicle that got off the road: out of the traffic stream, only drawn. */
export interface ParkedVehicle {
  readonly dir: Dir;
  readonly lane: number;
  /** Where and how fast it left its lane, and on which side (+1 or -1 in d). */
  readonly x: number;
  readonly v: number;
  readonly side: number;
  readonly since: number;
  readonly until: number;
  readonly length: number;
  readonly width: number;
  readonly truck: boolean;
}

export interface SimOptions {
  incidents?: IncidentSpec[];
  seed: number;
  /** veh/h by dirIndex */
  demand: [number, number];
  truckShare: number;
}

export interface SimStats {
  collisions: number;
  blockViolations: number;
  zoneViolations: number;
  laneChanges: number;
  forcedMerges: number;
}

interface Pending {
  time: number;
  rolls: DriverRolls;
}

const SIDES = [-1, 1] as const;

export class Simulation {
  t = 0;
  steps = 0;
  vehicles: Vehicle[] = [];
  readonly laneVeh: Vehicle[][];
  /** Vehicles that have arrived but cannot enter the road yet (the queue spilling off the map). */
  readonly pending: [Pending[], Pending[]] = [[], []];
  readonly demand: [number, number];
  truckShare: number;
  readonly metrics: Metrics;
  readonly stats: SimStats = { collisions: 0, blockViolations: 0, zoneViolations: 0, laneChanges: 0, forcedMerges: 0 };
  /** Per conflict zone: how many vehicles of each direction hold it. */
  readonly zoneHolders: [number, number][];
  readonly incidentLog: IncidentRecord[] = [];
  parked: ParkedVehicle[] = [];
  private incidentQueue: IncidentSpec[];
  private failing: Vehicle[] = [];

  private readonly nextArrival: [number, number] = [Infinity, Infinity];
  private readonly rng: Rng;
  private nextId = 1;
  private seenRevision: number;

  constructor(
    readonly net: LaneNetwork,
    readonly cfg: SimConfig,
    opts: SimOptions,
  ) {
    this.rng = new Rng(opts.seed);
    this.demand = [opts.demand[0], opts.demand[1]];
    this.truckShare = opts.truckShare;
    this.incidentQueue = [...(opts.incidents ?? [])];
    this.laneVeh = net.lanes.map(() => []);
    this.zoneHolders = net.zones.map(() => [0, 0]);
    this.metrics = new Metrics(cfg);
    this.seenRevision = cfg.revision;
  }

  step(): void {
    const dt = this.cfg.dt;
    if (this.cfg.revision !== this.seenRevision) {
      this.seenRevision = this.cfg.revision;
      for (const veh of this.vehicles) Object.assign(veh, driverParams(veh.rolls, this.cfg, this.net.speedLimit));
    }
    this.spawn();
    this.insert();
    this.runIncidents();
    this.changeLanes();
    this.accelerate();
    this.move(dt);
    this.steps++;
    this.t = this.steps * dt;
    this.metrics.afterStep(this, dt);
  }

  // ---------- incidents ----------

  /** Start due incidents, move the failing vehicles along, and tow the ones whose time is up. */
  private runIncidents(): void {
    for (const veh of this.failing) if (veh.stalled && this.t >= veh.stalledUntil) veh.x = this.net.length + 1;
    if (this.parked.length) this.parked = this.parked.filter((p) => this.t < p.until);
    // One that finds nobody to break down yet waits for traffic.
    if (this.incidentQueue.some((spec) => spec.time <= this.t)) this.incidentQueue = this.incidentQueue.filter((spec) => spec.time > this.t || !this.startIncident(spec));
    if (this.failing.length) {
      for (const veh of this.failing) if (!veh.stalled && !veh.removed) this.limp(veh);
      this.failing = this.failing.filter((v) => !v.removed);
    }
  }

  /** Break down the vehicle nearest the chosen spot in the project stretch. Returns false if there is none. */
  private startIncident(spec: IncidentSpec): boolean {
    const { net, cfg } = this;
    const { sMin, sMax } = net.level.projectLimits;
    const target = sMin + spec.pick * (sMax - sMin);
    let veh: Vehicle | null = null;
    let nearest = Infinity;
    for (const v of this.vehicles) {
      if (v.dir !== spec.dir || v.failing) continue;
      const s = net.sOf(v.dir, v.x);
      if (s < sMin || s > sMax || Math.abs(s - target) >= nearest) continue;
      // Where every car makes it off the road, none gets stuck.
      if (spec.stuck && net.refuges.distance(net.lanes[v.lane], v.x) <= cfg.coastMin) continue;
      nearest = Math.abs(s - target);
      veh = v;
    }
    if (!veh) return false;
    const record: IncidentRecord = { dir: spec.dir, time: this.t, x: veh.x, outcome: 'limping' };
    this.incidentLog.push(record);
    const coastLeft = spec.stuck ? 0 : cfg.coastMin - cfg.coastMean * Math.log(1 - Math.min(0.999, spec.coast ?? 0));
    veh.failing = { record, coastLeft, cap: Math.max(veh.v, cfg.limpSpeed), duration: spec.duration };
    this.failing.push(veh);
    return true;
  }

  /** A failing vehicle pulls off as soon as there is room to stop beside its lane, or dies in the lane when it can roll no farther. */
  private limp(veh: Vehicle): void {
    const { net, cfg } = this;
    const f = veh.failing as Failure;
    f.cap = Math.max(cfg.limpSpeed, f.cap - cfg.limpEase * cfg.dt);
    f.record.x = veh.x;
    const { side, room } = net.refuges.at(net.lanes[veh.lane], veh.x);
    if (room >= Math.max(cfg.pullOffLength / 2, (veh.v * veh.v) / (2 * cfg.stallDecel) + 2)) {
      f.record.outcome = 'pulledOff';
      this.parked.push({ dir: veh.dir, lane: veh.lane, x: veh.x, v: veh.v, side, since: this.t, until: this.t + f.duration, length: veh.length, width: veh.width, truck: veh.truck });
      // Out of the way: it leaves the traffic stream.
      veh.removed = true;
      for (const z of veh.claims) this.release(veh, z);
      veh.claims = [];
      this.metrics.onExit(veh, this.t);
      this.vehicles = this.vehicles.filter((v) => !v.removed);
      this.laneVeh[veh.lane] = this.laneVeh[veh.lane].filter((v) => !v.removed);
      this.reindex(veh.lane);
      return;
    }
    if (f.coastLeft <= 0) {
      f.record.outcome = 'blocking';
      veh.stalled = true;
      veh.stalledUntil = this.t + f.duration;
    }
    f.coastLeft -= veh.v * cfg.dt;
  }

  // ---------- demand ----------

  private spawn(): void {
    for (const dir of DIRS) {
      const i = dirIndex(dir);
      const rate = this.demand[i] / 3600;
      if (rate <= 0) {
        this.nextArrival[i] = Infinity;
        continue;
      }
      if (this.nextArrival[i] === Infinity) this.nextArrival[i] = this.t + this.rng.exponential(rate);
      while (this.nextArrival[i] <= this.t) {
        this.pending[i].push({ time: this.nextArrival[i], rolls: rollDriver(this.rng, this.truckShare) });
        this.metrics.onArrival(dir);
        this.nextArrival[i] += this.rng.exponential(rate);
      }
    }
  }

  /**
   * Put waiting vehicles on the road where the entry has room to join at the
   * speed of the traffic already there. Free-flowing traffic arriving from
   * upstream would not be crawling, so nobody is dropped in slow; when the
   * queue reaches the map edge, vehicles join it at its own crawl.
   */
  private insert(): void {
    const { net } = this;
    for (const dir of DIRS) {
      const i = dirIndex(dir);
      const queue = this.pending[i];
      let head = 0;
      while (head < queue.length) {
        const params = driverParams(queue[head].rolls, this.cfg, net.speedLimit);
        let best = -1;
        let bestV = -Infinity;
        let bestGap = -Infinity;
        for (const l of net.lanesByDir[i]) {
          const lane = net.lanes[l];
          if (!net.isOpen(lane, 0)) continue;
          const blk = net.nextBlock(lane, 0);
          if (blk && blk.x0 < 60) continue;
          const v0 = Math.min(params.v0, net.capAt(lane, 0));
          const lead = this.laneVeh[l][0];
          const gap = lead ? lead.x - lead.length : Infinity;
          let v = v0;
          if (lead) {
            if (gap < params.s0 + 1) continue;
            v = Math.min(v0, lead.v + 2, (gap - params.s0) / params.T);
            if (v < Math.min(v0, lead.v) - 1.5) continue;
          }
          if (v > bestV || (v === bestV && gap > bestGap)) {
            bestV = v;
            bestGap = gap;
            best = l;
          }
        }
        if (best < 0) break;
        this.addVehicle(dir, best, queue[head], params, Math.max(0, bestV));
        head++;
      }
      if (head > 0) queue.splice(0, head);
    }
  }

  private addVehicle(dir: Dir, lane: number, p: Pending, params: DriverParams, v: number): void {
    const veh: Vehicle = {
      ...params,
      id: this.nextId++,
      dir,
      rolls: p.rolls,
      truck: p.rolls.truck,
      lane,
      li: 0,
      x: 0,
      px: 0,
      v,
      acc: 0,
      arrival: p.time,
      cooldown: this.cfg.lcCooldown,
      laneSwitch: null,
      mandatory: false,
      mergeTarget: -1,
      dEnd: Infinity,
      yieldTo: null,
      lineUpWith: null,
      gaveTurn: null,
      squeezedAt: -Infinity,
      claims: [],
      delay: 0,
      removed: false,
      failing: null,
      stalled: false,
      stalledUntil: 0,
    };
    this.vehicles.push(veh);
    this.laneVeh[lane].unshift(veh);
    this.reindex(lane);
  }

  // ---------- lane changes ----------

  private changeLanes(): void {
    const { net, cfg } = this;
    for (const veh of this.vehicles) {
      veh.yieldTo = null;
      veh.lineUpWith = null;
    }
    for (const veh of this.vehicles) {
      if (veh.stalled) continue;
      const lane = net.lanes[veh.lane];
      const blk = net.nextBlock(lane, veh.x);
      veh.dEnd = blk ? blk.x0 - veh.x : Infinity;
      const boost = blk ? net.signBoost(lane, veh.x, blk) : 1;
      let perceive = blk ? Math.max(cfg.minPerceive, perceiveDistance(cfg, blk.kind) * veh.eagerness * boost) : 0;
      // Warned by cones or a sign, even a late merger looks for a gap before braking for the closure.
      if (blk && (blk.kind !== 'work' || boost > 1)) perceive = Math.max(perceive, Math.min(sightDistance(cfg, blk.kind), this.brakingRange(veh, veh.T) * 1.25));
      veh.mandatory = blk !== null && veh.dEnd < perceive;
      veh.mergeTarget = -1;
      if (veh.failing && this.seekRefuge(veh, lane)) continue;
      if (blk && veh.mandatory) this.tryMandatory(veh, lane, blk, perceive);
      else if (veh.cooldown <= 0 && !veh.failing) this.tryDiscretionary(veh, lane);
    }
  }

  /** A failing driver works across to the lane with the nearest place to pull off. Returns true if that settles its lane for now. */
  private seekRefuge(veh: Vehicle, lane: NetLane): boolean {
    const side = this.net.refuges.toward(lane, veh.x);
    if (side === null) return false;
    if (side === 0) {
      veh.mandatory = false;
      return true;
    }
    const t = side < 0 ? lane.left : lane.right;
    if (t < 0 || !this.canChangeHere(veh, lane, side)) return false;
    if (this.evaluate(veh, t, true, 0.5, false) !== null) {
      this.changeLane(veh, t);
      veh.mandatory = false;
      return true;
    }
    this.requestYield(veh, t);
    return false;
  }

  /** The lane ends ahead and the driver knows it: take any safe-enough gap. */
  private tryMandatory(veh: Vehicle, lane: NetLane, blk: BlockInterval, perceive: number): void {
    const urgency = clamp(1 - veh.dEnd / Math.max(perceive, 1), 0, 1);
    const stuck = veh.dEnd < 8 && veh.v < 2;
    let bestT = -1;
    let bestGain = -Infinity;
    for (const side of SIDES) {
      const t = side < 0 ? lane.left : lane.right;
      if (t < 0 || !this.canChangeHere(veh, lane, side)) continue;
      const tb = this.net.nextBlock(this.net.lanes[t], veh.x);
      if (tb && tb.x0 <= blk.x0 + 10) continue;
      if (veh.mergeTarget < 0) veh.mergeTarget = t;
      const gain = this.evaluate(veh, t, true, urgency, stuck, true);
      if (gain !== null && gain > bestGain) {
        bestGain = gain;
        bestT = t;
      }
    }
    if (bestT >= 0) {
      this.changeLane(veh, bestT, blk);
      this.stats.forcedMerges++;
      return;
    }
    const near = clamp(veh.v * 12, this.cfg.takeTurnsDistance, this.cfg.yieldRequestDistance);
    if (veh.mergeTarget >= 0 && veh.dEnd < near) this.lineUp(veh, veh.mergeTarget, blk);
  }

  /**
   * Pick a gap in the open lane to merge into: behind one car, and ahead of the
   * first one after it that will make room. A driver who has already let someone
   * in at this closure goes next, so the two lanes take turns.
   */
  private lineUp(veh: Vehicle, target: number, blk: BlockInterval): void {
    const { cfg } = this;
    const arr = this.laneVeh[target];
    const rear = veh.x - veh.length;
    let i = upperBound(arr, veh.x);
    veh.lineUpWith = arr[i] ?? null;
    for (i--; i >= 0; i--) {
      const cand = arr[i];
      const gap = rear - cand.x;
      if (gap > Math.max(cfg.yieldRange, cand.v * 2)) return;
      // Someone alongside only drops back for a car that is moving and mostly ahead of them.
      const canDropBack = gap >= 1 || (veh.v > 3 && gap > -veh.length * 0.6);
      const willing = cand.gaveTurn !== blk && (cand.cooperative || cand.v < cfg.takeTurnsSpeed);
      if (canDropBack && willing && !cand.yieldTo && !cand.stalled) {
        cand.yieldTo = veh;
        return;
      }
      // They go first: aim for the gap behind them.
      veh.lineUpWith = cand;
    }
  }

  /** MOBIL: change lanes when it helps the driver more than it costs the others. */
  private tryDiscretionary(veh: Vehicle, lane: NetLane): void {
    const { cfg, net } = this;
    // Finish one lane change before starting another.
    const sw = veh.laneSwitch;
    if (sw && veh.x - veh.length < sw.x + sw.length) return;
    let bestT = -1;
    let bestScore = 0;
    for (const side of SIDES) {
      const t = side < 0 ? lane.left : lane.right;
      if (t < 0 || !this.canChangeHere(veh, lane, side)) continue;
      const tb = net.nextBlock(net.lanes[t], veh.x);
      // Nobody moves into a lane they would soon have to leave again, truck drivers least of all.
      if (tb && tb.x0 - veh.x < Math.max(cfg.minPerceive, perceiveDistance(cfg, tb.kind) * (veh.truck ? 1 : veh.eagerness) * net.signBoost(net.lanes[t], veh.x, tb)) + cfg.takeTurnsDistance) continue;
      const gain = this.evaluate(veh, t, false, 0, false);
      if (gain === null) continue;
      const score = gain + (side > 0 ? cfg.keepRightBias : -cfg.keepRightBias) - cfg.lcThreshold;
      if (score > bestScore) {
        bestScore = score;
        bestT = t;
      }
    }
    if (bestT >= 0) {
      this.changeLane(veh, bestT);
      this.stats.laneChanges++;
    }
  }

  /** Returns the incentive for moving to lane `target`, or null if the move is unsafe. `closing`: their own lane ends ahead. */
  private evaluate(veh: Vehicle, target: number, mandatory: boolean, urgency: number, stuck: boolean, closing = false): number | null {
    const { cfg } = this;
    const arr = this.laneVeh[target];
    const ub = upperBound(arr, veh.x);
    const lead = ub < arr.length ? arr[ub] : undefined;
    const lag = ub > 0 ? arr[ub - 1] : undefined;
    const frontGap = lead ? lead.x - lead.length - veh.x : Infinity;
    const backGap = lag ? veh.x - veh.length - lag.x : Infinity;
    const minGap = stuck ? cfg.stuckMinGap : mandatory ? lerp(cfg.minLcGap, 1, urgency) : cfg.minLcGap;
    if (frontGap < minGap || backGap < minGap) return null;

    const bSafe = stuck ? cfg.maxDecel * 0.9 : mandatory ? lerp(cfg.safeDecel, cfg.mandatorySafeDecel, urgency) : cfg.safeDecel;
    // Merging drivers, and the ones they merge in front of, put up with a shorter gap for a while.
    const ease = closing ? lerp(1, cfg.mergeHeadway, urgency) : 1;
    const lagNew = lag ? this.accelWith(lag, target, backGap, veh.v, ease) : 0;
    if (lag && lagNew < -bSafe) return null;
    const selfNew = this.accelWith(veh, target, frontGap, lead ? lead.v : 0, ease);
    if (mandatory) return selfNew < -bSafe && !stuck ? null : selfNew;

    const own = this.laneVeh[veh.lane];
    const oldLead = own[veh.li + 1];
    const oldLag = veh.li > 0 ? own[veh.li - 1] : undefined;
    const selfOld = this.accelWith(veh, veh.lane, gapTo(oldLead, veh.x), oldLead ? oldLead.v : 0);
    const lagOld = lag ? this.accelWith(lag, target, gapTo(lead, lag.x), lead ? lead.v : 0) : 0;
    let oldLagDelta = 0;
    if (oldLag) {
      const before = this.accelWith(oldLag, veh.lane, veh.x - veh.length - oldLag.x, veh.v);
      const after = this.accelWith(oldLag, veh.lane, gapTo(oldLead, oldLag.x), oldLead ? oldLead.v : 0);
      oldLagDelta = after - before;
    }
    return selfNew - selfOld + veh.politeness * (lagNew - lagOld + oldLagDelta);
  }

  private canChangeHere(veh: Vehicle, lane: NetLane, side: -1 | 1): boolean {
    const { net } = this;
    if (!net.canChange(lane, side, veh.x) || !net.canChange(lane, side, Math.max(0, veh.x - veh.length))) return false;
    // Never pull into shared two-way pavement that oncoming traffic is using.
    const target = net.lanes[side < 0 ? lane.left : lane.right];
    const other = 1 - dirIndex(veh.dir);
    for (const ze of target.zones) {
      if (ze.x0 < veh.x + 5 && ze.x1 > veh.x - veh.length && this.zoneHolders[ze.zone][other] > 0) return false;
    }
    return true;
  }

  /**
   * Ask the first car fully behind us in the target lane to make room (if it is
   * the courteous type). Cars still alongside are skipped: braking would only
   * keep them alongside.
   */
  private requestYield(veh: Vehicle, target: number): void {
    const arr = this.laneVeh[target];
    const rear = veh.x - veh.length;
    for (let i = upperBound(arr, veh.x) - 1; i >= 0; i--) {
      const cand = arr[i];
      const gap = rear - cand.x;
      if (gap < 1) continue;
      if (gap <= this.cfg.yieldRange && cand.cooperative && !cand.yieldTo) cand.yieldTo = veh;
      return;
    }
  }

  /** `closure` is what the driver is merging away from, if that is why they change. */
  private changeLane(veh: Vehicle, target: number, closure: BlockInterval | null = null): void {
    const from = this.laneVeh[veh.lane];
    // Room to the end of the lane, or to the car ahead in it.
    const room = Math.min(veh.dEnd, gapTo(from[veh.li + 1], veh.x));
    from.splice(veh.li, 1);
    this.reindex(veh.lane);
    const to = this.laneVeh[target];
    const at = upperBound(to, veh.x);
    const lag = at > 0 ? to[at - 1] : undefined;
    if (closure) {
      veh.squeezedAt = this.t;
      if (lag) {
        lag.squeezedAt = this.t;
        if (veh.x - lag.x < this.cfg.yieldRange) lag.gaveTurn = closure;
      }
    }
    if (lag && this.accelWith(lag, target, veh.x - veh.length - lag.x, veh.v) < -this.cfg.mergeConflictDecel) this.metrics.onMergeConflict(veh.dir);
    to.splice(at, 0, veh);
    const shortest = veh.truck ? SWITCH_MIN.truck : SWITCH_MIN.car;
    const last = veh.laneSwitch;
    veh.laneSwitch = {
      from: veh.lane,
      x: veh.x,
      length: Math.max(shortest * SWITCH_SHARP, Math.min(Math.max(shortest, veh.v * this.cfg.lcDuration), room / SWITCH_CLEAR)),
      before: last && veh.x - veh.length < last.x + last.length ? last : null,
    };
    veh.lane = target;
    this.reindex(target);
    veh.cooldown = this.cfg.lcCooldown;
    if (veh.claims.length) {
      const zones = this.net.lanes[target].zones;
      veh.claims = veh.claims.filter((z) => {
        const keep = zones.some((e) => e.zone === z);
        if (!keep) this.release(veh, z);
        return keep;
      });
    }
  }

  // ---------- longitudinal ----------

  /** How far from the end of its lane a driver has to start braking to stop comfortably. */
  private brakingRange(veh: Vehicle, T: number): number {
    return (veh.v * veh.v) / (2 * veh.b) + veh.s0 + veh.v * T;
  }

  /** Share of their usual time gap a driver keeps now: less just after a merge, then back to normal. */
  private headwayShare(veh: Vehicle): number {
    const u = (this.t - veh.squeezedAt) / this.cfg.mergeRelaxTime;
    return u >= 1 ? 1 : lerp(this.cfg.mergeHeadway, 1, u);
  }

  /** IDM toward a leader at `gap`, also respecting the lane's next closure and speed caps. `ease` below 1 accepts a shorter time gap. */
  private accelWith(veh: Vehicle, laneIdx: number, gap: number, vLead: number, ease = 1): number {
    const lane = this.net.lanes[laneIdx];
    const v0 = Math.min(veh.v0, this.net.capAt(lane, veh.x), veh.failing ? veh.failing.cap : Infinity);
    const T = veh.T * this.net.headwayAt(lane, veh.x) * Math.min(ease, this.headwayShare(veh));
    let a = idmAccel(veh.v, v0, T, veh.s0, veh.a, veh.b, gap, veh.v - vLead);
    const blk = this.net.nextBlock(lane, veh.x);
    if (blk) {
      // Drivers hold their speed toward a lane end (hoping to merge) and only
      // brake for it once they would need to in order to stop comfortably.
      const dist = blk.x0 - veh.x;
      if (dist < Math.min(sightDistance(this.cfg, blk.kind), this.brakingRange(veh, T))) {
        a = Math.min(a, idmAccel(veh.v, v0, T, veh.s0, veh.a, veh.b, dist - this.cfg.stopBuffer, veh.v));
      }
    }
    return a;
  }

  private accelerate(): void {
    const { cfg } = this;
    for (let l = 0; l < this.laneVeh.length; l++) {
      const arr = this.laneVeh[l];
      for (let i = 0; i < arr.length; i++) {
        const veh = arr[i];
        if (veh.stalled) {
          veh.acc = veh.v > 0 ? -cfg.stallDecel : 0;
          continue;
        }
        const lead = arr[i + 1];
        let a = this.accelWith(veh, l, gapTo(lead, veh.x), lead ? lead.v : 0);
        a = Math.min(a, this.zoneAccel(veh));

        const m = veh.yieldTo;
        if (m && !m.removed && m.lane !== veh.lane) a = Math.min(a, this.dropBehind(veh, l, m, m.dEnd));
        if (veh.lineUpWith && !veh.lineUpWith.removed) a = Math.min(a, this.dropBehind(veh, l, veh.lineUpWith, veh.dEnd));
        veh.acc = clamp(a, -cfg.maxDecel, veh.a);
      }
    }
    this.waitForTails();
  }

  /** In slow traffic, nobody drives into the back end of a vehicle that is still leaving their lane. */
  private waitForTails(): void {
    const { cfg } = this;
    for (const veh of this.vehicles) {
      const sw = veh.laneSwitch;
      const rear = veh.x - veh.length;
      if (!sw || veh.v > cfg.takeTurnsSpeed || rear > sw.x + sw.length * SWITCH_CLEAR) continue;
      const arr = this.laneVeh[sw.from];
      const behind = arr[upperBound(arr, rear) - 1];
      if (!behind || behind.stalled) continue;
      const a = this.accelWith(behind, sw.from, rear - behind.x, veh.v, cfg.mergeHeadway);
      behind.acc = Math.min(behind.acc, Math.max(a, -cfg.yieldMaxDecel));
    }
  }

  /** Ease in behind a car in the lane beside: gently far from the closing lane's end (`dEnd`), harder close to it. */
  private dropBehind(veh: Vehicle, laneIdx: number, front: Vehicle, dEnd: number): number {
    const { cfg } = this;
    const hardest = lerp(cfg.yieldMaxDecel, cfg.lineUpDecel, clamp(dEnd / cfg.yieldRequestDistance, 0, 1));
    const gap = front.x - front.length - veh.x;
    // Still alongside: run a little slower than them until they are clear.
    if (gap <= 0) return veh.v > front.v - 2 ? -cfg.lineUpDecel : Infinity;
    return Math.max(this.accelWith(veh, laneIdx, gap, front.v, cfg.mergeHeadway), -hardest);
  }

  /**
   * Shared two-way pavement: a driver commits to it once close enough, unless
   * opposing traffic already holds it, in which case they wait short of it.
   */
  private zoneAccel(veh: Vehicle): number {
    const lane = this.net.lanes[veh.lane];
    if (lane.zones.length === 0) return Infinity;
    const other = 1 - dirIndex(veh.dir);
    for (const ze of lane.zones) {
      if (ze.x1 <= veh.x - veh.length) continue;
      if (veh.claims.includes(ze.zone)) continue;
      const dist = ze.x0 - veh.x;
      const holders = this.zoneHolders[ze.zone];
      if (dist < 0) {
        if (holders[other] > 0) this.stats.zoneViolations++;
        this.claim(veh, ze.zone);
        continue;
      }
      if (holders[other] === 0) {
        if (dist <= (veh.v * veh.v) / (2 * veh.b) + this.cfg.zoneClaimMargin) {
          this.claim(veh, ze.zone);
          continue;
        }
        return Infinity;
      }
      const v0 = Math.min(veh.v0, this.net.capAt(lane, veh.x));
      return idmAccel(veh.v, v0, veh.T, veh.s0, veh.a, veh.b, dist - 1, veh.v);
    }
    return Infinity;
  }

  private claim(veh: Vehicle, zone: number): void {
    this.zoneHolders[zone][dirIndex(veh.dir)]++;
    veh.claims.push(zone);
  }

  private release(veh: Vehicle, zone: number): void {
    const h = this.zoneHolders[zone];
    const i = dirIndex(veh.dir);
    h[i] = Math.max(0, h[i] - 1);
  }

  private move(dt: number): void {
    const { net } = this;
    for (const veh of this.vehicles) {
      veh.px = veh.x;
      const a = veh.acc;
      const v1 = veh.v + a * dt;
      if (v1 < 0) {
        if (a < 0) veh.x += (-0.5 * veh.v * veh.v) / a;
        veh.v = 0;
      } else {
        veh.x += veh.v * dt + 0.5 * a * dt * dt;
        veh.v = v1;
      }
      if (veh.cooldown > 0) veh.cooldown -= dt;
    }

    // Safety net: nobody drives into a closed stretch or through the car ahead.
    for (let l = 0; l < this.laneVeh.length; l++) {
      const arr = this.laneVeh[l];
      const lane = net.lanes[l];
      for (let i = arr.length - 1; i >= 0; i--) {
        const veh = arr[i];
        for (const b of lane.blocks) {
          if (veh.x > b.x0 && veh.px <= b.x0 + 0.01) {
            this.stats.blockViolations++;
            veh.x = b.x0 - 0.05;
            veh.v = 0;
            break;
          }
        }
        const lead = arr[i + 1];
        if (lead) {
          const limit = lead.x - lead.length - 0.05;
          if (veh.x > limit) {
            if (veh.x - limit > 0.3) this.stats.collisions++;
            veh.x = limit;
            veh.v = Math.min(veh.v, lead.v);
          }
        }
      }
    }

    // Exits and released shared zones.
    let anyRemoved = false;
    for (const veh of this.vehicles) {
      if (veh.x >= net.length) {
        veh.removed = true;
        anyRemoved = true;
        for (const z of veh.claims) this.release(veh, z);
        veh.claims = [];
        // Limped clear of the whole stretch.
        if (veh.failing?.record.outcome === 'limping') veh.failing.record.outcome = 'pulledOff';
        this.metrics.onExit(veh, this.t + dt);
        continue;
      }
      if (veh.claims.length) {
        const zones = net.lanes[veh.lane].zones;
        veh.claims = veh.claims.filter((z) => {
          const e = zones.find((q) => q.zone === z);
          if (!e || veh.x - veh.length > e.x1) {
            this.release(veh, z);
            return false;
          }
          return true;
        });
      }
    }
    if (anyRemoved) {
      this.vehicles = this.vehicles.filter((v) => !v.removed);
      for (let l = 0; l < this.laneVeh.length; l++) {
        this.laneVeh[l] = this.laneVeh[l].filter((v) => !v.removed);
        this.reindex(l);
      }
    }
  }

  private reindex(lane: number): void {
    const arr = this.laneVeh[lane];
    for (let i = 0; i < arr.length; i++) arr[i].li = i;
  }
}

/** Index of the first vehicle strictly ahead of x in a lane list sorted by x. */
export function upperBound(arr: Vehicle[], x: number): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid].x <= x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function gapTo(lead: Vehicle | undefined, x: number): number {
  return lead ? lead.x - lead.length - x : Infinity;
}
