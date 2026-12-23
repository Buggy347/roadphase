import { titleCase } from './words';

/** Tiny DOM helpers. */

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') node.className = v;
    else node.setAttribute(k, v);
  }
  for (const c of children) node.append(c);
  return node;
}

export interface SliderSpec {
  label: string;
  min: number;
  max: number;
  step: number;
  get: () => number;
  set: (v: number) => void;
  format: (v: number) => string;
  /** What it changes, for its tooltip. */
  help: string;
}

export function slider(spec: SliderSpec): HTMLElement {
  const input = el('input', { type: 'range', min: String(spec.min), max: String(spec.max), step: String(spec.step) });
  const value = el('span', { class: 'value' });
  const label = el('label', { class: 'slider' }, el('span', { class: 'name' }, spec.label), value, input);
  input.value = String(spec.get());
  value.textContent = spec.format(spec.get());
  input.addEventListener('input', () => {
    spec.set(Number(input.value));
    value.textContent = spec.format(spec.get());
  });
  return tooltip(label, () => tip(spec.label, [spec.help]), 'left');
}

export function section(title: string, ...children: Node[]): HTMLElement {
  return el('section', {}, el('h3', {}, title), ...children);
}

// ---------- icons ----------

/** A 24x24 line icon from SVG path markup (static strings only), drawn in the current text color. */
export function icon(svg: string): HTMLSpanElement {
  const span = el('span', { class: 'icon', 'aria-hidden': 'true' });
  span.innerHTML = `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${svg}</svg>`;
  return span;
}

export const LOCK_ICON = '<rect x="5" y="11" width="14" height="10"/><path d="M8 11V7a4 4 0 0 1 8 0v4M12 15v2.5"/>';
export const DICE_ICON = '<rect x="4" y="4" width="16" height="16"/><path d="M8.5 8.5v.01M15.5 8.5v.01M12 12v.01M8.5 15.5v.01M15.5 15.5v.01" stroke-width="2.8"/>';

// ---------- tooltips ----------

export type TipSide = 'below' | 'above' | 'right' | 'left';
type TipContent = string | Node | (() => string | Node);

let tipEl: HTMLDivElement | null = null;
let tipOwner: HTMLElement | null = null;
let tipTimer = 0;
let tipWatch = 0;

function closeTip(): void {
  clearTimeout(tipTimer);
  clearInterval(tipWatch);
  tipOwner = null;
  tipEl?.classList.remove('show');
}

function openTip(target: HTMLElement, content: TipContent, side: TipSide): void {
  if (!target.isConnected) return;
  if (!tipEl) {
    tipEl = el('div', { class: 'tip on-paper', role: 'tooltip' });
    document.body.append(tipEl);
  }
  const body = typeof content === 'function' ? content() : content;
  tipEl.replaceChildren(typeof body === 'string' ? el('p', {}, body) : body);
  tipOwner = target;
  // Measure at the top-left so the width is not squeezed by where it was last shown.
  tipEl.style.left = '0px';
  tipEl.style.top = '0px';
  tipEl.classList.add('show');

  // Place it on the asked side, flip if it would leave the window, then clamp.
  const r = target.getBoundingClientRect();
  const w = tipEl.offsetWidth;
  const h = tipEl.offsetHeight;
  const gap = 8;
  const W = window.innerWidth;
  const H = window.innerHeight;
  let s = side;
  if (s === 'below' && r.bottom + gap + h > H) s = 'above';
  else if (s === 'above' && r.top - gap - h < 0) s = 'below';
  else if (s === 'right' && r.right + gap + w > W) s = 'left';
  else if (s === 'left' && r.left - gap - w < 0) s = 'right';
  let x = s === 'right' ? r.right + gap : s === 'left' ? r.left - gap - w : r.left + r.width / 2 - w / 2;
  let y = s === 'below' ? r.bottom + gap : s === 'above' ? r.top - gap - h : r.top + r.height / 2 - h / 2;
  x = Math.max(6, Math.min(W - w - 6, x));
  y = Math.max(6, Math.min(H - h - 6, y));
  tipEl.style.left = `${Math.round(x)}px`;
  tipEl.style.top = `${Math.round(y)}px`;

  // Panels get rebuilt under the pointer; close if the target goes away.
  clearInterval(tipWatch);
  tipWatch = window.setInterval(() => {
    if (!tipOwner?.isConnected) closeTip();
  }, 250);
}

/**
 * Show a styled pop-up when the pointer rests on (or the keyboard focuses) the target.
 * Content can be a function so prices and counts are read when it opens.
 */
/** When a finger last touched the page: tapping focuses buttons, and that should not open their tooltips. */
let touchedAt = -Infinity;
if (typeof document !== 'undefined') {
  document.addEventListener('pointerdown', (e) => e.pointerType === 'touch' && (touchedAt = performance.now()), true);
}

export function tooltip<T extends HTMLElement>(target: T, content: TipContent, side: TipSide = 'below'): T {
  target.removeAttribute('title');
  const show = (e?: Event): void => {
    // Tooltips open on hover, which fingers don't have.
    if ((e as PointerEvent | undefined)?.pointerType === 'touch' || performance.now() - touchedAt < 1000) return;
    clearTimeout(tipTimer);
    // Moving from one tooltip to the next opens straight away.
    const open = tipEl?.classList.contains('show') ?? false;
    tipTimer = window.setTimeout(() => openTip(target, content, side), open ? 0 : 350);
  };
  const hide = (): void => {
    clearTimeout(tipTimer);
    if (tipOwner === target) closeTip();
  };
  target.addEventListener('pointerenter', show);
  target.addEventListener('pointerleave', hide);
  target.addEventListener('focus', show);
  target.addEventListener('blur', hide);
  target.addEventListener('pointerdown', hide);
  return target;
}

/** The usual tooltip layout: a bold heading (with an optional key), then lines or bullet lists. */
export function tip(heading: string, body: (string | string[] | Node | null | false)[] = [], key?: string): HTMLElement {
  const head = el('div', { class: 'tip-head' }, el('b', {}, titleCase(heading)));
  if (key) head.append(el('kbd', {}, key));
  const parts: Node[] = [head];
  for (const b of body) {
    if (!b) continue;
    if (Array.isArray(b)) parts.push(el('ul', {}, ...b.map((li) => el('li', {}, li))));
    else parts.push(typeof b === 'string' ? el('p', {}, b) : b);
  }
  return el('div', {}, ...parts);
}
