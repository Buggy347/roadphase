import { DIRS, dirIndex, type Level, type Rect } from '../core/model/level';
import { buildPhaseInput, planSegments, workZoneId, workZones, type Plan } from '../core/model/plan';
import {
  addPhase,
  assignZone,
  copyControl,
  coverage,
  fixedCosts,
  phaseCosts,
  movePhase,
  newPlan,
  parsePlan,
  phaseDays,
  phaseOfZone,
  removePhase,
  serializePlan,
} from '../core/model/planEdit';
import { makeConfig } from '../core/sim/config';
import { coneGaps } from '../core/sim/coneGaps';
import { FAST_MPH, HEAD_ON_GAP, headOnRisks } from '../core/sim/headOn';
import { LaneNetwork } from '../core/sim/laneNetwork';
import { Simulation } from '../core/sim/sim';
import { SHIFTS, SHIFT_KINDS, shiftOf, type ShiftKind } from '../core/model/shifts';
import { DEVICES, DEVICE_KINDS, SIGNS, SIGN_KINDS, SIGN_REACH, deviceOf, type DeviceKind, type SignKind } from '../core/model/devices';
import { groundAt, pavePolygonsUnderLane, pavingArea } from '../core/model/paving';
import { ruleProblems, unsafeProblems } from '../core/model/rules';
import { polygonArea } from '../core/geometry/polygon';
import { lineMoveLength } from '../core/model/striping';
import { mToFt, msToMph } from '../core/units';
import { level01 } from '../levels/level01';
import { level01Example } from '../levels/level01Example';
import { CATALOGUE, jobOnBoard } from '../levels/jobs';
import { KIT, KIT_ITEMS, UPGRADES, deviceItem, kitProblems, kitUse, machineMessage, phaseKit, signItem, type KitItemId, type MachineId } from '../core/career/kit';
import { handIn, handInPays, offerOf, recordPlay, upkeep, type CareerSave, type PlayResult } from '../core/career/money';
import { upgradeSavings, withUpgrades } from '../core/career/upgrades';
import { boardRng, loadCareer, planKey, saveCareer } from '../career/careerStore';
import { openTextFile, saveTextFile } from '../platform/files';
import { defaultStore } from '../platform/storage';
import { drawLabels, drawStationing, formatStation } from '../render/annotations';
import { Overview } from '../render/overview';
import { phaseBackground } from '../render/phasePattern';
import { drawRoad, signBoxes, visibleRange } from '../render/roadRenderer';
import { drawConstruction, drawCrewLabels } from '../render/construction';
import { workState } from '../render/workSteps';
import { drawQueueLengths, drawQueues, drawSpillLabels, drawTraffic } from '../render/trafficRenderer';
import { Viewport } from '../render/viewport';
import { DICE_ICON, LOCK_ICON, el, icon, section, tip, tooltip } from '../ui/dom';
import { ask, binderClip, checkBox, formNumber } from '../ui/paper';
import { titleCase } from '../ui/words';
import { PULL_OFF } from '../core/sim/pullOff';
import { refugeChance, type Baseline, type PlanScore } from '../core/scoring/score';
import { cellColor, drawCallouts, drawPlanCells } from './planWork';
import { drawConeHandles, drawMissingLines, drawPaveHandles, drawPullOffs, drawSharpShifts, drawSignHandles, drawEditorLabels, drawLaneGuides, drawSplits, drawWaitingWork, type EditorDrawState } from './overlay';
import { Drawer } from './drawer';
import { controlWords, workWords } from './phaseWords';
import { PlayRun } from './play';
import { FREE_KINDS, freeLevel, freeLevelId, freeUrl, kindOf, randomLevelId, rememberFreeLevel, versionFor, versionWords, versionsOf, type FreeKind } from './freePlay';
import { costTable, costTips, fmtShare } from './playView';
import { renderResults } from './resultsView';
import { STEP_TOOLS, nextAction, planSteps, playGaps, stepOfTool, type PlayedSoFar, type StepId, type ToolStep } from './steps';
import { PlanStore } from './store';
import { TestPanel } from './testPanel';
import { Editor, TOOL_INFO, pullOffProblem, type PaveMode, type Target, type ToolId } from './tools';
import '../ui/app.css';
import '../ui/paper.css';
import './game.css';

/**
 * The game page: plan the phasing of a road job. Split the project into
 * segments, put the work into phases, and set up each phase's lane shifts,
 * cones and crossovers, while live traffic shows how the selected phase runs.
 */

const QUEUE_EDGE = 22.5;
const STATION_EDGE = 26;
const SPEEDS = [1, 4, 16];
const WARM_UP = 60;
const TOOLS: ToolId[] = ['look', ...Object.values(STEP_TOOLS).flat()];

const fmtFt = (m: number): string => `${Math.round(mToFt(m)).toLocaleString()} ft`;
const fmtLen = (m: number): string => (mToFt(m) >= 2640 ? `${(mToFt(m) / 5280).toFixed(2)} mi` : fmtFt(m));
const fmtMoney = (n: number): string => `$${n.toLocaleString()}`;
const fmtClock = (t: number): string => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

const cfg = makeConfig();
const storage = defaultStore();
/** The contract being planned (?job=; app.ts checks it has been taken), or null in free play. */
const jobId = new URLSearchParams(location.search).get('job');
/** The career (money and equipment owned), in a career job only. */
let career: CareerSave | null = jobId !== null ? loadCareer(storage) : null;
/** The contract's job, or undefined in free play, where everything is allowed and unlimited. */
const job = career ? jobOnBoard(career.board, jobId) : undefined;
if (!job) career = null;
/** Free play: the level picked in the top bar (see freePlay.ts). */
const freeId = freeLevelId(new URLSearchParams(location.search), storage);
if (!job) {
  rememberFreeLevel(freeId, storage);
  // Put the job in the address, so Back, reload and bookmarks come back to this one.
  const q = new URLSearchParams(location.search);
  if (q.get('free') === '1' && q.get('level') !== freeId) {
    q.set('level', freeId);
    history.replaceState(history.state, '', `${location.pathname}?${q}${location.hash}`);
  }
}
/** In a career, at the prices the upgrades you own give you. */
const level: Level = job && career ? withUpgrades(job.level, career.owned) : freeLevel(freeId);
const store = new PlanStore(level, storage, job ? planKey(job.id) : undefined);

/** Where the start screen, the job board and the yard are. */
const menuUrl = location.pathname;
const boardUrl = `${location.pathname}?career=1`;
const yardUrl = `${location.pathname}?yard=1${job ? `&from=${encodeURIComponent(job.id)}` : ''}`;

/** Which machine each tool needs in a career job. */
const TOOL_MACHINE: Partial<Record<ToolId, MachineId>> = { lanes: 'lineTruck', pave: 'paver' };
const owns = (item: KitItemId): boolean => !career || career.owned[item] > 0;
/** Why a tool can't be used, or null if it can (always null in free play). */
function toolLock(t: ToolId): string | null {
  const m = TOOL_MACHINE[t];
  return m && !owns(m) ? machineMessage(m) : null;
}
/** Kit problems that stop Play in a career job. */
const kitProblemsNow = (): string[] => (career ? kitProblems(level, store.plan, career.owned) : []);
const state = {
  speed: 4,
  paused: false,
  traffic: true,
  /** The planning step whose tools are out. */
  step: 'phases' as ToolStep,
  /** The traffic tool used last, for coming back to that step. */
  trafficTool: 'cones' as ToolId,
  /** Point out missing cones and barrier: only once a test was refused for them, until they are all there. */
  showUnsafe: false,
};

/** The plan being played, if any. While set, the page is in play mode and editing is off. */
let play: PlayRun | null = null;
/** Today's traffic, measured once per session (and again if the sim settings change). */
let baselineCache: { revision: number; value: Baseline } | null = null;
/** The last finished play, and the plan it was for (so we can tell when it is out of date). */
let lastResult: { plan: string; score: PlanScore; result?: PlayResult } | null = null;

const bestKey = `best:${level.id}`;
/** The most money made so far, or null if no test has made any: in a career job on this contract, in free play on this level. */
function loadBest(): number | null {
  if (job && career) return Math.max(0, handInPays(career, job)?.earned ?? 0) || null;
  try {
    const b = JSON.parse(storage.get(bestKey) ?? 'null') as { total?: unknown } | null;
    const profit = typeof b?.total === 'number' ? level.scoring.pay - Math.round(b.total) : 0;
    return profit > 0 ? profit : null;
  } catch {
    return null;
  }
}

let net = buildNet();
let netDirty = false;
let sim = newSim();

function buildNet(): LaneNetwork {
  return new LaneNetwork(level, buildPhaseInput(level, store.plan, store.active), cfg);
}

/** Same seed every time, so differences between edits come from the edit, not the dice. */
function newSim(): Simulation {
  const s = new Simulation(net, cfg, { seed: 7, demand: [...level.demand], truckShare: level.truckShare });
  if (state.traffic) while (s.t < WARM_UP) s.step();
  return s;
}

// ---------- DOM ----------

const app = document.getElementById('app') as HTMLDivElement;
app.classList.add('game', 'desk');
const overviewCanvas = el('canvas', { id: 'overview' });
const overviewWrap = el('div', { id: 'overviewWrap' }, overviewCanvas);
const statusEl = el('div', { class: 'hint on-paper' });
const toastEl = el('div', { class: 'toast on-paper', role: 'status' });
const resultsHost = el('div', { class: 'results-host' });
/** Buttons for the traffic on the road, in its bottom right corner. */
const liveBar = el('div', { id: 'live', class: 'on-paper', role: 'group', 'aria-label': 'Traffic on the road' });
const stage = el('div', { id: 'stage' }, statusEl, liveBar, toastEl);
const clock = el('span', { class: 'clock' }, '0:00');
const pauseBtn = el('button', { class: 'btn' }, 'Pause');
const trafficBtn = el('button', { class: 'btn edit-only' }, 'Traffic');
const skipPhaseBtn = el('button', { class: 'paper-btn' }, 'Skip Phase');
const skipAllBtn = el('button', { class: 'paper-btn main' }, 'Skip to Results');
const stopBtn = el('button', { class: 'btn' }, 'Stop');
const speedBtns = SPEEDS.map((s) => el('button', { class: 'btn speed' }, `${s}×`));
const undoBtn = el('button', { class: 'bar-btn edit-only' }, 'Undo');
const redoBtn = el('button', { class: 'bar-btn edit-only' }, 'Redo');
/** A line of the Plan Menu: what it does in bold, and a plain explanation under it. */
const menuItem = <K extends 'button' | 'a'>(tag: K, label: string, about: string, attrs: Record<string, string> = {}): HTMLElementTagNameMap[K] =>
  el(tag, { class: 'menu-item', ...attrs }, el('b', {}, label), el('span', {}, about));
const saveBtn = menuItem('button', 'Save to File', 'Keep a copy to open later or share. Your plan also saves itself here as you work.');
const openBtn = menuItem('button', 'Open File', 'Load a plan you saved to a file.');
const startOverBtn = menuItem('button', 'Start Over', 'Clear this plan. Undo brings it back.');
saveBtn.addEventListener('click', () => saveTextFile(`${level.id}-plan.json`, serializePlan(store.plan)));
openBtn.addEventListener('click', () => void openPlan());
startOverBtn.addEventListener('click', () => {
  if (window.confirm('Start a new plan? Your current plan is replaced (Undo brings it back).')) store.replace(newPlan(level));
});
const sandboxLink = menuItem('a', 'Traffic Sandbox', "Watch how traffic reacts to a lane closure. There's no job and no score.", { href: './sandbox.html' });
tooltip(trafficBtn, () => tip('Live Traffic', ['Turns the traffic running through the selected phase on or off while you plan. It does not affect the score.'], 'T'));
tooltip(pauseBtn, () => tip('Pause', ['Freezes the traffic.'], 'Space'));
tooltip(skipPhaseBtn, () => tip('Skip Phase', ['Jumps to the end of the phase being tested.']));
tooltip(skipAllBtn, () => tip('Skip to Results', ['Runs the rest without showing it and goes straight to the score.']));
tooltip(stopBtn, () => tip('Stop', ['Stops the test and goes back to planning.'], 'Esc'));
speedBtns.forEach((b, i) => tooltip(b, () => tip(`${SPEEDS[i]}× Speed`, ['How fast traffic runs on screen. It does not change the result.'])));
tooltip(undoBtn, () => tip('Undo', ['Takes back the last change.'], 'Ctrl+Z'));
tooltip(redoBtn, () => tip('Redo', ['Puts back a change you undid.'], 'Ctrl+Y'));
tooltip(clock, () => tip('Traffic Clock', ['Minutes of simulated traffic so far.']));
/** Back out: a career job goes back to the job board, free play to the start screen. */
const jobsLink = el('a', { class: 'bar-btn edit-only', href: job ? boardUrl : menuUrl }, job ? '← Jobs' : '← Menu');
tooltip(jobsLink, () =>
  tip(job ? 'Back to the Job Board' : 'Back to the Menu', [
    'Your plan is saved.',
    job ? '' : 'The menu is where you pick career or free play.',
  ].filter(Boolean)),
);
/** The bank balance, in a career job. */
const bankEl = el('span', { class: 'bank' });
tooltip(bankEl, () => tip('Bank', ['Your money. Spend it on equipment in the yard.']));
function refreshBank(): void {
  bankEl.textContent = career ? `$${career.bank.toLocaleString()}` : '';
  bankEl.hidden = !career;
}
/** Free play's two lists, the kind of job and which version of it, and a button that picks for you. Each opens that level, with its own plan. */
function levelPickers(): HTMLElement[] {
  const kind = kindOf(freeId);
  const picker = (label: string, options: { id: string; label: string }[], current: string, open: (id: string) => string): HTMLSelectElement => {
    const s = el('select', { class: 'level-pick edit-only', 'aria-label': label }, ...options.map((o) => el('option', { value: o.id }, titleCase(o.label))));
    s.value = current;
    s.addEventListener('change', () => {
      const id = open(s.value);
      // If the browser's Back button brings this page back as it was, the list should still say what is on it.
      s.value = current;
      location.assign(freeUrl(id, location.pathname));
    });
    return s;
  };
  const kinds = picker('Kind of job', FREE_KINDS, kind, (k) => versionFor(k as FreeKind, storage));
  tooltip(kinds, () => tip('Pick a Job', ['The kind of road work to plan. Each job keeps its own plan.']));
  const random = el('button', { class: 'bar-btn icon-btn edit-only', 'aria-label': 'Random job' }, icon(DICE_ICON));
  random.addEventListener('click', () => location.assign(freeUrl(randomLevelId(freeId), location.pathname)));
  tooltip(random, () => tip('Random Job', ['Opens a random job. Your plan here is kept.']));
  const versions = versionsOf(kind);
  if (versions.length === 0) return [kinds, random];
  const version = picker('Version of the job', versions.map((v, i) => ({ id: v.id, label: `#${i + 1}: ${versionWords(v.spec)}` })), freeId, (id) => id);
  tooltip(version, () => tip(`This one: ${versionWords(versions.find((v) => v.id === freeId)!.spec)}`, ['Other versions are the same kind of job with a different length, traffic or speed limit. Career contracts use these versions too.']));
  return [kinds, version, random];
}

/** Things you do with the whole plan, under one button in the top bar. */
const menuBtn = el('button', { class: 'bar-btn', 'aria-expanded': 'false', 'aria-haspopup': 'true' }, 'Plan Menu');
// The sandbox is only in free play: in a career it could be taken for part of the job.
const planMenu = el('div', { class: 'paper plan-menu' }, saveBtn, openBtn, startOverBtn, ...(job ? [] : [sandboxLink]));
planMenu.hidden = true;
function toggleMenu(open: boolean): void {
  planMenu.hidden = !open;
  menuBtn.setAttribute('aria-expanded', String(open));
  if (open) saveBtn.focus();
}
menuBtn.addEventListener('click', () => toggleMenu(planMenu.hidden));
planMenu.addEventListener('click', () => toggleMenu(false));
document.addEventListener('pointerdown', (e) => {
  if (!planMenu.hidden && !(e.target as HTMLElement).closest('.menu-wrap')) toggleMenu(false);
});

/** What the job asks for, and in a career the equipment the plan needs. */
const aboutBtn = el('button', { class: 'bar-btn edit-only' }, 'About This Job');
aboutBtn.addEventListener('click', () => drawer.toggle('job'));

/** Pause, speed and stop, in the top bar while a plan is tested. */
const testControls = el('span', { class: 'test-controls play-only' });

const topbar = el(
  'header',
  { id: 'topbar' },
  jobsLink,
  // In free play the lists say which job it is; while a plan plays they are hidden and the name stands in.
  el('strong', { class: `level-name${job ? '' : ' play-only'}`, title: titleCase(job ? job.title : level.name) }, titleCase(job ? `${job.offer.route}: ${job.work}` : `Free play: ${level.name}`)),
  ...(job ? [] : levelPickers()),
  aboutBtn,
  testControls,
  el('span', { class: 'spacer' }),
  undoBtn,
  redoBtn,
  el('span', { class: 'menu-wrap edit-only' }, menuBtn, planMenu),
  bankEl,
);
/** Opens the live traffic numbers. */
const numbersBtn = el('button', { class: 'btn edit-only' }, 'Numbers');
numbersBtn.addEventListener('click', () => drawer.toggle('traffic'));
tooltip(numbersBtn, () => tip('Traffic Numbers', ['How many vehicles get through, how long the lines of cars are, and the delay per driver.']));
const speedGroup = el('span', { class: 'group' }, ...speedBtns);

/** Pause and speed are the same buttons in both places: on the road while planning, in the top bar while testing. */
function placeControls(testing: boolean): void {
  if (testing) testControls.append(pauseBtn, speedGroup, stopBtn);
  else liveBar.append(trafficBtn, pauseBtn, speedGroup, clock, numbersBtn);
}
placeControls(false);

// The tools, on a paper strip above the road: Look, and those of the step you are on.
const toolStrip = el('nav', { id: 'tools', 'aria-label': 'Tools' });
const toolBtns = new Map<ToolId, HTMLButtonElement>();
for (const t of TOOLS) {
  const info = TOOL_INFO[t];
  const b = el('button', { class: 'tool-btn', 'aria-label': `${info.label} (${info.key})` }, icon(info.icon), el('span', { class: 'tool-label' }, info.label));
  tooltip(b, () => toolTip(t));
  b.addEventListener('click', () => setTool(t));
  toolBtns.set(t, b);
  toolStrip.append(b);
}

/** What to do with the selected tool, and its options, beside the tools. */
const toolbar = el('div', { id: 'toolbar' });

/** The steps of the job on a clipboard, with what the plan costs so far and the one button that always says what comes next. */
const stepList = el('ol', { class: 'steps' });
const costNow = el('div', { class: 'cost-now' });
const nextBtn = el('button', { class: 'paper-btn main' });
const handInBtn = el('button', { class: 'paper-btn' });
const clipboard = el(
  'section',
  { class: 'clipboard edit-only', 'aria-label': 'To do' },
  binderClip(),
  el('div', { class: 'paper' }, el('h2', {}, 'To Do'), stepList, costNow, nextBtn, handInBtn),
);

/** The phases side by side, in the order they are built. */
const phaseRow = el('section', { id: 'phases', class: 'edit-only', 'aria-label': 'Phases' });
const testPanel = new TestPanel(skipPhaseBtn, skipAllBtn);

// ---------- the details drawer ----------

const phaseBox = el('div');
const workBox = el('div');
const costBox = el('div');
const fixBox = el('div');
/** Career jobs: what the plan needs against what you own. */
const kitBox = el('div');
/** The same list again, under the job's description. */
const jobKitBox = el('div');
const liveBox = el('div');

const drawer = new Drawer(
  {
    phase: { title: () => `${store.phase.name} Details`, body: phaseBox },
    work: { title: () => 'List of the Work', body: workBox },
    costs: { title: () => 'Cost Details', body: costBox },
    traffic: { title: () => `Live Traffic, ${store.phase.name}`, body: liveBox },
    job: { title: () => 'About This Job', body: el('div', {}, el('p', { class: 'brief' }, level.brief), ...(job ? [section('Equipment', jobKitBox)] : [])) },
    kit: { title: () => 'Equipment', body: kitBox },
    fix: { title: () => 'Fix Before Testing', body: fixBox },
  },
  () => {
    app.classList.toggle('with-drawer', drawer.current !== null);
    aboutBtn.setAttribute('aria-expanded', String(drawer.current === 'job'));
    numbersBtn.classList.toggle('active', drawer.current === 'traffic');
  },
);

app.append(
  topbar,
  el('div', { id: 'strip', class: 'paper on-paper edit-only' }, toolStrip, toolbar),
  el('section', { id: 'road', 'aria-label': 'The road' }, overviewWrap, stage, drawer.root),
  el('div', { id: 'bottom' }, phaseRow, testPanel.root),
  clipboard,
  resultsHost,
);

const viewport = new Viewport(stage);
const cam = viewport.cam;

const overview = new Overview(overviewCanvas);

let toastTimer = 0;
function message(text: string): void {
  toastEl.textContent = text;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toastEl.classList.remove('show'), 3500);
}

const editor = new Editor({ level, cfg, store, cam, net: () => net, message, locked: toolLock });
viewport.tool = editor.pointer;
viewport.insetRight = () => drawer.root.offsetWidth;

// ---------- names ----------

function laneName(id: string): string {
  const def = level.lanes.find((l) => l.id === id);
  if (!def) return id;
  const same = level.lanes.filter((l) => l.dir === def.dir).sort((a, b) => Math.abs(a.d) - Math.abs(b.d));
  const rank = same.indexOf(def);
  const pos = same.length === 2 ? ['inside', 'outside'][rank] : `lane ${rank + 1}`;
  return `${level.directionNames[dirIndex(def.dir)].toLowerCase()} ${pos} lane`;
}

function describe(t: Target | null): string {
  if (!t) return '';
  switch (t.kind) {
    case 'newSplit':
      return `Click to split the project at ${formatStation(t.s)}.`;
    case 'split':
      return `Split at ${formatStation(store.plan.splits[t.index])}. Drag to move it, right-click to remove it.`;
    case 'zone': {
      const z = workZones(level, store.plan).find((w) => w.id === t.id);
      const item = z && level.workItems.find((w) => w.id === z.itemId);
      if (!z || !item) return '';
      const p = phaseOfZone(store.plan, z.id);
      const where = p < 0 ? 'not in any phase yet' : `in Phase ${p + 1}`;
      const action = p === store.active ? 'Click to take it out' : `Click to put it in Phase ${store.active + 1}`;
      return `${item.label}, ${formatStation(z.rect.sMin)} to ${formatStation(z.rect.sMax)} (${fmtLen(z.length)}, ${plural(Math.ceil(z.length / item.ratePerDay), 'day')}): ${where}. ${action}.`;
    }
    case 'pin':
      return 'Drag the pin sideways to shift the lane. Right-click removes it.';
    case 'lane':
      return `Click to pin the ${laneName(t.laneId)}, then drag to shift it.`;
    case 'cone':
      return t.end ? 'Drag to move this end of the line. Right-click removes the line.' : 'Drag to move this line. Right-click removes it.';
    case 'sign':
      return 'Click to select the sign, drag to move it, right-click to remove it.';
    case 'pave':
      if (editor.paveMode === 'bay') return 'Drag to move the pull-off. Right-click removes it.';
      return t.corner !== null
        ? 'Drag to move this corner. Right-click removes it.'
        : 'Click to select this paving. Right-click removes it.';
  }
}

// ---------- live traffic numbers ----------

/** The live traffic table: rows are built once and their numbers updated, so tooltips stay put. */
const LIVE_ROWS: { label: string; tip: string[] }[] = [
  { label: 'Getting Through', tip: ['Vehicles per hour leaving the far end of the work area, averaged over the last 5 minutes. If this is well below the traffic arriving, a queue is building.'] },
  { label: 'Queue Now', tip: ['How far back slow or stopped traffic reaches right now, measured from the start of the slowdown.'] },
  { label: 'Longest Queue', tip: ['The longest the queue has been since traffic started.'] },
  { label: 'Average Delay', tip: ['Average extra time each driver has lost so far compared with driving at the speed limit.'] },
  { label: 'Status', tip: ['GRIDLOCK means traffic has stopped getting through. A phase that gridlocks fails when you test the plan.'] },
];
const liveCells = LIVE_ROWS.map(() => [el('td'), el('td')] as const);
const liveOff = el('tr', {}, el('th', { colspan: '3' }, 'Traffic is off. Press Traffic (T) to run it.'));
const liveBody = el(
  'tbody',
  {},
  ...LIVE_ROWS.map((r, i) => el('tr', {}, tooltip(el('th', {}, r.label), () => tip(r.label, r.tip), 'left'), ...liveCells[i])),
  liveOff,
);

/** A button on one of the papers. A `title` attribute becomes a styled tooltip. */
function button(label: string, onClick: () => void, attrs: Record<string, string> = {}): HTMLButtonElement {
  const { title, ...rest } = attrs;
  const b = el('button', { class: 'btn', ...rest }, label);
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    onClick();
  });
  if (title) tooltip(b, title);
  return b;
}

/** Grey out a button that needs a machine you don't own (it still says why when pressed). */
function lockable(b: HTMLButtonElement, locked: boolean): HTMLButtonElement {
  if (locked) {
    b.classList.add('locked');
    b.setAttribute('aria-disabled', 'true');
    b.prepend(icon(LOCK_ICON));
  }
  return b;
}

/**
 * A row of buttons where one is picked (like a radio group). An option with `locked` set
 * (a career job without the machine for it) looks greyed out and says why when pressed.
 */
function seg<T extends string>(options: { value: T; label: string; tip: () => Node | string; locked?: string | null }[], current: T, pick: (v: T) => void): HTMLElement {
  return el(
    'span',
    { class: 'seg', role: 'radiogroup' },
    ...options.map((o) => {
      const b = el('button', { class: `btn${o.value === current ? ' active' : ''}${o.locked ? ' locked' : ''}`, role: 'radio', 'aria-checked': String(o.value === current) }, ...(o.locked ? [icon(LOCK_ICON)] : []), o.label);
      if (o.locked) b.setAttribute('aria-disabled', 'true');
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        if (o.locked) message(o.locked);
        else pick(o.value);
      });
      return tooltip(b, o.locked ? () => withLock(o.tip(), o.locked as string) : o.tip);
    }),
  );
}

/** A tooltip with a line saying what to buy added at the end. */
function withLock(content: Node | string, lock: string): HTMLElement {
  return el('div', {}, typeof content === 'string' ? el('p', {}, content) : content, el('p', { class: 'tip-lock' }, icon(LOCK_ICON), lock));
}

function toolTip(t: ToolId): HTMLElement {
  const info = TOOL_INFO[t];
  const body = tip(info.label, [info.what, info.steps], info.key);
  const lock = toolLock(t);
  return lock ? withLock(body, lock) : body;
}

/** Grey out the tools the career job has no machine for (nothing changes in free play). */
function refreshLocks(): void {
  toolBtns.forEach((b, t) => {
    const locked = toolLock(t) !== null;
    b.classList.toggle('locked', locked);
    b.querySelector('.lock')?.remove();
    if (locked) {
      const lock = icon(LOCK_ICON);
      lock.classList.add('lock');
      b.append(lock);
    }
    if (locked) b.setAttribute('aria-disabled', 'true');
    else b.removeAttribute('aria-disabled');
  });
  if (toolLock(editor.tool)) setTool('work');
}

/** The live numbers are built once and updated in place. */
function buildLiveBox(): void {
  liveBox.append(
    el(
      'table',
      { class: 'readout' },
      el('thead', {}, el('tr', {}, el('th'), ...level.directionNames.map((d) => el('th', {}, d)))),
      liveBody,
    ),
    el('p', { class: 'muted' }, 'This is the busiest hour of the day, in the phase you picked. Point at a name to see what it means.'),
  );
}

async function openPlan(): Promise<void> {
  const file = await openTextFile();
  if (!file) return;
  try {
    const plan = parsePlan(file.text, level);
    state.showUnsafe = false;
    store.replace(plan);
    message(`Opened ${file.name}.`);
  } catch (err) {
    message(`Could not open ${file.name}: ${(err as Error).message}`);
  }
}

// ---------- play ----------

/** The unfinished things the player chose to play with anyway, so the same warning does not come up twice. */
let playedAnyway = '';

/** Play, unless the plan breaks a rule. An unfinished plan gets a warning first (not when a link asked for the play). */
function startPlay(warn = true): void {
  if (document.querySelector('dialog[open]')) return;
  const problems = buildProblems(true);
  if (problems.length) {
    state.showUnsafe = unsafeNow().length > 0;
    refreshPanel();
    ask("This Plan Can't Be Built Yet", [el('ul', {}, ...problems.map((p) => el('li', {}, p)))], { label: 'Go Fix It', run: () => drawer.open('fix') });
    return;
  }
  const gaps = playGaps(level, store.plan);
  if (warn && gaps.length && gaps.join() !== playedAnyway) {
    ask(
      'This Plan Is Not Finished',
      [el('ul', {}, ...gaps.map((g) => el('li', {}, g))), el('p', {}, 'If you test it now, it will probably fail or cost more.')],
      { label: 'Keep Planning', run: doNext },
      {
        label: 'Test Anyway',
        run: () => {
          playedAnyway = gaps.join();
          startPlay();
        },
      },
    );
    return;
  }
  editor.cancelDrag();
  editor.hover = null;
  resultsHost.replaceChildren();
  toastEl.classList.remove('show');
  const cached = baselineCache && baselineCache.revision === cfg.revision ? baselineCache.value : null;
  play = new PlayRun(level, store.plan, cfg, cached, (b) => (baselineCache = { revision: cfg.revision, value: b }));
  viewport.tool = null;
  document.body.classList.remove('showing-results');
  document.body.classList.add('playing');
  placeControls(true);
  drawer.close();
  if (state.paused) togglePause();
  refreshPlay();
}

/** Leave play mode (from the Stop button, Escape, or the results card). */
function stopPlay(): void {
  play = null;
  resultsHost.replaceChildren();
  viewport.tool = editor.pointer;
  document.body.classList.remove('playing', 'showing-results');
  placeControls(false);
  refreshPanel();
}

function finishPlay(p: PlayRun): void {
  const score = p.score as PlanScore;
  const planJson = JSON.stringify(p.plan);
  let result: PlayResult | undefined;
  if (job) {
    // Note the play on the contract. Read the career again first, in case the yard changed it in another tab.
    const now = loadCareer(storage);
    const r = recordPlay(now, job, score, upgradeSavings(level, p.plan, now.owned));
    career = r.save;
    saveCareer(storage, career);
    result = r.result;
    refreshBank();
  } else if (score.passed && score.profit > (loadBest() ?? 0)) storage.set(bestKey, JSON.stringify({ total: score.costs.total }));
  lastResult = { plan: planJson, score, ...(result ? { result } : {}) };
  showResults(score, p.plan, result);
}

/** What your equipment costs to keep, for each job handed in (nothing in free play). */
const upkeepNow = (): number => (career ? upkeep(career.owned) : 0);

/** What handing the contract in would pay now (below zero: a loss), or null when it can't be (free play, or no test works yet). */
const handInWorth = (): number | null => (job && career ? (handInPays(career, job)?.earned ?? null) : null);

/** Hand the contract in, asking first if that would lose money. */
function askHandIn(): void {
  const pays = handInWorth() ?? 0;
  if (pays >= 0) return handInJob();
  ask(
    `Lose ${fmtMoney(-pays)}?`,
    [el('p', {}, `Your cheapest test costs more than this job makes. ${fmtMoney(-pays)} comes out of your bank, which never goes below zero.`), el('p', {}, 'You can still make the plan cheaper and test it again.')],
    { label: 'Keep Planning', run: () => {} },
    { label: 'Hand In at a Loss', run: handInJob },
  );
}

/** Hand the contract in: get paid for its best play, and go back to the job board. */
function handInJob(): void {
  if (!job) return;
  const r = handIn(loadCareer(storage), job, CATALOGUE, boardRng());
  if (r) {
    saveCareer(storage, r.save);
    // The contract is gone for good, and its plan with it.
    storage.remove(planKey(job.id));
  }
  location.assign(boardUrl);
}

function showResults(score: PlanScore, plan: Plan, result?: PlayResult): void {
  resultsHost.replaceChildren(
    renderResults(level, plan, score, loadBest(), {
      back: stopPlay,
      again: () => startPlay(false),
      ...(handInWorth() !== null ? { handIn: askHandIn } : {}),
    }, job && result ? { number: formNumber(job.offer), result, upkeep: upkeepNow() } : undefined),
  );
  resultsHost.scrollTop = 0;
  document.body.classList.add('showing-results');
}

function refreshPlay(): void {
  if (!play) return;
  testPanel.update(play, upkeepNow());
  const done = play.stage === 'done';
  skipPhaseBtn.disabled = done || play.stage !== 'phase' || play.skipping !== null;
  skipAllBtn.disabled = done || play.skipping === 'all';
}

skipPhaseBtn.addEventListener('click', () => {
  // The comparison run always goes by fast, so there is only something to skip during a phase.
  if (play?.stage === 'phase' && !play.skipping) play.skipping = 'phase';
});
skipAllBtn.addEventListener('click', () => {
  if (play && play.stage !== 'done') play.skipping = 'all';
});
stopBtn.addEventListener('click', stopPlay);

/** Which phase was last on screen, so a new phase drops the cone line selection. */
let shownActive = -1;

function refreshPanel(): void {
  if (store.active !== shownActive) {
    editor.selectedCone = null;
    editor.selectedSign = null;
    editor.selectedPave = null;
    shownActive = store.active;
  }
  if (editor.selectedCone !== null && editor.selectedCone >= store.phase.control.cones.length) editor.selectedCone = null;
  if (editor.selectedSign !== null && editor.selectedSign >= (store.phase.control.signs?.length ?? 0)) editor.selectedSign = null;
  if (editor.selectedPave !== null && editor.selectedPave >= store.phase.control.paving.length) editor.selectedPave = null;
  refreshPhaseCards();
  refreshCostNow();
  refreshPhaseBox();
  refreshWorkBox();
  refreshCostBox();
  refreshKitBox();
  refreshFixBox();
  drawer.refresh();
  renderToolOptions();
  refreshSteps();
  undoBtn.disabled = !store.canUndo;
  redoBtn.disabled = !store.canRedo;
}

// ---------- the steps ----------

function playedSoFar(): PlayedSoFar {
  return {
    problems: buildProblems().length,
    last: lastResult ? { profit: lastResult.score.profit - upkeepNow(), passed: lastResult.score.passed, current: lastResult.plan === JSON.stringify(store.plan) } : null,
    best: loadBest(),
  };
}

function refreshSteps(): void {
  const played = playedSoFar();
  stepList.replaceChildren(
    ...planSteps(level, store.plan, played).map((s) => {
      const here = s.id === state.step;
      const b = el('button', { class: `step${here ? ' here' : ''}`, 'aria-label': `${s.label}. ${s.detail}${s.done ? ', done' : ''}`, ...(here ? { 'aria-current': 'step' } : {}) }, checkBox(s.done), el('b', {}, s.label), el('span', {}, s.detail));
      b.addEventListener('click', () => openStep(s.id));
      return el('li', {}, tooltip(b, () => tip(s.label, [STEP_ABOUT[s.id]]), 'left'));
    }),
  );
  nextBtn.textContent = nextAction(level, store.plan, played, state.step).label;
  const pays = handInWorth();
  handInBtn.hidden = pays === null;
  handInBtn.textContent = pays !== null && pays < 0 ? `Hand In, Lose ${fmtMoney(-pays)}` : `Hand In, Get ${fmtMoney(pays ?? 0)}`;
}

const STEP_ABOUT: Record<StepId, string> = {
  phases: 'Add a phase for each stage of the job. The phases are built one after another.',
  assign: 'Put every piece of work into a phase.',
  traffic: 'In each phase, guide traffic past the work with cones, signs and moved lanes. You can also split the road here, to build one stretch at a time.',
  play: 'Run every phase with traffic, then add up what the whole plan costs.',
  results: 'What the plan cost and how much money you make.',
};

/** Go to a step from the list. Any step can be opened at any time. */
function openStep(id: StepId): void {
  if (id === 'play') startPlay();
  else if (id === 'results') {
    if (lastResult) showResults(lastResult.score, JSON.parse(lastResult.plan) as Plan, lastResult.result);
    else message('Test your plan first. Then the results show here.');
  } else if (id === 'phases') {
    // Phases are added with the button beside their cards, so this step has no tool of its own.
    state.step = 'phases';
    setTool('look');
  } else setTool(id === 'traffic' ? state.trafficTool : 'work');
}

/** Show the middle of a piece of work on the road. */
function showZone(zoneId: string): void {
  const z = workZones(level, store.plan).find((w) => w.id === zoneId);
  if (z) viewport.centerOn(net.centerline.toWorld((z.rect.sMin + z.rect.sMax) / 2, 0));
}

/** The main button: go to whatever the plan needs next. */
function doNext(): void {
  const a = nextAction(level, store.plan, playedSoFar(), state.step);
  if (a.kind === 'place') {
    setTool('work');
    showZone(a.zone);
    message(`Click the outlined work to put it in ${store.phase.name}.`);
  } else if (a.kind === 'traffic') {
    store.setActive(a.phase);
    setTool(toolLock(state.trafficTool) ? 'cones' : state.trafficTool);
    showZone(store.phase.workZoneIds[0]);
    message(`Guide traffic past the work in ${store.phase.name}.`);
  } else if (a.kind === 'fix') drawer.open('fix');
  else openStep(a.kind === 'results' ? 'results' : 'play');
}

nextBtn.addEventListener('click', doNext);
handInBtn.addEventListener('click', askHandIn);
tooltip(nextBtn, () => tip('What to Do Next', ['Takes you to the next thing this plan needs. Once the plan is ready, this tests it.']), 'left');
tooltip(handInBtn, () => tip('Hand In the Contract', ['Pays for your best result, even if you have changed the plan since.', 'The contract then leaves the job board and new ones come up.']), 'left');

// ---------- equipment (career jobs) ----------

/** What the plan needs (the most any phase with work uses) against what you own. */
function refreshKitBox(): void {
  if (!career) return;
  const owned = career.owned;
  const use = kitUse(level, store.plan);
  const items = KIT_ITEMS.filter((id) => use[id].n > 0);
  const rows = items.map((id) => {
    const k = KIT[id];
    const u = use[id];
    const ok = u.n <= owned[id];
    const fmt = (n: number): string => (k.kind === 'machine' ? (n > 0 ? 'Yes' : 'No') : n.toLocaleString());
    const phaseName = store.plan.phases[u.phase]?.name ?? '';
    const why = k.kind === 'machine' ? `${phaseName} needs it, for ${k.unlocks}.` : `${phaseName} uses the most: ${u.n.toLocaleString()}.`;
    return el(
      'tr',
      {},
      tooltip(el('th', {}, titleCase(k.label)), () => tip(titleCase(k.label), [k.help, why, `You own ${fmt(owned[id])}.`, ok ? '' : 'Buy more in the yard, or change the plan.'].filter(Boolean)), 'left'),
      el('td', { class: ok ? 'good' : 'bad' }, fmt(u.n)),
      el('td', { class: ok ? 'good' : 'bad' }, fmt(owned[id])),
    );
  });
  const parts = (): HTMLElement[] => [
    items.length
      ? el('table', { class: 'readout kit' }, el('thead', {}, el('tr', {}, el('th'), el('th', {}, 'Needs'), el('th', {}, 'You Own'))), el('tbody', {}, ...rows))
      : el('p', { class: 'muted' }, 'Nothing yet. Equipment is counted in the phases that have work.'),
    el('p', { class: 'muted' }, 'Equipment moves from phase to phase, so each number is the most any one phase uses. You can draw with more than you own, but you need all of it to test the plan.'),
    yardButton(),
  ];
  kitBox.replaceChildren(...parts());
  jobKitBox.replaceChildren(...parts());
}

const yardButton = (): HTMLElement => el('div', { class: 'row' }, tooltip(el('a', { class: 'btn', href: yardUrl }, 'Go to the Yard'), () => tip('Yard', ['Buy and sell equipment. Your plan is saved.'])));

/**
 * "34 of 150 Cones": the selected phase against what you own (career jobs only). Opens the equipment list.
 * Leaves out what the phase doesn't use, except `always`. With `only`, shows just that and what there is too much of.
 */
function countWords(items: KitItemId[], always: KitItemId, only = false): Node[] {
  if (!career) return [];
  const owned = career.owned;
  const use = phaseKit(level, store.phase);
  return items
    .filter((id) => id === always || (only ? use[id] > owned[id] : use[id] > 0))
    .map((id) => {
      const over = use[id] > owned[id];
      const k = KIT[id];
      const b = el('button', { class: `text-btn count${over ? ' bad' : ''}` }, `${over ? '✗ ' : ''}${use[id].toLocaleString()} of ${owned[id].toLocaleString()} ${titleCase(k.many)}`, ...(over ? [el('span', { class: 'wide-only' }, ', Too Many')] : []));
      b.addEventListener('click', () => drawer.toggle('kit'));
      return tooltip(b, () =>
        tip(titleCase(k.label), [
          `${store.phase.name} uses ${use[id].toLocaleString()}. You own ${owned[id].toLocaleString()}.`,
          k.spacing ? `A line uses one every ${Math.round(mToFt(k.spacing))} ft.` : '',
          over ? 'You need to own enough before you can test the plan. Buy more in the yard, or use fewer.' : 'Every phase can use all of your equipment.',
          'Click for the equipment list.',
        ].filter(Boolean)),
      );
    });
}

// ---------- phase cards ----------

/** Everything about a phase, for pointing at its card: the card itself only has room for the main things. */
function phaseTip(i: number): HTMLElement {
  const plan = store.plan;
  const p = plan.phases[i];
  const shift = SHIFTS[shiftOf(p)];
  const fact = (name: string, value: string): HTMLElement => el('tr', {}, el('th', {}, name), el('td', {}, value));
  return tip(p.name, [
    el(
      'table',
      { class: 'facts' },
      el(
        'tbody',
        {},
        fact('Work', workWords(level, plan, i) || 'None Yet'),
        fact('Takes', plural(phaseDays(level, plan, i), 'Working Day')),
        fact('Setup and Wages', fmtMoney(phaseCosts(level, plan, i).setup + phaseCosts(level, plan, i).crews)),
        fact('Work Hours', SHIFT_SHORT[shiftOf(p)]),
        fact('Speed Limit', `${p.control.speedLimitMph ?? Math.round(msToMph(level.speedLimit))} mph`),
        fact('Traffic Control', controlWords(p) || 'None Yet'),
      ),
    ),
    shift.crew !== 1 ? `Crews get ${Math.round(shift.crew * 100)}% of a normal day's work done.` : '',
    `${i === store.active ? 'You are working on this phase.' : 'Click to work on this phase.'} "More Details" changes it.`,
  ], `${i + 1}`);
}

/** Which phase was last scrolled into view. */
let cardInView = -1;

function refreshPhaseCards(): void {
  const plan = store.plan;
  const scrolled = phaseRow.scrollLeft;
  const cards = plan.phases.map((p, i) => {
    const active = i === store.active;
    const days = phaseDays(level, plan, i);
    const shift = shiftOf(p);
    const takes = !days ? '' : `${plural(days, shift === 'night' ? 'Night' : 'Day')}${shift === 'allDay' ? ', 24 h' : ''}`;
    const pick = el('button', { class: 'phase-pick', ...(active ? { 'aria-current': 'true' } : {}) }, el('span', { class: 'swatch', style: `background:${phaseBackground(i)}` }), el('b', {}, p.name), el('span', { class: 'handwritten' }, takes));
    const details = el('button', { class: 'text-btn', 'aria-label': `${p.name} details` }, 'More Details');
    details.addEventListener('click', () => {
      if (active) return drawer.toggle('phase');
      store.setActive(i);
      drawer.open('phase');
    });
    const card = el(
      'article',
      { class: `phase-card paper${active ? ' active' : ' yellow'}` },
      pick,
      el('div', { class: 'phase-work' }, el('span', {}, workWords(level, plan, i) || 'No Work Yet'), details),
    );
    card.addEventListener('click', (e) => {
      if (e.target !== details) store.setActive(i);
    });
    return tooltip(card, () => phaseTip(i), 'above');
  });
  const add = el('button', { class: 'add-phase' }, '+ Add a Phase');
  add.addEventListener('click', () => {
    store.edit((pl) => {
      store.active = addPhase(pl, store.active);
    });
    openStep('phases');
  });
  tooltip(add, () => tip('Add a Phase', [`Adds an empty phase after ${store.phase.name}.`, 'To start from the same traffic control, open the details of a phase instead.']), 'above');
  phaseRow.replaceChildren(...cards, add);
  phaseRow.scrollLeft = scrolled;
  if (cardInView !== store.active) {
    cardInView = store.active;
    const card = cards[store.active];
    const left = card.offsetLeft;
    if (left < phaseRow.scrollLeft + 12) phaseRow.scrollLeft = left - 12;
    else if (left + card.offsetWidth > phaseRow.scrollLeft + phaseRow.clientWidth - 12) phaseRow.scrollLeft = left + card.offsetWidth - phaseRow.clientWidth + 12;
  }
}

/**
 * Everything that stops the plan being played: shifts too sharp to build, fast opposing lanes with no barrier between, closed lanes with no cones along them, work out of order, and in a career job, equipment you don't own.
 * While planning, missing barrier and cones are left out until a test has been refused for them.
 */
const buildProblems = (unsafe = state.showUnsafe): string[] => [...ruleProblems(level, store.plan, playablePhaseIndexes(), unsafe), ...kitProblemsNow()];
/** Just the missing barrier and cones. */
const unsafeNow = (): string[] => unsafeProblems(level, store.plan, playablePhaseIndexes());

/** The list of those, kept up to date while they are being fixed. */
function refreshFixBox(): void {
  const problems = buildProblems();
  fixBox.replaceChildren(
    ...(problems.length
      ? [el('p', {}, 'Fix these before you test the plan. The list gets shorter as you go.'), el('ul', { class: 'fix-list' }, ...problems.map((p) => el('li', {}, p))), ...(kitProblemsNow().length ? [yardButton()] : [])]
      : [el('p', { class: 'ok' }, 'Nothing left to fix.')]),
  );
}

const playablePhaseIndexes = (): number[] => store.plan.phases.flatMap((p, i) => (p.workZoneIds.length > 0 ? [i] : []));

// ---------- phase details ----------

const SHIFT_SHORT: Record<ShiftKind, string> = { day: 'Day', night: 'Night', allDay: '24 Hours' };

function shiftTip(k: ShiftKind): HTMLElement {
  const s = SHIFTS[k];
  const extra = s.premium ? level.costs.nightPremium : 0;
  const more = extra > 0 ? ` (${Math.round(extra * 100)}% more than by day)` : '';
  return tip(s.label, [
    'Lanes are only closed while the crew is working.',
    [
      s.crew === 1 ? "A normal day's work gets done each day." : `Crews get ${Math.round(s.crew * 100)}% of a normal day's work done each day.`,
      `Setup costs ${fmtMoney(level.costs.setupPerPhase * (1 + extra))}, and each crew ${fmtMoney(level.costs.crewPerDay * s.wages * (1 + extra))} a day${more}.`,
      k === 'day' ? 'Works through the busy daytime traffic, including rush hour.' : k === 'night' ? 'Night traffic is lighter, so closures cause less delay.' : 'Finishes soonest, but lanes stay closed through every rush hour.',
    ],
  ]);
}

/** When this phase's crew works: nights avoid the traffic but cost more and go slower. */
function shiftRow(): HTMLElement {
  const label = tooltip(el('span', { class: 'setting-name' }, 'Work Hours'), () =>
    tip('Work Hours', ['When the crew works. Point at a choice for details.']),
  );
  return el(
    'div',
    { class: 'setting' },
    label,
    seg(
      SHIFT_KINDS.map((k) => ({ value: k, label: SHIFT_SHORT[k], tip: () => shiftTip(k), locked: k !== 'day' && !owns('lightTowers') ? machineMessage('lightTowers') : null })),
      shiftOf(store.phase),
      (v) =>
        store.edit(() => {
          if (v === 'day') delete store.phase.shift;
          else store.phase.shift = v;
        }),
    ),
  );
}

/** The posted limit over this phase's work stretch. Lower is safer but slower. */
function speedLimitRow(): HTMLElement {
  const normal = Math.round(msToMph(level.speedLimit));
  const select = el('select');
  const options = [normal, 55, 50, 45, 40, 35, 30, 25];
  for (const mph of options) select.append(el('option', { value: String(mph) }, mph === normal ? `${mph} mph (normal)` : `${mph} mph`));
  select.value = String(store.phase.control.speedLimitMph ?? normal);
  select.addEventListener('change', () => {
    const mph = Number(select.value);
    store.edit(() => {
      if (mph === normal) delete store.phase.control.speedLimitMph;
      else store.phase.control.speedLimitMph = mph;
    });
  });
  const speedTip = (): HTMLElement =>
    tip('Speed Limit', [
      'The speed limit posted over the work in this phase.',
      ['Slower traffic brakes hard less often and is less dangerous to workers.', 'It also adds to the delay cost.'],
      'A reduced speed sign (Signs tool) starts the lower limit ahead of the work.',
    ]);
  tooltip(select, speedTip);
  return el('div', { class: 'setting' }, tooltip(el('span', { class: 'setting-name' }, 'Speed Limit'), speedTip), select);
}

/** One line of the phase summary, with a button that picks the tool that edits it. */
function summaryRow(label: string, value: string, tool: ToolId, extra: HTMLElement | null = null): HTMLElement {
  const info = TOOL_INFO[tool];
  const go = el('button', { class: 'btn small', 'aria-label': `${info.label} tool` }, icon(info.icon));
  go.addEventListener('click', (e) => {
    e.stopPropagation();
    setTool(tool);
  });
  tooltip(go, () => tip(`Edit with the ${info.label} tool`, [info.what], info.key), 'left');
  return el('div', { class: 'summary-row' }, el('span', { class: 'muted' }, label), el('span', { class: 'grow' }, value), ...(extra ? [extra] : []), go);
}

function refreshPhaseBox(): void {
  const ctrl = store.phase.control;
  const i = store.active;
  const last = store.plan.phases.length - 1;
  const lineFeet = ctrl.cones.reduce((sum, c) => sum + mToFt(Math.hypot(c.b.s - c.a.s, c.b.d - c.a.d)), 0);
  const byDevice = DEVICE_KINDS.map((k) => [k, ctrl.cones.filter((c) => deviceOf(c) === k).length] as const).filter(([, n]) => n > 0);
  const bays = ctrl.paving.filter((p) => p.bay).length;
  const patches = ctrl.paving.length - bays;
  const signs = ctrl.signs ?? [];
  const bySign = SIGN_KINDS.map((k) => [k, signs.filter((s) => s.kind === k).length] as const).filter(([, n]) => n > 0);
  phaseBox.replaceChildren(
    el('p', { class: 'handwritten' }, workWords(level, store.plan, i) || 'No Work Yet'),
    shiftRow(),
    speedLimitRow(),
    section(
      'Add Traffic Control',
      summaryRow(
        'Lanes',
        ctrl.lanes.length ? titleCase(ctrl.lanes.map((l) => laneName(l.laneId)).join(', ')) : 'None Moved',
        'lanes',
        // Without the line truck the Lanes tool is locked, so offer another way to undo shifts (from a plan file, say).
        toolLock('lanes') && ctrl.lanes.length
          ? button('Put Back', () => store.edit(() => (store.phase.control.lanes = [])), { title: 'Put every lane back where it normally is, in this phase. Shifting lanes needs a line painting truck.' })
          : null,
      ),
      summaryRow(
        'Lines',
        ctrl.cones.length ? `${byDevice.map(([k, n]) => plural(n, `${titleCase(k)} Line`)).join(', ')}, ${Math.round(lineFeet).toLocaleString()} ft` : 'None',
        'cones',
      ),
      summaryRow(
        'Paving',
        [...(patches ? [plural(patches, 'Patch', 'Patches')] : []), ...(bays ? [plural(bays, 'Pull-Off')] : [])].join(', ') || 'None',
        'pave',
        toolLock('pave') && ctrl.paving.length
          ? button('Remove', () => store.edit(() => (store.phase.control.paving = [])), { title: 'Remove all temporary paving and pull-offs from this phase. Paving needs a paving machine.' })
          : null,
      ),
      summaryRow('Signs', signs.length ? bySign.map(([k, n]) => plural(n, titleCase(SIGN_WORD[k]))).join(', ') : 'None', 'signs'),
      tooltip(el('p', { class: 'muted summary-note' }, `Breakdowns that get off the road: ${refugeWords()}.`), pullOffTip, 'left'),
      el(
        'div',
        { class: 'row' },
        ...(i > 0 ? [button(`Copy From Phase ${i}`, () => store.edit((pl) => copyControl(pl, i - 1, i)), { title: `Replace this phase's moved lanes, cones, paving and signs with a copy of Phase ${i}'s.` })] : []),
        button(
          'Clear It All',
          () =>
            store.edit(() => {
              store.phase.control = { lanes: [], cones: [], paving: [] };
            }),
          { title: 'Remove every moved lane, cone line, paving patch and sign from this phase, and its speed limit. Undo brings them back.' },
        ),
      ),
    ),
    section(
      'This Phase',
      el(
        'div',
        { class: 'row' },
        button('Build It Earlier', () => store.edit((pl) => (movePhase(pl, i, i - 1), (store.active = i - 1))), { title: 'Swap places with the phase before it.', ...(i === 0 ? { disabled: '' } : {}) }),
        button('Build It Later', () => store.edit((pl) => (movePhase(pl, i, i + 1), (store.active = i + 1))), { title: 'Swap places with the phase after it.', ...(i === last ? { disabled: '' } : {}) }),
        button(
          'Add a Phase Like This',
          () =>
            store.edit((pl) => {
              store.active = addPhase(pl, i, i);
            }),
          { title: 'Add a phase after this one that starts with the same moved lanes, cones, paving and signs.' },
        ),
        button(
          'Delete This Phase',
          () =>
            store.edit((pl) => {
              if (removePhase(pl, i)) store.active = Math.min(i, pl.phases.length - 1);
            }),
          { title: 'Its work goes back to having no phase. Undo brings it back.', ...(last === 0 ? { disabled: '' } : {}) },
        ),
      ),
    ),
  );
}

// ---------- list of the work ----------

function refreshWorkBox(): void {
  const plan = store.plan;
  const segs = planSegments(level, plan);
  const cov = coverage(level, plan);
  workBox.replaceChildren(
    el('p', { class: cov.unassigned.length ? 'warn' : 'ok' }, cov.unassigned.length ? `${cov.assigned} of ${plural(cov.total, 'piece')} of work ${cov.assigned === 1 ? 'is' : 'are'} in a phase.` : cov.total === 1 ? 'The work is in a phase.' : `All ${cov.total} pieces of work are in a phase.`),
    ...level.workItems.map((item) =>
      el(
        'div',
        { class: 'work-row' },
        tooltip(el('span', { class: 'grow' }, titleCase(item.label)), () => tip(titleCase(item.label), [`A day crew finishes about ${fmtLen(item.ratePerDay)} of this a day.`]), 'left'),
        el(
          'span',
          { class: 'chips' },
          ...segs.map((_, si) => {
            const id = workZoneId(item.id, si);
            const p = phaseOfZone(plan, id);
            const chip = el('button', { class: 'chip' }, ...(p >= 0 ? [el('span', { class: 'swatch', style: `background:${phaseBackground(p)}` }), `Phase ${p + 1}`] : ['No Phase']));
            chip.addEventListener('click', () => store.edit((pl) => assignZone(pl, id, p === store.active ? null : store.active)));
            return tooltip(chip, () =>
              tip(segs.length > 1 ? `${titleCase(item.label)}, Stretch ${si + 1}` : titleCase(item.label), [p < 0 ? 'Not in a phase yet.' : `In Phase ${p + 1}.`, p === store.active ? 'Click to take it out of this phase.' : `Click to put it in Phase ${store.active + 1}.`]),
            );
          }),
        ),
      ),
    ),
    el('p', { class: 'muted' }, `Click a button to put that work in ${store.phase.name}, or to take it out. Clicking the work on the road does the same.${segs.length > 1 ? ' Each button is one stretch of road, in order.' : ''}`),
  );
}

// ---------- costs ----------

/** The cost so far on the clipboard, and what it leaves of the job's pay. */
function refreshCostNow(): void {
  const { total } = fixedCosts(level, store.plan);
  const keep = upkeepNow();
  const details = el('button', { class: 'text-btn' }, 'More Details');
  details.addEventListener('click', () => drawer.toggle('costs'));
  const { pay } = level.scoring;
  const left = pay - total - keep;
  const row = (label: string, amount: number, cls = ''): HTMLElement => el('tr', { class: cls }, el('th', { scope: 'row' }, label), el('td', { class: 'handwritten' }, fmtMoney(amount)));
  const leaves = el('table', {}, el('tbody', {}, row('Job Pays', pay), ...(keep > 0 ? [row('Upkeep', keep)] : []), left > 0 ? row('Left for You', left) : row('Over by', -left, 'over')));
  tooltip(leaves, () => tip('Left for You', ['You keep what the plan does not cost.', keep > 0 ? `Upkeep on your equipment is ${fmtMoney(keep)} for every job you hand in.` : '', 'Driver delay, safety and breakdowns still come out of this. They are added up when you test the plan.'].filter(Boolean)), 'left');
  costNow.replaceChildren(el('div', { class: 'cost-title' }, el('b', {}, 'Cost Before Delay'), details), el('div', { class: 'cost-total handwritten' }, fmtMoney(total)), leaves);
}

function refreshCostBox(): void {
  const plan = store.plan;
  const fixed = fixedCosts(level, plan);
  const tips = costTips(level);
  const totalDays = plan.phases.reduce((sum, _, i) => sum + phaseDays(level, plan, i), 0);
  const sqft = Math.round(pavingArea(level, plan) * 10.7639);
  const row = (label: string, value: string, t: () => HTMLElement): HTMLElement => el('tr', {}, tooltip(el('th', {}, label), t, 'left'), el('td', {}, value));
  const table = el(
      'table',
      { class: 'facts' },
      el(
        'tbody',
        {},
        row('Phase Setup', `${fmtMoney(fixed.setup)} (${plural(fixed.phasesWithWork, 'phase')})`, tips.setup.tip),
        row('Crew Wages', fmtMoney(fixed.crews), tips.crews.tip),
        row('Signs and Boards', fmtMoney(fixed.signs), tips.signs.tip),
        row('Drums and Barriers', fmtMoney(fixed.devices), tips.devices.tip),
        row('Temporary Paving', `${fmtMoney(fixed.paving)} (${sqft.toLocaleString()} sq ft)`, tips.paving.tip),
        row('Line Painting', `${fmtMoney(fixed.lines)} (${Math.round(mToFt(lineMoveLength(level, plan))).toLocaleString()} ft of line)`, tips.lines.tip),
        row('Construction Time', plural(totalDays, 'working day'), () =>
          tip('Construction Time', ['The working days of all phases added up. Delay and wages are charged for each one.']),
        ),
      ),
    );
  const best = loadBest();
  const bestLine = best !== null ? [el('p', {}, `The most you have made on this job: ${fmtMoney(best)}`)] : [];
  const s = lastResult?.score;
  const current = lastResult?.plan === JSON.stringify(plan);
  costBox.replaceChildren(
    table,
    el('p', { class: 'muted' }, 'Delay, safety and breakdowns are worked out when you test the plan.'),
    s
      ? section('Last Test', el('p', {}, `${!s.passed ? 'Failed.' : s.profit - upkeepNow() > 0 ? `Makes ${fmtMoney(s.profit - upkeepNow())}.` : 'No profit.'} ${current ? 'From the last test of this plan.' : 'The plan has changed since then.'}`), costTable(level, s.costs, true), ...bestLine)
      : section('Last Test', el('p', { class: 'muted' }, 'Nothing tested yet. Test your plan to see the full cost.'), ...bestLine),
  );
}

// ---------- tool options bar ----------

const DEVICE_SHORT: Record<DeviceKind, string> = { cone: 'Cones', drum: 'Drums', barrier: 'Barrier' };
const SIGN_SHORT: Record<SignKind, string> = { warning: 'Warning', arrow: 'Arrow Board', speed: 'Speed' };
const SIGN_WORD: Record<SignKind, string> = { warning: 'warning sign', arrow: 'arrow board', speed: 'speed sign' };

function deviceTip(k: DeviceKind): HTMLElement {
  const d = DEVICES[k];
  const cost = level.costs.devicePerFt[k];
  return tip(d.label, [
    cost > 0 ? `${fmtMoney(cost)} per foot of line, to set up and take away.` : "Free. Cones come with each phase's setup.",
    d.pad === null ? 'Drivers keep the usual distance from the line.' : `Drivers give it about ${mToFt(d.pad).toFixed(1)} ft more room, which squeezes the lane next to it a little.`,
    k === 'cone' ? 'Work in a closed lane needs a line of cones, drums or barrier between it and the traffic beside it.' : '',
    d.shield >= 1 ? 'Does not protect workers from traffic.' : `Cuts the danger to workers behind it by about ${Math.round((1 - d.shield) * 100)}%.`,
    k === 'barrier' ? `Required between lanes going opposite ways at ${FAST_MPH} mph or more, wherever they are less than ${Math.round(mToFt(HEAD_ON_GAP))} ft apart. If it is missing, testing the plan shows where in red.` : '',
  ]);
}

function signTip(k: SignKind): HTMLElement {
  const s = SIGNS[k];
  return tip(s.label, [
    `${fmtMoney(level.costs.signEach[k])} each, to set up and take down. The same sign in the same place in several phases is only bought once.`,
    s.help,
    k === 'speed'
      ? "Only does something when the phase has a lower speed limit (set it in the phase's details)."
      : `Helps drivers up to ${fmtLen(SIGN_REACH)} ahead of a lane closure, and only where the closure has no cone taper.`,
  ]);
}

/** The share of breakdowns that get off the road in the phase being edited, by direction. */
const refugeWords = (): string => refugeChance(net).map((x, i) => `${level.directionNames[i].slice(0, 1)}B ${fmtShare(x)}`).join(', ');

function pullOffTip(): HTMLElement {
  return tip('Emergency pull-offs', [
    'A paved bay where a broken-down car can get off the road. Use it where the work has taken the shoulder.',
    'A failing car keeps going until it finds room to stop. The farther it has to go, the more likely it is to get stuck in its lane.',
    `Every car stuck in a lane costs ${fmtMoney(level.costs.stuckCar)} plus the delay behind it. A pull-off costs about ${fmtMoney(Math.round(((PULL_OFF.flat + PULL_OFF.taper) * PULL_OFF.width * level.costs.tempPavingPerSqm) / 100) * 100)} on bare ground, charged once even if several phases use it.`,
    'Real work zones have one about every half mile.',
  ]);
}

function setPaveMode(m: PaveMode): void {
  editor.cancelDrag();
  editor.paveMode = m;
  editor.hover = null;
  editor.bayGhost = null;
  editor.selectedPave = null;
  renderToolOptions();
}

/** Changes that should redraw the options bar even when the plan itself did not change. */
const toolbarState = (): string => `${editor.tool}|${editor.paveMode}|${editor.draft?.length ?? -1}|${editor.lineStart !== null}|${editor.selectedCone}|${editor.coneDevice}|${editor.signKind}|${editor.selectedSign}|${editor.selectedPave}`;
let toolbarKey = '';
/** Which moved lane the Lanes tool's buttons are for. */
let pickedLane: string | null = null;

/**
 * The line beside the tools: one sentence that says what to do, then the tool's options.
 * Anything else worth knowing is in the sentence's tooltip, to keep the line short.
 */
function renderToolOptions(): void {
  toolbarKey = toolbarState();
  const ctrl = store.phase.control;
  const named = (label: string, ...choices: Node[]): HTMLElement => el('span', { class: 'tb-item' }, el('b', {}, label), ...choices);
  let say = '';
  let more: string[] = [];
  const row: Node[] = [];

  switch (editor.tool) {
    case 'look':
      if (state.step === 'phases') {
        say = 'Click "Add a Phase" below the road for each phase you need.';
        more = [`The plan has ${plural(store.plan.phases.length, 'phase')} now. One can be enough for a small job.`, 'Then assign the work to them.'];
        break;
      }
      say = 'Drag to move around. Scroll to zoom.';
      more = ['Nothing changes with this tool.'];
      break;
    case 'split': {
      say = 'Click the road to cut the project into pieces.';
      const n = planSegments(level, store.plan).length;
      more = [n === 1 ? 'It is one piece now. Splitting is optional.' : `It is in ${n} pieces now. Drag a cut to move it, or right-click it to remove it.`];
      break;
    }
    case 'work': {
      const cov = coverage(level, store.plan);
      say = `Click the work you want in ${store.phase.name}.`;
      more = [
        cov.unassigned.length ? `${cov.unassigned.length} of ${plural(cov.total, 'piece')} still ${cov.unassigned.length === 1 ? 'needs' : 'need'} a phase.` : `All ${plural(cov.total, 'piece')} of work ${cov.total === 1 ? 'is' : 'are'} in a phase.`,
        'Click a piece again to take it out.',
      ];
      const list = el('button', { class: 'text-btn' }, 'List of the Work');
      list.addEventListener('click', () => drawer.toggle('work'));
      row.push(el('span', { class: 'swatch', style: `background:${phaseBackground(store.active)}` }), list);
      break;
    }
    case 'lanes':
      say = 'Click a lane, then drag its pin sideways.';
      more = ['Use one pin where the lane starts to move and one where it is back.'];
      if (ctrl.lanes.length) {
        // The lane under the pointer (just dragged, say), or the one picked before, or the last one moved.
        const t = editor.hover;
        const moved = (id: string | null): boolean => ctrl.lanes.some((l) => l.laneId === id);
        if (t && (t.kind === 'pin' || t.kind === 'lane') && moved(t.laneId)) pickedLane = t.laneId;
        else if (!moved(pickedLane)) pickedLane = ctrl.lanes[ctrl.lanes.length - 1].laneId;
        const id = pickedLane as string;
        const pick = el('select', { 'aria-label': 'Moved lane' }, ...ctrl.lanes.map((l) => el('option', { value: l.laneId }, titleCase(laneName(l.laneId)))));
        pick.value = id;
        pick.addEventListener('change', () => {
          pickedLane = pick.value;
          renderToolOptions();
        });
        row.push(
          el(
            'span',
            { class: 'tb-item' },
            pick,
            lockable(
              button('Pave Under', () => (owns('paver') ? paveUnderLane(id) : message(machineMessage('paver'))), {
                title: owns('paver') ? 'Add temporary paving wherever this lane leaves the existing pavement. Replaces any paving made for this lane before.' : machineMessage('paver'),
              }),
              !owns('paver'),
            ),
            ...(ctrl.paving.some((pp) => pp.lane === id)
              ? [button('Remove Paving', () => store.edit(() => (store.phase.control.paving = store.phase.control.paving.filter((pp) => pp.lane !== id))), { title: 'Take away the paving that "Pave Under" made for this lane, in this phase.' })]
              : []),
            button('Reset', () => store.edit(() => (store.phase.control.lanes = store.phase.control.lanes.filter((l) => l.laneId !== id))), {
              title: 'Put this lane back where it normally is, in this phase.',
            }),
          ),
        );
      }
      break;
    case 'cones': {
      const devices = (current: DeviceKind, pick: (v: DeviceKind) => void): HTMLElement => seg(DEVICE_KINDS.map((k) => ({ value: k, label: DEVICE_SHORT[k], tip: () => deviceTip(k) })), current, pick);
      const i = editor.selectedCone;
      const line = i !== null ? ctrl.cones[i] : undefined;
      if (editor.lineStart) {
        say = 'Click where the line ends.';
        more = ['Drag the road or use the small map to go farther.', 'Esc or right-click cancels.'];
      } else {
        say = line ? '' : 'Drag to draw a line, or click where it starts.';
        more = ['Traffic cannot cross the line.', 'Click a line to change it.'];
      }
      row.push(
        named(
          line ? 'New:' : 'New Lines:',
          devices(editor.coneDevice, (v) => {
            editor.coneDevice = v;
            renderToolOptions();
          }),
        ),
      );
      if (i !== null && line) {
        const feet = Math.round(mToFt(Math.hypot(line.b.s - line.a.s, line.b.d - line.a.d)));
        row.push(
          named(
            `Selected, ${feet.toLocaleString()} ft:`,
            devices(deviceOf(line), (v) =>
              store.edit(() => {
                const l = store.phase.control.cones[i];
                if (!l) return;
                if (v === 'cone') delete l.device;
                else l.device = v;
              }),
            ),
          ),
        );
      }
      row.push(...countWords(['cone', 'drum', 'barrier'], deviceItem(line ? deviceOf(line) : editor.coneDevice), !!line));
      break;
    }
    case 'pave': {
      const kinds = seg<PaveMode>(
        [
          { value: 'shape', label: 'Any Shape', tip: () => tip('Any Shape', ['Pave any outline you draw.']) },
          { value: 'bay', label: 'Pull-Off', tip: pullOffTip },
        ],
        editor.paveMode,
        setPaveMode,
      );
      row.push(kinds);
      const index = editor.selectedPave;
      const sel = index !== null ? ctrl.paving[index] : undefined;
      if (editor.paveMode === 'bay') {
        say = 'Click beside a lane to build a pull-off.';
        more = ['Green areas already have room.', `Breakdowns that get off the road: ${refugeWords()}.`];
        if (sel?.bay && index !== null) row.push(button('Delete Pull-Off', () => editor.remove({ kind: 'pave', index, corner: null }), { title: 'Remove this pull-off from the phase (Delete key). Undo brings it back.' }));
      } else if (editor.draft) {
        say = 'Click the first corner to finish.';
        more = [`Outlining: ${plural(editor.draft.length, 'corner')}.`, 'Enter or a double-click finishes too. Esc cancels.'];
      } else {
        say = 'Drag for a rectangle, or click corners for any shape.';
        const sqft = Math.round(pavingArea(level, store.plan) * 10.7639);
        more = [`The whole plan has ${sqft.toLocaleString()} sq ft to pay for: ${fmtMoney(fixedCosts(level, store.plan).paving)}.`, 'Paving over existing road or shoulder is free.', 'Click a patch to select it.'];
        if (sel && index !== null) {
          row.push(
            named(
              `Selected: ${Math.round(polygonArea(sel.points) * 10.7639).toLocaleString()} sq ft`,
              button('Delete Patch', () => editor.remove({ kind: 'pave', index, corner: null }), { title: `Remove this paving patch${sel.lane ? ` (made for the ${laneName(sel.lane)})` : ''} from the phase (Delete key). Undo brings it back.` }),
            ),
          );
        }
      }
      break;
    }
    case 'signs': {
      const i = editor.selectedSign;
      const sign = i !== null ? ctrl.signs?.[i] : undefined;
      say = sign ? '' : 'Click beside the lanes to put up a sign.';
      more = ['It faces the traffic on the side you click.', `${store.phase.name} has ${plural(ctrl.signs?.length ?? 0, 'sign')}.`];
      row.push(
        named(
          'Next Sign:',
          seg(
            SIGN_KINDS.map((k) => ({ value: k, label: SIGN_SHORT[k], tip: () => signTip(k) })),
            editor.signKind,
            (v) => {
              editor.signKind = v;
              renderToolOptions();
            },
          ),
        ),
      );
      if (sign && i !== null) {
        row.push(
          named(
            `${titleCase(SIGN_WORD[sign.kind])}, Facing ${level.directionNames[sign.dir > 0 ? 0 : 1]}:`,
            button('Flip', () => store.edit(() => {
              const g = store.phase.control.signs?.[i];
              if (g) g.dir = g.dir > 0 ? -1 : 1;
            }), { title: 'Turn the sign to face traffic going the other way.' }),
            button('Delete', () => editor.remove({ kind: 'sign', index: i }), { title: 'Remove this sign (Delete key).' }),
          ),
        );
      }
      row.push(...countWords(['warningSign', 'arrowBoard', 'speedSign'], signItem(editor.signKind)));
      break;
    }
  }
  toolbar.replaceChildren(...(say ? [tooltip(el('b', { class: 'tb-say' }, say), () => tip(TOOL_INFO[editor.tool].label, more))] : []), ...row);
}

// ---------- live traffic ----------

function updateLive(): void {
  const m = sim.metrics;
  const on = state.traffic;
  liveOff.hidden = on;
  LIVE_ROWS.forEach((_, r) => {
    const [a, b] = liveCells[r];
    a.parentElement!.hidden = !on;
    if (!on) return;
    [a, b].forEach((cell, i) => {
      const dir = DIRS[i];
      let v: string;
      if (r === 0) v = `${Math.round(m.recentFlow(dir, sim.t)).toLocaleString()} cars/h`;
      else if (r === 1) v = m.currentQueue[i] > 0 ? fmtLen(m.currentQueue[i]) : '–';
      else if (r === 2) v = m.maxQueue[i] > 0 ? fmtLen(m.maxQueue[i]) : '–';
      else if (r === 3) v = `${(m.delay[i] / Math.max(1, m.arrivals[i])).toFixed(0)} s`;
      else v = m.isGridlocked(dir, sim) ? 'GRIDLOCK' : 'Moving';
      cell.textContent = v;
      cell.className = v === 'GRIDLOCK' ? 'bad' : '';
    });
  });
  clock.textContent = fmtClock(sim.t);
}

// ---------- controls ----------

/** One undo step: paving along a shifted lane wherever it leaves pavement. */
function paveUnderLane(laneId: string): void {
  const def = level.lanes.find((l) => l.id === laneId);
  const lc = store.phase.control.lanes.find((l) => l.laneId === laneId);
  if (!def || !lc) return;
  // Paving made for this lane before is replaced, so pressing it again after moving the lane does not pile up patches.
  const others = (): typeof store.phase.control.paving => store.phase.control.paving.filter((pp) => pp.lane !== laneId);
  const plan = JSON.parse(JSON.stringify(store.plan)) as Plan;
  plan.phases[store.active].control.paving = others();
  const patches = pavePolygonsUnderLane(groundAt(level, plan, store.active), def.d, def.width, lc.handles, net.length).map((pp) => ({ ...pp, lane: laneId }));
  if (patches.length === 0) {
    message('That lane stays on pavement, so it needs no paving.');
    return;
  }
  store.edit(() => (store.phase.control.paving = [...others(), ...patches]));
}

function setTool(t: ToolId): void {
  const lock = toolLock(t);
  if (lock) {
    message(lock);
    return;
  }
  editor.cancelDrag();
  editor.tool = t;
  editor.hover = null;
  // Look belongs to every step; any other tool brings out its own step.
  state.step = stepOfTool(t) ?? state.step;
  if (state.step === 'traffic' && t !== 'look' && t !== 'split') state.trafficTool = t;
  toolBtns.forEach((b, id) => {
    b.hidden = id !== 'look' && !STEP_TOOLS[state.step].includes(id);
    b.classList.toggle('active', id === t);
    b.setAttribute('aria-pressed', String(id === t));
  });
  renderToolOptions();
  refreshSteps();
}

function setSpeed(s: number): void {
  state.speed = s;
  speedBtns.forEach((b, i) => b.classList.toggle('active', SPEEDS[i] === s));
}

function togglePause(): void {
  state.paused = !state.paused;
  pauseBtn.textContent = state.paused ? 'Resume' : 'Pause';
}

function toggleTraffic(): void {
  state.traffic = !state.traffic;
  trafficBtn.classList.toggle('active', state.traffic);
  sim = newSim();
  updateLive();
}

speedBtns.forEach((b, i) => b.addEventListener('click', () => setSpeed(SPEEDS[i])));
pauseBtn.addEventListener('click', togglePause);
trafficBtn.addEventListener('click', toggleTraffic);
undoBtn.addEventListener('click', () => store.undo());
redoBtn.addEventListener('click', () => store.redo());

store.subscribe((kind) => {
  if (kind === 'live') {
    netDirty = true;
    return;
  }
  net = buildNet();
  netDirty = false;
  sim = newSim();
  if (state.showUnsafe && !unsafeNow().length) state.showUnsafe = false;
  refreshPanel();
  updateLive();
});

viewport.onResize = () => {
  const o = overviewWrap.getBoundingClientRect();
  overview.resize(o.width, o.height, window.devicePixelRatio || 1);
};
overview.attach(
  () => net.length,
  (s) => viewport.centerOn(net.centerline.toWorld(s, 0)),
);

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !planMenu.hidden) {
    toggleMenu(false);
    menuBtn.focus();
    return;
  }
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLTextAreaElement) return;
  if (play) {
    // While playing only the playback keys work.
    if (e.code === 'Space') {
      e.preventDefault();
      togglePause();
    } else if (e.key === 'Escape') stopPlay();
    return;
  }
  const ctrlKey = e.ctrlKey || e.metaKey;
  if (ctrlKey && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    if (e.shiftKey) store.redo();
    else store.undo();
    return;
  }
  if (ctrlKey && e.key.toLowerCase() === 'y') {
    e.preventDefault();
    store.redo();
    return;
  }
  if (ctrlKey || e.altKey) return;
  const tool = TOOLS.find((t) => TOOL_INFO[t].key.toLowerCase() === e.key.toLowerCase());
  if (tool) setTool(tool);
  else if (e.code === 'Space') {
    e.preventDefault();
    togglePause();
  } else if (e.key === 't' || e.key === 'T') toggleTraffic();
  else if (e.key === 'p' || e.key === 'P') startPlay();
  else if (e.key === 'Delete' || e.key === 'Backspace') {
    if (editor.deleteSelected() || editor.remove()) e.preventDefault();
  } else if (e.key === 'Enter' && editor.finishDraft()) {
    e.preventDefault();
  } else if (e.key === 'Escape') {
    if (drawer.current && !editor.dragging && !editor.draft && !editor.lineStart) drawer.close();
    editor.cancelDrag();
    editor.hover = null;
  } else if (/^[1-9]$/.test(e.key)) store.setActive(Number(e.key) - 1);
});

// ---------- drawing ----------

function cursorFor(t: Target | null): string {
  if (!t) return '';
  switch (t.kind) {
    case 'newSplit':
    case 'lane':
      return 'copy';
    case 'zone':
      return 'pointer';
    case 'split':
      return 'ew-resize';
    case 'pave':
      return t.corner !== null || editor.paveMode === 'bay' ? 'move' : '';
    default:
      return 'move';
  }
}

let lastStatus = '';
/** Where the traffic buttons are on the road, so names keep clear of them. */
let liveSpot = { x: 0, y: 0, w: 0, h: 0 };

/** The work for the strip map: solid in the selected phase, dashed in others. */
const stripWork = (st: EditorDrawState): { rect: Rect; color: string; solid: boolean }[] =>
  workZones(level, st.plan).map((z) => {
    const phase = phaseOfZone(st.plan, z.id);
    return { rect: z.rect, color: cellColor(phase), solid: phase >= 0 && phase === st.active };
  });

/** Missing barrier and cones in the phase on screen, worked out once per edit. */
const missingLines = () => ({ net, headOn: headOnRisks(net), coneGaps: coneGaps(net) });
let missing = missingLines();

function draw(): void {
  if (netDirty) {
    net = buildNet();
    netDirty = false;
  }
  // While playing, show the phase being run (or the last one, once done) instead of the editor's.
  const p = play;
  const showMissing = !p && state.showUnsafe;
  if (showMissing && missing.net !== net) missing = missingLines();
  const shownPhase = !p ? store.active : p.stage === 'baseline' ? -1 : (p.order[Math.min(p.index, p.order.length - 1)] ?? -1);
  const viewNet = p ? p.run.net : net;
  const viewSim = p ? p.run.sim : sim;
  const traffic = p !== null || state.traffic;
  const st: EditorDrawState = {
    level,
    plan: p ? p.plan : store.plan,
    active: shownPhase,
    tool: p ? 'look' : editor.tool,
    hover: p ? null : editor.hover,
    readout: p ? null : editor.readout,
    draft: p || editor.tool !== 'pave' ? null : editor.draft ? { points: editor.draft, cursor: editor.cursor } : null,
    selectedCone: p ? null : editor.selectedCone,
    newLine: p || !editor.lineStart ? null : { a: editor.lineStart, b: editor.lineEnd },
    selectedSign: p ? null : editor.selectedSign,
    selectedPave: p ? null : editor.selectedPave,
    bays: p || editor.tool !== 'pave' || editor.paveMode !== 'bay' ? null : { ghost: editor.bayGhost },
    signGhost: p || editor.tool !== 'signs' ? null : editor.signGhost,
    signKind: editor.signKind,
    headOn: showMissing ? missing.headOn : [],
    coneGaps: showMissing ? missing.coneGaps : [],
  };
  if (!p && toolbarState() !== toolbarKey) renderToolOptions();
  const ctx = viewport.begin();
  const view = visibleRange(viewNet, cam);
  const cl = viewNet.centerline;
  // Once done, the last phase stays on screen with its work finished.
  const work = p && p.stage !== 'baseline' && shownPhase >= 0 ? workState(level, p.plan, shownPhase, p.workProgress) : null;
  drawRoad(ctx, viewNet, view, !p ? { work: () => drawPlanCells(ctx, cl, st, view, cam.dpr) } : work ? { work: () => drawConstruction(ctx, cl, work, workClock, view), outline: true } : {});
  if (p) drawWaitingWork(ctx, cl, st, view);
  drawStationing(ctx, cl, level, view, STATION_EDGE);
  drawSplits(ctx, cl, st, view);
  if (traffic) {
    drawQueues(ctx, viewSim, view, QUEUE_EDGE);
    drawTraffic(ctx, viewSim, view, null, p ? p.alpha : state.paused ? 1 : Math.min(1, acc / cfg.dt));
  }
  if (!p) {
    const control = store.phase.control;
    drawSharpShifts(ctx, cl, st, view);
    drawMissingLines(ctx, cl, st, view);
    if (editor.tool === 'lanes') drawLaneGuides(ctx, net, control, st, view);
    if (editor.tool === 'cones') drawConeHandles(ctx, cl, control, st, view);
    drawPullOffs(ctx, net, st, view);
    if (editor.tool === 'pave') drawPaveHandles(ctx, cl, control, st, view);
    if (editor.tool === 'signs') drawSignHandles(ctx, cl, control, st, view);
  }
  const taken = drawLabels(ctx, cam, cl, level, view, STATION_EDGE);
  if (!p) drawCallouts(ctx, cam, cl, st, view, STATION_EDGE, [...taken, ...signBoxes(net, cam), liveSpot]);
  if (work) drawCrewLabels(ctx, cam, cl, work, STATION_EDGE, taken);
  drawEditorLabels(ctx, cam, cl, st, view);
  if (traffic) drawQueueLengths(ctx, viewSim, view, cam, QUEUE_EDGE, fmtLen);
  if (traffic) drawSpillLabels(ctx, viewSim, cam, QUEUE_EDGE, fmtLen);
  overview.draw(viewSim, view, fmtLen, { work: stripWork(st), splits: st.plan.splits });

  viewport.canvas.style.cursor = p ? '' : editor.dragging ? 'grabbing' : cursorFor(editor.hover);
  const status = p ? 'Drag to pan, scroll to zoom. Space pauses, Esc stops.' : editor.tool === 'signs' && editor.signGhost && !editor.signGhost.ok ? "A sign can't stand here: traffic uses this lane." : editor.tool === 'pave' && editor.bayGhost?.problem ? (pullOffProblem(editor.bayGhost) ?? '') : describe(editor.hover);
  if (status !== lastStatus) {
    statusEl.textContent = status;
    lastStatus = status;
  }
}

let last = performance.now();
let acc = 0;
/** Seconds of unpaused time, which the crews' machines move to. */
let workClock = 0;
let lastUi = 0;
function frame(now: number): void {
  const realDt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (!state.paused) workClock += realDt;
  if (play) {
    const p = play;
    // Fast-forwarding gets ~20 ms of each frame; watching plays real time x speed.
    if (p.stage !== 'done' && (!state.paused || p.fast)) p.tick(state.paused ? 0 : realDt * state.speed, 20);
    if (p.stage === 'done' && resultsHost.childElementCount === 0) {
      finishPlay(p);
      refreshPlay();
    }
  } else if (state.traffic && !state.paused) {
    acc += realDt * state.speed;
    let steps = 0;
    while (acc >= cfg.dt && steps < 500) {
      sim.step();
      acc -= cfg.dt;
      steps++;
    }
    if (steps >= 500) acc = 0;
  }
  if (!play) viewport.slideView(realDt);
  draw();
  if (now - lastUi > 250) {
    lastUi = now;
    if (play) refreshPlay();
    else updateLive();
    liveSpot = { x: liveBar.offsetLeft, y: liveBar.offsetTop, w: liveBar.offsetWidth, h: liveBar.offsetHeight };
  }
  requestAnimationFrame(frame);
}

/**
 * URL options, mainly for screenshots:
 *   ?tool=lanes&phase=2&s=700&zoom=4&warm=300&paused=1
 *   ?tool=pave&bay=1   the Pave tool, set to place emergency pull-offs
 *   &tab=costs         open a details paper (phase, work, costs, traffic, job, kit, fix)
 *   &play=1            start playing the plan
 *   &watch=120         ...and play through 120 s of watched (measured) time
 *   &results=1         ...or run it all and show the results
 *   ?level=pipes-05    free play on that job (ids are in src/levels/variants.json; level01 is level 1)
 * and in dev builds ?example=1 loads level 1's example plan.
 */
function start(): void {
  const q = new URLSearchParams(location.search);
  const num = (k: string): number | null => (q.has(k) && Number.isFinite(Number(q.get(k))) ? Number(q.get(k)) : null);
  if (import.meta.env.DEV && q.get('example') === '1' && level === level01) store.replace(level01Example());
  const phase = num('phase');
  if (phase !== null) store.setActive(phase - 1);
  const warm = num('warm');
  if (warm !== null) while (sim.t < warm) sim.step();
  viewport.resize();
  cam.scale = num('zoom') ?? Math.max(2.5, Math.min(cam.height / 67, cam.width / 180));
  // Start where the work starts.
  viewport.centerOn(net.centerline.toWorld(num('s') ?? Math.min(...level.workItems.map((w) => w.footprint.sMin)), 0));
  const tool = q.get('tool') as ToolId | null;
  if (tool && TOOLS.includes(tool) && !toolLock(tool)) setTool(tool);
  else openStep(planSteps(level, store.plan, playedSoFar())[0].done ? 'assign' : 'phases');
  if (q.get('bay') === '1' && editor.tool === 'pave') editor.paveMode = 'bay';
  const tab = q.get('tab');
  // Free play has no equipment to list.
  if (tab && drawer.has(tab) && (job || tab !== 'kit')) drawer.open(tab);
  setSpeed(state.speed);
  trafficBtn.classList.toggle('active', state.traffic);
  refreshBank();
  refreshLocks();
  refreshPanel();
  updateLive();
  if (q.get('play') === '1' || q.get('results') === '1') {
    startPlay(false);
    const p = play as PlayRun | null;
    if (p && q.get('results') === '1') {
      p.finish();
      finishPlay(p);
    } else if (p) {
      // Each tick fast-forwards whatever goes fast, then plays one watched second.
      const watch = num('watch') ?? 0;
      for (let i = 0; i < watch && p.stage !== 'done'; i++) p.tick(1, 1e9);
    }
    refreshPlay();
  }
  if (q.get('paused') === '1') togglePause();
  requestAnimationFrame(frame);
}

// The yard may have been used in another tab: read the career again when coming back to this one.
if (job) {
  window.addEventListener('focus', () => {
    const before = career;
    career = loadCareer(storage);
    // An upgrade changes the job's prices, which are set when the page opens. The plan is saved.
    if (!play && UPGRADES.some((id) => (before?.owned[id] ?? 0) !== career?.owned[id])) return location.reload();
    // Handed in from another tab: there is nothing left to plan here.
    if (!offerOf(career, job.id)) return location.replace(boardUrl);
    refreshBank();
    refreshLocks();
    if (!play) refreshPanel();
  });
}

buildLiveBox();
start();
