import { DIRS, dirIndex, type Level } from '../core/model/level';
import { buildPhaseInput, planSegments, workZoneId, workZones, type Plan } from '../core/model/plan';
import {
  addPhase,
  assignZone,
  copyControl,
  coverage,
  fixedCosts,
  movePhase,
  newPlan,
  parsePlan,
  phaseDays,
  phaseOfZone,
  removePhase,
  serializePlan,
} from '../core/model/planEdit';
import { makeConfig } from '../core/sim/config';
import { FAST_MPH, HEAD_ON_GAP, headOnRisks } from '../core/sim/headOn';
import { LaneNetwork } from '../core/sim/laneNetwork';
import { Simulation } from '../core/sim/sim';
import { SHIFTS, SHIFT_KINDS, shiftOf, type ShiftKind } from '../core/model/shifts';
import { DEVICES, DEVICE_KINDS, SIGNS, SIGN_KINDS, SIGN_REACH, deviceOf, type DeviceKind, type SignKind } from '../core/model/devices';
import { groundAt, pavePolygonsUnderLane, pavingArea } from '../core/model/paving';
import { ruleProblems } from '../core/model/rules';
import { polygonArea } from '../core/geometry/polygon';
import { lineMoveLength } from '../core/model/striping';
import { mToFt, msToMph } from '../core/units';
import { level01 } from '../levels/level01';
import { level01Example } from '../levels/level01Example';
import { CATALOGUE, jobOnBoard } from '../levels/jobs';
import { KIT, KIT_ITEMS, kitProblems, kitUse, machineMessage, phaseKit, type KitItemId, type MachineId } from '../core/career/kit';
import { handIn, offerOf, payout, recordPlay, type CareerSave, type PlayResult } from '../core/career/money';
import { boardRng, loadCareer, planKey, saveCareer } from '../career/careerStore';
import { openTextFile, saveTextFile } from '../platform/files';
import { defaultStore } from '../platform/storage';
import { initialLayout, rememberLayout, type Layout } from '../ui/layout';
import { drawLabels, drawStationing, formatStation } from '../render/annotations';
import { phaseColor, workItemColor } from '../render/colors';
import { Overview } from '../render/overview';
import { drawRoad, visibleRange } from '../render/roadRenderer';
import { drawConstruction, drawCrewLabels } from '../render/construction';
import { workState } from '../render/workSteps';
import { drawQueues, drawSpillLabels, drawTraffic } from '../render/trafficRenderer';
import { Viewport } from '../render/viewport';
import { el, icon, section, tabs, tip, tooltip, type Tabs } from '../ui/dom';
import { PULL_OFF } from '../core/sim/pullOff';
import { refugeChance, type Baseline, type PlanScore } from '../core/scoring/score';
import { drawConeHandles, drawHeadOnRisks, drawPaveHandles, drawPullOffs, drawSharpShifts, drawSignHandles, drawEditorLabels, drawLaneGuides, drawSplits, drawZoneCells, type EditorDrawState } from './overlay';
import { PlayRun } from './play';
import { FREE_KINDS, freeLevel, freeLevelId, freeUrl, kindOf, randomLevelId, rememberFreeLevel, versionFor, versionWords, versionsOf, type FreeKind } from './freePlay';
import { bannerText, costTable, costTips, fmtShare, renderPlayProgress, renderResults, starsText } from './playView';
import { PlanStore } from './store';
import { Editor, TOOL_INFO, pullOffProblem, type PaveMode, type Target, type ToolId } from './tools';
import '../ui/app.css';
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
const TOOLS: ToolId[] = ['look', 'split', 'work', 'lanes', 'cones', 'pave', 'signs'];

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
const level: Level = job?.level ?? freeLevel(freeId);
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
};

/** The plan being played, if any. While set, the page is in play mode and editing is off. */
let play: PlayRun | null = null;
/** Today's traffic, measured once per session (and again if the sim settings change). */
let baselineCache: { revision: number; value: Baseline } | null = null;
/** The last finished play, and the plan it was for (so we can tell when it is out of date). */
let lastResult: { plan: string; score: PlanScore; result?: PlayResult } | null = null;

interface Best {
  stars: number;
  total: number;
}
const bestKey = `best:${level.id}`;
/** The best result so far: in a career job the contract's best play, in free play the best on this level. */
function loadBest(): Best | null {
  if (job && career) {
    const best = offerOf(career, job.id)?.best;
    return best ? { stars: best.stars, total: best.cost } : null;
  }
  try {
    const b = JSON.parse(storage.get(bestKey) ?? 'null') as Best | null;
    return b && Number.isFinite(b.stars) && Number.isFinite(b.total) ? b : null;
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
app.classList.add('game');
const overviewCanvas = el('canvas', { id: 'overview' });
const overviewWrap = el('div', { id: 'overviewWrap' }, overviewCanvas);
const statusEl = el('div', { class: 'hint' });
const toastEl = el('div', { class: 'toast' });
const bannerEl = el('div', { class: 'banner play-only' });
const resultsHost = el('div', { class: 'results-host' });
/** Phone layout: buttons over the road for what a mouse or keyboard does on a computer. */
const phoneBar = el('div', { id: 'phoneBar', class: 'phone-only edit-only' });
const stage = el('div', { id: 'stage' }, statusEl, toastEl, bannerEl, resultsHost, phoneBar);
const panel = el('aside', { id: 'panel' });
const clock = el('span', { class: 'clock' }, '0:00');
const pauseBtn = el('button', { class: 'btn' }, 'Pause');
const trafficBtn = el('button', { class: 'btn edit-only' }, 'Traffic');
const playBtn = el('button', { class: 'btn primary edit-only' }, '▶ Play plan');
const skipPhaseBtn = el('button', { class: 'btn play-only' }, 'Skip phase');
const skipAllBtn = el('button', { class: 'btn play-only' }, 'Skip to results');
const stopBtn = el('button', { class: 'btn play-only' }, '■ Stop');
const speedBtns = SPEEDS.map((s) => el('button', { class: 'btn speed' }, `${s}×`));
const undoBtn = el('button', { class: 'btn' }, 'Undo');
const redoBtn = el('button', { class: 'btn' }, 'Redo');
const saveBtn = el('button', { class: 'btn' }, 'Save');
const openBtn = el('button', { class: 'btn' }, 'Open');
const startOverBtn = el('button', { class: 'btn' }, 'Start over');
saveBtn.addEventListener('click', () => saveTextFile(`${level.id}-plan.json`, serializePlan(store.plan)));
openBtn.addEventListener('click', () => void openPlan());
startOverBtn.addEventListener('click', () => {
  if (window.confirm('Start a new plan? Your current plan is replaced (Undo brings it back).')) store.replace(newPlan(level));
});
const sandboxLink = el('a', { class: 'btn', href: './sandbox.html' }, 'Sandbox');
const layoutBtn = el('button', { class: 'btn layout-btn' }, 'Phone view');
const panelBtn = el('button', { class: 'btn phone-only panel-btn', 'aria-expanded': 'false' }, 'Panel');
tooltip(playBtn, () => tip('Play the plan', ['Runs every phase with traffic, then scores the whole plan: building costs plus the time drivers lose.'], 'P'));
tooltip(trafficBtn, () => tip('Live traffic', ['Turns the traffic running through the selected phase on or off while you plan. It does not affect the score.'], 'T'));
tooltip(pauseBtn, () => tip('Pause', ['Freezes the traffic.'], 'Space'));
tooltip(skipPhaseBtn, () => tip('Skip phase', ['Jumps to the end of the phase being played.']));
tooltip(skipAllBtn, () => tip('Skip to results', ['Runs the rest without showing it and goes straight to the score.']));
tooltip(stopBtn, () => tip('Stop', ['Stops playing and goes back to planning.'], 'Esc'));
speedBtns.forEach((b, i) => tooltip(b, () => tip(`${SPEEDS[i]}× speed`, ['How fast traffic runs on screen. It does not change the result.'])));
tooltip(undoBtn, () => tip('Undo', ['Takes back the last change.'], 'Ctrl+Z'));
tooltip(redoBtn, () => tip('Redo', ['Puts back a change you undid.'], 'Ctrl+Y'));
tooltip(saveBtn, () => tip('Save to file', ['Download this plan as a file you can open again later or share.', 'Your plan also saves itself in this browser as you work.']));
tooltip(openBtn, () => tip('Open file', ['Load a plan file you saved before.', 'Your plan saves itself in this browser as you work, so you only need this for a saved file.']));
tooltip(startOverBtn, () => tip('Start over', ['Clear everything and start a new plan. Undo brings the old one back.']));
tooltip(clock, () => tip('Traffic clock', ['Minutes of simulated traffic so far.']));
tooltip(sandboxLink, () => tip('Traffic sandbox', ['A separate page for trying lane closures and traffic settings without a plan.']));
tooltip(layoutBtn, () => tip(layout === 'phone' ? 'Desktop view' : 'Phone view', [layout === 'phone' ? 'Switch to the layout for a computer with a mouse and keyboard.' : 'Switch to a layout for a phone or tablet: bigger buttons, tools along the bottom, and on-screen buttons for Delete and the like.']));
/** Back out: a career job goes back to the job board, free play to the start screen. */
const jobsLink = el('a', { class: 'btn edit-only', href: job ? boardUrl : menuUrl }, job ? '← Jobs' : '← Menu');
tooltip(jobsLink, () =>
  tip(job ? 'Back to the job board' : 'Back to the menu', [
    'Your plan saves itself, so you can come back to it.',
    job ? '' : 'The menu is where you pick career or free play.',
  ].filter(Boolean)),
);
/** The bank balance, in a career job. */
const bankEl = el('span', { class: 'bank' });
tooltip(bankEl, () => tip('Bank', ['Your money. Handing in a contract pays into it. Buy equipment with it in the yard.']));
function refreshBank(): void {
  bankEl.textContent = career ? `$${career.bank.toLocaleString()}` : '';
  bankEl.hidden = !career;
}
/** Free play's two lists, the kind of job and which version of it, and a button that picks for you. Each opens that level, with its own plan. */
function levelPickers(): HTMLElement[] {
  const kind = kindOf(freeId);
  const picker = (label: string, options: { id: string; label: string }[], current: string, open: (id: string) => string): HTMLSelectElement => {
    const s = el('select', { class: 'level-pick edit-only', 'aria-label': label }, ...options.map((o) => el('option', { value: o.id }, o.label)));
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
  tooltip(kinds, () => tip('Pick a job', ['The kind of road work to plan. Every job keeps its own plan, so you can switch and come back.']));
  const random = el('button', { class: 'btn edit-only', 'aria-label': 'Random job' }, '🎲');
  random.addEventListener('click', () => location.assign(freeUrl(randomLevelId(freeId), location.pathname)));
  tooltip(random, () => tip('Random job', ['Picks any kind of job and any version of it. The plan you have here is kept.']));
  const versions = versionsOf(kind);
  if (versions.length === 0) return [kinds, random];
  const version = picker('Version of the job', versions.map((v, i) => ({ id: v.id, label: `#${i + 1}: ${versionWords(v.spec)}` })), freeId, (id) => id);
  tooltip(version, () => tip(`This one: ${versionWords(versions.find((v) => v.id === freeId)!.spec)}`, ['Pick another version: the same kind of job on a different road: how much work, how busy, how fast. These are the jobs career contracts are drawn from.']));
  return [kinds, version, random];
}

const topbar = el(
  'header',
  { id: 'topbar' },
  panelBtn,
  jobsLink,
  // In free play the lists say which job it is; while a plan plays they are hidden and the name stands in.
  el('strong', { class: `level-name${job ? '' : ' play-only'}`, title: job ? job.title : level.name }, job ? `${job.offer.route}: ${job.work}` : `Free play: ${level.name}`),
  ...(job ? [] : levelPickers()),
  bankEl,
  el('span', { class: 'group edit-only' }, undoBtn, redoBtn),
  el('span', { class: 'group edit-only' }, saveBtn, openBtn, startOverBtn),
  el('span', { class: 'spacer' }),
  playBtn,
  skipPhaseBtn,
  skipAllBtn,
  stopBtn,
  trafficBtn,
  pauseBtn,
  el('span', { class: 'group' }, ...speedBtns),
  clock,
  layoutBtn,
  sandboxLink,
);

// The tool strip down the left, grouped: looking, laying out the work, traffic control.
const TOOL_GROUPS: ToolId[][] = [['look'], ['split', 'work'], ['lanes', 'cones', 'pave', 'signs']];
const toolStrip = el('nav', { id: 'tools', class: 'edit-only', 'aria-label': 'Tools' });
const toolBtns = new Map<ToolId, HTMLButtonElement>();
TOOL_GROUPS.forEach((group, gi) => {
  if (gi > 0) toolStrip.append(el('div', { class: 'tool-sep' }));
  for (const t of group) {
    const info = TOOL_INFO[t];
    const b = el(
      'button',
      { class: 'tool-btn', 'aria-label': `${info.label} (${info.key})` },
      icon(info.icon),
      el('span', { class: 'tool-label' }, info.label),
      el('kbd', {}, info.key),
      el('span', { class: 'lock', 'aria-hidden': 'true' }, '🔒'),
    );
    tooltip(b, () => toolTip(t), 'right');
    b.addEventListener('click', () => setTool(t));
    toolBtns.set(t, b);
    toolStrip.append(b);
  }
});

/** The bar over the road with the selected tool's options. */
const toolbar = el('div', { id: 'toolbar', class: 'edit-only' });

app.append(topbar, toolStrip, overviewWrap, toolbar, stage, panel);

const viewport = new Viewport(stage);
const cam = viewport.cam;

// ---------- phone / desktop layout ----------

let layout: Layout = initialLayout(storage);
const isPhone = (): boolean => layout === 'phone';
/** Pick the wording for the layout in use. */
const say = (desktop: string, phone: string): string => (isPhone() ? phone : desktop);

function setLayout(l: Layout, remember: boolean): void {
  layout = l;
  if (remember) rememberLayout(storage, l);
  document.body.classList.toggle('phone', l === 'phone');
  layoutBtn.textContent = l === 'phone' ? 'Desktop view' : 'Phone view';
  setPanelOpen(false);
  lastStatus = '';
  phoneBarKey = '';
  renderToolOptions();
}

function setPanelOpen(open: boolean): void {
  document.body.classList.toggle('panel-open', open);
  panelBtn.classList.toggle('active', open);
  panelBtn.setAttribute('aria-expanded', String(open));
  panelBtn.textContent = open ? 'Close panel' : 'Panel';
}

layoutBtn.addEventListener('click', () => setLayout(isPhone() ? 'desktop' : 'phone', true));
panelBtn.addEventListener('click', () => setPanelOpen(!document.body.classList.contains('panel-open')));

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
viewport.onGestureStart = () => editor.cancelPress();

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
      return `${say('Click', 'Tap')} to split the project at ${formatStation(t.s)}.`;
    case 'split':
      return `Split at ${formatStation(store.plan.splits[t.index])}: drag to move it, ${say('right-click or Delete', 'or tap Remove split')} to remove it.`;
    case 'zone': {
      const z = workZones(level, store.plan).find((w) => w.id === t.id);
      const item = z && level.workItems.find((w) => w.id === z.itemId);
      if (!z || !item) return '';
      const p = phaseOfZone(store.plan, z.id);
      const where = p < 0 ? 'not in any phase yet' : `in Phase ${p + 1}`;
      const verb = say('click', 'tap');
      const action = p === store.active ? `${verb} to take it out` : `${verb} to put it in Phase ${store.active + 1}`;
      return `${item.label}, ${formatStation(z.rect.sMin)} to ${formatStation(z.rect.sMax)} (${fmtLen(z.length)}, ${plural(Math.ceil(z.length / item.ratePerDay), 'day')}): ${where}. ${action[0].toUpperCase()}${action.slice(1)}.`;
    }
    case 'pin':
      return say(
        `Pin on the ${laneName(t.laneId)}: drag to shift the lane (Shift keeps the station), right-click to remove.`,
        `Pin on the ${laneName(t.laneId)}: drag to shift the lane ("Keep station" holds it in place along the road).`,
      );
    case 'lane':
      return `${say('Click', 'Tap')} to pin the ${laneName(t.laneId)} at ${formatStation(t.s)}, then drag to shift it.`;
    case 'cone':
      if (isPhone()) return t.end ? 'End of a cone line: drag to move it ("Straight" keeps it along the road).' : 'Cone line: drag to move it.';
      return t.end ? 'Drag to move this end of the cone line (Shift keeps it along the road). Right-click removes the line.' : 'Drag to move this cone line. Right-click removes it.';
    case 'sign':
      return say('Sign: click to select it (then Flip turns it around), drag to move it, right-click to remove it.', 'Sign: drag to move it. Flip (in the bar above) turns it around.');
    case 'pave':
      if (editor.paveMode === 'bay') return say('Emergency pull-off: drag to move it, right-click or Delete removes it.', 'Emergency pull-off: drag to move it.');
      if (isPhone()) return t.corner !== null ? 'Corner of the paving: drag to move it.' : 'Temporary paving.';
      return t.corner !== null
        ? 'Drag to move this corner of the paving. Right-click removes the corner (or the patch, if it has only three).'
        : 'Temporary paving. Click to select it (Delete removes it); right-click deletes the patch.';
  }
}

// ---------- panel ----------

const phasesBox = el('div', { class: 'phases' });
const activeBox = el('div');
const workBox = el('div');
const costBox = el('div');
const lastCostBox = el('div');
const liveTitle = el('h3', {}, 'Live traffic');
const playBox = el('div', { class: 'play-progress' });
const resultBox = el('div');
/** Career jobs: what the plan needs against what you own. */
const kitBox = el('div');
const TAB_KEY = 'ui:tab';
let panelTabs: Tabs | null = null;

/** The live traffic table: rows are built once and their numbers updated, so tooltips stay put. */
const LIVE_ROWS: { label: string; tip: string[] }[] = [
  { label: 'Flow out (5 min)', tip: ['Vehicles per hour leaving the far end of the work area, averaged over the last 5 minutes. If this is well below the traffic arriving, a queue is building.'] },
  { label: 'Queue now', tip: ['How far back slow or stopped traffic reaches right now, measured from the start of the slowdown.'] },
  { label: 'Longest queue', tip: ['The longest the queue has been since traffic started.'] },
  { label: 'Avg delay', tip: ['Average extra time each driver has lost so far compared with driving at the speed limit.'] },
  { label: 'Status', tip: ['GRIDLOCK means traffic has stopped getting through. A phase that gridlocks fails when the plan is played.'] },
];
const liveCells = LIVE_ROWS.map(() => [el('td'), el('td')] as const);
const liveOff = el('tr', {}, el('th', { colspan: '3' }, 'Traffic is off. Press Traffic (T) to run it.'));
const liveBody = el(
  'tbody',
  {},
  ...LIVE_ROWS.map((r, i) => el('tr', {}, tooltip(el('th', {}, r.label), () => tip(r.label, r.tip), 'left'), ...liveCells[i])),
  liveOff,
);

/** A panel button. A `title` attribute becomes a styled tooltip. */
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
    b.prepend('🔒 ');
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
      const b = el('button', { class: `btn${o.value === current ? ' active' : ''}${o.locked ? ' locked' : ''}`, role: 'radio', 'aria-checked': String(o.value === current) }, o.locked ? `🔒 ${o.label}` : o.label);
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
  return el('div', {}, typeof content === 'string' ? el('p', {}, content) : content, el('p', { class: 'tip-lock' }, `🔒 ${lock}`));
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
    if (locked) b.setAttribute('aria-disabled', 'true');
    else b.removeAttribute('aria-disabled');
  });
  if (toolLock(editor.tool)) setTool('work');
}

function buildPanel(): void {
  const addBtn = button(
    '+ Add phase',
    () =>
      store.edit((plan) => {
        store.active = addPhase(plan, store.active);
      }),
    { title: 'Add an empty phase after the selected one.' },
  );
  const dupBtn = button(
    'Add with same traffic control',
    () =>
      store.edit((plan) => {
        store.active = addPhase(plan, store.active, store.active);
      }),
    { title: 'Add a phase after this one that starts with the same lane shifts, cones, paving and signs.' },
  );
  const brief = el('details', { class: 'brief' }, el('summary', {}, 'About this job'), el('p', {}, level.brief));
  brief.open = storage.get('ui:brief') !== 'closed';
  brief.addEventListener('toggle', () => storage.set('ui:brief', brief.open ? 'open' : 'closed'));
  const dirs = level.directionNames.map((n) => `${n.slice(0, 1)}B`);
  const liveSection = el(
    'section',
    {},
    liveTitle,
    el('table', { class: 'readout' }, el('thead', {}, el('tr', {}, el('th'), ...dirs.map((d, i) => tooltip(el('th', {}, d), level.directionNames[i])))), liveBody),
    el('p', { class: 'muted' }, 'Traffic here runs at the busiest hour of the day, through the selected phase. Hover a row name to see what it means.'),
  );

  panelTabs = tabs(
    [
      {
        id: 'phases',
        label: 'Phases',
        body: el('div', {}, brief, section('Result', resultBox), section('Phases', phasesBox, el('div', { class: 'row' }, addBtn, dupBtn)), ...(job ? [section('Equipment', kitBox)] : [])),
        tip: () => tip('Phases', ['The job, your phases in the order they are built, and the last score.']),
      },
      {
        id: 'phase',
        label: 'Phase',
        body: el('div', {}, activeBox),
        tip: () => tip('Selected phase', ['Work hours, speed limit and a summary of the traffic control in the phase you are editing.']),
      },
      {
        id: 'work',
        label: 'Work',
        body: el('div', {}, section('Work coverage', workBox)),
        tip: () => tip('Work', ['Which phase each piece of work is in. Every piece must be in a phase to finish the project.']),
      },
      {
        id: 'costs',
        label: 'Costs',
        body: el('div', {}, section('Cost before delay', costBox), section('Last play', lastCostBox)),
        tip: () => tip('Costs', ['What the plan costs to build, and the full score from the last time you played it.']),
      },
      {
        id: 'traffic',
        label: 'Traffic',
        body: el('div', {}, liveSection),
        tip: () => tip('Traffic', ['Live numbers for the traffic running through the selected phase.']),
      },
    ],
    storage.get(TAB_KEY) ?? 'phases',
    (id) => storage.set(TAB_KEY, id),
  );

  const editOnly = (e: HTMLElement): HTMLElement => (e.classList.add('edit-only'), e);
  const playOnly = (e: HTMLElement): HTMLElement => (e.classList.add('play-only'), e);
  panel.append(
    playOnly(
      section(
        'Playing the plan',
        playBox,
        el('p', { class: 'muted' }, 'Each phase runs through the busy and quiet parts of its working hours: a few minutes to fill the road, then measured minutes.'),
      ),
    ),
    editOnly(panelTabs.root),
  );
}

async function openPlan(): Promise<void> {
  const file = await openTextFile();
  if (!file) return;
  try {
    store.replace(parsePlan(file.text, level));
    message(`Opened ${file.name}.`);
  } catch (err) {
    message(`Could not open ${file.name}: ${(err as Error).message}`);
  }
}

function refreshResultBox(): void {
  const best = loadBest();
  const parts: HTMLElement[] = [];
  if (lastResult) {
    const s = lastResult.score;
    const current = lastResult.plan === JSON.stringify(store.plan);
    const show = button('Show results', () => showResults(s, JSON.parse(lastResult!.plan), lastResult!.result));
    parts.push(
      el('div', { class: 'result-line' }, el('span', { class: `stars small${s.passed ? '' : ' none'}` }, starsText(s.stars)), ` ${fmtMoney(s.costs.total)}${s.passed ? '' : ' · failed'}`),
      el('p', { class: 'muted' }, current ? 'From the last play of this plan.' : 'The plan has changed since it was played.'),
      el('div', { class: 'row' }, show),
    );
  } else {
    parts.push(el('p', { class: 'muted' }, 'Press Play plan to run every phase and see how it scores.'));
  }
  if (best) parts.push(el('p', { class: 'muted' }, `Best on this ${job ? 'job' : 'level'}: ${starsText(best.stars)} ${fmtMoney(best.total)}`));
  const pays = handInPays();
  if (pays !== null) {
    const b = button(`Hand in, get ${fmtMoney(pays)}`, handInJob);
    parts.push(el('div', { class: 'row' }, tooltip(b, () => tip('Hand in the contract', ['Pays for your best play, whatever the plan looks like now.', 'A contract pays once: after this it leaves the job board and new ones come up.']))));
  }
  resultBox.replaceChildren(...parts);
}

// ---------- play ----------

function startPlay(): void {
  const problems = buildProblems();
  if (problems.length) {
    message(`This plan can't be built yet. ${problems[0]}`);
    panelTabs?.select('phases');
    return;
  }
  editor.cancelDrag();
  editor.hover = null;
  resultsHost.replaceChildren();
  const cached = baselineCache && baselineCache.revision === cfg.revision ? baselineCache.value : null;
  play = new PlayRun(level, store.plan, cfg, cached, (b) => (baselineCache = { revision: cfg.revision, value: b }));
  viewport.tool = null;
  document.body.classList.add('playing');
  if (state.paused) togglePause();
  refreshPlay();
}

/** Leave play mode (from the Stop button, Escape, or the results card). */
function stopPlay(): void {
  play = null;
  resultsHost.replaceChildren();
  viewport.tool = editor.pointer;
  document.body.classList.remove('playing');
  refreshPanel();
}

function finishPlay(p: PlayRun): void {
  const score = p.score as PlanScore;
  const planJson = JSON.stringify(p.plan);
  let result: PlayResult | undefined;
  if (job) {
    // Note the play on the contract. Read the career again first, in case the yard changed it in another tab.
    const r = recordPlay(loadCareer(storage), job, score);
    career = r.save;
    saveCareer(storage, career);
    result = r.result;
    refreshBank();
  } else {
    const best = loadBest();
    if (score.passed && (!best || score.stars > best.stars || (score.stars === best.stars && score.costs.total < best.total))) {
      storage.set(bestKey, JSON.stringify({ stars: score.stars, total: score.costs.total }));
    }
  }
  lastResult = { plan: planJson, score, ...(result ? { result } : {}) };
  showResults(score, p.plan, result);
}

/** What handing the contract in would pay now, or null when it can't be (free play, or no play has earned a star). */
function handInPays(): number | null {
  const best = job && career ? offerOf(career, job.id)?.best : undefined;
  return job && best ? payout(job, best).earned : null;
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
      again: startPlay,
      ...(handInPays() !== null ? { handIn: handInJob } : {}),
    }, result),
  );
}

function refreshPlay(): void {
  if (!play) return;
  renderPlayProgress(playBox, play);
  const done = play.stage === 'done';
  bannerEl.textContent = bannerText(play);
  bannerEl.hidden = done;
  skipPhaseBtn.disabled = done || play.stage !== 'phase';
  skipAllBtn.disabled = done;
  stopBtn.textContent = done ? 'Back to planning' : '■ Stop';
  clock.textContent = fmtClock(play.run.sim.t);
}

skipPhaseBtn.addEventListener('click', () => {
  // The comparison run always goes by fast, so there is only something to skip during a phase.
  if (play?.stage === 'phase' && !play.skipping) play.skipping = 'phase';
});
skipAllBtn.addEventListener('click', () => {
  if (play && play.stage !== 'done') play.skipping = 'all';
});
stopBtn.addEventListener('click', stopPlay);
playBtn.addEventListener('click', startPlay);

/** Which phase the panel last showed, so a new phase drops the cone line selection. */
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
  refreshResultBox();
  refreshKitBox();
  refreshPhasesTab();
  refreshPhaseTab();
  refreshWorkTab();
  refreshCostsTab();
  renderToolOptions();
  liveTitle.textContent = `Live traffic: ${store.phase.name}`;
  const cov = coverage(level, store.plan);
  panelTabs?.badge('phase', `${store.active + 1}`);
  panelTabs?.badge('work', cov.unassigned.length ? `${cov.unassigned.length} left` : '');
  undoBtn.disabled = !store.canUndo;
  redoBtn.disabled = !store.canRedo;
}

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
    const fmt = (n: number): string => (k.kind === 'machine' ? (n > 0 ? 'yes' : 'no') : n.toLocaleString());
    const phaseName = store.plan.phases[u.phase]?.name ?? '';
    const why = k.kind === 'machine' ? `${phaseName} needs it, for ${k.unlocks}.` : `${phaseName} uses the most: ${u.n.toLocaleString()}.`;
    return el(
      'tr',
      {},
      tooltip(el('th', {}, k.label), () => tip(k.label, [k.help, why, `You own ${fmt(owned[id])}.`, ok ? '' : 'Buy more in the yard, or change the plan.'].filter(Boolean)), 'left'),
      el('td', { class: ok ? 'good' : 'bad' }, fmt(u.n)),
      el('td', { class: ok ? 'good' : 'bad' }, fmt(owned[id])),
    );
  });
  kitBox.replaceChildren(
    items.length
      ? el('table', { class: 'readout kit' }, el('thead', {}, el('tr', {}, el('th'), el('th', {}, 'Needs'), el('th', {}, 'You own'))), el('tbody', {}, ...rows))
      : el('p', { class: 'muted' }, 'Nothing yet. Equipment is counted in the phases that have work.'),
    el('p', { class: 'muted' }, 'Each item counts the most that any one phase uses: equipment moves on from phase to phase. You can sketch with more than you own, but Play waits until you own it.'),
    el('div', { class: 'row' }, tooltip(el('a', { class: 'btn', href: yardUrl }, 'Go to the yard'), () => tip('Yard', ['Buy and sell equipment. Your plan saves itself, so you can come straight back.']))),
  );
}

/** Short names for the count bars above the road. */
const COUNT_SHORT: Partial<Record<KitItemId, string>> = { cone: 'Cones', drum: 'Drums', barrier: 'Barrier', warningSign: 'Warning', arrowBoard: 'Arrow boards', speedSign: 'Speed' };

/** "This phase: Cones 324 / 150 · ...": what the selected phase uses against what you own (career jobs only). */
function countBar(items: KitItemId[]): Node[] {
  if (!career) return [];
  const owned = career.owned;
  const use = phaseKit(level, store.phase);
  const out: Node[] = [el('span', { class: 'tb-sep' }), el('span', { class: 'muted' }, 'This phase:')];
  for (const id of items) {
    const over = use[id] > owned[id];
    const k = KIT[id];
    out.push(
      tooltip(el('span', { class: `count${over ? ' bad' : ''}` }, `${COUNT_SHORT[id] ?? k.label} ${use[id].toLocaleString()} / ${owned[id].toLocaleString()}`), () =>
        tip(k.label, [
          `${store.phase.name} uses ${use[id].toLocaleString()}; you own ${owned[id].toLocaleString()}.`,
          k.spacing ? `A line uses one every ${Math.round(mToFt(k.spacing))} ft.` : '',
          over ? 'You can sketch with more than you own, but Play waits until no phase uses more than you have. Buy more in the yard, or use fewer.' : 'Equipment moves on from phase to phase, so every phase can use all of it.',
        ].filter(Boolean)),
      ),
    );
  }
  return out;
}

// ---------- Phases tab ----------

function phaseTip(i: number): HTMLElement {
  const plan = store.plan;
  const p = plan.phases[i];
  const days = phaseDays(level, plan, i);
  const shift = SHIFTS[shiftOf(p)];
  const c = p.control;
  return tip(p.name, [
    i === store.active ? 'This is the phase you are editing.' : 'Click to edit this phase.',
    [
      `${plural(p.workZoneIds.length, 'work zone')}, ${days ? plural(days, 'working day') : 'no work yet'}.`,
      `${shift.label}${shift.crew !== 1 ? `: crews get ${Math.round(shift.crew * 100)}% of a normal day's work done` : ''}.`,
      `${plural(c.lanes.length, 'shifted lane')}, ${plural(c.cones.length, 'cone line')}, ${plural(c.paving.length, 'paving patch', 'paving patches')}, ${plural(c.signs?.length ?? 0, 'sign')}.`,
    ],
    'Days: each kind of work goes on at the same time at its own pace, so the phase lasts as long as its slowest piece.',
  ]);
}

function refreshPhasesTab(): void {
  const plan = store.plan;
  phasesBox.replaceChildren(
    ...plan.phases.map((p, i) => {
      const days = phaseDays(level, plan, i);
      const ctrl = p.control;
      const bits = [plural(p.workZoneIds.length, 'work zone'), days ? plural(days, 'day') : 'no work yet'];
      if (shiftOf(p) !== 'day') bits.push(shiftOf(p) === 'night' ? 'nights' : 'round the clock');
      if (ctrl.paving.length) bits.push(plural(ctrl.paving.length, 'paving patch', 'paving patches'));
      const info = tooltip(el('span', { class: 'grow' }, el('b', {}, p.name), el('br'), el('span', { class: 'muted' }, bits.join(' · '))), () => phaseTip(i), 'left');
      const row = el(
        'div',
        { class: `phase-row${i === store.active ? ' active' : ''}`, role: 'button', tabindex: '0' },
        el('span', { class: 'swatch', style: `background:${phaseColor(i)}` }),
        info,
        button('▲', () => store.edit((pl) => (movePhase(pl, i, i - 1), (store.active = i - 1))), { title: 'Build this phase earlier.', ...(i === 0 ? { disabled: '' } : {}) }),
        button('▼', () => store.edit((pl) => (movePhase(pl, i, i + 1), (store.active = i + 1))), { title: 'Build this phase later.', ...(i === plan.phases.length - 1 ? { disabled: '' } : {}) }),
        button(
          '✕',
          () =>
            store.edit((pl) => {
              if (removePhase(pl, i)) store.active = Math.min(store.active > i ? store.active - 1 : store.active, pl.phases.length - 1);
            }),
          { title: 'Delete this phase. Its work goes back to having no phase.', ...(plan.phases.length === 1 ? { disabled: '' } : {}) },
        ),
      );
      row.addEventListener('click', () => store.setActive(i));
      row.addEventListener('keydown', (e) => e.key === 'Enter' && store.setActive(i));
      return row;
    }),
    ...buildProblemsBox(),
  );
}

/** Everything that stops the plan being played: shifts too sharp to build, fast opposing lanes with no barrier between, work out of order, and in a career job, equipment you don't own. */
const buildProblems = (): string[] => [...ruleProblems(level, store.plan, playablePhaseIndexes()), ...kitProblemsNow()];

/** Things that stop the plan being built at all, listed under the phases. Play is refused while there are any. */
function buildProblemsBox(): HTMLElement[] {
  const problems = buildProblems();
  if (!problems.length) return [];
  return [el('div', { class: 'build-problems' }, el('b', {}, 'Can\'t be built yet'), el('ul', {}, ...problems.map((p) => el('li', {}, p))))];
}

const playablePhaseIndexes = (): number[] => store.plan.phases.flatMap((p, i) => (p.workZoneIds.length > 0 ? [i] : []));

// ---------- Phase tab ----------

const SHIFT_SHORT: Record<ShiftKind, string> = { day: 'Day', night: 'Night', allDay: 'Round the clock' };

function shiftTip(k: ShiftKind): HTMLElement {
  const s = SHIFTS[k];
  const setup = level.costs.setupPerPhase * (1 + (s.premium ? level.costs.nightPremium : 0));
  return tip(s.label, [
    'Lanes are only closed while the crew is working; the rest of the day the road is open as usual.',
    [
      s.crew === 1 ? "A normal day's work gets done each day." : `Crews get ${Math.round(s.crew * 100)}% of a normal day's work done each day.`,
      `Setup costs ${fmtMoney(Math.round(setup))}${s.premium ? ` (${Math.round(level.costs.nightPremium * 100)}% more than a day phase)` : ''}.`,
      k === 'day' ? 'Works through the busy daytime traffic, including rush hour.' : k === 'night' ? 'Night traffic is light, so closures cause far less delay.' : 'Finishes soonest, but the closure is there through every rush hour.',
    ],
  ]);
}

/** When this phase's crew works: nights avoid the traffic but cost more and go slower. */
function shiftRow(): HTMLElement {
  const label = tooltip(el('span', { class: 'setting-name' }, 'Work hours'), () =>
    tip('Work hours', ['When the crew is on the road. Hover each choice to compare.']),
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
    tip('Work-zone speed limit', [
      'The speed limit posted over the work in this phase.',
      ['Slower traffic brakes hard less often and is less dangerous to workers.', 'But every driver loses a little time, which adds to the delay cost.'],
      'A reduced speed sign (Signs tool) starts the lower limit ahead of the work, so drivers have slowed down by the time they reach it.',
    ]);
  tooltip(select, speedTip);
  return el('div', { class: 'setting' }, tooltip(el('span', { class: 'setting-name' }, 'Speed limit'), speedTip), select);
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

function refreshPhaseTab(): void {
  const ctrl = store.phase.control;
  const prev = store.active - 1;
  const days = phaseDays(level, store.plan, store.active);
  const lineFeet = ctrl.cones.reduce((sum, c) => sum + mToFt(Math.hypot(c.b.s - c.a.s, c.b.d - c.a.d)), 0);
  const byDevice = DEVICE_KINDS.map((k) => [k, ctrl.cones.filter((c) => deviceOf(c) === k).length] as const).filter(([, n]) => n > 0);
  const signs = ctrl.signs ?? [];
  const bySign = SIGN_KINDS.map((k) => [k, signs.filter((s) => s.kind === k).length] as const).filter(([, n]) => n > 0);
  activeBox.replaceChildren(
    el(
      'div',
      { class: 'phase-head' },
      el('span', { class: 'swatch', style: `background:${phaseColor(store.active)}` }),
      el('b', {}, store.phase.name),
      el('span', { class: 'muted' }, ` · ${plural(store.phase.workZoneIds.length, 'work zone')} · ${days ? plural(days, 'working day') : 'no work yet'}`),
    ),
    el(
      'div',
      { class: 'row' },
      ...(prev >= 0
        ? [button(`Copy from Phase ${prev + 1}`, () => store.edit((pl) => copyControl(pl, prev, store.active)), { title: `Replace this phase's lane shifts, cones, paving and signs with a copy of Phase ${prev + 1}'s.` })]
        : []),
      button(
        'Clear traffic control',
        () =>
          store.edit(() => {
            store.phase.control = { lanes: [], cones: [], paving: [] };
          }),
        { title: 'Remove every lane shift, cone line, paving patch and sign from this phase. Undo brings them back.' },
      ),
    ),
    section('Settings', shiftRow(), speedLimitRow()),
    section(
      'Traffic control',
      summaryRow(
        'Lanes',
        ctrl.lanes.length ? ctrl.lanes.map((l) => laneName(l.laneId)).join(', ') : 'none shifted',
        'lanes',
        // Without the line truck the Lanes tool is locked, so offer another way to undo shifts (from a plan file, say).
        toolLock('lanes') && ctrl.lanes.length
          ? button('Put back', () => store.edit(() => (store.phase.control.lanes = [])), { title: 'Put every lane back where it normally is, in this phase. Shifting lanes needs a line painting truck.' })
          : null,
      ),
      summaryRow(
        'Lines',
        ctrl.cones.length ? `${plural(ctrl.cones.length, 'line')}, ${Math.round(lineFeet).toLocaleString()} ft (${byDevice.map(([k, n]) => plural(n, k)).join(', ')})` : 'none',
        'cones',
      ),
      summaryRow(
        'Paving',
        ctrl.paving.some((pp) => !pp.bay) ? plural(ctrl.paving.filter((pp) => !pp.bay).length, 'patch', 'patches') : 'none',
        'pave',
        toolLock('pave') && ctrl.paving.length
          ? button('Remove', () => store.edit(() => (store.phase.control.paving = [])), { title: 'Remove all temporary paving and pull-offs from this phase. Paving needs a paving machine.' })
          : null,
      ),
      summaryRow(
        'Pull-offs',
        `${ctrl.paving.filter((pp) => pp.bay).length || 'none'} built. Breakdowns off the road: ${refugeWords()}`,
        'pave',
        lockable(
          button(
            'Add pull-off',
            () => {
              setTool('pave');
              if (editor.tool === 'pave') setPaveMode('bay');
            },
            { title: toolLock('pave') ?? 'Build a paved bay beside the road where a broken-down car can get out of the way.' },
          ),
          toolLock('pave') !== null,
        ),
      ),
      summaryRow('Signs', signs.length ? bySign.map(([k, n]) => plural(n, SIGN_WORD[k])).join(', ') : 'none', 'signs'),
    ),
  );
}

// ---------- Work tab ----------

function refreshWorkTab(): void {
  const plan = store.plan;
  const segs = planSegments(level, plan);
  const cov = coverage(level, plan);
  workBox.replaceChildren(
    el('p', { class: cov.unassigned.length ? 'warn' : 'ok' }, cov.unassigned.length ? `${cov.assigned} of ${cov.total} work zones are in a phase.` : `All ${cov.total} work zones are in a phase.`),
    ...level.workItems.map((item, ii) =>
      el(
        'div',
        { class: 'work-row' },
        el('span', { class: 'swatch', style: `border:1.5px dashed ${workItemColor(ii)}` }),
        tooltip(el('span', { class: 'grow' }, item.label), () => tip(item.label, [`A day crew finishes about ${fmtLen(item.ratePerDay)} of this a day.`]), 'left'),
        el(
          'span',
          { class: 'chips' },
          ...segs.map((_, si) => {
            const id = workZoneId(item.id, si);
            const p = phaseOfZone(plan, id);
            const chip = el('button', { class: 'chip', style: p >= 0 ? `background:${phaseColor(p)}` : '' }, p >= 0 ? `${p + 1}` : '–');
            chip.addEventListener('click', () => store.edit((pl) => assignZone(pl, id, p === store.active ? null : store.active)));
            return tooltip(chip, () =>
              tip(`${item.label}, segment ${si + 1}`, [p < 0 ? 'Not in a phase yet.' : `In Phase ${p + 1}.`, p === store.active ? 'Click to take it out of this phase.' : `Click to put it in Phase ${store.active + 1}.`]),
            );
          }),
        ),
      ),
    ),
    el('p', { class: 'muted' }, `${plural(segs.length, 'segment')}. Each chip is one segment of that work; click it to put it in or take it out of the selected phase. The Work tool does the same on the road.`),
  );
}

// ---------- Costs tab ----------

function refreshCostsTab(): void {
  const plan = store.plan;
  const fixed = fixedCosts(level, plan);
  const tips = costTips(level);
  const totalDays = plan.phases.reduce((sum, _, i) => sum + phaseDays(level, plan, i), 0);
  const sqft = Math.round(pavingArea(level, plan) * 10.7639);
  const row = (label: string, value: string, t: () => HTMLElement): HTMLElement => el('tr', {}, tooltip(el('th', {}, label), t, 'left'), el('td', {}, value));
  costBox.replaceChildren(
    el(
      'table',
      { class: 'facts' },
      el(
        'tbody',
        {},
        row('Phase setup', `${fmtMoney(fixed.setup)} (${plural(fixed.phasesWithWork, 'phase')})`, tips.setup.tip),
        row('Signs and boards', fmtMoney(fixed.signs), tips.signs.tip),
        row('Drums and barriers', fmtMoney(fixed.devices), tips.devices.tip),
        row('Temporary paving', `${fmtMoney(fixed.paving)} (${sqft.toLocaleString()} sq ft)`, tips.paving.tip),
        row('Line painting', `${fmtMoney(fixed.lines)} (${Math.round(mToFt(lineMoveLength(level, plan))).toLocaleString()} ft of line)`, tips.lines.tip),
        row('Construction time', plural(totalDays, 'working day'), () =>
          tip('Construction time', ['All the phases\' working days added up. Delay is charged on every one of them, so shorter phases also mean less delay.']),
        ),
      ),
    ),
    el('p', { class: 'muted' }, 'Delay, safety and breakdowns depend on traffic, so they are only worked out when you play the plan.'),
  );
  if (lastResult) {
    const current = lastResult.plan === JSON.stringify(plan);
    lastCostBox.replaceChildren(
      costTable(level, lastResult.score.costs, true),
      el('p', { class: 'muted' }, current ? 'From the last play of this plan.' : 'The plan has changed since it was played.'),
    );
  } else lastCostBox.replaceChildren(el('p', { class: 'muted' }, 'Press Play plan to see the full cost, including delay, safety and breakdowns.'));
}

// ---------- tool options bar ----------

const DEVICE_SHORT: Record<DeviceKind, string> = { cone: 'Cones', drum: 'Drums', barrier: 'Barrier' };
const SIGN_SHORT: Record<SignKind, string> = { warning: 'Warning', arrow: 'Arrow board', speed: 'Speed' };
const SIGN_WORD: Record<SignKind, string> = { warning: 'warning sign', arrow: 'arrow board', speed: 'speed sign' };

function deviceTip(k: DeviceKind): HTMLElement {
  const d = DEVICES[k];
  const cost = level.costs.devicePerFt[k];
  return tip(d.label, [
    cost > 0 ? `${fmtMoney(cost)} per foot of line, to set up and take away.` : "No extra cost: cones come with each phase's setup.",
    d.pad === null ? 'Drivers keep the usual distance from the line.' : `Drivers give it about ${mToFt(d.pad).toFixed(1)} ft more room, which squeezes the lane next to it a little.`,
    d.shield >= 1 ? 'Does not protect workers from traffic.' : `Cuts the danger to workers behind it by about ${Math.round((1 - d.shield) * 100)}%.`,
    k === 'barrier' ? `Required between lanes going opposite ways at ${FAST_MPH} mph or more, wherever they are less than ${Math.round(mToFt(HEAD_ON_GAP))} ft apart. The road turns red where it is missing.` : '',
  ]);
}

function signTip(k: SignKind): HTMLElement {
  const s = SIGNS[k];
  return tip(s.label, [
    `${fmtMoney(level.costs.signEach[k])} each, to set up and take down. The same sign in the same place in several phases is only bought once.`,
    s.help,
    k === 'speed'
      ? 'Only does something when the phase has a lower speed limit (set it in the Phase tab).'
      : `Helps drivers up to ${fmtLen(SIGN_REACH)} ahead of a lane closure, and only where the closure has no cone taper.`,
  ]);
}

/** The share of breakdowns that get off the road in the phase being edited, by direction. */
const refugeWords = (): string => refugeChance(net).map((x, i) => `${level.directionNames[i].slice(0, 1)}B ${fmtShare(x)}`).join(', ');

function pullOffTip(): HTMLElement {
  return tip('Emergency pull-offs', [
    'A paved bay beside the road where a broken-down car can get out of the way, for places where the work has taken the shoulder.',
    'A failing car limps along until it finds room to stop. The farther it has to go, the more likely it dies in its lane and blocks it.',
    `Every car stuck in a lane costs ${fmtMoney(level.costs.stuckCar)} plus the delay behind it. A pull-off costs about ${fmtMoney(Math.round(((PULL_OFF.flat + PULL_OFF.taper) * PULL_OFF.width * level.costs.tempPavingPerSqm) / 100) * 100)} on bare ground, once, however many phases use it.`,
    'Spread them out: real work zones have one about every half mile.',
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
const toolbarState = (): string => `${editor.tool}|${editor.paveMode}|${editor.draft?.length ?? -1}|${editor.selectedCone}|${editor.coneDevice}|${editor.signKind}|${editor.selectedSign}|${editor.selectedPave}`;
let toolbarKey = '';

function renderToolOptions(): void {
  toolbarKey = toolbarState();
  const t = editor.tool;
  const base = TOOL_INFO[t];
  const info = { ...base, short: say(base.short, base.touch) };
  const ctrl = store.phase.control;
  const sep = (): HTMLElement => el('span', { class: 'tb-sep' });
  const text = (s: string, cls = 'muted'): HTMLElement => el('span', { class: cls }, s);
  const parts: Node[] = [tooltip(el('span', { class: 'tb-name' }, icon(info.icon), info.label), () => toolTip(t))];

  switch (t) {
    case 'look':
      parts.push(text(info.short));
      break;
    case 'split':
      parts.push(text(info.short), sep(), text(plural(planSegments(level, store.plan).length, 'segment'), ''));
      break;
    case 'work': {
      const cov = coverage(level, store.plan);
      parts.push(
        el('span', { class: 'swatch', style: `background:${phaseColor(store.active)}` }),
        text(`Adding to ${store.phase.name}`, ''),
        sep(),
        text(cov.unassigned.length ? `${cov.unassigned.length} of ${cov.total} work zones still need a phase` : `All ${cov.total} work zones are in a phase`, cov.unassigned.length ? 'warn' : 'ok'),
        sep(),
        text(info.short),
      );
      break;
    }
    case 'lanes':
      if (ctrl.lanes.length === 0) parts.push(text(info.short));
      for (const lc of ctrl.lanes) {
        const name = laneName(lc.laneId);
        parts.push(
          sep(),
          el(
            'span',
            { class: 'tb-item' },
            `${name[0].toUpperCase()}${name.slice(1)}`,
            lockable(
              button('Pave under', () => (owns('paver') ? paveUnderLane(lc.laneId) : message(machineMessage('paver'))), {
                title: owns('paver') ? 'Add temporary paving wherever this lane leaves the existing pavement, so it has something to drive on. Replaces any paving made for this lane before.' : machineMessage('paver'),
              }),
              !owns('paver'),
            ),
            ...(ctrl.paving.some((pp) => pp.lane === lc.laneId)
              ? [button('Remove paving', () => store.edit(() => (store.phase.control.paving = store.phase.control.paving.filter((pp) => pp.lane !== lc.laneId))), { title: 'Take away the paving that "Pave under" made for this lane, in this phase.' })]
              : []),
            button('Reset', () => store.edit(() => (store.phase.control.lanes = store.phase.control.lanes.filter((l) => l.laneId !== lc.laneId))), {
              title: 'Put this lane back where it normally is, in this phase.',
            }),
          ),
        );
      }
      break;
    case 'cones': {
      parts.push(
        text('New lines:', ''),
        seg(
          DEVICE_KINDS.map((k) => ({ value: k, label: DEVICE_SHORT[k], tip: () => deviceTip(k) })),
          editor.coneDevice,
          (v) => {
            editor.coneDevice = v;
            renderToolOptions();
          },
        ),
      );
      const i = editor.selectedCone;
      const line = i !== null ? ctrl.cones[i] : undefined;
      if (i !== null && line) {
        const feet = Math.round(mToFt(Math.hypot(line.b.s - line.a.s, line.b.d - line.a.d)));
        parts.push(
          sep(),
          text(`Selected line ${i + 1} (${feet.toLocaleString()} ft):`, ''),
          seg(
            DEVICE_KINDS.map((k) => ({ value: k, label: DEVICE_SHORT[k], tip: () => deviceTip(k) })),
            deviceOf(line),
            (v) =>
              store.edit(() => {
                const l = store.phase.control.cones[i];
                if (!l) return;
                if (v === 'cone') delete l.device;
                else l.device = v;
              }),
          ),
        );
      } else parts.push(sep(), text(ctrl.cones.length ? say('Click a line to change what it is made of.', 'Tap a line to change what it is made of.') : info.short));
      parts.push(...countBar(['cone', 'drum', 'barrier']));
      break;
    }
    case 'pave':
      parts.push(
        seg<PaveMode>(
          [
            { value: 'shape', label: 'Any shape', tip: () => tip('Any shape', ['Pave whatever outline you draw, for traffic to drive on.']) },
            { value: 'bay', label: 'Pull-off', tip: pullOffTip },
          ],
          editor.paveMode,
          setPaveMode,
        ),
        sep(),
      );
      if (editor.paveMode === 'bay') {
        const i = editor.selectedPave;
        if (i !== null && ctrl.paving[i]?.bay) parts.push(button('Delete pull-off', () => editor.remove({ kind: 'pave', index: i, corner: null }), { title: 'Remove this pull-off from the phase (Delete key). Undo brings it back.' }), sep());
        parts.push(
          tooltip(text(`Breakdowns that get off the road: ${refugeWords()}`, ''), pullOffTip),
          sep(),
          text(say('Click beside a lane to build one, drag to move it. Green: room already.', 'Tap beside a lane to build one, drag to move it. Green: room already.')),
        );
      } else if (editor.draft) {
        parts.push(text(`Outlining: ${plural(editor.draft.length, 'corner')}.`, ''), text(say('Click the first corner, press Enter or double-click to finish. Esc cancels.', 'Tap the first corner or Finish shape to close it.')));
      } else {
        const sqft = Math.round(pavingArea(level, store.plan) * 10.7639);
        const sel = editor.selectedPave !== null ? ctrl.paving[editor.selectedPave] : undefined;
        if (sel && editor.selectedPave !== null) {
          const index = editor.selectedPave;
          parts.push(
            text(`Selected patch${sel.lane ? ` (made for the ${laneName(sel.lane)})` : ''}: ${Math.round(polygonArea(sel.points) * 10.7639).toLocaleString()} sq ft`, ''),
            button('Delete patch', () => editor.remove({ kind: 'pave', index, corner: null }), { title: 'Remove this paving patch from the phase (Delete key). Undo brings it back.' }),
            sep(),
          );
        } else parts.push(text(say('Click a patch to select it.', 'Tap a patch to select it.'), ''), sep());
        parts.push(
          text(info.short),
          sep(),
          tooltip(text(`Whole plan: ${sqft.toLocaleString()} sq ft charged, ${fmtMoney(fixedCosts(level, store.plan).paving)}`, ''), costTips(level).paving.tip),
        );
      }
      break;
    case 'signs':
      parts.push(
        text('Next sign:', ''),
        seg(
          SIGN_KINDS.map((k) => ({ value: k, label: SIGN_SHORT[k], tip: () => signTip(k) })),
          editor.signKind,
          (v) => {
            editor.signKind = v;
            renderToolOptions();
          },
        ),
        sep(),
      );
      {
        const i = editor.selectedSign;
        const sign = i !== null ? ctrl.signs?.[i] : undefined;
        if (sign && i !== null) {
          parts.push(
            text(`Selected ${SIGN_WORD[sign.kind]}, facing ${level.directionNames[sign.dir > 0 ? 0 : 1].toLowerCase()} traffic`, ''),
            button('Flip', () => store.edit(() => {
              const g = store.phase.control.signs?.[i];
              if (g) g.dir = g.dir > 0 ? -1 : 1;
            }), { title: 'Turn the sign to face the other direction of traffic (for example when eastbound traffic is crossed over to the westbound side).' }),
            button('Delete', () => editor.remove({ kind: 'sign', index: i }), { title: 'Remove this sign (Delete key).' }),
            sep(),
          );
        } else parts.push(text(info.short), sep());
      }
      if (career) parts.push(...countBar(['warningSign', 'arrowBoard', 'speedSign']));
      else parts.push(text(`${plural(ctrl.signs?.length ?? 0, 'sign')} in this phase`, ''));
      break;
  }
  toolbar.replaceChildren(...parts);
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
      if (r === 0) v = `${m.recentFlow(dir, sim.t).toFixed(0)} veh/h`;
      else if (r === 1) v = m.currentQueue[i] > 0 ? fmtLen(m.currentQueue[i]) : '–';
      else if (r === 2) v = m.maxQueue[i] > 0 ? fmtLen(m.maxQueue[i]) : '–';
      else if (r === 3) v = `${(m.delay[i] / Math.max(1, m.arrivals[i])).toFixed(0)} s`;
      else v = m.isGridlocked(dir, sim) ? 'GRIDLOCK' : 'moving';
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
  toolBtns.forEach((b, id) => {
    b.classList.toggle('active', id === t);
    b.setAttribute('aria-pressed', String(id === t));
  });
  renderToolOptions();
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
/** Missing barrier in the phase on screen, worked out once per edit. */
let headOn = { net, risks: headOnRisks(net) };

// ---------- phone action bar ----------

/** What a Delete press would remove, and what to call it on the button. */
function deleteAction(): { label: string; run: () => boolean } | null {
  if (editor.dragging) return null;
  const ctrl = store.phase.control;
  if (editor.tool === 'pave' && editor.selectedPave !== null && ctrl.paving[editor.selectedPave]) {
    const index = editor.selectedPave;
    const h = editor.hover;
    if (h?.kind === 'pave' && h.index === index && h.corner !== null && !ctrl.paving[index].lane && ctrl.paving[index].points.length > 3) {
      return { label: 'Remove corner', run: () => editor.remove(h) };
    }
    return { label: 'Delete patch', run: () => editor.remove({ kind: 'pave', index, corner: null }) };
  }
  if (editor.tool === 'signs' && editor.selectedSign !== null && ctrl.signs?.[editor.selectedSign]) {
    const index = editor.selectedSign;
    return { label: 'Delete sign', run: () => editor.remove({ kind: 'sign', index }) };
  }
  const h = editor.hover;
  if (!h) return null;
  switch (h.kind) {
    case 'split':
      return { label: 'Remove split', run: () => editor.remove(h) };
    case 'zone':
      return phaseOfZone(store.plan, h.id) < 0 ? null : { label: 'Take out of its phase', run: () => editor.remove(h) };
    case 'pin':
      return { label: 'Remove pin', run: () => editor.remove(h) };
    case 'cone':
      return { label: 'Delete cone line', run: () => editor.remove(h) };
    default:
      return null;
  }
}

const phoneBarState = (): string => {
  const d = deleteAction();
  return [editor.tool, editor.draft?.length ?? -1, d?.label ?? '', JSON.stringify(editor.hover), editor.lockStraight, editor.noSnap].join('|');
};
let phoneBarKey = '';

function renderPhoneBar(): void {
  phoneBarKey = phoneBarState();
  const toggle = (label: string, on: boolean, flip: () => void, about: string): HTMLButtonElement => {
    const b = button(label, () => {
      flip();
      renderPhoneBar();
    });
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', String(on));
    b.title = about;
    return b;
  };
  const parts: HTMLElement[] = [];
  const t = editor.tool;
  if (t === 'pave' && editor.draft) {
    const finish = button('Finish shape', () => editor.finishDraft());
    if (editor.draft.length < 3) finish.disabled = true;
    parts.push(
      finish,
      button('Undo corner', () => editor.undoCorner()),
      button('Cancel', () => editor.cancelDrag()),
    );
  } else {
    const d = deleteAction();
    if (d) {
      const b = button(d.label, () => {
        d.run();
        renderPhoneBar();
      });
      b.classList.add('danger');
      parts.push(b);
    }
  }
  if (t === 'lanes') parts.push(toggle('Keep station', editor.lockStraight, () => (editor.lockStraight = !editor.lockStraight), 'While on, dragging a pin only moves it sideways, not along the road.'));
  if (t === 'cones') parts.push(toggle('Straight', editor.lockStraight, () => (editor.lockStraight = !editor.lockStraight), 'While on, new cone lines run straight along the road.'));
  if (t === 'lanes' || t === 'cones' || t === 'pave') parts.push(toggle('Snap', !editor.noSnap, () => (editor.noSnap = !editor.noSnap), 'While on, points jump to lane edges and other handy lines.'));
  phoneBar.replaceChildren(...parts);
  phoneBar.classList.toggle('empty', parts.length === 0);
}

function draw(): void {
  if (netDirty) {
    net = buildNet();
    netDirty = false;
  }
  if (headOn.net !== net) headOn = { net, risks: headOnRisks(net) };
  // While playing, show the phase being run (or the last one, once done) instead of the editor's.
  const p = play;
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
    selectedSign: p ? null : editor.selectedSign,
    selectedPave: p ? null : editor.selectedPave,
    bays: p || editor.tool !== 'pave' || editor.paveMode !== 'bay' ? null : { ghost: editor.bayGhost },
    signGhost: p || editor.tool !== 'signs' ? null : editor.signGhost,
    headOn: p ? [] : headOn.risks,
  };
  if (!p && toolbarState() !== toolbarKey) renderToolOptions();
  if (!p && isPhone() && phoneBarState() !== phoneBarKey) renderPhoneBar();
  const ctx = viewport.begin();
  const view = visibleRange(viewNet, cam);
  const cl = viewNet.centerline;
  // Once done, the last phase stays on screen with its work finished.
  const work = p && p.stage !== 'baseline' && shownPhase >= 0 ? workState(level, p.plan, shownPhase, p.workProgress) : null;
  drawRoad(ctx, viewNet, view, work ? { work: () => drawConstruction(ctx, cl, work, workClock, view) } : {});
  drawZoneCells(ctx, cl, st, view);
  drawStationing(ctx, cl, level, view, STATION_EDGE);
  drawSplits(ctx, cl, st, view);
  if (traffic) {
    drawQueues(ctx, viewSim, view, QUEUE_EDGE);
    drawTraffic(ctx, viewSim, view, null, p ? p.alpha : state.paused ? 1 : Math.min(1, acc / cfg.dt));
  }
  if (!p) {
    const control = store.phase.control;
    drawSharpShifts(ctx, cl, st, view);
    drawHeadOnRisks(ctx, cl, st, view);
    if (editor.tool === 'lanes') drawLaneGuides(ctx, net, control, st, view);
    if (editor.tool === 'cones') drawConeHandles(ctx, cl, control, st, view);
    drawPullOffs(ctx, net, st, view);
    if (editor.tool === 'pave') drawPaveHandles(ctx, cl, control, st, view);
    if (editor.tool === 'signs') drawSignHandles(ctx, cl, control, st, view);
  }
  drawLabels(ctx, cam, cl, level, view, STATION_EDGE, { workItems: !p && editor.tool === 'work', highlight: null });
  if (work) drawCrewLabels(ctx, cam, cl, work, STATION_EDGE);
  drawEditorLabels(ctx, cam, cl, st, view);
  if (traffic) drawSpillLabels(ctx, viewSim, cam, QUEUE_EDGE, fmtLen);
  overview.draw(viewSim, view, fmtLen, { plannedWork: true, splits: st.plan.splits });

  viewport.canvas.style.cursor = p ? '' : editor.dragging ? 'grabbing' : cursorFor(editor.hover);
  const status = p ? say('Drag to pan, scroll to zoom. Space pauses, Esc stops.', 'Drag to move around, pinch to zoom.') : editor.tool === 'signs' && editor.signGhost && !editor.signGhost.ok ? "A sign can't stand here: traffic uses this lane." : editor.tool === 'pave' && editor.bayGhost?.problem ? (pullOffProblem(editor.bayGhost) ?? '') : describe(editor.hover);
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
  draw();
  if (now - lastUi > 250) {
    lastUi = now;
    if (play) refreshPlay();
    else updateLive();
  }
  requestAnimationFrame(frame);
}

/**
 * URL options, mainly for screenshots:
 *   ?tool=lanes&phase=2&s=700&zoom=4&warm=300&paused=1
 *   ?tool=pave&bay=1   the Pave tool, set to place emergency pull-offs
 *   &tab=costs         open a side panel tab (phases, phase, work, costs, traffic)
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
  setLayout(layout, false);
  if (q.get('panel') === '1') setPanelOpen(true);
  viewport.resize();
  cam.scale = num('zoom') ?? Math.max(2.5, Math.min(cam.height / 110, cam.width / 260));
  // Start where the work starts.
  viewport.centerOn(net.centerline.toWorld(num('s') ?? Math.min(...level.workItems.map((w) => w.footprint.sMin)), 0));
  const tool = q.get('tool') as ToolId | null;
  setTool(tool && TOOLS.includes(tool) && !toolLock(tool) ? tool : 'work');
  if (q.get('bay') === '1' && editor.tool === 'pave') editor.paveMode = 'bay';
  const tab = q.get('tab');
  if (tab) panelTabs?.select(tab);
  setSpeed(state.speed);
  trafficBtn.classList.toggle('active', state.traffic);
  refreshBank();
  refreshLocks();
  refreshPanel();
  updateLive();
  if (q.get('play') === '1' || q.get('results') === '1') {
    startPlay();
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
    career = loadCareer(storage);
    // Handed in from another tab: there is nothing left to plan here.
    if (!offerOf(career, job.id)) return location.replace(boardUrl);
    refreshBank();
    refreshLocks();
    if (!play) refreshPanel();
  });
}

buildPanel();
start();
