import type { Centerline } from '../core/geometry/centerline';
import type { Level, WorkItem } from '../core/model/level';
import { workZones, type Plan, type WorkZone } from '../core/model/plan';
import { phaseDays } from '../core/model/planEdit';
import { SHIFTS, shiftOf } from '../core/model/shifts';
import { COLORS, surfaceColor } from './colors';
import { fillBand, type RoadView } from './roadRenderer';

/**
 * The work going on while a phase plays: each crew works along its stretch,
 * leaving finished road behind it, with its machine and a few workers at the
 * front. Only for show: the score does not depend on it.
 */

/** One crew's work in a phase: its zones in the order it does them, and how much of the phase it needs. */
interface CrewJob {
  item: WorkItem;
  zones: WorkZone[];
  length: number;
  /** Share of the phase's days this work takes (0-1). */
  share: number;
}

function crewJobs(level: Level, plan: Plan, phase: number): CrewJob[] {
  const ids = new Set(plan.phases[phase]?.workZoneIds ?? []);
  const days = phaseDays(level, plan, phase);
  if (!days) return [];
  const crew = SHIFTS[shiftOf(plan.phases[phase])].crew;
  const zones = workZones(level, plan).filter((z) => ids.has(z.id));
  return level.workItems.flatMap((item) => {
    const mine = zones.filter((z) => z.itemId === item.id).sort((a, b) => (a.rect.sMin - b.rect.sMin) * item.dir);
    if (!mine.length) return [];
    const length = mine.reduce((sum, z) => sum + z.length, 0);
    const itemDays = length / (item.ratePerDay * crew);
    return [{ item, zones: mine, length, share: Math.min(1, itemDays / days) }];
  });
}

/** Draw the crews of the phase being played. `progress` is how far through the phase's runs the play is (0-1); `time` drives the animation (s). */
export function drawConstruction(ctx: CanvasRenderingContext2D, cl: Centerline, level: Level, plan: Plan, phase: number, progress: number, time: number, view: RoadView): void {
  for (const job of crewJobs(level, plan, phase)) {
    const done = Math.min(1, progress / Math.max(1e-6, job.share));
    let left = done * job.length;
    let front: { s: number; zone: WorkZone } | null = null;
    for (const z of job.zones) {
      if (left <= 0) {
        front ??= { s: job.item.dir > 0 ? z.rect.sMin : z.rect.sMax, zone: z };
        break;
      }
      const len = Math.min(left, z.length);
      left -= len;
      const a = job.item.dir > 0 ? z.rect.sMin : z.rect.sMax - len;
      const b = job.item.dir > 0 ? z.rect.sMin + len : z.rect.sMax;
      drawFinished(ctx, cl, job.item, z, Math.max(a, view.s0), Math.min(b, view.s1), view);
      if (len < z.length) front = { s: job.item.dir > 0 ? b : a, zone: z };
    }
    if (!front || done >= 1) continue;
    if (front.s < view.s0 - 30 || front.s > view.s1 + 30) continue;
    drawCrew(ctx, cl, job.item, front.zone, front.s, time, view);
  }
}

/** The part of a zone the crew has finished. */
function drawFinished(ctx: CanvasRenderingContext2D, cl: Centerline, item: WorkItem, z: WorkZone, a: number, b: number, view: RoadView): void {
  if (b <= a) return;
  for (const r of item.result) {
    ctx.fillStyle = r.surface === 'pavement' ? COLORS.newPavement : surfaceColor(r.surface);
    fillBand(ctx, cl, a, b, r.dMin, r.dMax);
  }
  if (item.crew === 'stripe') {
    // Fresh lane lines down the middle of the closed lane's edges.
    ctx.save();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = Math.max(0.15, 1.6 / view.scale);
    for (const d of [z.rect.dMin + 0.3, z.rect.dMax - 0.3]) {
      const p = cl.toWorld(a, d);
      const q = cl.toWorld(b, d);
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(q.x, q.y);
      ctx.stroke();
    }
    ctx.restore();
  }
}

/** A machine at the front of the work with a few workers around it. */
function drawCrew(ctx: CanvasRenderingContext2D, cl: Centerline, item: WorkItem, z: WorkZone, s: number, time: number, view: RoadView): void {
  const d = (z.rect.dMin + z.rect.dMax) / 2;
  const width = z.rect.dMax - z.rect.dMin;
  const p = cl.toWorld(s, d);
  const heading = cl.headingAt(s) + (item.dir > 0 ? 0 : Math.PI);
  const bob = Math.sin(time * 7) * 0.12;
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.rotate(heading);
  const kind = item.crew ?? 'dig';
  if (kind === 'pave') {
    // A paver laying fresh asphalt behind it, and a roller following.
    ctx.fillStyle = '#2b2d31';
    ctx.fillRect(-4.5, -Math.min(1.8, width / 2 - 0.2), 2.2, Math.min(3.6, width - 0.4));
    ctx.fillStyle = COLORS.equipment;
    ctx.fillRect(-2.3 + bob, -1.4, 4, 2.8);
    ctx.fillStyle = COLORS.equipmentDark;
    ctx.fillRect(-0.6 + bob, -0.8, 1.2, 1.6);
    const roll = -9 + Math.sin(time * 1.3) * 1.5;
    ctx.fillStyle = COLORS.equipment;
    ctx.fillRect(roll, -1.1, 2.4, 2.2);
    ctx.fillStyle = '#9aa0a6';
    ctx.fillRect(roll + 2.4, -1.2, 0.7, 2.4);
  } else if (kind === 'stripe') {
    // A white line truck with an arrow board on the back.
    ctx.fillStyle = '#e9edf1';
    ctx.fillRect(-3 + bob, -1.1, 6, 2.2);
    ctx.fillStyle = '#15181c';
    ctx.fillRect(-3.6 + bob, -1.2, 0.6, 2.4);
    ctx.fillStyle = '#ffb400';
    for (let i = -1; i <= 1; i++) ctx.fillRect(-3.5 + bob, i * 0.7 - 0.15, 0.4, 0.3);
  } else {
    // An excavator: tracks, a turning cab and a digging arm.
    ctx.fillStyle = '#2b2d31';
    ctx.fillRect(-2.2, -1.5, 4.4, 0.7);
    ctx.fillRect(-2.2, 0.8, 4.4, 0.7);
    const swing = Math.sin(time * 1.6) * 0.6;
    ctx.save();
    ctx.rotate(swing);
    ctx.fillStyle = COLORS.equipment;
    ctx.fillRect(-1.6, -1.2, 3.2, 2.4);
    ctx.fillStyle = COLORS.equipmentDark;
    ctx.fillRect(0.6, -1.2, 1, 0.9);
    ctx.fillStyle = COLORS.equipment;
    const reach = 3.2 + Math.sin(time * 3.2) * 0.8;
    ctx.fillRect(1.4, -0.25, reach, 0.5);
    ctx.fillStyle = COLORS.equipmentDark;
    ctx.fillRect(1.4 + reach, -0.6, 0.8, 1.2);
    ctx.restore();
    // A pile of dirt beside the trench.
    ctx.fillStyle = '#6e4f2c';
    ctx.beginPath();
    ctx.arc(-4, Math.min(width / 2 - 1, 2.2), 1.1, 0, Math.PI * 2);
    ctx.fill();
  }
  // Workers in orange vests, shuffling about behind the machine.
  const r = Math.max(0.35, 2.2 / view.scale);
  ctx.fillStyle = COLORS.cone;
  for (let i = 0; i < 3; i++) {
    const wx = -4 - i * 2.2 + Math.sin(time * (0.9 + i * 0.37) + i * 2) * 0.9;
    const wy = (i - 1) * Math.min(1.1, width / 3) + Math.cos(time * (0.7 + i * 0.29) + i) * 0.4;
    ctx.beginPath();
    ctx.arc(wx, wy, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}
