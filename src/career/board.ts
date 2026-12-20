import { KIT, KIT_ITEMS, kitPrice, kitShortfall, type KitItemId } from '../core/career/kit';
import { REPLAY_SHARE, SELL_BACK, buy, cantBuy, isUnlocked, jobPay, progressOf, reputation, sell, sellPrice, starBonus, type Job } from '../core/career/money';
import { JOBS, jobById } from '../levels/jobs';
import { defaultStore } from '../platform/storage';
import { el, tip, tooltip } from '../ui/dom';
import { initialLayout, rememberLayout, type Layout } from '../ui/layout';
import { hasCareer, loadCareer, resetCareer, saveCareer } from './careerStore';
import '../ui/app.css';
import '../game/game.css';
import './career.css';

/**
 * The game's start page, with four views: the start screen (pick career or
 * free play), the job board, a job's contract screen, and the yard where
 * equipment is bought and sold. The web address says which (none, ?career=1,
 * ?contract=<job>, ?yard=1), so links and the Back button work.
 */

const storage = defaultStore();
let save = loadCareer(storage);

const fmtMoney = (n: number): string => `$${Math.round(n).toLocaleString()}`;
const fmtK = (n: number): string => `$${Math.round(n / 1000)}k`;
const plural = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString()} ${n === 1 ? one : many}`;
const starsText = (n: number): string => '★'.repeat(n) + '☆'.repeat(3 - n);

type View = { kind: 'menu' } | { kind: 'board' } | { kind: 'contract'; job: Job } | { kind: 'yard'; from?: Job };

function viewFromUrl(): View {
  const q = new URLSearchParams(location.search);
  const from = jobById(q.get('from'));
  if (q.get('yard') === '1') return { kind: 'yard', ...(from ? { from } : {}) };
  const job = jobById(q.get('contract'));
  if (job && isUnlocked(save, job)) return { kind: 'contract', job };
  if (q.has('contract') || q.get('career') === '1') return { kind: 'board' };
  return { kind: 'menu' };
}

function urlFor(view: View): string {
  const q = new URLSearchParams();
  const layout = new URLSearchParams(location.search).get('layout');
  if (layout) q.set('layout', layout);
  if (view.kind === 'board') q.set('career', '1');
  if (view.kind === 'contract') q.set('contract', view.job.id);
  if (view.kind === 'yard') {
    q.set('yard', '1');
    if (view.from) q.set('from', view.from.id);
  }
  const s = q.toString();
  return `${location.pathname}${s ? `?${s}` : ''}`;
}

/** Where the editor for a job (or free play) lives. */
const editorUrl = (job: Job | null): string => `${location.pathname}?${job ? `job=${encodeURIComponent(job.id)}` : 'free=1'}`;

let view: View = viewFromUrl();
/** The last thing bought or sold, shown in the yard. */
let yardNote = '';

function go(next: View): void {
  view = next;
  yardNote = '';
  history.pushState(null, '', urlFor(next));
  render();
  window.scrollTo(0, 0);
}

window.addEventListener('popstate', () => {
  view = viewFromUrl();
  render();
});

// Another tab (the editor) may have changed the career: read it again when coming back.
window.addEventListener('focus', () => {
  save = loadCareer(storage);
  render();
});

function button(label: string, onClick: () => void, cls = 'btn', attrs: Record<string, string> = {}): HTMLButtonElement {
  const b = el('button', { class: cls, ...attrs }, label);
  b.addEventListener('click', onClick);
  return b;
}

const link = (label: string, href: string, cls = 'btn'): HTMLAnchorElement => el('a', { class: cls, href }, label);

// ---------- page frame ----------

const app = document.getElementById('app') as HTMLDivElement;
app.classList.add('board');
document.body.classList.add('board-page');
const bankEl = el('span', { class: 'bank' });
const repEl = el('span', { class: 'rep' });
const layoutBtn = el('button', { class: 'btn' });
const navMenu = button('← Menu', () => go({ kind: 'menu' }));
const navBoard = button('Jobs', () => go({ kind: 'board' }));
const navYard = button('Yard', () => go({ kind: 'yard' }));
const top = el(
  'header',
  { class: 'board-top' },
  el('strong', { class: 'title' }, 'Road Work Zone'),
  el('span', { class: 'nav' }, navMenu, navBoard, navYard),
  el('span', { class: 'spacer' }),
  bankEl,
  repEl,
  layoutBtn,
);
const main = el('main', { class: 'board-main' });
app.append(top, main);

tooltip(bankEl, () => tip('Bank', ['Money you have to buy equipment. Jobs pay into it; it never goes below zero.']));
tooltip(repEl, () => tip('Reputation', ['Your best stars on every job, added up. More jobs open up as it grows.']));
tooltip(navYard, () => tip('Yard', ['Buy and sell equipment. In a career job you can only use what you own.']));
tooltip(navMenu, () => tip('Menu', ['Back to the start screen, where you pick career or free play. Your career is kept.']));

let layout: Layout = initialLayout(storage);
function setLayout(l: Layout, remember: boolean): void {
  layout = l;
  if (remember) rememberLayout(storage, l);
  document.body.classList.toggle('phone', l === 'phone');
  layoutBtn.textContent = l === 'phone' ? 'Desktop view' : 'Phone view';
}
layoutBtn.addEventListener('click', () => setLayout(layout === 'phone' ? 'desktop' : 'phone', true));

function render(): void {
  bankEl.textContent = fmtMoney(save.bank);
  repEl.textContent = `★ ${reputation(save)}`;
  navBoard.classList.toggle('active', view.kind === 'board');
  navYard.classList.toggle('active', view.kind === 'yard');
  // The start screen has no career bar: you haven't picked a mode yet.
  app.classList.toggle('menu', view.kind === 'menu');
  main.replaceChildren(...(view.kind === 'menu' ? menuView() : view.kind === 'board' ? boardView() : view.kind === 'contract' ? contractView(view.job) : yardView(view.from)));
  document.title = view.kind === 'menu' ? 'Road Work Zone' : `${view.kind === 'board' ? 'Job board' : view.kind === 'contract' ? view.job.title : 'Yard'} · Road Work Zone`;
}

// ---------- start screen ----------

/** Go to the job board, saving a new career first so the start screen offers to continue it next time. */
function openCareer(): void {
  if (!hasCareer(storage)) saveCareer(storage, save);
  go({ kind: 'board' });
}

function menuView(): HTMLElement[] {
  const started = hasCareer(storage);
  const career = el(
    'div',
    { class: 'mode-card', role: 'button', tabindex: '0' },
    el('h2', {}, 'Career'),
    el('p', {}, 'Run a road contracting company. Take jobs, plan them with the equipment you own, get paid, and buy more equipment as you go.'),
    started
      ? el('p', { class: 'mode-status' }, `Bank ${fmtMoney(save.bank)} · `, el('span', { class: 'rep' }, `★ ${reputation(save)}`))
      : el('p', { class: 'mode-status muted' }, `You start with ${fmtMoney(save.bank)} and a few cones and signs.`),
    el('div', { class: 'row' }, button(started ? 'Continue career' : 'Start a career', () => openCareer(), 'btn primary big')),
  );
  const free = el(
    'div',
    { class: 'mode-card', role: 'button', tabindex: '0' },
    el('h2', {}, 'Free play'),
    el('p', {}, 'Every tool unlocked and no money to worry about. Try any idea on the "Add a lane" level and see how the traffic copes.'),
    el('p', { class: 'mode-status muted' }, 'Plans made here earn nothing and are kept apart from your career.'),
    el('div', { class: 'row' }, link('Play free', editorUrl(null), 'btn primary big')),
  );
  // The whole card is a target, not just its button.
  const pick = (card: HTMLElement, choose: () => void): void => {
    card.addEventListener('click', (e) => {
      if (!(e.target as HTMLElement).closest('button, a')) choose();
    });
    card.addEventListener('keydown', (e) => e.key === 'Enter' && choose());
  };
  pick(career, () => openCareer());
  pick(free, () => location.assign(editorUrl(null)));
  return [
    el('h1', { class: 'menu-title' }, 'Road Work Zone'),
    el('p', { class: 'lead menu-lead' }, 'Plan road work and the traffic control around it, then watch simulated traffic find out how well you did.'),
    el('div', { class: 'mode-grid' }, career, free),
    el('p', { class: 'muted menu-foot' }, 'Want to experiment with traffic alone? Try the ', el('a', { href: './sandbox.html' }, 'traffic sandbox'), '.'),
  ];
}

// ---------- job board ----------

function boardView(): HTMLElement[] {
  const rep = reputation(save);
  const cards = JOBS.map((job) => {
    const prog = progressOf(save, job.id);
    const open = isUnlocked(save, job);
    const card = el(
      'div',
      { class: `job-card${open ? '' : ' locked'}` },
      el('h2', {}, job.title),
      el('p', {}, job.teaser),
      el('div', { class: 'job-facts' }, el('span', {}, `Pays ${fmtMoney(jobPay(job))}`), el('span', { class: `stars small${prog.bestStars ? '' : ' none'}` }, starsText(prog.bestStars))),
      open
        ? el('div', { class: 'row' }, button('Open contract', () => go({ kind: 'contract', job }), 'btn primary'))
        : el('p', { class: 'muted' }, `Needs ${plural(job.unlockStars, 'star')} in total. You have ${rep}.`),
    );
    if (open) {
      card.setAttribute('role', 'button');
      card.addEventListener('click', (e) => {
        if (!(e.target as HTMLElement).closest('button')) go({ kind: 'contract', job });
      });
    }
    return card;
  });
  const reset = button('Start a new career', () => {
    if (!window.confirm('Start a new career? Your money, equipment and stars go back to the start. Your plans stay.')) return;
    save = resetCareer(storage);
    render();
  });
  tooltip(reset, () => tip('Start a new career', ['Money, equipment and stars go back to how a new career starts.']));
  return [
    el('h1', {}, 'Job board'),
    el('p', { class: 'lead' }, 'Take a job, plan it with the equipment you own, and get paid: the pay minus what your plan costs, plus a bonus for stars. Buy more equipment in the yard.'),
    el('div', { class: 'job-grid' }, ...cards),
    el('div', { class: 'row footer' }, reset),
  ];
}

// ---------- contract screen ----------

function contractView(job: Job): HTMLElement[] {
  const level = job.level;
  const prog = progressOf(save, job.id);
  const pay = jobPay(job);
  const [one, two, three] = level.scoring.starCosts;
  const rec = job.recommendedKit;
  const missing = kitShortfall(rec, save.owned);
  const missingCost = kitPrice(missing);
  const items = KIT_ITEMS.filter((id) => rec[id] > 0);
  const short = items.filter((id) => missing[id] > 0);

  const starRow = (stars: number, limit: number): HTMLElement => {
    const bonus = starBonus(job, stars);
    const paid = prog.bonusPaidUpTo >= stars;
    return el(
      'tr',
      {},
      el('th', {}, el('span', { class: 'stars small' }, starsText(stars))),
      el('td', {}, `total cost up to ${fmtK(limit)}`),
      el('td', { class: paid ? 'muted' : '' }, bonus > 0 ? (paid ? `bonus ${fmtMoney(bonus)} (paid)` : `+${fmtMoney(bonus)} bonus`) : ''),
    );
  };

  const kitRows = items.map((id) => {
    const k = KIT[id];
    const ok = missing[id] === 0;
    const fmt = (n: number): string => (k.kind === 'machine' ? (n > 0 ? 'Yes' : 'No') : n.toLocaleString());
    return el(
      'tr',
      { class: ok ? 'rec-ok' : 'rec-bad' },
      tooltip(el('th', {}, k.label), () => tip(k.label, [k.help, k.unlocks ? `Needed for ${k.unlocks}.` : '', `${fmtMoney(k.price)} each.`].filter(Boolean))),
      el('td', {}, fmt(rec[id])),
      el('td', {}, fmt(save.owned[id])),
      el('td', {}, ok ? '✓ enough' : k.kind === 'machine' ? `buy one, ${fmtMoney(k.price)}` : `${missing[id].toLocaleString()} short, ${fmtMoney(missing[id] * k.price)}`),
    );
  });

  const payTip = (): HTMLElement =>
    tip('How you are paid', [
      `The contract pays ${fmtMoney(pay)}: the 1-star cost limit plus ${Math.round(job.payMargin * 100)}%.`,
      [
        'You keep the pay minus your plan\'s total cost (building costs plus the delay, safety and breakdown charges the client passes on).',
        'The first time each star level is reached, a bonus is added.',
        `Playing the job again pays ${Math.round(REPLAY_SHARE * 100)}% of that profit (the same plan twice pays nothing).`,
        'A plan that fails, or costs too much for a star, earns nothing and costs nothing: just try again.',
      ],
    ]);

  return [
    el('div', { class: 'row' }, button('← Job board', () => go({ kind: 'board' }))),
    el('h1', {}, job.title),
    el('p', { class: 'lead' }, level.brief),
    el(
      'div',
      { class: 'contract-grid' },
      el(
        'section',
        { class: 'card' },
        el('h3', {}, 'The contract'),
        el('div', { class: 'pay' }, tooltip(el('span', {}, fmtMoney(pay)), payTip), el('span', { class: 'muted' }, ' pay')),
        el('p', { class: 'muted' }, 'You keep the pay minus what your plan costs, plus star bonuses.'),
        el('table', { class: 'facts stars-table' }, el('tbody', {}, starRow(1, one), starRow(2, two), starRow(3, three))),
        prog.plays > 0
          ? el('p', {}, `Your best: `, el('span', { class: `stars small${prog.bestStars ? '' : ' none'}` }, starsText(prog.bestStars)), prog.bestCost !== null ? ` ${fmtMoney(prog.bestCost)}` : ' (not paid yet)', el('span', { class: 'muted' }, ` · ${plural(prog.plays, 'play')}`))
          : el('p', { class: 'muted' }, 'Not played yet.'),
      ),
      el(
        'section',
        { class: 'card' },
        el('h3', {}, 'Recommended equipment'),
        el('p', { class: 'muted' }, 'What a known 3-star plan for this job uses. Green: you own enough. Red: you don\'t.'),
        el('table', { class: 'kit-table' }, el('thead', {}, el('tr', {}, el('th', {}, 'Item'), el('th', {}, 'Recommended'), el('th', {}, 'You own'), el('th', {}, ''))), el('tbody', {}, ...kitRows)),
        short.length
          ? el(
              'div',
              { class: 'warn-box' },
              el('p', {}, `Buying what is missing costs ${fmtMoney(missingCost)}. You have ${fmtMoney(save.bank)}.`),
              el('p', {}, 'You can still take the job, but without it 3 stars will be hard or impossible.'),
            )
          : el('p', { class: 'ok' }, 'You own everything this job recommends.'),
      ),
    ),
    el('div', { class: 'row actions' }, link('Take the job', editorUrl(job), 'btn primary big'), button('Go to the yard', () => go({ kind: 'yard', from: job }), 'btn big'), button('Back', () => go({ kind: 'board' }), 'btn big')),
  ];
}

// ---------- yard ----------

function trade(item: KitItemId, n: number, selling: boolean): void {
  const k = KIT[item];
  const r = selling ? sell(save, item, n) : buy(save, item, n);
  if (!r.ok) {
    yardNote = r.reason ?? '';
  } else {
    save = r.save;
    saveCareer(storage, save);
    const what = k.kind === 'machine' ? `the ${k.one}` : plural(n, k.one, k.many);
    yardNote = selling ? `Sold ${what} for ${fmtMoney(sellPrice(item) * n)}.` : `Bought ${what} for ${fmtMoney(k.price * n)}.`;
  }
  render();
}

function yardView(from?: Job): HTMLElement[] {
  const rec = from?.recommendedKit;
  const rows = KIT_ITEMS.map((id) => {
    const k = KIT[id];
    const own = save.owned[id];
    const tradeBtn = (label: string, n: number, selling: boolean): HTMLElement => {
      const why = selling ? (own < n ? `You don't have ${n} to sell.` : null) : cantBuy(save, id, n);
      const b = button(label, () => trade(id, n, selling), selling ? 'btn' : 'btn buy');
      if (why) b.disabled = true;
      const money = selling ? `Get back ${fmtMoney(sellPrice(id) * n)} (${Math.round(SELL_BACK * 100)}% of the price).` : `Costs ${fmtMoney(k.price * n)}.`;
      // Disabled buttons don't get pointer events, so the reason goes on the wrapper.
      return why ? tooltip(el('span', { class: 'tip-wrap' }, b), () => tip(label, [why])) : tooltip(b, () => tip(label, [money]));
    };
    const buttons =
      k.kind === 'machine'
        ? [own ? tradeBtn('Sell', 1, true) : tradeBtn(`Buy ${fmtMoney(k.price)}`, 1, false)]
        : [tradeBtn('Buy 1', 1, false), tradeBtn('Buy 10', 10, false), tradeBtn('Sell 1', 1, true), tradeBtn('Sell 10', 10, true)];
    const short = rec ? rec[id] - own : 0;
    return el(
      'div',
      { class: `yard-row${rec && rec[id] > 0 ? (short > 0 ? ' rec-bad' : ' rec-ok') : ''}` },
      el(
        'div',
        { class: 'grow' },
        el('b', {}, k.label),
        el('span', { class: 'muted' }, k.kind === 'machine' ? ` · ${fmtMoney(k.price)}` : ` · ${fmtMoney(k.price)} each`),
        el('div', { class: 'muted small' }, k.help, k.unlocks ? ` Needed for ${k.unlocks}.` : ''),
        rec && rec[id] > 0 ? el('div', { class: 'small rec' }, `${from?.title} recommends ${k.kind === 'machine' ? 'one' : rec[id].toLocaleString()}${short > 0 ? `: ${k.kind === 'machine' ? 'not bought yet' : `${short.toLocaleString()} short`}` : ': you have enough'}.`) : '',
      ),
      el('div', { class: 'own' }, k.kind === 'machine' ? (own ? 'Owned' : 'Not owned') : `Own ${own.toLocaleString()}`),
      el('div', { class: 'trade' }, ...buttons),
    );
  });
  return [
    el('div', { class: 'row' }, ...(from ? [button(`← Back to the ${from.title} contract`, () => go({ kind: 'contract', job: from }))] : []), button('← Job board', () => go({ kind: 'board' }))),
    el('h1', {}, 'Yard'),
    el('p', { class: 'lead' }, `In a career job you can only use the equipment you own. Selling something back returns ${Math.round(SELL_BACK * 100)}% of its price.`),
    el('p', { class: 'yard-bank' }, 'Bank: ', el('b', {}, fmtMoney(save.bank)), yardNote ? el('span', { class: 'note' }, ` · ${yardNote}`) : ''),
    el('div', { class: 'yard-list' }, ...rows),
  ];
}

setLayout(layout, false);
render();
