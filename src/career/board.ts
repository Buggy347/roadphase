import { canTake, changeOffer, fillBoard } from '../core/career/contracts';
import { EQUIPMENT, KIT, KIT_ITEMS, UPGRADES, kitPrice, kitShortfall, type Kit, type KitItemId, type UpgradeId } from '../core/career/kit';
import { SELL_BACK, UPKEEP, buy, cantBuy, cantSell, handInPays, itemUpkeep, jobPay, offerOf, sell, sellPrice, upkeep } from '../core/career/money';
import { withUpgrades } from '../core/career/upgrades';
import { shoulderWidth, sidesWords, workLength } from '../levels/careerLevels';
import { CATALOGUE, contractJob, jobOnBoard, type ContractJob } from '../levels/jobs';
import { mToFt } from '../core/units';
import { defaultStore } from '../platform/storage';
import { drawJobPicture } from '../render/jobPicture';
import { el, icon, tip, tooltip } from '../ui/dom';
import { binderClip, formNumber } from '../ui/paper';
import { titleCase } from '../ui/words';
import { buyMissing } from './buyKit';
import { boardRng, hasCareer, loadCareer, planKey, resetCareer, saveCareer } from './careerStore';
import { routeShield, workArt } from './jobArt';
import { CREDIT, titleScene } from './titleScene';
import '../ui/app.css';
import '../ui/paper.css';
import '../game/game.css';
import './career.css';

/**
 * The game's start page, with four views: the title page (pick career or
 * free play), the job board, a job's contract screen, and the yard where
 * equipment is bought and sold. The web address says which (none, ?career=1,
 * ?contract=<id>, ?yard=1), so links and the Back button work.
 */

const storage = defaultStore();
let save = loadCareer(storage);

const fmtMoney = (n: number): string => `$${Math.round(n).toLocaleString()}`;
const plural = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString()} ${n === 1 ? one : many}`;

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
const bankEl = el('span', { class: 'bank' });
const doneEl = el('span', { class: 'jobs-done' });
const navMenu = button('← Menu', () => go({ kind: 'menu' }));
const navBoard = button('Jobs', () => go({ kind: 'board' }));
const navYard = button('Yard', () => go({ kind: 'yard' }));
const top = el(
  'header',
  { class: 'board-top' },
  el('strong', { class: 'title' }, 'RoadPhaser'),
  el('span', { class: 'nav' }, navMenu, navBoard, navYard),
  el('span', { class: 'spacer' }),
  doneEl,
  bankEl,
);
const main = el('main', { class: 'board-main' });
// Always in the page, though only the title page shows it: taking it out and back would restart the cars.
app.append(titleScene(), top, main);

tooltip(bankEl, () => tip('Bank', ['Your money for buying equipment. It never goes below zero.', `Upkeep on your equipment takes ${fmtMoney(upkeep(save.owned))} for every job you hand in.`]));
tooltip(doneEl, () => tip('Jobs Done', ['Contracts you have handed in and been paid for.']));
tooltip(navYard, () => tip('Yard', ['Buy and sell equipment. In a career job you can only use what you own.']));
tooltip(navMenu, () => tip('Menu', ['Back to the title page. Your career is saved.']));

function render(): void {
  bankEl.textContent = fmtMoney(save.bank);
  doneEl.textContent = `${plural(save.done, 'Job')} Done`;
  // A contract is one of the jobs.
  navBoard.classList.toggle('active', view.kind === 'board' || view.kind === 'contract');
  navYard.classList.toggle('active', view.kind === 'yard');
  // The title page has no career bar: you haven't picked a mode yet.
  app.classList.toggle('menu', view.kind === 'menu');
  app.classList.toggle('desk', view.kind !== 'menu');
  main.classList.toggle('on-desk', view.kind !== 'menu');
  main.replaceChildren(...(view.kind === 'menu' ? menuView() : view.kind === 'board' ? boardView() : view.kind === 'contract' ? contractView(view.job) : yardView(view.from)));
  document.title = view.kind === 'menu' ? 'RoadPhaser' : `${view.kind === 'board' ? 'Job Board' : view.kind === 'contract' ? titleCase(view.job.title) : 'Yard'} · RoadPhaser`;
}

// ---------- title page ----------

/** Go to the job board, saving a new career first so the title page offers to continue it next time. */
function openCareer(): void {
  if (!hasCareer(storage)) saveCareer(storage, save);
  go({ kind: 'board' });
}

/** An arrow like the ones on exit signs. */
const exitArrow = (): HTMLElement => icon('<path d="M5 19 18 6M8 5h11v11" stroke-width="4" stroke-linecap="butt"/>');

function menuView(): HTMLElement[] {
  const started = hasCareer(storage);
  const career = button('', () => openCareer(), 'exit-strip');
  career.append(
    started
      ? el('span', {}, 'Continue Career Mode', el('small', {}, el('span', {}, `${fmtMoney(save.bank)} in the Bank`), el('span', {}, `${plural(save.done, 'Job')} Done`)))
      : 'Start Career Mode',
    exitArrow(),
  );
  const free = link('', editorUrl(null), 'road-sign free');
  free.append(el('h2', {}, 'Free Play', exitArrow()), el('p', {}, 'Any job, every tool, nothing to buy. Your career is not affected.'));
  return [
    el(
      'div',
      { class: 'title-signs' },
      el('div', { class: 'exit-tab' }, 'EXIT ', el('b', {}, '4')),
      el('div', { class: 'road-sign main' }, el('h1', {}, 'RoadPhaser'), el('p', {}, 'Plan road work and traffic control, then run traffic through it.'), career),
      free,
    ),
    // On the orange sign in the scenery, which screen readers skip.
    el('p', { class: 'unseen' }, CREDIT),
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

/** "I-65": short enough for a box on a form. */
const shortRoute = (route: string): string => route.replace('Interstate ', 'I-').replace('US Highway', 'US').replace('State Route', 'SR');

/** The whole paper opens the contract, not just its button. */
function opensContract<T extends HTMLElement>(paper: T, job: ContractJob): T {
  paper.addEventListener('click', (e) => {
    if (!(e.target as HTMLElement).closest('button')) go({ kind: 'contract', job });
  });
  return paper;
}

function formBox(label: string, value: string, opts: { wide?: boolean; help?: string } = {}): HTMLElement {
  const box = el('div', { class: `form-box${opts.wide ? ' wide' : ''}` }, el('dt', {}, label), el('dd', {}, value));
  return opts.help ? tooltip(box, () => tip(label, [opts.help as string])) : box;
}

/** "Pipe Repair". Long names are set smaller, so each fits on one line. */
function jobName(job: ContractJob): HTMLElement {
  const name = el('h3', { class: 'handwritten job-name' }, titleCase(job.work));
  name.style.setProperty('--letters', String(job.work.length));
  return name;
}

/** "0.7 miles, Both Sides". "2 Pipes", not "2 Pipe Crossings", so it fits on one line. */
function workBox(job: ContractJob, wide = false): HTMLElement {
  const { spec, level } = job;
  const sides = sidesWords(spec, level.directionNames).replace(/^the | side$/g, '');
  return formBox('Work', `${titleCase(workLength(spec).replace(/ crossing(s?)$/, '$1'))}, ${titleCase(sides)}`, { wide });
}

const rushBox = (job: ContractJob): HTMLElement =>
  formBox('Rush Hour', `${Math.max(...job.level.demand).toLocaleString()} cars/h`, { help: 'Cars and trucks per hour in each direction, at the busiest time of day.' });

/** "10 ft", or "15 ft, Fits a Lane": a wide shoulder is room to move traffic onto. */
function shoulderBox({ spec }: ContractJob): HTMLElement {
  const width = `${Math.round(mToFt(shoulderWidth(spec)))} ft`;
  return formBox('Shoulder', spec.wideShoulder ? `${width}, Fits a Lane` : width, {
    help: spec.wideShoulder ? 'The paved strip along the outside of the road. This one is wide enough to move a lane of traffic onto.' : 'The paved strip along the outside of the road. This one is too narrow for a lane of traffic.',
  });
}

/** "Taken, Pays You $28,000": how a taken contract stands. */
function takenWords(job: ContractJob): string {
  const now = handInPays(save, job);
  return now && now.earned > 0 ? `Ready to Hand In for ${fmtMoney(now.earned)}` : 'No Paying Test Yet';
}

const seeContract = (job: ContractJob, cls: string): HTMLElement => button('See Contract', () => go({ kind: 'contract', job }), cls);

/** "Should Cost About $24,000": to pick jobs by what they could make, not just by their pay. */
const shouldCost = (job: ContractJob): HTMLElement =>
  tooltip(el('p', { class: 'should-cost' }, 'Should Cost About ', el('b', {}, fmtMoney(job.estimate))), () => tip('Should Cost About', ['What a good plan for this job costs with no upgrades.', 'It is only an estimate. Yours can cost less, or a lot more.']));

/** The job to work on next, as a full form with the page's main button: one you have taken, or else one you can take. */
function workOrder(job: ContractJob): HTMLElement {
  const { offer, spec } = job;
  const main = 'paper-btn main';
  return opensContract(
    el(
      'article',
      { class: 'paper work-order' },
      binderClip(),
      el('div', { class: 'paper-head' }, el('span', {}, 'Contract'), el('span', { class: 'handwritten' }, formNumber(job.offer))),
      jobName(job),
      el(
        'dl',
        { class: 'form-boxes' },
        formBox('Road', shortRoute(offer.route)),
        formBox('Near', offer.place),
        workBox(job, true),
        rushBox(job),
        formBox('Speed Limit', `${spec.mph} mph`),
        offer.taken
          ? formBox('Status', takenWords(job), {
              wide: true,
              help: (handInPays(save, job)?.earned ?? 0) > 0 ? 'Open the plan to hand it in and get paid, or to make it cheaper first.' : 'Open the plan and test it until a test makes money.',
            })
          : formBox('Equipment', 'You Have Enough ✓', { wide: true }),
      ),
      el('div', { class: 'job-pay' }, el('span', {}, 'Contract Pays'), el('b', { class: 'handwritten' }, fmtMoney(jobPay(job)))),
      shouldCost(job),
      ...(offer.taken ? [button('Open the Plan', () => takeJob(job), main), seeContract(job, 'text-btn')] : [seeContract(job, main)]),
    ),
    job,
  );
}

/** Whether you could start this job now, in a few words, and what is missing if not. */
function jobStatus(job: ContractJob): HTMLElement {
  const { offer } = job;
  if (offer.taken) return el('p', { class: 'slip-status taken' }, `Taken, ${takenWords(job)}`);
  const missing = kitShortfall(job.requiredKit, save.owned);
  const cost = kitPrice(missing);
  if (cost === 0) return el('p', { class: 'slip-status ready' }, '✓ Ready to Take');
  return el('p', { class: 'slip-status short' }, `Missing Equipment: ${titleCase(missingWords(missing))}, ${fmtMoney(cost)}`);
}

/** One of the other contracts, on a smaller paper of its own color. */
function contractSlip(job: ContractJob): HTMLElement {
  const { offer } = job;
  return opensContract(
    el(
      'article',
      { class: 'paper slip' },
      el('div', { class: 'slip-head' }, routeShield(offer.route), el('div', {}, jobName(job), el('p', {}, `Near ${offer.place}${job.spec.wideShoulder ? ', Wide Shoulder' : ''}`)), workArt(job.kind)),
      el('dl', { class: 'form-boxes' }, workBox(job), rushBox(job)),
      jobStatus(job),
      el(
        'div',
        { class: 'slip-foot' },
        el('div', {}, el('span', {}, 'Pays ', el('b', { class: 'handwritten' }, fmtMoney(jobPay(job)))), shouldCost(job)),
        offer.taken ? button('Open the Plan', () => takeJob(job), 'paper-btn') : seeContract(job, 'paper-btn'),
      ),
    ),
    job,
  );
}

function boardView(): HTMLElement[] {
  const jobs = save.board.flatMap((o) => contractJob(o) ?? []);
  const taken = jobs.filter((j) => j.offer.taken);
  const open = jobs.filter((j) => !j.offer.taken && canTake(j.requiredKit, save.owned));
  const locked = jobs.filter((j) => !j.offer.taken && !canTake(j.requiredKit, save.owned));
  // One full form, then the rest on slips. There is always a job you have taken or can take.
  const [next, ...others] = [...taken, ...open, ...locked];
  const reset = button(
    'Start a New Career',
    () => {
      if (!window.confirm('Start a new career? You lose your money, equipment and contracts, and the plans for the contracts on the board.')) return;
      for (const o of save.board) storage.remove(planKey(o.id));
      save = resetCareer(storage);
      render();
    },
    'text-btn',
  );
  tooltip(reset, () => tip('Start a New Career', ['Resets your money and equipment, and puts new contracts on the board.']));
  const { last } = save;
  return [
    el('h1', { class: 'unseen' }, 'Job Board'),
    last
      ? el('p', { class: 'board-note' }, 'Last Job: ', el('b', {}, titleCase(last.title)), last.earned < 0 ? ', You Lost ' : ', You Made ', el('b', {}, fmtMoney(Math.abs(last.earned))))
      : el('p', { class: 'board-note' }, 'Take a contract, plan the work and hand it in. You keep the pay minus what your plan costs. Use the profit to buy better equipment.'),
    el(
      'div',
      { class: 'desk-top' },
      ...(next ? [el('section', { class: 'next-job' }, el('h2', {}, next.offer.taken ? 'Current Contract:' : 'Ready to Take:'), workOrder(next))] : []),
      ...(others.length ? [el('section', { class: 'other-jobs' }, el('h2', {}, 'Other Contracts:'), ...others.map(contractSlip))] : []),
    ),
    el('p', { class: 'board-foot' }, 'New contracts come up each time you hand one in, and one or two you have not taken expire.', reset),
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

/** Pixels of the contract page's road picture. It gives way in a low window, so the main button stays in view. */
const pictureSize = (): { width: number; height: number } => ({ width: 1068, height: Math.max(134, Math.min(178, window.innerHeight - 640)) });

/** The road from above, with the work and both directions of traffic named. */
function roadPicture(job: ContractJob): HTMLElement {
  const { width, height } = pictureSize();
  const canvas = el('canvas', { 'aria-hidden': 'true' });
  drawJobPicture(canvas, job.level, width, height);
  const [right, left] = job.level.directionNames;
  return el(
    'div',
    { class: 'road-picture' },
    canvas,
    el('div', { class: 'road-ways' }, el('span', {}, `← ${left}`), el('span', {}, `${right} →`)),
    el('span', { class: 'work-tag handwritten' }, el('i'), 'Where You Work'),
  );
}

/** An equipment name with a dotted line under it: pointing at it says what it is for. */
function kitName(id: KitItemId): HTMLElement {
  const k = KIT[id];
  return tooltip(el('b', { class: 'explained' }, titleCase(k.label)), () =>
    tip(titleCase(k.label), [k.help, k.unlocks ? `Needed for ${k.unlocks}.` : '', k.kind === 'machine' ? `Costs ${fmtMoney(k.price)}.` : `${fmtMoney(k.price)} each.`].filter(Boolean)),
  );
}

/** How many you have or need: a number, or Yes or No for a machine. */
const amount = (id: KitItemId, n: number): string => (KIT[id].kind === 'machine' ? (n > 0 ? 'Yes' : 'No') : n.toLocaleString());

function contractView(job: ContractJob): HTMLElement[] {
  const { level, offer } = job;
  const pay = jobPay(job);
  const missing = kitShortfall(job.requiredKit, save.owned);
  const missingCost = kitPrice(missing);
  const can = missingCost === 0;
  const now = handInPays(save, job);

  const kitRows = KIT_ITEMS.filter((id) => job.requiredKit[id] > 0).map((id) =>
    el(
      'tr',
      { class: missing[id] ? 'short' : 'enough' },
      el('th', {}, kitName(id)),
      el('td', { class: 'handwritten' }, amount(id, job.requiredKit[id])),
      el('td', { class: 'handwritten' }, amount(id, save.owned[id])),
      el('td', { class: 'handwritten' }, missing[id] === 0 ? '✓ Enough' : `Buy ${missing[id].toLocaleString()}, ${fmtMoney(missing[id] * KIT[id].price)}`),
    ),
  );

  // What this company pays, with its upgrades.
  const { costs } = withUpgrades(level, save.owned);
  const keep = upkeep(save.owned);
  const costRows: [string, string][] = [
    ['Setting Up', `${fmtMoney(costs.setupPerPhase)} a Phase`],
    ['Crew Wages', `${fmtMoney(costs.crewPerDay)} a Day per Crew`],
    ['Drivers Held Up', `${fmtMoney(costs.valueOfTimePerVehHour)} an Hour Each`],
    ['Safety', 'Near Misses, Breakdowns'],
    ['Signs, Barrier, Paving, Lines', 'What You Use'],
    ...(keep > 0 ? [['Upkeep on Your Equipment', fmtMoney(keep)] as [string, string]] : []),
  ];

  const payTip = (): HTMLElement =>
    tip('How You Are Paid', [
      `The contract pays ${fmtMoney(pay)}, whatever your plan costs. Some clients pay more than others for the same work.`,
      [
        "Your plan's total cost covers building, wages, delay, safety and breakdowns.",
        `Upkeep on your equipment is ${UPKEEP * 100}% of its price for every job you hand in. What you started with is free to keep.`,
        'You can test your plan as often as you like before handing in. Your cheapest test counts. Each contract pays once.',
        'A test that fails, or loses money, costs you nothing. You only pay when you hand in.',
      ],
    ]);

  const toYard = (cls: string): HTMLElement => button('Go to the Yard', () => go({ kind: 'yard', from: job }), cls);
  const next: HTMLElement[] = offer.taken
    ? [
        el(
          'p',
          { class: 'contract-note' },
          ...(now && now.earned > 0 ? ['Your best test makes you ', el('b', {}, fmtMoney(now.earned)), '. Open the plan to hand it in.'] : ['You have taken this job. No test has made money yet.']),
        ),
        ...(can ? [] : [el('p', { class: 'contract-note short' }, `You sold equipment this job needs, so it will be harder to plan. Buying it costs ${fmtMoney(missingCost)}.`)]),
        button('Open the Plan', () => takeJob(job), 'paper-btn main'),
        ...(can ? [] : [toYard('text-btn')]),
      ]
    : can
      ? [button('Take the Job', () => takeJob(job), 'paper-btn main')]
      : [el('p', { class: 'contract-note short' }, `Buy the missing equipment first. It costs ${fmtMoney(missingCost)}.`), toYard('paper-btn main')];

  return [
    el(
      'article',
      { class: 'paper contract' },
      binderClip(),
      el('div', { class: 'paper-head' }, el('span', {}, 'Contract'), el('span', { class: 'handwritten' }, formNumber(job.offer))),
      el('h1', { class: 'handwritten' }, titleCase(job.work)),
      el('p', { class: 'contract-brief' }, level.brief),
      roadPicture(job),
      el('dl', { class: 'form-boxes' }, formBox('Road', shortRoute(offer.route)), formBox('Near', offer.place), workBox(job), rushBox(job), formBox('Speed Limit', `${job.spec.mph} mph`), shoulderBox(job)),
      el(
        'div',
        { class: 'contract-halves' },
        el(
          'section',
          {},
          el('div', { class: 'job-pay' }, el('h2', {}, 'Contract Pays'), tooltip(el('b', { class: 'handwritten explained' }, fmtMoney(pay)), payTip)),
          el('p', {}, 'A good plan should cost about ', el('b', {}, fmtMoney(job.estimate)), '. The less yours costs, the more you keep.'),
          el(
            'table',
            { class: 'paper-table' },
            el('thead', {}, el('tr', {}, el('th', {}, 'What Your Plan Costs'), el('th', {}))),
            el('tbody', {}, ...costRows.map(([what, much]) => el('tr', {}, el('th', {}, what), el('td', { class: 'handwritten' }, much)))),
          ),
        ),
        el(
          'section',
          {},
          tooltip(el('h2', { class: 'explained' }, 'Equipment You Need'), () => tip('Equipment You Need', ['What a good plan for this job uses. You need to own all of it to take the job.'])),
          el('table', { class: 'paper-table kit' }, el('thead', {}, el('tr', {}, ...['Item', 'Need', 'Own', ''].map((h) => el('th', {}, h)))), el('tbody', {}, ...kitRows)),
          ...next,
          button('Back to the Job Board', () => go({ kind: 'board' }), 'text-btn'),
        ),
      ),
    ),
  ];
}

// ---------- yard ----------

/** After buying or selling: save, and make sure the board still has a job you can take. */
function keep(next: typeof save, note: string): void {
  save = fillBoard(next, CATALOGUE, boardRng());
  saveCareer(storage, save);
  // That can swap out the contract the player came from.
  if (view.kind === 'yard' && view.from && !offerOf(save, view.from.id)) view = { kind: 'yard' };
  yardNote = note;
}

function trade(item: KitItemId, n: number, selling: boolean): void {
  const k = KIT[item];
  const r = selling ? sell(save, item, n) : buy(save, item, n);
  const what = titleCase(k.kind === 'machine' ? `the ${k.one}` : plural(n, k.one, k.many)).replace(/^The/, 'the');
  if (!r.ok) yardNote = r.reason ?? '';
  else keep(r.save, selling ? `Sold ${what} for ${fmtMoney(sellPrice(item) * n)}` : `Bought ${what} for ${fmtMoney(k.price * n)}`);
  render();
}

/** One line of the equipment list. */
function yardRow(id: KitItemId, from?: ContractJob): HTMLElement {
  const k = KIT[id];
  const own = save.owned[id];
  const need = from?.requiredKit[id] ?? 0;
  const machine = k.kind === 'machine';
  const tradeBtn = (n: number, selling: boolean): HTMLElement => {
    const label = `${selling ? 'Sell' : 'Buy'}${machine ? '' : ` ${n}`}`;
    const why = selling ? cantSell(save, id, n) : cantBuy(save, id, n);
    const b = button(label, () => trade(id, n, selling), 'paper-btn small', { 'aria-label': `${label} ${k.label}` });
    if (why) b.disabled = true;
    const money = selling ? `Get back ${fmtMoney(sellPrice(id) * n)} (${Math.round(SELL_BACK * 100)}% of the price).` : `Costs ${fmtMoney(k.price * n)}.`;
    // Disabled buttons don't get pointer events, so the reason goes on the wrapper.
    return tooltip(el('span', { class: 'tip-wrap' }, b), () => tip(label, [why ?? money]));
  };
  const buying = cantBuy(save, id, 1);
  // Selling comes first, so that the Buy buttons never move when there is something to sell.
  const buttons = [
    ...(cantSell(save, id, 1) ? [] : machine ? [tradeBtn(1, true)] : [tradeBtn(1, true), tradeBtn(10, true)]),
    ...(machine && own ? [] : buying ? [tooltip(el('span', { class: 'too-costly' }, 'Too Costly'), () => tip('Too Costly', [buying]))] : machine ? [tradeBtn(1, false)] : [tradeBtn(1, false), tradeBtn(10, false)]),
  ];
  return el(
    'tr',
    { class: need === 0 ? '' : need > own ? 'needed short' : 'needed enough' },
    el('th', {}, kitName(id)),
    el('td', { class: 'handwritten' }, fmtMoney(k.price)),
    el('td', { class: 'handwritten' }, amount(id, own)),
    el('td', { class: 'handwritten' }, itemUpkeep(id, own) > 0 ? fmtMoney(itemUpkeep(id, own)) : ''),
    ...(from ? [el('td', { class: 'handwritten' }, need ? `${amount(id, need)}${need > own ? '' : ' ✓'}` : '')] : []),
    el('td', { class: 'trade' }, ...buttons),
  );
}

/** What the job you came from still needs, with one button that buys it all. */
function jobBill(job: ContractJob): HTMLElement {
  const missing = kitShortfall(job.requiredKit, save.owned);
  const total = kitPrice(missing);
  const left = save.bank - total;
  const back = (cls: string): HTMLElement => button('Back to the Contract', () => go({ kind: 'contract', job }), cls);
  const line = (label: string, price: number, cls = 'bill-line'): HTMLElement => el('p', { class: `${cls} handwritten` }, el('span', {}, label), el('span', {}, fmtMoney(price)));
  const buyAll = button(
    'Buy What This Job Needs',
    () => {
      const r = buyMissing(save, job.requiredKit);
      if (r.ok) keep(r.save, `Bought Everything for ${fmtMoney(r.spent)}`);
      render();
    },
    'paper-btn main',
  );
  buyAll.disabled = left < 0;
  return el(
    'aside',
    { class: 'paper yellow bill' },
    binderClip(),
    el('h2', {}, `For the ${job.offer.route} Job`),
    el('p', {}, `${titleCase(job.work)} near ${job.offer.place}. Pays `, el('b', {}, fmtMoney(jobPay(job))), '.'),
    ...(total === 0
      ? [el('p', { class: 'bill-done' }, '✓ You Have Everything This Job Needs'), back('paper-btn main')]
      : [
          ...KIT_ITEMS.filter((id) => missing[id] > 0).map((id) => line(titleCase(plural(missing[id], KIT[id].one, KIT[id].many)), missing[id] * KIT[id].price)),
          line('Total', total, 'bill-total'),
          buyAll,
          left < 0
            ? el('p', { class: 'short' }, `You are ${fmtMoney(-left)} short. Hand in other jobs to earn it.`)
            : el('p', {}, 'You would have ', el('b', {}, fmtMoney(left)), ' left.'),
          back('text-btn'),
        ]),
  );
}

/** With no job in mind: the jobs on the board that you can't take yet, to pick one to buy for. */
function jobsToBuyFor(): HTMLElement {
  const jobs = save.board.flatMap((o) => contractJob(o) ?? []).filter((j) => !canTake(j.requiredKit, save.owned));
  return el(
    'aside',
    { class: 'paper yellow bill' },
    binderClip(),
    el('h2', {}, 'Buy for a Job'),
    el('p', {}, jobs.length ? 'Pick a job to see what it needs.' : 'You have the equipment for every job on the board.'),
    ...jobs.map((job) => {
      const b = button('', () => go({ kind: 'yard', from: job }), 'bill-job');
      b.append(
        el('span', {}, el('b', {}, titleCase(job.work)), `${shortRoute(job.offer.route)} near ${job.offer.place}`),
        el('span', { class: 'handwritten' }, fmtMoney(kitPrice(kitShortfall(job.requiredKit, save.owned)))),
      );
      return b;
    }),
    button('Back to the Job Board', () => go({ kind: 'board' }), 'text-btn'),
  );
}

const upkeepTip = (): HTMLElement =>
  tip('Upkeep', [`Keeping equipment running costs ${UPKEEP * 100}% of its price for every job you hand in, whether the job uses it or not.`, 'What you started with is free to keep.', 'It never takes your bank below zero.']);

/** One upgrade: what it does, and what it would have saved on the last job. */
function upgradeRow(id: UpgradeId): HTMLElement {
  const k = KIT[id];
  const own = save.owned[id] > 0;
  const saved = save.last?.savings?.[id] ?? 0;
  const base = k.upgradeOf as KitItemId;
  const why = cantBuy(save, id);
  const note = own ? `Upkeep ${fmtMoney(itemUpkeep(id, 1))} a Job` : saved > 0 ? `Would Have Saved ${fmtMoney(saved)} on Your Last Job` : '';
  const act = own
    ? tooltip(el('span', { class: 'tip-wrap' }, button('Sell', () => trade(id, 1, true), 'paper-btn small', { 'aria-label': `Sell ${k.label}` })), () => tip('Sell', [`Get back ${fmtMoney(sellPrice(id))} (${Math.round(SELL_BACK * 100)}% of the price).`]))
    : why
      ? tooltip(el('span', { class: 'too-costly' }, save.owned[base] > 0 ? 'Too Costly' : `Needs ${titleCase(KIT[base].label)}`), () => tip(titleCase(k.label), [why]))
      : tooltip(el('span', { class: 'tip-wrap' }, button('Buy', () => trade(id, 1, false), 'paper-btn small', { 'aria-label': `Buy ${k.label}` })), () => tip('Buy', [`Costs ${fmtMoney(k.price)}, then ${fmtMoney(itemUpkeep(id, 1))} upkeep a job.`]));
  return el(
    'tr',
    { class: own ? 'owned' : '' },
    el('th', {}, el('b', {}, titleCase(k.label)), el('p', {}, k.help), ...(note ? [el('p', { class: own ? '' : 'saves' }, note)] : [])),
    el('td', { class: 'handwritten' }, own ? '✓ Yours' : fmtMoney(k.price)),
    el('td', { class: 'trade' }, act),
  );
}

const upgradesPaper = (): HTMLElement =>
  el(
    'article',
    { class: 'paper equipment upgrades' },
    el('div', { class: 'paper-head' }, el('h2', {}, 'Upgrades')),
    el('p', {}, 'No contract asks for these. They make every job that uses them cheaper.'),
    el('table', { class: 'paper-table' }, el('tbody', {}, ...UPGRADES.map(upgradeRow))),
  );

function yardView(from?: ContractJob): HTMLElement[] {
  return [
    el('h1', { class: 'unseen' }, 'Yard'),
    el(
      'div',
      { class: 'yard' },
      el(
        'article',
        { class: 'paper equipment' },
        el('div', { class: 'paper-head' }, el('h2', {}, 'Equipment List'), el('span', { class: 'handwritten yard-note', role: 'status' }, yardNote)),
        el(
          'table',
          { class: 'paper-table kit' },
          el('thead', {}, el('tr', {}, ...['Item', 'Price', 'You Own', 'Upkeep', ...(from ? ['Job Needs'] : []), ''].map((h) => el('th', {}, h)))),
          el('tbody', {}, ...EQUIPMENT.map((id) => yardRow(id, from))),
        ),
        tooltip(el('p', { class: 'upkeep-total' }, 'Upkeep for Every Job You Hand In: ', el('b', {}, fmtMoney(upkeep(save.owned)))), upkeepTip),
      ),
      from ? jobBill(from) : jobsToBuyFor(),
      upgradesPaper(),
    ),
    el(
      'p',
      { class: 'board-foot' },
      `In a career job you can only use the equipment you own. Selling something returns ${Math.round(SELL_BACK * 100)}% of its price. What you started with can't be sold.`,
    ),
  ];
}

render();
