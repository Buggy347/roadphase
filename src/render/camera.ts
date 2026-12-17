import type { Vec2 } from '../core/geometry/centerline';

/** A 2D camera over world meters: center point and zoom (pixels per meter). */
export class Camera {
  cx = 0;
  cy = 0;
  scale = 2;
  width = 1;
  height = 1;
  dpr = 1;
  minScale = 0.25;
  maxScale = 40;

  resize(width: number, height: number, dpr: number): void {
    this.width = width;
    this.height = height;
    this.dpr = dpr;
  }

  /** Make subsequent drawing happen in world meters. */
  apply(ctx: CanvasRenderingContext2D): void {
    const s = this.scale * this.dpr;
    ctx.setTransform(s, 0, 0, s, (this.width / 2 - this.cx * this.scale) * this.dpr, (this.height / 2 - this.cy * this.scale) * this.dpr);
  }

  /** Make subsequent drawing happen in CSS pixels. */
  applyScreen(ctx: CanvasRenderingContext2D): void {
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  }

  toScreen(p: Vec2): Vec2 {
    return { x: (p.x - this.cx) * this.scale + this.width / 2, y: (p.y - this.cy) * this.scale + this.height / 2 };
  }

  toWorld(sx: number, sy: number): Vec2 {
    return { x: (sx - this.width / 2) / this.scale + this.cx, y: (sy - this.height / 2) / this.scale + this.cy };
  }

  zoomAt(sx: number, sy: number, factor: number): void {
    const before = this.toWorld(sx, sy);
    this.scale = Math.min(this.maxScale, Math.max(this.minScale, this.scale * factor));
    const after = this.toWorld(sx, sy);
    this.cx += before.x - after.x;
    this.cy += before.y - after.y;
  }

  panPixels(dx: number, dy: number): void {
    this.cx -= dx / this.scale;
    this.cy -= dy / this.scale;
  }

  corners(): Vec2[] {
    return [this.toWorld(0, 0), this.toWorld(this.width, 0), this.toWorld(this.width, this.height), this.toWorld(0, this.height)];
  }
}
