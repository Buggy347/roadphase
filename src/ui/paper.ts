import { el } from './dom';

/** The metal clip at the top of a form. */
export function binderClip(): HTMLElement {
  const clip = el('span', { class: 'binder-clip', 'aria-hidden': 'true' });
  clip.innerHTML =
    '<svg width="74" height="52"><path d="M22 26V10a15 9 0 0 1 30 0v16" fill="none" stroke="#c9ced3" stroke-width="5"/><path d="M10 22h54l7 28H3z" fill="#24272c"/><path d="M14 26h46" stroke="#565c65" stroke-width="3"/></svg>';
  return clip;
}

/** A box to tick on a list, ticked in blue pen once done. */
export function checkBox(done: boolean): HTMLElement {
  const box = el('span', { class: 'check', 'aria-hidden': 'true' });
  box.innerHTML = `<svg viewBox="0 0 24 24" width="22" height="22"><rect x="2" y="2" width="20" height="20" fill="#fff" stroke="#20242b" stroke-width="2"/>${done ? '<path d="M5 12l5 6L22 1" stroke="#1c5aa6" stroke-width="3.5" fill="none"/>' : ''}</svg>`;
  return box;
}

/** A number for the top of a contract's forms. It only makes them look different. */
export const formNumber = (offer: { mile: number; route: string }): string => `No. ${offer.mile}${offer.route.replace(/\D/g, '')}`;

/**
 * Ask something before going on, on a paper in the middle of the screen. One main
 * button, and maybe a quieter second one. Escape closes it and does nothing.
 */
export function ask(title: string, body: (Node | string)[], main: { label: string; run: () => void }, other?: { label: string; run: () => void }, size: '' | 'wide' = ''): void {
  const box = el('dialog', { class: `paper ask ${size}`, 'aria-label': title });
  const button = (label: string, cls: string, run: () => void): HTMLButtonElement => {
    const b = el('button', { class: cls }, label);
    b.addEventListener('click', () => {
      box.close();
      run();
    });
    return b;
  };
  box.append(binderClip(), el('h2', {}, title), ...body, button(main.label, 'paper-btn main', main.run), ...(other ? [button(other.label, 'text-btn', other.run)] : []));
  // Keys pressed here are for this box, not for the page behind it.
  box.addEventListener('keydown', (e) => e.stopPropagation());
  box.addEventListener('close', () => box.remove());
  document.body.append(box);
  box.showModal();
}
