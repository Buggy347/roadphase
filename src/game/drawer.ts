import { el } from '../ui/dom';

/** Details that are only needed now and then: a paper that lies over the right side of the road until it is closed. */

export interface DrawerView {
  title: () => string;
  body: HTMLElement;
}

export class Drawer<Id extends string> {
  readonly root = el('aside', { id: 'drawer', class: 'paper on-paper edit-only' });
  private readonly heading = el('h2');
  private readonly content = el('div', { class: 'drawer-body' });
  current: Id | null = null;

  constructor(
    private readonly views: Record<Id, DrawerView>,
    private readonly onChange: () => void,
  ) {
    const close = el('button', { class: 'text-btn' }, 'Close');
    close.addEventListener('click', () => this.close());
    this.root.append(el('header', {}, this.heading, close), this.content);
    this.root.hidden = true;
  }

  has(id: string): id is Id {
    return Object.hasOwn(this.views, id);
  }

  open(id: Id): void {
    const fresh = id !== this.current;
    this.current = id;
    if (fresh) {
      this.content.replaceChildren(this.views[id].body);
      this.content.scrollTop = 0;
    }
    this.root.hidden = false;
    this.refresh();
    this.onChange();
  }

  /** What a button that opens it does: press it again to close it. */
  toggle(id: Id): void {
    if (this.current === id) this.close();
    else this.open(id);
  }

  close(): void {
    this.current = null;
    this.root.hidden = true;
    this.onChange();
  }

  /** The title can change with the plan ("Phase 2 Details"). */
  refresh(): void {
    if (this.current) {
      this.heading.textContent = this.views[this.current].title();
      this.root.setAttribute('aria-label', this.heading.textContent);
    }
  }
}
