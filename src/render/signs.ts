import type { SignKind } from '../core/model/devices';

/**
 * The signs, drawn here in one place. To use your own picture instead, put a
 * file named warning, arrow or speed (.svg or .png) in the sign-art folder
 * beside this file. A square one with a clear background works best. The arrow
 * board's arrow should point up: the game turns it toward the open lane.
 */
const files = import.meta.glob<string>('./sign-art/*.{svg,png}', { eager: true, query: '?url', import: 'default' });
const own = new Map<string, HTMLImageElement>();
for (const [path, url] of Object.entries(files)) {
  if (typeof Image === 'undefined') break; // no pictures outside a browser
  const image = new Image();
  image.src = url;
  own.set(path.replace(/^.*\/|\.\w+$/g, ''), image);
}

const ORANGE = '#f58220';
const INK = '#15181c';
const AMBER = '#ffc22e';

/** Half the size of a sign on screen (px) at a zoom (px per meter): big enough to read, smaller when zoomed out. */
export function signRadius(scale: number): number {
  return Math.max(scale >= 3.5 ? 18 : scale >= 1.2 ? 13 : 9, 1.4 * scale);
}

/** What a sign shows besides its shape. */
export interface SignFace {
  /** The speed limit on a speed sign; null if the phase has none yet. */
  mph?: number | null;
  /** Screen angle an arrow board's arrow points (radians). */
  arrow?: number;
}

/** Draw a sign centered on (0, 0), `r` half its size, in the units of the canvas. */
export function drawSign(ctx: CanvasRenderingContext2D, kind: SignKind, r: number, face: SignFace = {}): void {
  ctx.save();
  // The arrow board lies across the road, its arrow toward the lane to move into.
  if (kind === 'arrow') ctx.rotate((face.arrow ?? -Math.PI / 2) + Math.PI / 2);
  // The drawings below are 40 units across.
  ctx.scale(r / 20, r / 20);
  ctx.lineJoin = 'round';
  const image = own.get(kind);
  if (image?.complete && image.naturalWidth) {
    const fit = 40 / Math.max(image.naturalWidth, image.naturalHeight);
    ctx.drawImage(image, (-image.naturalWidth * fit) / 2, (-image.naturalHeight * fit) / 2, image.naturalWidth * fit, image.naturalHeight * fit);
  } else if (kind === 'warning') warning(ctx);
  else if (kind === 'arrow') arrowBoard(ctx);
  else speedSign(ctx, face.mph ?? null);
  ctx.restore();
}

/** An orange diamond with a worker digging. */
function warning(ctx: CanvasRenderingContext2D): void {
  const diamond = (h: number): void => {
    ctx.beginPath();
    ctx.moveTo(0, -h);
    ctx.lineTo(h, 0);
    ctx.lineTo(0, h);
    ctx.lineTo(-h, 0);
    ctx.closePath();
  };
  ctx.fillStyle = ORANGE;
  diamond(20);
  ctx.fill();
  ctx.strokeStyle = INK;
  ctx.lineWidth = 1.5;
  diamond(17.4);
  ctx.stroke();

  ctx.fillStyle = INK;
  ctx.beginPath();
  ctx.arc(-0.4, -9.3, 2.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.lineCap = 'round';
  const line = (width: number, ...points: number[]): void => {
    ctx.lineWidth = width;
    ctx.beginPath();
    for (let i = 0; i < points.length; i += 2) ctx.lineTo(points[i], points[i + 1]);
    ctx.stroke();
  };
  line(4, -3, -4.6, -5, 1.2); // back
  line(2.4, -5, 1.6, -1.6, 4.6, -2.6, 9.4); // front leg
  line(2.4, -5.4, 1.6, -7.4, 8.4); // back leg
  line(2, -2.6, -4.8, 1.2, -0.6, 4.4, -0.2); // arm
  line(1.5, -0.6, -2.6, 8, 4.8); // shovel
  ctx.beginPath(); // pile of dirt
  ctx.moveTo(2.2, 9.6);
  ctx.lineTo(6.2, 5);
  ctx.lineTo(8.6, 7.4);
  ctx.lineTo(6.4, 9.6);
  ctx.closePath();
  ctx.fill();
}

/** A black board of lamps with a lit arrow, pointing up. */
function arrowBoard(ctx: CanvasRenderingContext2D): void {
  ctx.fillStyle = INK;
  ctx.strokeStyle = AMBER;
  ctx.lineWidth = 1.6;
  ctx.fillRect(-11, -19, 22, 38);
  ctx.strokeRect(-10.2, -18.2, 20.4, 36.4);
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'miter';
  ctx.beginPath();
  ctx.moveTo(0, 12.5);
  ctx.lineTo(0, -11);
  ctx.moveTo(-5.6, -5.6);
  ctx.lineTo(0, -12);
  ctx.lineTo(5.6, -5.6);
  ctx.stroke();
}

/** A white speed limit sign under the orange band that work zone signs have. */
function speedSign(ctx: CanvasRenderingContext2D, mph: number | null): void {
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(-14, -19, 28, 38);
  ctx.fillStyle = ORANGE;
  ctx.fillRect(-14, -19, 28, 9);
  ctx.strokeStyle = INK;
  ctx.lineWidth = 1.6;
  ctx.strokeRect(-13.2, -18.2, 26.4, 36.4);
  ctx.beginPath();
  ctx.moveTo(-13, -10);
  ctx.lineTo(13, -10);
  ctx.stroke();
  ctx.fillStyle = INK;
  ctx.font = '800 20px Overpass, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(mph === null ? '?' : String(Math.round(mph)), 0, 5.4);
}
