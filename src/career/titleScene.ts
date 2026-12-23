import { el } from '../ui/dom';

/**
 * The title page's scenery: a highway at night with a sign gantry over it and
 * cars driving past. Only for show. Everything is measured in title units (the CSS
 * length --u), so it scales with the window: the page is 1440 by 900 of them, and
 * the road, hills and gantry run on past both sides for wide windows.
 */

/** How far past each side the scenery reaches. */
const PAST = 900;
const LEFT = -PAST;
const RIGHT = 1440 + PAST;

/** Where the signs' steel beams are, and how far down each one reaches. */
const BEAMS: [x: number, bottom: number][] = [
  [190, 548],
  [400, 548],
  [590, 548],
  [830, 548],
  [1040, 356],
  [1250, 356],
];
/** The gantry's two long rails. */
const RAILS = [74, 116];

interface Vehicle {
  color: string;
  truck?: boolean;
  /** Where in the lane it is when the page opens. */
  at: number;
}

/** Everything in a lane goes at one speed, so nothing ever catches up. `road` is where its wheels touch. */
const LANES: { road: number; seconds: number; vehicles: Vehicle[] }[] = [
  {
    road: 767,
    seconds: 24,
    vehicles: [
      { color: '#a23a33', at: 180 },
      { color: '#34628f', truck: true, at: 520 },
      { color: '#d6c391', at: 1010 },
      { color: '#5d7f52', at: 1530 },
      { color: '#e8e8e4', at: -620 },
      { color: '#6b5a45', truck: true, at: -260 },
    ],
  },
  {
    road: 854,
    seconds: 19,
    vehicles: [
      { color: '#e8e8e4', at: 330 },
      { color: '#5d7f52', at: 860 },
      { color: '#a23a33', at: 1420 },
      { color: '#d6c391', at: 1980 },
      { color: '#34628f', at: -330 },
    ],
  },
];

const range = (from: number, to: number, step: number): number[] => Array.from({ length: Math.ceil((to - from) / step) }, (_, i) => from + i * step);

function stars(): string {
  // Spread by multiplying with primes: scattered, but the same every time.
  return range(0, 130, 1)
    .map((i) => `<circle cx="${LEFT + ((i * 317) % (RIGHT - LEFT))}" cy="${-500 + ((i * 131) % 960)}" r="${i % 4 ? 1.1 : 1.8}"/>`)
    .join('');
}

function beam(x: number, bottom: number): string {
  const clamp = (y: number): string =>
    `<rect x="${x - 17}" y="${y - 9}" width="34" height="18" fill="#98a3aa" stroke="#4b555b" stroke-width="2"/>` +
    `<circle cx="${x - 11}" cy="${y}" r="2.6" fill="#3a4349"/><circle cx="${x + 11}" cy="${y}" r="2.6" fill="#3a4349"/>`;
  return (
    `<rect x="${x - 8}" y="62" width="16" height="${bottom - 62}" fill="#7f8a91"/>` +
    `<path d="M${x - 3} 62V${bottom}M${x + 3} 62V${bottom}" stroke="#59636a" stroke-width="2"/>` +
    RAILS.map(clamp).join('')
  );
}

function backdrop(): string {
  const truss = range(LEFT, RIGHT, 48)
    .map((x) => `M${x} 74L${x + 24} 116L${x + 48} 74`)
    .join('');
  const post = (x: number): string => `<path d="M${x} 74V726" stroke="#5a646b" stroke-width="22"/><path d="M${x - 26} 714H${x + 26}V726H${x - 26}z" fill="#5a646b"/>`;
  return (
    `<g fill="#aebccb">${stars()}</g>` +
    `<path d="M${LEFT} 620C-500 500 -250 650 0 600C260 530 420 580 640 555S1100 505 1440 575S2000 520 ${RIGHT} 610V740H${LEFT}z" fill="#16261f"/>` +
    `<path d="M${LEFT} 640C-450 690 -200 690 0 660C300 610 700 650 1440 625S2000 670 ${RIGHT} 640V740H${LEFT}z" fill="#1c3226"/>` +
    `<path d="M${LEFT} 716H${RIGHT}V900H${LEFT}z" fill="#2b2f33"/>` +
    `<path d="M${LEFT} 724H${RIGHT}" stroke="#d9dde0" stroke-width="4"/>` +
    `<path d="M${LEFT - 20} 783H${RIGHT}" stroke="#d9dde0" stroke-width="5" stroke-dasharray="70 90"/>` +
    `<path d="M${LEFT} 74H${RIGHT}M${LEFT} 116H${RIGHT}" stroke="#6d777e" stroke-width="9"/>` +
    `<path d="${truss}" stroke="#5a646b" stroke-width="5" fill="none"/>` +
    [44 - 1352, 44, 1396, 1396 + 1352].filter((x) => x > LEFT && x < RIGHT).map(post).join('') +
    BEAMS.map(([x, bottom]) => beam(x, bottom)).join('') +
    creditSign(1145, 602)
  );
}

const cones = (): string =>
  range(LEFT, RIGHT, 120)
    .map((x) => `<g transform="translate(${x} 888)"><path d="M-13 0L-4 -34H4L13 0z" fill="#ff7417"/><path d="M-9 -14H9L7 -22H-7z" fill="#fff"/><path d="M-18 0H18V6H-18z" fill="#b84a08"/></g>`)
    .join('');

/** Who made the game, on an orange road work sign standing beside the road. As small as its words stay readable. */
export const CREDIT = 'Directed by Luke Huard';

function creditSign(x: number, y: number): string {
  const diamond = (r: number, fill: string): string => {
    const side = r * Math.SQRT2;
    return `<rect x="${-side / 2}" y="${-side / 2}" width="${side}" height="${side}" rx="8" transform="rotate(45)" fill="${fill}"/>`;
  };
  const line = (text: string, at: number, size: number): string => `<text y="${at}" font-size="${size}">${text}</text>`;
  const words = CREDIT.split(' ');
  return (
    `<g transform="translate(${x} ${y})">` +
    // The stand: a post on two spread feet.
    `<path d="M0 0V${720 - y}M-34 ${722 - y}L0 ${690 - y}L34 ${722 - y}" stroke="#7f8a91" stroke-width="6" fill="none"/>` +
    diamond(98, '#ff7417') +
    diamond(92.5, '#16191b') +
    diamond(89, '#ff7417') +
    `<g fill="#16191b" text-anchor="middle" font-family="Overpass, sans-serif" font-weight="800">` +
    line(words.slice(0, 2).join(' '), -23, 16.6) +
    line(words[2], 8, 30) +
    line(words[3], 37, 30) +
    '</g></g>'
  );
}

/** A car or truck from the side, heading right. Its box is 160 by 76, with the wheels at the bottom. */
function vehicle({ color, truck }: Vehicle): string {
  const body = truck
    ? `<path d="M0 0H112V62H0z" fill="${color}"/><path d="M116 62V18H138L150 38V62z" fill="#d8d3c8"/><path d="M124 24H136L143 38H124z" fill="#1b2733"/>`
    : `<path d="M2 62V44L16 40L28 24H58L72 41L88 46V62z" fill="${color}"/><path d="M22 40L31 28H42V40zM46 40V28H56L66 40z" fill="#1b2733"/>`;
  const wheels = (truck ? [18, 40, 130] : [20, 70]).map((x) => `<circle cx="${x}" cy="63" r="9" fill="#0b0d0f"/><circle cx="${x}" cy="63" r="4" fill="#8d9599"/>`).join('');
  return `${body}${wheels}<path d="M${truck ? 146 : 84} 47h6v6h-6z" fill="#fff3bf"/><path d="M0 47h5v6h-5z" fill="#e23b2f"/>`;
}

const svg = (viewBox: string, cls: string, markup: string): string => `<svg class="${cls}" viewBox="${viewBox}" aria-hidden="true">${markup}</svg>`;

export function titleScene(): HTMLElement {
  const scene = el('div', { class: 'title-scene', 'aria-hidden': 'true' });
  const road = LANES.flatMap(({ road: y, seconds, vehicles }) =>
    vehicles.map((v) => {
      // Already part of the way through its trip across.
      const done = (v.at - LEFT) / (RIGHT - LEFT);
      return `<div class="title-car" style="top:calc(var(--u)*${y - 90});animation-duration:${seconds}s;animation-delay:${(-done * seconds).toFixed(2)}s">${svg('0 0 160 72', '', vehicle(v))}</div>`;
    }),
  ).join('');
  // Markup from this file only: nothing here comes from a player or a save.
  scene.innerHTML = svg('0 0 1440 900', 'title-back', backdrop()) + road + svg('0 0 1440 900', 'title-back', cones());
  return scene;
}
