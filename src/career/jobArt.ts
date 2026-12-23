import type { JobKind } from '../levels/careerLevels';

/** Small drawings that tell the job board's contracts apart: a route shield, and one for each kind of work. */

const INK = '#20242b';

function drawing(cls: string, label: string, box: string, markup: string): HTMLSpanElement {
  const span = document.createElement('span');
  span.className = cls;
  span.setAttribute('role', 'img');
  span.setAttribute('aria-label', label);
  span.innerHTML = `<svg viewBox="${box}">${markup}</svg>`;
  return span;
}

/** The road's number on the shield it has in real life: interstate, US highway or state route. */
export function routeShield(route: string): HTMLSpanElement {
  const n = route.replace(/\D/g, '');
  const number = (y: number, size: number, fill: string): string =>
    `<text x="32" y="${y}" text-anchor="middle" font-family="Overpass, sans-serif" font-weight="800" font-size="${n.length > 2 ? size * 0.82 : size}" fill="${fill}">${n}</text>`;
  const shape = route.startsWith('Interstate')
    ? `<path d="M32 3c5 4 13 4 19 1 6 7 9 14 9 23 0 17-13 28-28 34C17 55 4 44 4 27 4 18 7 11 13 4c6 3 14 3 19-1z" fill="#1c4f9c" stroke="${INK}" stroke-width="2"/><path d="M8 17h48C54 11 52 8 50 6c-6 2-13 2-18-1-5 3-12 3-18 1-2 2-4 5-6 11z" fill="#c4262e"/><path d="M7 18h50" stroke="#fff" stroke-width="2"/>${number(46, 27, '#fff')}`
    : route.startsWith('US')
      ? `<rect x="1" y="1" width="62" height="62" rx="4" fill="#111"/><path d="M32 6c5 4 11 4 17 1 5 5 8 9 9 14-3 5-2 9-1 14 0 12-12 17-25 23C19 52 7 47 7 35c1-5 2-9-1-14 1-5 4-9 9-14 6 3 12 3 17-1z" fill="#fff"/>${number(42, 26, '#111')}`
      : `<rect x="1" y="1" width="62" height="62" rx="4" fill="#111"/><ellipse cx="32" cy="32" rx="28" ry="23" fill="#fff"/>${number(41, 26, '#111')}`;
  return drawing('route-shield', route, '0 0 64 64', shape);
}

const HATCH = 'stroke-width="2"';
const WORK_ART: Record<JobKind, string> = {
  // A stack of pipes.
  pipes: '<circle cx="22" cy="42" r="12"/><circle cx="46" cy="42" r="12"/><circle cx="34" cy="21" r="12"/><circle cx="22" cy="42" r="6"/><circle cx="46" cy="42" r="6"/><circle cx="34" cy="21" r="6"/>',
  // A road roller on fresh pavement.
  resurface: '<circle cx="16" cy="40" r="11"/><circle cx="50" cy="42" r="9"/><path d="M16 40h10V28h30v8M32 28V12h20v16M28 12h28M3 55h62" />',
  // A road with one more lane beside it.
  widen: `<path d="M6 5v50M40 5v50M23 5v9M23 25v9M23 45v9"/><path d="M40 6h22v48H40" stroke-dasharray="6 4"/><path d="M51 21v18M42 30h18" stroke-width="5"/>`,
  // A road with its inside lanes dug up.
  squeeze: `<path d="M5 5v50M63 5v50"/><path d="M20 6h28v48H20z"/><path d="M20 20 34 6M20 34 48 6M20 48 48 20M28 54 48 34M42 54l6-6" ${HATCH}/>`,
  // A guardrail on its posts.
  guardrail: '<path d="M14 14v42M34 14v42M54 14v42"/><path d="M3 18h62v18H3z" fill="var(--slip)"/><path d="M3 27h62"/>',
};

/** What kind of work it is, as a drawing. The job's name is always beside it. */
export function workArt(kind: JobKind): HTMLSpanElement {
  const art = drawing('work-art', '', '0 0 68 60', `<g fill="none" stroke="${INK}" stroke-width="3" stroke-linejoin="round">${WORK_ART[kind]}</g>`);
  art.setAttribute('aria-hidden', 'true');
  return art;
}
