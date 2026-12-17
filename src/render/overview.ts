import type { Simulation } from '../core/sim/sim';
import { COLORS, stripColor, surfaceColor, speedColor, workItemColor } from './colors';
import type { RoadView } from './roadRenderer';

/**
 * A strip map of the whole project: s runs left to right, d is stretched so
 * the lanes are readable. It is drawn in (s, d), so it stays a straight strip
 * even when the real road bends.
 */
export class Overview {
  readonly pad = 10;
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
    return ((px - this.pad) / (this.width - 2 * this.pad)) * length;
  }

  draw(
    sim: Simulation,
    view: RoadView,
    fmtLength: (m: number) => string,
    opts: { plannedWork?: boolean; highlight?: string | null; splits?: number[] } = {},
  ): void {
    const ctx = this.canvas.getContext('2d');
    if (!ctx) return;
    const { width: w, height: h, pad, dMax } = this;
    const net = sim.net;
    const L = net.length;
    const sx = (w - 2 * pad) / L;
    const ky = (h / 2 - 14) / dMax;
    const X = (s: number): number => pad + s * sx;
    const Y = (d: number): number => h / 2 + Math.max(-dMax, Math.min(dMax, d)) * ky;

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = '#1b1f24';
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

    if (opts.plannedWork) {
      net.level.workItems.forEach((item, i) => {
        const r = item.footprint;
        const on = opts.highlight === item.id;
        if (opts.highlight && !on) return;
        const box = [X(r.sMin), Y(r.dMin), (r.sMax - r.sMin) * sx, Y(r.dMax) - Y(r.dMin)] as const;
        if (on) {
          ctx.fillStyle = workItemColor(i);
          ctx.globalAlpha = 0.35;
          ctx.fillRect(...box);
          ctx.globalAlpha = 1;
        }
        ctx.strokeStyle = workItemColor(i);
        ctx.lineWidth = on ? 1.5 : 1;
        ctx.setLineDash(on ? [] : [3, 2]);
        ctx.strokeRect(...box);
        ctx.setLineDash([]);
      });
      const { sMin, sMax } = net.level.projectLimits;
      ctx.strokeStyle = 'rgba(255,255,255,0.55)';
      for (const s of [sMin, sMax]) {
        ctx.beginPath();
        ctx.moveTo(X(s), 4);
        ctx.lineTo(X(s), h - 4);
        ctx.stroke();
      }
    }
    if (opts.splits?.length) {
      ctx.strokeStyle = 'rgba(255,255,255,0.8)';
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
    ctx.strokeStyle = 'rgba(255,255,255,0.18)';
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
      ctx.fillRect(X(s) - 1.5, Y(d) - 1.5, veh.truck ? 4 : 3, 3);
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
    ctx.font = '600 11px system-ui, sans-serif';
    for (const c of sim.metrics.clusters) {
      if (c.spill <= 0) continue;
      const waiting = sim.pending[c.dir > 0 ? 0 : 1].length;
      const text = c.dir > 0 ? `◀ +${waiting} waiting off map (≈${fmtLength(c.spill)})` : `+${waiting} waiting off map (≈${fmtLength(c.spill)}) ▶`;
      ctx.fillStyle = '#ff9d9d';
      const tw = ctx.measureText(text).width;
      if (c.dir > 0) ctx.fillText(text, pad + 2, h - 12);
      else ctx.fillText(text, w - pad - tw - 2, 18);
    }

    // Direction labels and the main view's window.
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.font = '11px system-ui, sans-serif';
    const ebText = `${net.level.directionNames[0]} →`;
    const wbText = `← ${net.level.directionNames[1]}`;
    ctx.fillText(ebText, (w - ctx.measureText(ebText).width) / 2, h - 3);
    ctx.fillText(wbText, (w - ctx.measureText(wbText).width) / 2, 11);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.5;
    const vx0 = X(Math.max(0, view.s0 + 60));
    const vx1 = X(Math.min(L, view.s1 - 60));
    ctx.strokeRect(vx0, 2, Math.max(4, vx1 - vx0), h - 4);
  }
}
