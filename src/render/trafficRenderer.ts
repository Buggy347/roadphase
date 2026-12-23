import { dirIndex } from '../core/model/level';
import type { ParkedVehicle, Simulation, Vehicle } from '../core/sim/sim';
import { smoothstep } from '../core/units';
import type { Camera } from './camera';
import { TAG_HEIGHT, drawTag, roadFont, tagWidth } from './annotations';
import { COLORS, carColor } from './colors';
import type { RoadView } from './roadRenderer';

/**
 * Where a vehicle sits sideways on the road. The simulation only knows its
 * lane; lane changes are eased across over `lcDuration` seconds here.
 * `t` is the moment drawn (defaults to the simulation's clock).
 */
export function lateralOffset(sim: Simulation, veh: Vehicle, s: number, t = sim.t): number {
  const dNew = sim.net.lanes[veh.lane].path.dAt(s);
  if (veh.prevLane < 0) return dNew;
  const u = (t - veh.lcTime) / sim.cfg.lcDuration;
  if (u >= 1) return dNew;
  const dOld = sim.net.lanes[veh.prevLane].path.dAt(s);
  return dOld + (dNew - dOld) * smoothstep(u);
}

/**
 * Where to draw a vehicle between simulation steps. The simulation moves in
 * steps of `dt`; drawing only those would make cars hop at slow playback, so
 * `alpha` (0-1, how far the clock is toward the next step) slides each car
 * from where it was at the start of the last step to where it is now.
 */
function drawnX(veh: Vehicle, alpha: number): number {
  if (alpha >= 1 || veh.px > veh.x || veh.x - veh.px > 10) return veh.x;
  return veh.px + (veh.x - veh.px) * alpha;
}

const MAX_YAW = 0.25;

export interface VehiclePose {
  x: number;
  y: number;
  heading: number;
  s: number;
  d: number;
}

export function vehiclePose(sim: Simulation, veh: Vehicle, alpha = 1): VehiclePose {
  const net = sim.net;
  const now = sim.t - (1 - Math.min(1, Math.max(0, alpha))) * sim.cfg.dt;
  const s = net.sOf(veh.dir, drawnX(veh, alpha) - veh.length / 2);
  const d = lateralOffset(sim, veh, s, now);
  const p = net.centerline.toWorld(s, d);
  // Heading from the velocity: along the road, plus any sideways drift.
  const lane = net.lanes[veh.lane];
  const along = veh.dir * Math.max(veh.v, 2);
  let lateral = lane.path.slopeAt(s) * along;
  if (veh.prevLane >= 0) {
    const u = (now - veh.lcTime) / sim.cfg.lcDuration;
    if (u >= 0 && u < 1) {
      const dOld = net.lanes[veh.prevLane].path.dAt(s);
      lateral += ((lane.path.dAt(s) - dOld) * 6 * u * (1 - u)) / sim.cfg.lcDuration;
    }
  }
  const t = net.centerline.tangentAt(s);
  const n = net.centerline.normalAt(s);
  // Angle off the road's direction, capped so slow lane changes read as a nudge, not a turn.
  const base = Math.atan2(t.y * veh.dir, t.x * veh.dir);
  let rel = Math.atan2(t.y * along + n.y * lateral, t.x * along + n.x * lateral) - base;
  rel = Math.atan2(Math.sin(rel), Math.cos(rel));
  const heading = base + Math.max(-MAX_YAW, Math.min(MAX_YAW, rel));
  return { x: p.x, y: p.y, heading, s, d };
}

const HAZARD = '#ff9a1f';

/** Hazard lights: all four corners blinking together. */
function drawHazards(ctx: CanvasRenderingContext2D, t: number, L: number, W: number, scale: number): void {
  if (t % 1 > 0.55) return;
  const r = Math.max(0.45, 2.4 / scale);
  ctx.fillStyle = HAZARD;
  for (const x of [-L / 2, L / 2]) for (const y of [-W / 2, W / 2]) ctx.fillRect(x - r / 2, y - r / 2, r, r);
}

/** Where a car that pulled off is drawn: rolling to a stop while it moves over beside its lane. */
function parkedPose(sim: Simulation, p: ParkedVehicle, now: number): VehiclePose {
  const { net, cfg } = sim;
  const lane = net.lanes[p.lane];
  const age = Math.max(0, now - p.since);
  const stop = Math.max(0.5, p.v / cfg.stallDecel);
  const rolled = age >= stop ? (p.v * stop) / 2 : p.v * age - (cfg.stallDecel * age * age) / 2;
  const s = net.sOf(p.dir, p.x + Math.max(0, rolled) - p.length / 2);
  const over = smoothstep(Math.min(1, age / Math.max(1.5, stop * 0.8)));
  const d = lane.path.dAt(s) + p.side * over * (lane.width / 2 + cfg.pullOffWidth / 2 + 0.1);
  const w = net.centerline.toWorld(s, d);
  return { x: w.x, y: w.y, heading: net.centerline.headingAt(s) + (p.dir > 0 ? 0 : Math.PI), s, d };
}

/** Draw every vehicle on screen. `alpha` is how far the clock is toward the next step (see drawnX). */
export function drawTraffic(ctx: CanvasRenderingContext2D, sim: Simulation, view: RoadView, selectedId: number | null, alpha = 1): void {
  const detail = view.scale > 2.5;
  const now = sim.t - (1 - Math.min(1, Math.max(0, alpha))) * sim.cfg.dt;
  for (const p of sim.parked) {
    const pose = parkedPose(sim, p, now);
    if (pose.s < view.s0 - 20 || pose.s > view.s1 + 20) continue;
    ctx.save();
    ctx.translate(pose.x, pose.y);
    ctx.rotate(pose.heading);
    ctx.fillStyle = COLORS.parked;
    ctx.fillRect(-p.length / 2, -p.width / 2, p.length, p.width);
    drawHazards(ctx, now, p.length, p.width, view.scale);
    ctx.restore();
  }
  for (const veh of sim.vehicles) {
    const sMid = sim.net.sOf(veh.dir, veh.x - veh.length / 2);
    if (sMid < view.s0 - 20 || sMid > view.s1 + 20) continue;
    const pose = vehiclePose(sim, veh, alpha);
    const L = veh.length;
    const W = veh.width;
    ctx.save();
    ctx.translate(pose.x, pose.y);
    ctx.rotate(pose.heading);
    ctx.fillStyle = carColor(veh.id);
    ctx.fillRect(-L / 2, -W / 2, L, W);
    if (detail) {
      ctx.strokeStyle = COLORS.ink;
      ctx.lineWidth = 0.8 / view.scale;
      ctx.strokeRect(-L / 2, -W / 2, L, W);
      ctx.fillStyle = COLORS.window;
      if (veh.truck) ctx.fillRect(L / 2 - 3.2, -W / 2, 0.5, W);
      else ctx.fillRect(L / 2 - 1.9, -W / 2 + 0.2, 0.7, W - 0.4);
    }
    // Brake lights: slowing hard, or stopped in a queue.
    if (veh.acc < -1.5 || veh.v < 1) {
      ctx.fillStyle = COLORS.brake;
      ctx.fillRect(-L / 2 - 0.25, -W / 2, 0.6, 0.6);
      ctx.fillRect(-L / 2 - 0.25, W / 2 - 0.6, 0.6, 0.6);
    }
    if (veh.failing) drawHazards(ctx, now, L, W, view.scale);
    if (veh.stalled) {
      // Stuck in its lane: an orange outline too.
      ctx.strokeStyle = HAZARD;
      ctx.lineWidth = Math.max(0.3, 2.5 / view.scale);
      ctx.strokeRect(-L / 2 - 0.6, -W / 2 - 0.6, L + 1.2, W + 1.2);
    }
    if (veh.id === selectedId) {
      ctx.strokeStyle = COLORS.select;
      ctx.lineWidth = Math.max(0.3, 2 / view.scale);
      ctx.strokeRect(-L / 2 - 0.8, -W / 2 - 0.8, L + 1.6, W + 1.6);
    }
    ctx.restore();
  }
}

/** Red bars along the outside of the road wherever traffic is queued. */
export function drawQueues(ctx: CanvasRenderingContext2D, sim: Simulation, view: RoadView, edge: number): void {
  const net = sim.net;
  const cl = net.centerline;
  ctx.save();
  ctx.strokeStyle = COLORS.queue;
  ctx.lineWidth = Math.max(1.2, 6 / view.scale);
  for (const c of sim.metrics.clusters) {
    const d = c.dir * edge;
    ctx.beginPath();
    if (c.vehicles > 0) {
      const a = cl.toWorld(net.sOf(c.dir, c.xTail), d);
      const b = cl.toWorld(net.sOf(c.dir, c.xHead), d);
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
    }
    if (c.spill > 0) {
      // The queue continues off the map: extend the bar past the road's end.
      const a = cl.toWorld(net.sOf(c.dir, -c.spill), d);
      const b = cl.toWorld(net.sOf(c.dir, 0), d);
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
    }
    ctx.stroke();
  }
  ctx.restore();
}

/** Screen-space labels for queues that run off the map. */
export function drawSpillLabels(ctx: CanvasRenderingContext2D, sim: Simulation, cam: Camera, edge: number, fmtLength: (m: number) => string): void {
  const net = sim.net;
  ctx.save();
  cam.applyScreen(ctx);
  ctx.font = roadFont(15);
  for (const c of sim.metrics.clusters) {
    if (c.spill <= 0) continue;
    const waiting = sim.pending[dirIndex(c.dir)].length;
    const text = `${c.dir > 0 ? '◀ ' : ''}${waiting} Cars Still Waiting to Enter (≈${fmtLength(c.spill)})${c.dir < 0 ? ' ▶' : ''}`;
    const w = tagWidth(ctx, text);
    const p = cam.toScreen(net.centerline.toWorld(net.sOf(c.dir, 0), c.dir * (edge + 4)));
    const x = Math.min(cam.width - w - 10, Math.max(10, p.x - (c.dir > 0 ? 0 : w)));
    const y = Math.min(cam.height - TAG_HEIGHT - 10, Math.max(10, p.y - TAG_HEIGHT / 2));
    drawTag(ctx, text, x, y, QUEUE_TAG);
  }
  ctx.restore();
}

const QUEUE_TAG = { paper: COLORS.queue, ink: '#ffffff' };

/** How long each queue in view is, on a red tag beside its bar. Short ones are left out. */
export function drawQueueLengths(ctx: CanvasRenderingContext2D, sim: Simulation, view: RoadView, cam: Camera, edge: number, fmtLength: (m: number) => string): void {
  const net = sim.net;
  ctx.save();
  cam.applyScreen(ctx);
  ctx.font = roadFont(15);
  for (const c of sim.metrics.clusters) {
    // One that runs off the map has its own tag there.
    if (c.vehicles === 0 || c.spill > 0) continue;
    const text = `Queue: ${fmtLength(c.xHead - c.xTail)}`;
    const w = tagWidth(ctx, text);
    const ends = [net.sOf(c.dir, c.xTail), net.sOf(c.dir, c.xHead)];
    const a = Math.max(Math.min(...ends), view.s0 + 60);
    const b = Math.min(Math.max(...ends), view.s1 - 60);
    if ((b - a) * view.scale < w) continue;
    const at = cam.toScreen(net.centerline.toWorld((a + b) / 2, c.dir * edge));
    const mid = cam.toScreen(net.centerline.toWorld((a + b) / 2, 0));
    drawTag(ctx, text, at.x - w / 2, at.y > mid.y ? at.y + 5 : at.y - 5 - TAG_HEIGHT, QUEUE_TAG);
  }
  ctx.restore();
}
