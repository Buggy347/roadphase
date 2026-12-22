import { canTake, changeOffer, fillBoard } from '../core/career/contracts';
import { KIT, KIT_ITEMS, kitPrice, kitShortfall, type Kit, type KitItemId } from '../core/career/kit';
import { SELL_BACK, buy, cantBuy, cantSell, jobPay, offerOf, payout, sell, sellPrice } from '../core/career/money';
import { sidesWords, workLength } from '../levels/careerLevels';
import { CATALOGUE, contractJob, jobOnBoard, type ContractJob } from '../levels/jobs';
import { defaultStore } from '../platform/storage';
import { el, tip, tooltip } from '../ui/dom';
import { initialLayout, rememberLayout, type Layout } from '../ui/layout';
import { boardRng, hasCareer, loadCareer, planKey, resetCareer, saveCareer } from './careerStore';
import '../ui/app.css';
import '../game/game.css';
import './career.css';

/**
 * The game's start page, with four views: the start screen (pick career or
 * free play), the job board, a job's contract screen, and the yard where
 * equipment is bought and sold. The web address says which (none, ?career=1,
 * ?contract=<id>, ?yard=1), so links and the Back button work.
 */

const storage = defaultStore();
let save = loadCareer(storage);

const fmtMoney = (n: number): string => `$${Math.round(n).toLocaleString()}`;
/** Star limits: to the nearest $100, so a limit of $30,500 does not read as $31k. */
const fmtK = (n: number): string => `$${(Math.round(n / 100) / 10).toLocaleString()}k`;
const plural = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString()} ${n === 1 ? one : many}`;
const starsText = (n: number): string => '★'.repeat(n) + '☆'.repeat(3 - n);

type View = { kind: 'menu' } | { kind: 'board' } | { kind: 'contract'; job: ContractJob } | { kind: 'yard'; from?: ContractJob };

function viewFromUrl(): View {
  const q = new URLSearchParams(location.search);
  const from = jobOnBoard(save.board, q.get('from'));
  if (q.get('yard') === '1') return { kind: 'yard', ...(from ? { from } : {}) };
  const job = jobOnBoard(save.board, q.get('contract'));
  if (job) return { kind: 'contract', job };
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
const editorUrl = (job: ContractJob | null): string => `${location.pathname}?${job ? `job=${encodeURIComponent(job.id)}` : 'free=1'}`;

let view: View = viewFromUrl();
// Opened straight at the board, say: the contracts on it are random, so keep them.
if (view.kind !== 'menu' && !hasCareer(storage)) saveCareer(storage, save);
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

// The browser may bring this page back exactly as it was left (its Back button): show the career as it is now.
window.addEventListener('pageshow', (e) => {
  if (e.persisted && hasCareer(storage)) refresh();
});

// Another tab (the editor) may have changed the career: read it again when coming back.
window.addEventListener('focus', () => {
  // A career that has not started yet has nothing to read: its random contracts are only here.
  if (hasCareer(storage)) refresh();
});

/** Read the career again, and the job being shown with it (its contract may be gone by now). */
function refresh(): void {
  save = loadCareer(storage);
  if (view.kind === 'contract' || (view.kind === 'yard' && view.from)) view = viewFromUrl();
  render();
}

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
tooltip(repEl, () => tip('Reputation', ['The stars of every contract you have handed in, added up.', `Contracts handed in: ${save.done}.`]));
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
  repEl.textContent = `★ ${save.stars}`;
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
    el('p', {}, 'Run a road contracting company. Pick from an ever-changing board of contracts, plan them with the equipment you own, get paid, and buy more equipment as you go.'),
    started
      ? el('p', { class: 'mode-status' }, `Bank ${fmtMoney(save.bank)} · `, el('span', { class: 'rep' }, `★ ${save.stars}`))
      : el('p', { class: 'mode-status muted' }, `You start with ${fmtMoney(save.bank)} and a few cones and signs.`),
    el('div', { class: 'row' }, button(started ? 'Continue career' : 'Start a career', () => openCareer(), 'btn primary big')),
  );
  const free = el(
    'div',
    { class: 'mode-card', role: 'button', tabindex: '0' },
    el('h2', {}, 'Free play'),
    el('p', {}, 'Every tool unlocked and no money to worry about. Pick any job from the list, try any idea on it, and see how the traffic copes.'),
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

/** "Light towers and 218 more cones": what a contract asks for that you don't own. */
function missingWords(missing: Kit): string {
  const parts = KIT_ITEMS.filter((id) => missing[id] > 0).map((id) => {
    const k = KIT[id];
    if (k.kind === 'machine') return `a ${k.one}`;
    return save.owned[id] > 0 ? `${missing[id].toLocaleString()} more ${missing[id] === 1 ? k.one : k.many}` : plural(missing[id], k.one, k.many);
  });
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : (parts[0] ?? '');
}

/** The road and the work in a few facts, for the card and the contract. */
function jobFacts(job: ContractJob): [string, string][] {
  const [a, b] = job.level.demand;
  return [
    ['Work', `${workLength(job.spec)}, ${sidesWords(job.spec, job.level.directionNames)}`],
    ['Rush hour', `${Math.max(a, b).toLocaleString()} vehicles an hour each way`],
    ['Speed limit', `${job.spec.mph} mph`],
  ];
}

const factsTable = (job: ContractJob): HTMLElement => el('table', { class: 'facts job-facts-table' }, el('tbody', {}, ...jobFacts(job).map(([k, v]) => el('tr', {}, el('th', {}, k), el('td', {}, v)))));

function jobCard(job: ContractJob): HTMLElement {
  const { offer } = job;
  const missing = kitShortfall(job.requiredKit, save.owned);
  const can = kitPrice(missing) === 0;
  const status = offer.taken
    ? el('p', { class: 'job-status taken' }, offer.best ? `Under way: ready to hand in with ${starsText(offer.best.stars)}` : 'Under way')
    : can
      ? el('p', { class: 'job-status ok' }, '✓ You can take this')
      : el('p', { class: 'job-status no' }, `You can't take this yet: needs ${missingWords(missing)} (${fmtMoney(kitPrice(missing))}).`);
  const card = el(
    'div',
    { class: `job-card${offer.taken ? ' taken' : can ? '' : ' cant'}`, role: 'button' },
    el('div', { class: 'job-route' }, offer.route),
    el('h2', {}, job.work),
    el('p', { class: 'muted small' }, `Mile ${offer.mile}, near ${offer.place}`),
    el('p', {}, job.teaser),
    factsTable(job),
    el('div', { class: 'job-facts' }, el('span', {}, `Pays ${fmtMoney(jobPay(job))}`)),
    status,
    el('div', { class: 'row' }, button(offer.taken ? 'Open' : 'See contract', () => go({ kind: 'contract', job }), can || offer.taken ? 'btn primary' : 'btn')),
  );
  card.addEventListener('click', (e) => {
    if (!(e.target as HTMLElement).closest('button')) go({ kind: 'contract', job });
  });
  return card;
}

function boardView(): HTMLElement[] {
  const jobs = save.board.flatMap((o) => contractJob(o) ?? []);
  // Jobs under way first, then the ones you can take, then the rest, each in the order they came in.
  const rank = (j: ContractJob): number => (j.offer.taken ? 0 : canTake(j.requiredKit, save.owned) ? 1 : 2);
  const cards = [...jobs].sort((a, b) => rank(a) - rank(b)).map(jobCard);
  const reset = button('Start a new career', () => {
    if (!window.confirm('Start a new career? Your money, equipment, stars and contracts are replaced with a fresh start, and plans for the contracts on the board are deleted.')) return;
    for (const o of save.board) storage.remove(planKey(o.id));
    save = resetCareer(storage);
    render();
  });
  tooltip(reset, () => tip('Start a new career', ['Money, equipment and stars go back to how a new career starts, with new contracts on the board.']));
  const last = save.last;
  return [
    el('h1', {}, 'Job board'),
    ...(last ? [el('p', { class: 'last-job' }, 'Last job: ', el('b', {}, last.title), ' ', el('span', { class: 'stars small' }, starsText(last.stars)), `, paid ${fmtMoney(last.earned)}.`)] : []),
    el(
      'p',
      { class: 'lead' },
      'Take any contract you own the equipment for, plan it, and hand it in to get paid: the pay minus what your plan costs, plus a bonus for stars. ' +
        'Each time you hand one in, new contracts come up and one or two you have not taken go to someone else.',
    ),
    el('div', { class: 'job-grid' }, ...cards),
    el('div', { class: 'row footer' }, reset),
  ];
}

// ---------- contract screen ----------

function takeJob(job: ContractJob): void {
  // Read it again first, in case another tab changed something.
  save = loadCareer(storage);
  const offer = offerOf(save, job.id);
  if (!offer) return go({ kind: 'board' });
  if (!offer.taken && !canTake(job.requiredKit, save.owned)) return render();
  if (!offer.taken) {
    save = changeOffer(save, job.id, { taken: true });
    saveCareer(storage, save);
  }
  location.assign(editorUrl(job));
}

function contractView(job: ContractJob): HTMLElement[] {
  const { level, offer } = job;
  const pay = jobPay(job);
  const [one, two, three] = level.scoring.starCosts;
  const req = job.requiredKit;
  const missing = kitShortfall(req, save.owned);
  const missingCost = kitPrice(missing);
  const items = KIT_ITEMS.filter((id) => req[id] > 0);
  const can = missingCost === 0;

  const starRow = (stars: 1 | 2 | 3, limit: number): HTMLElement => {
    // Three stars get the 2-star bonus too: show what each level adds up to.
    const { bonus } = payout(job, { stars, cost: 0 });
    return el(
      'tr',
      {},
      el('th', {}, el('span', { class: 'stars small' }, starsText(stars))),
      el('td', {}, `total cost up to ${fmtK(limit)}`),
      el('td', {}, bonus > 0 ? `+${fmtMoney(bonus)} bonus` : ''),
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
      el('td', {}, fmt(req[id])),
      el('td', {}, fmt(save.owned[id])),
      el('td', {}, ok ? '✓ enough' : k.kind === 'machine' ? `buy one, ${fmtMoney(k.price)}` : `${missing[id].toLocaleString()} short, ${fmtMoney(missing[id] * k.price)}`),
    );
  });

  const payTip = (): HTMLElement =>
    tip('How you are paid', [
      `The contract pays ${fmtMoney(pay)}: the 1-star cost limit plus ${Math.round(job.payMargin * 100)}%. Some clients pay more generously than others.`,
      [
        "You keep the pay minus your plan's total cost (building costs plus the delay, safety and breakdown charges the client passes on).",
        'Two stars add a bonus, and three stars a bigger one.',
        'You choose when to hand in: play as often as you like, and your best play is the one that counts. Each contract pays once.',
        'A plan that fails, or costs too much for a star, costs you nothing: just try again.',
      ],
    ]);

  const take = button(offer.taken ? 'Open the plan' : 'Take the job', () => takeJob(job), 'btn primary big');
  if (!offer.taken && !can) take.disabled = true;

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
        factsTable(job),
        offer.best
          ? el('p', {}, 'Your best play: ', el('span', { class: 'stars small' }, starsText(offer.best.stars)), ` ${fmtMoney(offer.best.cost)}. Open the plan to hand it in.`)
          : el('p', { class: 'muted' }, offer.taken ? 'Under way. No play has earned a star yet.' : 'Not taken yet.'),
      ),
      el(
        'section',
        { class: 'card' },
        el('h3', {}, 'Required equipment'),
        el('p', { class: 'muted' }, "What a known 3-star plan for this job uses. Green: you own enough. Red: you don't."),
        el('table', { class: 'kit-table' }, el('thead', {}, el('tr', {}, el('th', {}, 'Item'), el('th', {}, 'Required'), el('th', {}, 'You own'), el('th', {}, ''))), el('tbody', {}, ...kitRows)),
        can
          ? el('p', { class: 'ok' }, 'You own everything this job requires.')
          : el(
              'div',
              { class: 'warn-box' },
              el('p', {}, offer.taken ? 'You have sold equipment this job requires, so 3 stars will be hard or impossible.' : "You can't take this job until you own all of it."),
              el('p', {}, `Buying what is missing costs ${fmtMoney(missingCost)}. You have ${fmtMoney(save.bank)}.`),
            ),
      ),
    ),
    el(
      'div',
      { class: 'row actions' },
      take.disabled ? tooltip(el('span', { class: 'tip-wrap' }, take), () => tip("You can't take this yet", [`You need ${missingWords(missing)}.`])) : take,
      button('Go to the yard', () => go({ kind: 'yard', from: job }), !offer.taken && !can ? 'btn primary big' : 'btn big'),
      button('Back', () => go({ kind: 'board' }), 'btn big'),
    ),
  ];
}

// ---------- yard ----------

function trade(item: KitItemId, n: number, selling: boolean): void {
  const k = KIT[item];
  const r = selling ? sell(save, item, n) : buy(save, item, n);
  if (!r.ok) {
    yardNote = r.reason ?? '';
  } else {
    // Selling may leave nothing on the board that can be taken: fillBoard sees to that.
    save = fillBoard(r.save, CATALOGUE, boardRng());
    saveCareer(storage, save);
    // That can swap out the contract the player came from.
    if (view.kind === 'yard' && view.from && !offerOf(save, view.from.id)) view = { kind: 'yard' };
    const what = k.kind === 'machine' ? `the ${k.one}` : plural(n, k.one, k.many);
    yardNote = selling ? `Sold ${what} for ${fmtMoney(sellPrice(item) * n)}.` : `Bought ${what} for ${fmtMoney(k.price * n)}.`;
  }
  render();
}

function yardView(from?: ContractJob): HTMLElement[] {
  const rec = from?.requiredKit;
  const rows = KIT_ITEMS.map((id) => {
    const k = KIT[id];
    const own = save.owned[id];
    const tradeBtn = (label: string, n: number, selling: boolean): HTMLElement => {
      const why = selling ? cantSell(save, id, n) : cantBuy(save, id, n);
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
        rec && rec[id] > 0 ? el('div', { class: 'small rec' }, `${from?.offer.route} job requires ${k.kind === 'machine' ? 'one' : rec[id].toLocaleString()}${short > 0 ? `: ${k.kind === 'machine' ? 'not bought yet' : `${short.toLocaleString()} short`}` : ': you have enough'}.`) : '',
      ),
      el('div', { class: 'own' }, k.kind === 'machine' ? (own ? 'Owned' : 'Not owned') : `Own ${own.toLocaleString()}`),
      el('div', { class: 'trade' }, ...buttons),
    );
  });
  return [
    el('div', { class: 'row' }, ...(from ? [button(`← Back to the ${from.offer.route} contract`, () => go({ kind: 'contract', job: from }))] : []), button('← Job board', () => go({ kind: 'board' }))),
    el('h1', {}, 'Yard'),
    el('p', { class: 'lead' }, `In a career job you can only use the equipment you own. Selling something back returns ${Math.round(SELL_BACK * 100)}% of its price.`),
    el('p', { class: 'yard-bank' }, 'Bank: ', el('b', {}, fmtMoney(save.bank)), yardNote ? el('span', { class: 'note' }, ` · ${yardNote}`) : ''),
    el('div', { class: 'yard-list' }, ...rows),
  ];
}

setLayout(layout, false);
render();
