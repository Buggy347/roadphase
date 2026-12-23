import type { SignKind } from '../core/model/devices';

/**
 * The signs, drawn here in one place. To use your own picture instead, put a
 * file named warning, arrow or speed (.svg or .png) in the sign-art folder
 * beside this file. A square one with a clear background works best. The arrow
 * board's arrow should point up: the game turns it toward the open lane. A
 * warning picture is shown upright (the built-in trailer turns with the road).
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
const TRAILER = { orange: '#f79a1c', light: '#ffb13d', shade: '#c9720c', edge: '#5a3306', steel: '#aab0b6', dark: '#2a2c30', tire: '#17181b' };

/**
 * Half the size of a sign on screen (px) at a zoom (px per meter): big enough to read, smaller when zoomed out.
 * Up close the warning sign's trailer is as big as a real one beside the cars.
 */
export function signRadius(scale: number, kind: SignKind): number {
  return Math.max(scale >= 3.5 ? 18 : scale >= 1.2 ? 13 : 9, (kind === 'warning' ? 2.4 : 1.4) * scale);
}

/** What a sign shows besides its shape. */
export interface SignFace {
  /** The speed limit on a speed sign; null if the phase has none yet. */
  mph?: number | null;
  /** Screen angle an arrow board's arrow points (radians). */
  arrow?: number;
  /** Screen angle from the sign toward the traffic it faces (radians). */
  facing?: number;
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
  } else if (kind === 'warning') messageTrailer(ctx, face.facing ?? Math.PI);
  else if (kind === 'arrow') arrowBoard(ctx);
  else speedSign(ctx, face.mph ?? null);
  ctx.restore();
}

/**
 * A message board on its trailer, from above: hitch and chains, A-frame tongue, orange deck with two
 * equipment boxes, wheels under their fenders, jacks down at the corners, and the board across the top on
 * its mast. Drawn with the traffic it faces toward +x, so the tongue points the other way.
 */
function messageTrailer(ctx: CanvasRenderingContext2D, facing: number): void {
  ctx.rotate(facing);
  ctx.lineCap = 'round';
  const box = (color: string, x: number, y: number, w: number, h: number, round = 0): void => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, round);
    ctx.fill();
  };
  const outlined = (color: string, x: number, y: number, w: number, h: number, round = 0): void => {
    box(color, x, y, w, h, round);
    ctx.strokeStyle = TRAILER.edge;
    ctx.lineWidth = 0.7;
    ctx.stroke();
  };
  const line = (color: string, width: number, ...points: number[]): void => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    for (let i = 0; i < points.length; i += 2) ctx.lineTo(points[i], points[i + 1]);
    ctx.stroke();
  };
  const dot = (color: string, x: number, y: number, r: number): void => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  };
  const sides = [-1, 1] as const;

  // Shadow on the ground, under the deck and the board.
  box('rgba(20, 22, 18, 0.28)', -6, -6.4, 23.5, 15.4, 1.5);
  box('rgba(20, 22, 18, 0.28)', 3, -15.4, 5, 33, 1);

  // Jacks on arms at the four corners, each on its pad.
  for (const x of [-4.6, 14.9]) {
    for (const s of sides) {
      line(TRAILER.edge, 2.6, x, s * 6, x, s * 11.4);
      line(TRAILER.steel, 1.5, x, s * 6, x, s * 11.4);
      outlined(TRAILER.dark, x - 1.7, s * 11.9 - 1.7, 3.4, 3.4, 0.6);
      dot(TRAILER.steel, x, s * 11.9, 0.9);
    }
  }

  // Tongue: two beams meeting at the hitch, with a cross bar and the safety chains.
  for (const s of sides) {
    ctx.strokeStyle = '#d9c06a';
    ctx.lineWidth = 0.8;
    ctx.setLineDash([0.9, 0.9]);
    ctx.beginPath();
    ctx.moveTo(-13.4, s * 1.8);
    ctx.quadraticCurveTo(-16.6, s * 5, -19, s * 1.2);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  for (const [color, width] of [[TRAILER.edge, 3.4], [TRAILER.orange, 2.2]] as const) {
    for (const s of sides) line(color, width, -5, s * 5.6, -14.6, s * 0.7);
    line(color, width, -9.4, -3, -9.4, 3);
  }
  line(TRAILER.edge, 3.4, -14.4, 0, -18.4, 0);
  line(TRAILER.steel, 2, -14.4, 0, -18.4, 0);
  dot(TRAILER.edge, -18.4, 0, 1.6);
  dot('#e6e9ec', -18.4, 0, 0.8);
  // The tongue's own jack, with its crank.
  dot(TRAILER.edge, -12, 0, 1.7);
  dot(TRAILER.steel, -12, 0, 1.1);
  line(TRAILER.steel, 0.7, -12, 0, -10.6, 1.8);

  // Wheels, showing at both ends of their fenders.
  for (const s of sides) {
    outlined(TRAILER.tire, 3.4, s * 9.4 - 2, 9.2, 4, 1.2);
    for (const x of [6, 11.4]) line('#5b5f65', 0.6, x, s * 9.4 - 1.2, x, s * 9.4 + 1.2);
    outlined(TRAILER.orange, 6.7, s * 9 - 2, 4, 4.2, 0.8);
    line(TRAILER.light, 0.7, 7.7, s * 9 - 0.9, 9.7, s * 9 - 0.9);
  }

  // Deck, its tail plate and lights.
  outlined(TRAILER.orange, -6, -7, 22, 14, 1.2);
  box(TRAILER.shade, 12.2, -6.2, 3.2, 12.4, 0.5);
  for (const y of [-4.5, -1.5, 1.5, 4.5]) line(TRAILER.orange, 0.5, 13, y, 14.6, y);
  for (const s of sides) outlined('#d3261c', 15.2, s * 5 - 1.1, 1.5, 2.2, 0.3);

  // Two equipment boxes with hinged lids: batteries in front, controls behind.
  for (const [x, w] of [[-4.8, 5.4], [6.4, 5]] as const) {
    outlined(TRAILER.light, x, -5.6, w, 11.2, 0.8);
    line(TRAILER.shade, 0.6, x + 0.9, -4.6, x + 0.9, 4.6);
    line(TRAILER.shade, 0.5, x + 1, 0, x + w - 0.6, 0);
    for (const s of sides) box(TRAILER.dark, x + w - 1.3, s * 2.8 - 0.6, 0.9, 1.2);
  }

  // The board, face on to the traffic: orange back, black case, and its lamps glowing at the front edge.
  box(TRAILER.dark, 1, -2, 5, 4, 0.6);
  const glow = ctx.createLinearGradient(5.4, 0, 11, 0);
  glow.addColorStop(0, 'rgba(255, 214, 92, 0.75)');
  glow.addColorStop(1, 'rgba(255, 214, 92, 0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.moveTo(5.4, -15.4);
  ctx.lineTo(11, -17);
  ctx.lineTo(11, 17);
  ctx.lineTo(5.4, 15.4);
  ctx.closePath();
  ctx.fill();
  outlined(INK, 1.4, -17, 4, 34, 0.5);
  box(TRAILER.orange, 1.5, -16.6, 1.4, 33.2, 0.3);
  ctx.strokeStyle = AMBER;
  ctx.lineWidth = 1.1;
  ctx.lineCap = 'butt';
  ctx.setLineDash([1.6, 0.9]);
  ctx.beginPath();
  ctx.moveTo(4.7, -15.4);
  ctx.lineTo(4.7, 15.4);
  ctx.stroke();
  ctx.setLineDash([]);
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
