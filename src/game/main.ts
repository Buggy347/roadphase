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
import { LaneNetwork } from '../core/sim/laneNetwork';
import { Simulation } from '../core/sim/sim';
import { SHIFTS, SHIFT_KINDS, shiftOf, type ShiftKind } from '../core/model/shifts';
import { DEVICES, DEVICE_KINDS, SIGNS, SIGN_KINDS, deviceOf, type DeviceKind, type SignKind } from '../core/model/devices';
import { groundAt, pavePolygonsUnderLane, pavingArea } from '../core/model/paving';
import { mToFt, msToMph } from '../core/units';
import { level01 } from '../levels/level01';
import { level01Example } from '../levels/level01Example';
import { openTextFile, saveTextFile } from '../platform/files';
import { defaultStore } from '../platform/storage';
import { drawLabels, drawStationing, formatStation } from '../render/annotations';
import { phaseColor, workItemColor } from '../render/colors';
import { Overview } from '../render/overview';
import { drawRoad, visibleRange } from '../render/roadRenderer';
import { drawQueues, drawSpillLabels, drawTraffic } from '../render/trafficRenderer';
import { Viewport } from '../render/viewport';
import { el, section } from '../ui/dom';
import type { Baseline, PlanScore } from '../core/scoring/score';
import { drawConeHandles, drawPaveHandles, drawSignHandles, drawEditorLabels, drawLaneGuides, drawSplits, drawZoneCells, type EditorDrawState } from './overlay';
import { PlayRun } from './play';
import { bannerText, renderPlayProgress, renderResults, starsText } from './playView';
import { PlanStore } from './store';
import { Editor, TOOL_INFO, type Target, type ToolId } from './tools';
import '../ui/app.css';
import './game.css';

/**
 * The game page: plan the phasing of level 1. Split the project into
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

const level: Level = level01;
const cfg = makeConfig();
const storage = defaultStore();
const store = new PlanStore(level, storage);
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
let lastResult: { plan: string; score: PlanScore } | null = null;

interface Best {
  stars: number;
  total: number;
}
const bestKey = `best:${level.id}`;
function loadBest(): Best | null {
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
const overviewCanvas = el('canvas', { id: 'overview' });
const overviewWrap = el('div', { id: 'overviewWrap' }, overviewCanvas);
const statusEl = el('div', { class: 'hint' });
const toastEl = el('div', { class: 'toast' });
const bannerEl = el('div', { class: 'banner play-only' });
const resultsHost = el('div', { class: 'results-host' });
const stage = el('div', { id: 'stage' }, statusEl, toastEl, bannerEl, resultsHost);
const panel = el('aside', { id: 'panel' });
const clock = el('span', { class: 'clock' }, '0:00');
const pauseBtn = el('button', { class: 'btn' }, 'Pause');
const trafficBtn = el('button', { class: 'btn edit-only', title: 'Run traffic through the selected phase (T)' }, 'Traffic');
const playBtn = el('button', { class: 'btn primary edit-only', title: 'Run every phase and score the plan (P)' }, '▶ Play plan');
const skipPhaseBtn = el('button', { class: 'btn play-only', title: 'Jump to the end of this phase' }, 'Skip phase');
const skipAllBtn = el('button', { class: 'btn play-only', title: 'Jump straight to the results' }, 'Skip to results');
const stopBtn = el('button', { class: 'btn play-only', title: 'Stop and go back to planning (Esc)' }, '■ Stop');
const speedBtns = SPEEDS.map((s) => el('button', { class: 'btn speed' }, `${s}×`));
const toolBtns = TOOLS.map((t) => el('button', { class: 'btn tool', title: `${TOOL_INFO[t].label} (${TOOL_INFO[t].key})` }, TOOL_INFO[t].label, el('kbd', {}, TOOL_INFO[t].key)));
const undoBtn = el('button', { class: 'btn', title: 'Undo (Ctrl+Z)' }, 'Undo');
const redoBtn = el('button', { class: 'btn', title: 'Redo (Ctrl+Y)' }, 'Redo');
const topbar = el(
  'header',
  { id: 'topbar' },
  el('strong', {}, level.name),
  el('span', { class: 'group edit-only' }, ...toolBtns),
  el('span', { class: 'group edit-only' }, undoBtn, redoBtn),
  el('span', { class: 'spacer' }),
  playBtn,
  skipPhaseBtn,
  skipAllBtn,
  stopBtn,
  trafficBtn,
  pauseBtn,
  el('span', { class: 'group' }, ...speedBtns),
  clock,
  el('a', { class: 'btn', href: './sandbox.html', title: 'Traffic sandbox' }, 'Sandbox'),
);
app.append(topbar, overviewWrap, stage, panel);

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

const editor = new Editor({ level, cfg, store, cam, net: () => net, message });
viewport.tool = editor.pointer;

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
  if (!t) return TOOL_INFO[editor.tool].help;
  switch (t.kind) {
    case 'newSplit':
      return `Click to split the project at ${formatStation(t.s)}.`;
    case 'split':
      return `Split at ${formatStation(store.plan.splits[t.index])}: drag to move it, right-click or Delete to remove it.`;
    case 'zone': {
      const z = workZones(level, store.plan).find((w) => w.id === t.id);
      const item = z && level.workItems.find((w) => w.id === z.itemId);
      if (!z || !item) return '';
      const p = phaseOfZone(store.plan, z.id);
      const where = p < 0 ? 'not in any phase yet' : `in Phase ${p + 1}`;
      const action = p === store.active ? 'click to take it out' : `click to put it in Phase ${store.active + 1}`;
      return `${item.label}, ${formatStation(z.rect.sMin)} to ${formatStation(z.rect.sMax)} (${fmtLen(z.length)}, ${plural(Math.ceil(z.length / item.ratePerDay), 'day')}): ${where}. ${action[0].toUpperCase()}${action.slice(1)}.`;
    }
    case 'pin':
      return `Pin on the ${laneName(t.laneId)}: drag to shift the lane (Shift keeps the station), right-click to remove.`;
    case 'lane':
      return `Click to pin the ${laneName(t.laneId)} at ${formatStation(t.s)}, then drag to shift it.`;
    case 'cone':
      return t.end ? 'Drag to move this end of the cone line (Shift keeps it along the road). Right-click removes the line.' : 'Drag to move this cone line. Right-click removes it.';
    case 'sign':
      return 'Sign: drag to move it along the road, right-click to remove it.';
    case 'pave':
      return t.corner !== null
        ? 'Drag to move this corner of the paving. Right-click removes the corner (or the patch, if it has only three).'
        : 'Temporary paving. Drag a corner to reshape it; right-click deletes the patch.';
  }
}

// ---------- panel ----------

const phasesBox = el('div', { class: 'phases' });
const activeBox = el('div');
const toolBox = el('p', { class: 'muted' });
const workBox = el('div');
const costBox = el('div');
const liveBody = el('tbody');
const liveTitle = el('h3', {}, 'Live traffic');
const playBox = el('div', { class: 'play-progress' });
const resultBox = el('div');

function button(label: string, onClick: () => void, attrs: Record<string, string> = {}): HTMLButtonElement {
  const b = el('button', { class: 'btn', ...attrs }, label);
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    onClick();
  });
  return b;
}

function buildPanel(): void {
  const addBtn = button('+ Add phase', () =>
    store.edit((plan) => {
      store.active = addPhase(plan, store.active);
    }),
  );
  const dupBtn = button(
    'Add with same traffic control',
    () =>
      store.edit((plan) => {
        store.active = addPhase(plan, store.active, store.active);
      }),
    { title: 'Add a phase after this one that starts with its lane shifts, cones and crossovers' },
  );
  const liveSection = el('section', {}, liveTitle, el('table', { class: 'readout' }, el('thead', {}, el('tr', {}, el('th'), el('th', {}, 'EB'), el('th', {}, 'WB'))), liveBody));
  const editOnly = (e: HTMLElement): HTMLElement => (e.classList.add('edit-only'), e);
  const playOnly = (e: HTMLElement): HTMLElement => (e.classList.add('play-only'), e);
  panel.append(
    el('p', { class: 'desc' }, level.brief),
    playOnly(section('Playing the plan', playBox, el('p', { class: 'muted' }, 'Each phase runs for a design hour: a few minutes to fill the road, then 15 measured minutes.'))),
    editOnly(section('Result', resultBox)),
    editOnly(section('Phases', phasesBox, el('div', { class: 'row' }, addBtn, dupBtn))),
    editOnly(section('Selected phase', activeBox)),
    editOnly(section('Tool', toolBox)),
    editOnly(liveSection),
    editOnly(section('Work', workBox)),
    editOnly(section('Cost before delay', costBox)),
    editOnly(section(
      'Plan',
      el(
        'div',
        { class: 'row' },
        button('Save to file', () => saveTextFile(`${level.id}-plan.json`, serializePlan(store.plan))),
        button('Open file', () => void openPlan()),
        button('Start over', () => {
          if (window.confirm('Start a new plan? Your current plan is replaced (Undo brings it back).')) store.replace(newPlan(level));
        }),
      ),
      el('p', { class: 'muted' }, 'Your plan saves itself in this browser as you work.'),
    )),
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
    const show = button('Show results', () => showResults(s, JSON.parse(lastResult!.plan)));
    parts.push(
      el('div', { class: 'result-line' }, el('span', { class: `stars small${s.passed ? '' : ' none'}` }, starsText(s.stars)), ` ${fmtMoney(s.costs.total)}${s.passed ? '' : ' · failed'}`),
      el('p', { class: 'muted' }, current ? 'From the last play of this plan.' : 'The plan has changed since it was played.'),
      el('div', { class: 'row' }, show),
    );
  } else {
    parts.push(el('p', { class: 'muted' }, 'Press Play plan to run every phase and see how it scores.'));
  }
  if (best) parts.push(el('p', { class: 'muted' }, `Best on this level: ${starsText(best.stars)} ${fmtMoney(best.total)}`));
  resultBox.replaceChildren(...parts);
}

// ---------- play ----------

function startPlay(): void {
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
  lastResult = { plan: JSON.stringify(p.plan), score };
  const best = loadBest();
  if (score.passed && (!best || score.stars > best.stars || (score.stars === best.stars && score.costs.total < best.total))) {
    storage.set(bestKey, JSON.stringify({ stars: score.stars, total: score.costs.total }));
  }
  showResults(score, p.plan);
}

function showResults(score: PlanScore, plan: Plan): void {
  resultsHost.replaceChildren(
    renderResults(level, plan, score, loadBest(), {
      back: stopPlay,
      again: startPlay,
    }),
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

function refreshPanel(): void {
  const plan = store.plan;
  refreshResultBox();

  phasesBox.replaceChildren(
    ...plan.phases.map((p, i) => {
      const days = phaseDays(level, plan, i);
      const ctrl = p.control;
      const bits = [plural(p.workZoneIds.length, 'work zone'), days ? plural(days, 'day') : 'no work yet'];
      if (shiftOf(p) !== 'day') bits.push(shiftOf(p) === 'night' ? 'nights' : 'round the clock');
      if (ctrl.paving.length) bits.push(plural(ctrl.paving.length, 'paving patch', 'paving patches'));
      const row = el(
        'div',
        { class: `phase-row${i === store.active ? ' active' : ''}`, role: 'button', tabindex: '0' },
        el('span', { class: 'swatch', style: `background:${phaseColor(i)}` }),
        el('span', { class: 'grow' }, el('b', {}, p.name), el('br'), el('span', { class: 'muted' }, bits.join(' · '))),
        button('▲', () => store.edit((pl) => (movePhase(pl, i, i - 1), (store.active = i - 1))), { title: 'Move earlier', ...(i === 0 ? { disabled: '' } : {}) }),
        button('▼', () => store.edit((pl) => (movePhase(pl, i, i + 1), (store.active = i + 1))), { title: 'Move later', ...(i === plan.phases.length - 1 ? { disabled: '' } : {}) }),
        button(
          '✕',
          () =>
            store.edit((pl) => {
              if (removePhase(pl, i)) store.active = Math.min(store.active > i ? store.active - 1 : store.active, pl.phases.length - 1);
            }),
          { title: 'Delete phase (its work goes back to unassigned)', ...(plan.phases.length === 1 ? { disabled: '' } : {}) },
        ),
      );
      row.addEventListener('click', () => store.setActive(i));
      row.addEventListener('keydown', (e) => e.key === 'Enter' && store.setActive(i));
      return row;
    }),
  );

  const ctrl = store.phase.control;
  const parts = [
    plural(ctrl.lanes.length, 'shifted lane'),
    plural(ctrl.cones.length, 'cone line'),
    plural(ctrl.paving.length, 'paving patch', 'paving patches'),
    plural(ctrl.signs?.length ?? 0, 'sign'),
  ];
  const prev = store.active - 1;
  activeBox.replaceChildren(
    el('div', {}, el('span', { class: 'swatch', style: `background:${phaseColor(store.active)}` }), ' ', el('b', {}, store.phase.name), ` · ${parts.join(' · ')}`),
    el(
      'div',
      { class: 'row' },
      ...(prev >= 0 ? [button(`Copy control from Phase ${prev + 1}`, () => store.edit((pl) => copyControl(pl, prev, store.active)))] : []),
      button('Clear control', () =>
        store.edit(() => {
          store.phase.control = { lanes: [], cones: [], paving: [] };
        }),
      ),
    ),
    shiftRow(),
    speedLimitRow(),
    ...deviceRows(),
    signRow(),
    ...ctrl.lanes.map((lc) =>
      el(
        'div',
        { class: 'lane-row' },
        `Shifted: ${laneName(lc.laneId)}`,
        button('Pave under', () => paveUnderLane(lc.laneId), { title: 'Add temporary paving wherever this lane leaves existing pavement' }),
        button('Reset', () => store.edit(() => (ctrl.lanes = ctrl.lanes.filter((l) => l.laneId !== lc.laneId)))),
      ),
    ),
  );

  toolBox.textContent = TOOL_INFO[editor.tool].help;
  liveTitle.textContent = `Live traffic: ${store.phase.name}`;

  // Work coverage: one chip per segment for each work item.
  const segs = planSegments(level, plan);
  const cov = coverage(level, plan);
  workBox.replaceChildren(
    el('p', { class: cov.unassigned.length ? 'warn' : 'ok' }, cov.unassigned.length ? `${cov.assigned} of ${cov.total} work zones are in a phase.` : `All ${cov.total} work zones are in a phase.`),
    ...level.workItems.map((item, ii) =>
      el(
        'div',
        { class: 'work-row' },
        el('span', { class: 'swatch', style: `border:1.5px dashed ${workItemColor(ii)}` }),
        el('span', { class: 'grow' }, item.label),
        el(
          'span',
          { class: 'chips' },
          ...segs.map((_, si) => {
            const id = workZoneId(item.id, si);
            const p = phaseOfZone(plan, id);
            const chip = el('button', { class: 'chip', title: `Segment ${si + 1}: ${p < 0 ? 'not in a phase' : `Phase ${p + 1}`}`, style: p >= 0 ? `background:${phaseColor(p)}` : '' }, p >= 0 ? `${p + 1}` : '–');
            chip.addEventListener('click', () => store.edit((pl) => assignZone(pl, id, p === store.active ? null : store.active)));
            return chip;
          }),
        ),
      ),
    ),
    el('p', { class: 'muted' }, `${plural(segs.length, 'segment')}. Each chip is one segment of that work; click it to put it in or take it out of the selected phase.`),
  );

  const fixed = fixedCosts(level, plan);
  const totalDays = plan.phases.reduce((sum, _, i) => sum + phaseDays(level, plan, i), 0);
  costBox.replaceChildren(
    el(
      'table',
      { class: 'facts' },
      el(
        'tbody',
        {},
        el('tr', {}, el('th', {}, 'Phase setup'), el('td', {}, `${fixed.phasesWithWork} × ${fmtMoney(level.costs.setupPerPhase)} = ${fmtMoney(fixed.setup)}`)),
        el('tr', {}, el('th', {}, 'Signs and boards'), el('td', {}, fmtMoney(fixed.signs))),
        el('tr', {}, el('th', {}, 'Drums and barriers'), el('td', {}, fmtMoney(fixed.devices))),
        el('tr', {}, el('th', {}, 'Temporary paving'), el('td', {}, `${Math.round(pavingArea(level, plan) * 10.7639).toLocaleString()} sq ft = ${fmtMoney(fixed.paving)}`)),
        el('tr', {}, el('th', {}, 'Construction time'), el('td', {}, plural(totalDays, 'working day'))),
      ),
    ),
    el('p', { class: 'muted' }, `Delay costs ${fmtMoney(level.costs.valueOfTimePerVehHour)} per vehicle-hour and is added when the plan is played.`),
  );

  undoBtn.disabled = !store.canUndo;
  redoBtn.disabled = !store.canRedo;
}

function updateLive(): void {
  const m = sim.metrics;
  const both = (f: (i: 0 | 1) => string): string[] => [f(0), f(1)];
  const rows: [string, string[]][] = state.traffic
    ? [
        ['Flow out (5 min)', both((i) => `${m.recentFlow(DIRS[i], sim.t).toFixed(0)} veh/h`)],
        ['Queue now', both((i) => (m.currentQueue[i] > 0 ? fmtLen(m.currentQueue[i]) : '–'))],
        ['Longest queue', both((i) => (m.maxQueue[i] > 0 ? fmtLen(m.maxQueue[i]) : '–'))],
        ['Avg delay', both((i) => `${(m.delay[i] / Math.max(1, m.arrivals[i])).toFixed(0)} s`)],
        ['Status', both((i) => (m.isGridlocked(DIRS[i], sim) ? 'GRIDLOCK' : 'moving'))],
      ]
    : [['Traffic is off', ['', '']]];
  liveBody.replaceChildren(
    ...rows.map(([label, vals]) => el('tr', {}, el('th', {}, label), ...vals.map((v) => el('td', { class: v === 'GRIDLOCK' ? 'bad' : '' }, v)))),
  );
  clock.textContent = fmtClock(sim.t);
}

// ---------- controls ----------

/** Which sign the Signs tool puts up next. */
function signRow(): HTMLElement {
  const select = el('select', { title: 'What the next sign placed with the Signs tool is.' });
  for (const k of SIGN_KINDS) select.append(el('option', { value: k, title: SIGNS[k].help }, `${SIGNS[k].label} ($${level.costs.signEach[k].toLocaleString()})`));
  select.value = editor.signKind;
  select.addEventListener('change', () => (editor.signKind = select.value as SignKind));
  return el('div', { class: 'lane-row' }, 'New signs are ', select);
}

/** What cone lines are made of: a choice for new lines, and one per existing line. */
function deviceRows(): HTMLElement[] {
  const choices = (current: DeviceKind): HTMLSelectElement => {
    const select = el('select');
    for (const k of DEVICE_KINDS) {
      const cost = level.costs.devicePerFt[k];
      select.append(el('option', { value: k }, cost > 0 ? `${DEVICES[k].label} ($${cost}/ft)` : DEVICES[k].label));
    }
    select.value = current;
    return select;
  };
  const forNew = choices(editor.coneDevice);
  forNew.title = 'What the next line you draw with the Cones tool is made of. Barriers protect workers best but cost the most.';
  forNew.addEventListener('change', () => (editor.coneDevice = forNew.value as DeviceKind));
  const rows = [el('div', { class: 'lane-row' }, 'New lines are ', forNew)];
  store.phase.control.cones.forEach((line, i) => {
    const select = choices(deviceOf(line));
    select.addEventListener('change', () =>
      store.edit(() => {
        if (select.value === 'cone') delete line.device;
        else line.device = select.value as DeviceKind;
      }),
    );
    const feet = Math.round(mToFt(Math.hypot(line.b.s - line.a.s, line.b.d - line.a.d)));
    rows.push(el('div', { class: 'lane-row' }, `Line ${i + 1} (${feet.toLocaleString()} ft) `, select));
  });
  return rows;
}

/** When this phase's crew works: nights avoid the traffic but cost more and go slower. */
function shiftRow(): HTMLElement {
  const select = el('select', { title: 'Lane closures and work zones only exist while the crew works. Night work avoids the traffic, but crews are slower and setup costs more.' });
  for (const k of SHIFT_KINDS) select.append(el('option', { value: k }, SHIFTS[k].label));
  select.value = shiftOf(store.phase);
  select.addEventListener('change', () =>
    store.edit(() => {
      if (select.value === 'day') delete store.phase.shift;
      else store.phase.shift = select.value as ShiftKind;
    }),
  );
  return el('div', { class: 'lane-row' }, 'Work hours ', select);
}

/** The posted limit over this phase's work stretch. Lower is safer but slower. */
function speedLimitRow(): HTMLElement {
  const normal = Math.round(msToMph(level.speedLimit));
  const select = el('select', { title: 'Speed limit posted over the work zones in this phase. Lower is safer, but drivers lose more time.' });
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
  return el('div', { class: 'lane-row' }, 'Work-zone speed limit ', select);
}

/** One undo step: paving along a shifted lane wherever it leaves pavement. */
function paveUnderLane(laneId: string): void {
  const def = level.lanes.find((l) => l.id === laneId);
  const lc = store.phase.control.lanes.find((l) => l.laneId === laneId);
  if (!def || !lc) return;
  const patches = pavePolygonsUnderLane(groundAt(level, store.plan, store.active), def.d, def.width, lc.handles, net.length);
  if (patches.length === 0) {
    message('That lane stays on pavement, so it needs no paving.');
    return;
  }
  store.edit(() => store.phase.control.paving.push(...patches));
}

function setTool(t: ToolId): void {
  editor.cancelDrag();
  editor.tool = t;
  editor.hover = null;
  toolBtns.forEach((b, i) => b.classList.toggle('active', TOOLS[i] === t));
  toolBox.textContent = TOOL_INFO[t].help;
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

toolBtns.forEach((b, i) => b.addEventListener('click', () => setTool(TOOLS[i])));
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
    if (editor.remove()) e.preventDefault();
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
      return t.corner !== null ? 'move' : '';
    default:
      return 'move';
  }
}

let lastStatus = '';
function draw(): void {
  if (netDirty) {
    net = buildNet();
    netDirty = false;
  }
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
  };
  const ctx = viewport.begin();
  const view = visibleRange(viewNet, cam);
  const cl = viewNet.centerline;
  drawRoad(ctx, viewNet, view);
  drawZoneCells(ctx, cl, st, view);
  drawStationing(ctx, cl, level, view, STATION_EDGE);
  drawSplits(ctx, cl, st, view);
  if (traffic) {
    drawQueues(ctx, viewSim, view, QUEUE_EDGE);
    drawTraffic(ctx, viewSim, view, null);
  }
  if (!p) {
    const control = store.phase.control;
    if (editor.tool === 'lanes') drawLaneGuides(ctx, net, control, st, view);
    if (editor.tool === 'cones') drawConeHandles(ctx, cl, control, st, view);
    if (editor.tool === 'pave') drawPaveHandles(ctx, cl, control, st, view);
    if (editor.tool === 'signs') drawSignHandles(ctx, cl, control, st, view);
  }
  drawLabels(ctx, cam, cl, level, view, STATION_EDGE, { workItems: !p && editor.tool === 'work', highlight: null });
  drawEditorLabels(ctx, cam, cl, st, view);
  if (traffic) drawSpillLabels(ctx, viewSim, cam, QUEUE_EDGE, fmtLen);
  overview.draw(viewSim, view, fmtLen, { plannedWork: true, splits: st.plan.splits });

  viewport.canvas.style.cursor = p ? '' : editor.dragging ? 'grabbing' : cursorFor(editor.hover);
  const status = p ? 'Drag to pan, scroll to zoom. Space pauses, Esc stops.' : describe(editor.hover);
  if (status !== lastStatus) {
    statusEl.textContent = status;
    lastStatus = status;
  }
}

let last = performance.now();
let acc = 0;
let lastUi = 0;
function frame(now: number): void {
  const realDt = Math.min(0.1, (now - last) / 1000);
  last = now;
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
 *   &play=1            start playing the plan
 *   &watch=120         ...and play through 120 s of watched (measured) time
 *   &results=1         ...or run it all and show the results
 * and in dev builds ?example=1 loads the example plan.
 */
function start(): void {
  const q = new URLSearchParams(location.search);
  const num = (k: string): number | null => (q.has(k) && Number.isFinite(Number(q.get(k))) ? Number(q.get(k)) : null);
  if (import.meta.env.DEV && q.get('example') === '1') store.replace(level01Example());
  const phase = num('phase');
  if (phase !== null) store.setActive(phase - 1);
  const warm = num('warm');
  if (warm !== null) while (sim.t < warm) sim.step();
  viewport.resize();
  cam.scale = num('zoom') ?? Math.max(2.5, Math.min(cam.height / 110, cam.width / 260));
  viewport.centerOn(net.centerline.toWorld(num('s') ?? level.projectLimits.sMin, 0));
  const tool = q.get('tool') as ToolId | null;
  setTool(tool && TOOLS.includes(tool) ? tool : 'work');
  setSpeed(state.speed);
  trafficBtn.classList.toggle('active', state.traffic);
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

buildPanel();
start();
