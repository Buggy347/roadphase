import type { Vec2 } from '../core/geometry/centerline';
import { Camera } from './camera';
import { COLORS } from './colors';
import { EdgeSlide, type Box } from './edgeSlide';

/**
 * Something that edits by pointer: it gets first refusal on each press.
 * Positions are in world meters.
 */
export interface PointerTool {
  /** Return true to take this press (the drag then goes to the tool instead of panning). */
  down?(w: Vec2, e: PointerEvent): boolean;
  drag?(w: Vec2, e: PointerEvent): void;
  up?(w: Vec2, e: PointerEvent): void;
  /** Pointer moving with no button down; null when it leaves the canvas. */
  hover?(w: Vec2 | null, e: PointerEvent | null): void;
  /** A left click (press and release without dragging) whose press the tool did not take. Return true to use it. */
  click?(w: Vec2, e: PointerEvent): boolean;
  /** With the pointer at the canvas edge: may the view slide, which takes the pointer from one spot to the other? */
  slide?(from: Vec2, to: Vec2): boolean;
}

/**
 * A canvas with a camera: drag to pan, wheel to zoom, click to pick, and an
 * optional tool that can claim presses. Shared by the sandbox and the game.
 * The middle button always pans, whatever the tool.
 */
export class Viewport {
  readonly canvas: HTMLCanvasElement;
  readonly ctx: CanvasRenderingContext2D;
  readonly cam = new Camera();
  tool: PointerTool | null = null;
  /** A click (press and release without dragging) that no tool took. */
  onClick: ((world: Vec2, sx: number, sy: number) => void) | null = null;
  /** Called when the user starts panning by hand (e.g. to stop following a car). */
  onManualPan: (() => void) | null = null;
  onResize: (() => void) | null = null;
  /** How much of the right side is covered by something lying over the canvas, in CSS pixels. */
  insetRight: () => number = () => 0;

  private drag: { x: number; y: number; moved: boolean; tool: boolean; button: number; pointerId: number } | null = null;
  /** The last pointer event, while the pointer is over the canvas or holds something. */
  private last: PointerEvent | null = null;
  private readonly edge = new EdgeSlide();

  constructor(readonly container: HTMLElement) {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'viewport';
    container.prepend(this.canvas);
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D is not available');
    this.ctx = ctx;

    const world = (e: PointerEvent): Vec2 => this.cam.toWorld(e.offsetX, e.offsetY);
    const track = (e: PointerEvent): void => {
      this.last = e;
      this.edge.move(e.offsetX, e.offsetY, this.box());
    };

    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    this.canvas.addEventListener('pointerdown', (e) => {
      if (this.drag) return;
      this.last = e;
      this.edge.press(e.offsetX, e.offsetY);
      const toolTook = e.button !== 1 && !!this.tool?.down?.(world(e), e);
      if (!toolTook && e.button === 2) return;
      this.drag = { x: e.offsetX, y: e.offsetY, moved: false, tool: toolTook, button: e.button, pointerId: e.pointerId };
      this.canvas.setPointerCapture(e.pointerId);
    });
    this.canvas.addEventListener('pointermove', (e) => {
      const d = this.drag;
      if (!d) {
        track(e);
        this.tool?.hover?.(world(e), e);
        return;
      }
      // On a touch screen a second finger must not drag what the first one holds.
      if (e.pointerId !== d.pointerId) return;
      track(e);
      if (d.tool) {
        this.tool?.drag?.(this.held(e), e);
        return;
      }
      const dx = e.offsetX - d.x;
      const dy = e.offsetY - d.y;
      if (!d.moved && Math.hypot(dx, dy) < 4) return;
      if (!d.moved) this.onManualPan?.();
      d.moved = true;
      this.cam.panPixels(dx, dy);
      d.x = e.offsetX;
      d.y = e.offsetY;
    });
    const finish = (e: PointerEvent, cancelled: boolean): void => {
      const d = this.drag;
      if (!d || d.pointerId !== e.pointerId) return;
      this.drag = null;
      if (d.tool) this.tool?.up?.(this.held(e), e);
      else if (!d.moved && !cancelled && !(d.button === 0 && this.tool?.click?.(world(e), e))) this.onClick?.(world(e), e.offsetX, e.offsetY);
      this.tool?.hover?.(world(e), e);
    };
    this.canvas.addEventListener('pointerup', (e) => finish(e, false));
    this.canvas.addEventListener('pointercancel', (e) => finish(e, true));
    this.canvas.addEventListener('pointerleave', () => {
      if (this.drag) return;
      this.last = null;
      this.tool?.hover?.(null, null);
    });
    this.canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.cam.zoomAt(e.offsetX, e.offsetY, Math.exp(-e.deltaY * 0.0015));
        this.resend();
      },
      { passive: false },
    );
    new ResizeObserver(() => this.resize()).observe(container);
    this.resize();
  }

  /** True while a press is in progress (panning or a tool drag). */
  get busy(): boolean {
    return this.drag !== null;
  }

  /** The part of the canvas that nothing covers. */
  private box(): Box {
    return { width: this.cam.width - this.insetRight(), height: this.cam.height };
  }

  /** Where something held is, in the world: it stays in sight when the pointer leaves the canvas. */
  private held(e: PointerEvent): Vec2 {
    const { width, height } = this.box();
    return this.cam.toWorld(Math.min(width, Math.max(0, e.offsetX)), Math.min(height, Math.max(0, e.offsetY)));
  }

  /** Tell the tool where the pointer is now that the view has moved under it. */
  private resend(): void {
    const e = this.last;
    if (!e) return;
    if (!this.drag) this.tool?.hover?.(this.cam.toWorld(e.offsetX, e.offsetY), e);
    else if (this.drag.tool) this.tool?.drag?.(this.held(e), e);
  }

  /** Slide the view if the tool is taking something past the edge. Call once per frame. */
  slideView(dt: number): void {
    const e = this.last;
    if (!e || !this.tool?.slide || (this.drag && !this.drag.tool)) return;
    const { vx, vy } = this.edge.velocity(this.box());
    let moved = false;
    for (const [dx, dy] of [
      [vx * dt, 0],
      [0, vy * dt],
    ]) {
      if (dx === 0 && dy === 0) continue;
      const from = this.held(e);
      if (!this.tool.slide(from, { x: from.x + dx / this.cam.scale, y: from.y + dy / this.cam.scale })) continue;
      this.cam.panPixels(-dx, -dy);
      moved = true;
    }
    if (moved) this.resend();
  }

  resize(): void {
    const dpr = window.devicePixelRatio || 1;
    const r = this.container.getBoundingClientRect();
    this.canvas.width = Math.max(1, Math.round(r.width * dpr));
    this.canvas.height = Math.max(1, Math.round(r.height * dpr));
    this.cam.resize(r.width, r.height, dpr);
    this.onResize?.();
  }

  /** Clear and switch to world coordinates. */
  begin(): CanvasRenderingContext2D {
    const { ctx } = this;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = COLORS.background;
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    this.cam.apply(ctx);
    return ctx;
  }

  centerOn(p: Vec2): void {
    this.cam.cx = p.x;
    this.cam.cy = p.y;
  }
}
