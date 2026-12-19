import type { Vec2 } from '../core/geometry/centerline';
import { Camera } from './camera';
import { COLORS } from './colors';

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
}

/**
 * A canvas with a camera: drag to pan, wheel or pinch to zoom, click to pick, and an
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

  /** Called when a second finger turns a press into a pinch: the tool should drop what that press started. */
  onGestureStart: (() => void) | null = null;

  private drag: { x: number; y: number; moved: boolean; tool: boolean; pointerId: number } | null = null;
  /** Fingers on the canvas, by pointer id. */
  private touches = new Map<number, { x: number; y: number }>();
  /** Two-finger pinch/pan in progress: lasts until every finger has lifted. */
  private pinch: { dist: number; mx: number; my: number } | null = null;

  constructor(readonly container: HTMLElement) {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'viewport';
    container.prepend(this.canvas);
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D is not available');
    this.ctx = ctx;

    const world = (e: PointerEvent): Vec2 => this.cam.toWorld(e.offsetX, e.offsetY);

    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    this.canvas.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch') {
        this.touches.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
        if (this.touches.size >= 2) {
          this.startPinch();
          this.canvas.setPointerCapture(e.pointerId);
          return;
        }
      }
      if (this.pinch || this.drag) return;
      const toolTook = e.button !== 1 && !!this.tool?.down?.(world(e), e);
      if (!toolTook && e.button === 2) return;
      this.drag = { x: e.offsetX, y: e.offsetY, moved: false, tool: toolTook, pointerId: e.pointerId };
      this.canvas.setPointerCapture(e.pointerId);
    });
    this.canvas.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch' && this.touches.has(e.pointerId)) {
        this.touches.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
        if (this.pinch) {
          this.movePinch();
          return;
        }
      }
      const d = this.drag;
      if (!d) {
        this.tool?.hover?.(world(e), e);
        return;
      }
      if (d.tool) {
        this.tool?.drag?.(world(e), e);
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
      this.touches.delete(e.pointerId);
      if (this.pinch) {
        if (this.touches.size === 0) this.pinch = null;
        else this.pinch = this.pinchState();
        return;
      }
      const d = this.drag;
      if (!d || d.pointerId !== e.pointerId) return;
      this.drag = null;
      if (d.tool) this.tool?.up?.(world(e), e);
      else if (!d.moved && !cancelled) this.onClick?.(world(e), e.offsetX, e.offsetY);
      this.tool?.hover?.(world(e), e);
    };
    this.canvas.addEventListener('pointerup', (e) => finish(e, false));
    this.canvas.addEventListener('pointercancel', (e) => finish(e, true));
    this.canvas.addEventListener('pointerleave', (e) => {
      // A lifted finger "leaves" too; keep what it touched highlighted, so the Delete button knows what to remove.
      if (e.pointerType === 'touch') return;
      if (!this.drag) this.tool?.hover?.(null, null);
    });
    this.canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.cam.zoomAt(e.offsetX, e.offsetY, Math.exp(-e.deltaY * 0.0015));
      },
      { passive: false },
    );
    new ResizeObserver(() => this.resize()).observe(container);
    this.resize();
  }

  private pinchState(): { dist: number; mx: number; my: number } | null {
    const [a, b] = [...this.touches.values()];
    if (!a) return null;
    if (!b) return { dist: 0, mx: a.x, my: a.y };
    return { dist: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
  }

  private startPinch(): void {
    const d = this.drag;
    if (d) {
      this.drag = null;
      if (d.tool) this.onGestureStart?.();
    }
    if (!this.pinch) this.onManualPan?.();
    this.pinch = this.pinchState();
  }

  /** Two fingers: zoom by how far apart they move, pan by how their midpoint moves. One finger left: pan. */
  private movePinch(): void {
    const before = this.pinch;
    const now = this.pinchState();
    if (!before || !now) return;
    this.cam.panPixels(now.mx - before.mx, now.my - before.my);
    if (before.dist > 0 && now.dist > 0) this.cam.zoomAt(now.mx, now.my, now.dist / before.dist);
    this.pinch = now;
  }

  /** True while a press is in progress (panning or a tool drag). */
  get busy(): boolean {
    return this.drag !== null || this.pinch !== null;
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
