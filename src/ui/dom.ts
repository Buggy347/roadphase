/** Tiny DOM helpers for the side panels. */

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
  hint?: string;
}

export interface Slider {
  root: HTMLElement;
  refresh: () => void;
}

export function slider(spec: SliderSpec): Slider {
  const input = el('input', { type: 'range', min: String(spec.min), max: String(spec.max), step: String(spec.step) });
  const value = el('span', { class: 'value' });
  const label = el('label', { class: 'slider' }, el('span', { class: 'name' }, spec.label), value, input);
  if (spec.hint) label.title = spec.hint;
  const refresh = (): void => {
    input.value = String(spec.get());
    value.textContent = spec.format(spec.get());
  };
  input.addEventListener('input', () => {
    spec.set(Number(input.value));
    value.textContent = spec.format(spec.get());
  });
  refresh();
  return { root: label, refresh };
}

export function section(title: string, ...children: Node[]): HTMLElement {
  return el('section', {}, el('h3', {}, title), ...children);
}
