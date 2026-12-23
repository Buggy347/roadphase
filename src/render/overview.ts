import type { Simulation } from '../core/sim/sim';
import type { Rect } from '../core/model/level';
import { roadFont } from './annotations';
import { COLORS, speedColor, stripColor, surfaceColor } from './colors';
import type { RoadView } from './roadRenderer';

/**
 * A strip map of the whole project: s runs left to right, d is stretched so
 * the lanes are readable. It is drawn in (s, d), so it stays a straight strip
 * even when the real road bends.
 */
export class Overview {
  readonly pad = 10;
  /** Where the road starts, right of the names of the two directions. */
  private left = 10;
  /** Half-width of the strip in meters of d. */
  readonly dMax = 23;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private width = 1,
    private height = 1,
    private dpr = 1,
  ) {}

  /** Click or drag in the strip to jump the main view there. */
  attach(length: () => number, onJump: (s: number) => void): void {
    let dragging = false;
    const jump = (e: PointerEvent): void => onJump(Math.max(0, Math.min(length(), this.sAt(e.offsetX, length()))));
    this.canvas.addEventListener('pointerdown', (e) => {
      dragging = true;
      this.canvas.setPointerCapture(e.pointerId);
      jump(e);
    });
    this.canvas.addEventListener('pointermove', (e) => dragging && jump(e));
    this.canvas.addEventListener('pointerup', () => (dragging = false));
  }

  resize(width: number, height: number, dpr: number): void {
    this.width = width;
    this.height = height;
    this.dpr = dpr;
    this.canvas.width = Math.round(width * dpr);
    this.canvas.height = Math.round(height * dpr);
  }

  /** Road station under a screen x. */
  sAt(px: number, length: number): number {
    return ((px - this.left) / (this.width - this.left - this.pad)) * length;
  }

  draw(
    sim: Simulation,
    view: RoadView,
    fmtLength: (m: number) => string,
    opts: { work?: { rect: Rect; color: string; solid: boolean }[]; splits?: number[] } = {},
  ): void {
    const ctx = this.canvas.getContext('2d');
    if (!ctx) return;
    const { width: w, height: h, pad, dMax } = this;
    const net = sim.net;
    const L = net.length;
    const names = [`${net.level.directionNames[0]} →`, `← ${net.level.directionNames[1]}`];
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.font = roadFont(14);
    const left = (this.left = Math.ceil(Math.max(...names.map((n) => ctx.measureText(n).width))) + 2 * pad);
    const sx = (w - left - pad) / L;
    // Leaves an edge for the lines that mark queues.
    const ky = (h / 2 - 11) / dMax;
    const X = (s: number): number => left + s * sx;
    const Y = (d: number): number => h / 2 + Math.max(-dMax, Math.min(dMax, d)) * ky;

    ctx.fillStyle = COLORS.paper;
    ctx.fillRect(0, 0, w, h);

    for (const st of net.level.strips) {
      if (st.dMax <= -dMax || st.dMin >= dMax) continue;
      ctx.fillStyle = stripColor(st.role, st.surface);
      ctx.fillRect(X(0), Y(st.dMin), L * sx, Y(st.dMax) - Y(st.dMin));
    }
    for (const p of net.surface.patches) {
      ctx.fillStyle = surfaceColor(p.surface);
      ctx.fillRect(X(p.sMin), Y(p.dMin), (p.sMax - p.sMin) * sx, Y(p.dMax) - Y(p.dMin));
    }
    ctx.fillStyle = surfaceColor('temp');
    for (const t of net.pavePatches) {
      ctx.beginPath();
      t.points.forEach((pt, i) => (i === 0 ? ctx.moveTo(X(pt.s), Y(pt.d)) : ctx.lineTo(X(pt.s), Y(pt.d))));
      ctx.closePath();
      ctx.fill();
    }
    for (const z of net.input.activeZones) {
      ctx.fillStyle = COLORS.workFill;
      ctx.fillRect(X(z.sMin), Y(z.dMin), (z.sMax - z.sMin) * sx, Y(z.dMax) - Y(z.dMin));
      ctx.strokeStyle = COLORS.workEdge;
      ctx.lineWidth = 1;
      ctx.strokeRect(X(z.sMin), Y(z.dMin), (z.sMax - z.sMin) * sx, Y(z.dMax) - Y(z.dMin));
    }

    if (opts.work) {
      for (const { rect: r, color, solid } of opts.work) {
        // Short work is widened, so it can still be found.
        const wide = Math.max(7, (r.sMax - r.sMin) * sx);
        const box = [X((r.sMin + r.sMax) / 2) - wide / 2, Y(r.dMin), wide, Y(r.dMax) - Y(r.dMin)] as const;
        ctx.fillStyle = color;
        ctx.strokeStyle = COLORS.ink;
        ctx.lineWidth = 1;
        ctx.globalAlpha = solid ? 1 : 0.5;
        ctx.fillRect(...box);
        ctx.globalAlpha = 1;
        if (solid) ctx.strokeRect(...box);
      }
      const { sMin, sMax } = net.level.projectLimits;
      ctx.strokeStyle = COLORS.ink;
      for (const s of [sMin, sMax]) {
        ctx.beginPath();
        ctx.moveTo(X(s), 4);
        ctx.lineTo(X(s), h - 4);
        ctx.stroke();
      }
    }
    if (opts.splits?.length) {
      ctx.strokeStyle = COLORS.ink;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      for (const s of opts.splits) {
        ctx.moveTo(X(s), 14);
        ctx.lineTo(X(s), h - 14);
      }
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Open stretches of each lane.
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
    ctx.lineWidth = 1;
    for (const lane of net.lanes) {
      ctx.beginPath();
      let on = false;
      for (let k = 0; k < net.n; k += 3) {
        if (!lane.open[k]) {
          on = false;
          continue;
        }
        const s = k * net.ds;
        const x = X(s);
        const y = Y(lane.path.dAt(s));
        if (on) ctx.lineTo(x, y);
        else ctx.moveTo(x, y);
        on = true;
      }
      ctx.stroke();
    }

    for (const veh of sim.vehicles) {
      const s = net.sOf(veh.dir, veh.x - veh.length / 2);
      const d = net.lanes[veh.lane].path.dAt(s);
      ctx.fillStyle = speedColor(veh.v / net.speedLimit);
      ctx.fillRect(X(s) - 2, Y(d) - 2, veh.truck ? 6 : 4, 4);
    }

    // Queues, including what is backed up off the map.
    ctx.fillStyle = COLORS.queue;
    for (const c of sim.metrics.clusters) {
      const y = c.dir > 0 ? h - 9 : 5;
      if (c.vehicles > 0) {
        const a = X(net.sOf(c.dir, c.xTail));
        const b = X(net.sOf(c.dir, c.xHead));
        ctx.fillRect(Math.min(a, b), y, Math.max(2, Math.abs(b - a)), 4);
      }
    }
    ctx.font = roadFont(14);
    for (const c of sim.metrics.clusters) {
      if (c.spill <= 0) continue;
      const waiting = sim.pending[c.dir > 0 ? 0 : 1].length;
      const text = c.dir > 0 ? `◀ +${waiting} Waiting off Map (≈${fmtLength(c.spill)})` : `+${waiting} Waiting off Map (≈${fmtLength(c.spill)}) ▶`;
      const tx = c.dir > 0 ? left + 4 : w - pad - ctx.measureText(text).width - 4;
      const ty = c.dir > 0 ? h - 13 : 22;
      ctx.fillStyle = COLORS.queue;
      ctx.fillRect(tx - 4, ty - 14, ctx.measureText(text).width + 8, 19);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(text, tx, ty);
    }

    // Each direction's name beside its lanes, and the main view's window.
    ctx.fillStyle = COLORS.ink;
    ctx.font = roadFont(14);
    ctx.fillText(names[0], pad, Y(10.8) + 5);
    ctx.fillText(names[1], pad, Y(-10.8) + 5);
    ctx.strokeStyle = COLORS.ink;
    ctx.lineWidth = 2.5;
    const vx0 = X(Math.max(0, view.s0 + 60));
    const vx1 = X(Math.min(L, view.s1 - 60));
    ctx.strokeRect(vx0, 2, Math.max(4, vx1 - vx0), h - 4);
  }
}
