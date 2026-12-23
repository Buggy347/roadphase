import { dirIndex, type Dir } from '../core/model/level';
import type { LaneSwitch, ParkedVehicle, Simulation, Vehicle } from '../core/sim/sim';
import { smoothstep } from '../core/units';
import type { Camera } from './camera';
import { TAG_HEIGHT, drawTag, roadFont, tagWidth } from './annotations';
import { COLORS, carColor } from './colors';
import type { RoadView } from './roadRenderer';

/**
 * Sideways position of the path a vehicle steers along, at travel distance x.
 * The simulation only knows which lane it is in; here a lane change is a curve
 * on the road that every part of the vehicle follows in turn.
 */
function pathD(sim: Simulation, dir: Dir, lane: number, change: LaneSwitch | null, x: number): number {
  const d = sim.net.lanes[lane].path.dAt(sim.net.sOf(dir, x));
  if (!change) return d;
  const u = (x - change.x) / change.length;
  if (u >= 1) return d;
  const from = pathD(sim, dir, change.from, change.before, x);
  return u <= 0 ? from : from + (d - from) * smoothstep(u);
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

export interface VehiclePose {
  x: number;
  y: number;
  heading: number;
  s: number;
  d: number;
}

/** The part of a vehicle from `front` to `back` (travel coordinates): both ends sit on the path it steers along. */
function partPose(sim: Simulation, veh: Vehicle, front: number, back: number): VehiclePose {
  const { net } = sim;
  const at = (x: number): { s: number; d: number } => ({ s: net.sOf(veh.dir, x), d: pathD(sim, veh.dir, veh.lane, veh.laneSwitch, x) });
  const [f, b] = [at(front), at(back)];
  const p = net.centerline.toWorld(f.s, f.d);
  const q = net.centerline.toWorld(b.s, b.d);
  return { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2, heading: Math.atan2(p.y - q.y, p.x - q.x), s: (f.s + b.s) / 2, d: (f.d + b.d) / 2 };
}

export function vehiclePose(sim: Simulation, veh: Vehicle, alpha = 1): VehiclePose {
  const x = drawnX(veh, alpha);
  return partPose(sim, veh, x, x - veh.length);
}

/** Length of a tractor trailer's cab, and the space between it and the trailer (m). */
const CAB = 4.6;
const HITCH = 0.6;

/** The boxes a vehicle is drawn as, front first: a car is one, a tractor trailer bends between cab and trailer. */
export function vehicleParts(sim: Simulation, veh: Vehicle, alpha = 1): { pose: VehiclePose; length: number }[] {
  const x = drawnX(veh, alpha);
  if (!veh.truck) return [{ pose: partPose(sim, veh, x, x - veh.length), length: veh.length }];
  const trailer = x - CAB - HITCH;
  return [
    { pose: partPose(sim, veh, x, x - CAB), length: CAB },
    { pose: partPose(sim, veh, trailer, x - veh.length), length: veh.length - CAB - HITCH },
  ];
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
    const parts = vehicleParts(sim, veh, alpha);
    const W = veh.width;
    /** Draw on one part, with its middle at 0, 0 and its front toward +x. */
    const on = (part: (typeof parts)[number], draw: (L: number) => void): void => {
      ctx.save();
      ctx.translate(part.pose.x, part.pose.y);
      ctx.rotate(part.pose.heading);
      draw(part.length);
      ctx.restore();
    };
    const [front] = parts;
    const rear = parts[parts.length - 1];
    if (veh.truck) {
      // The coupling, under the cab and the trailer.
      on(rear, (L) => {
        ctx.fillStyle = COLORS.ink;
        ctx.fillRect(L / 2 - 1, -0.5, HITCH + 2, 1);
      });
    }
    for (const part of parts) {
      on(part, (L) => {
        ctx.fillStyle = carColor(veh.id);
        ctx.fillRect(-L / 2, -W / 2, L, W);
        if (!detail) return;
        ctx.strokeStyle = COLORS.ink;
        ctx.lineWidth = 0.8 / view.scale;
        ctx.strokeRect(-L / 2, -W / 2, L, W);
      });
    }
    if (detail) {
      on(front, (L) => {
        ctx.fillStyle = COLORS.window;
        if (veh.truck) ctx.fillRect(L / 2 - 1.6, -W / 2 + 0.2, 0.7, W - 0.4);
        else ctx.fillRect(L / 2 - 1.9, -W / 2 + 0.2, 0.7, W - 0.4);
      });
    }
    // Brake lights: slowing hard, or stopped in a queue.
    if (veh.acc < -1.5 || veh.v < 1) {
      on(rear, (L) => {
        ctx.fillStyle = COLORS.brake;
        ctx.fillRect(-L / 2 - 0.25, -W / 2, 0.6, 0.6);
        ctx.fillRect(-L / 2 - 0.25, W / 2 - 0.6, 0.6, 0.6);
      });
    }
    const outline = (color: string, room: number, width: number): void => {
      for (const part of parts) {
        on(part, (L) => {
          ctx.strokeStyle = color;
          ctx.lineWidth = width;
          ctx.strokeRect(-L / 2 - room, -W / 2 - room, L + 2 * room, W + 2 * room);
        });
      }
    };
    if (veh.failing) for (const part of parts) on(part, (L) => drawHazards(ctx, now, L, W, view.scale));
    // Stuck in its lane: an orange outline too.
    if (veh.stalled) outline(HAZARD, 0.6, Math.max(0.3, 2.5 / view.scale));
    if (veh.id === selectedId) outline(COLORS.select, 0.8, Math.max(0.3, 2 / view.scale));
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
