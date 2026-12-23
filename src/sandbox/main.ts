import { DIRS, dirIndex } from '../core/model/level';
import { makeConfig, type SimConfig } from '../core/sim/config';
import { LaneNetwork } from '../core/sim/laneNetwork';
import { runPhase } from '../core/sim/runPhase';
import { Simulation, type Vehicle } from '../core/sim/sim';
import { mToFt, msToMph } from '../core/units';
import { SCENARIOS, type Scenario } from '../levels/scenarios';
import { Overview } from '../render/overview';
import { drawRoad, visibleRange } from '../render/roadRenderer';
import { drawQueues, drawSpillLabels, drawTraffic, vehiclePose } from '../render/trafficRenderer';
import { Viewport } from '../render/viewport';
import { el, section, slider, tip, tooltip } from '../ui/dom';
import { binderClip } from '../ui/paper';
import { titleCase } from '../ui/words';
import '../ui/app.css';
import '../ui/paper.css';
import '../game/game.css';
import './sandbox.css';

/**
 * Traffic sandbox: ready-made work zones on level 1's road, with a slider for
 * everything about the traffic. Nothing here is scored or changes a plan.
 */

const QUEUE_EDGE = 22.5;
const SPEEDS = [1, 4, 16, 64];

const fmtFt = (m: number): string => `${Math.round(mToFt(m)).toLocaleString()} ft`;
const fmtLen = (m: number): string => (mToFt(m) >= 2640 ? `${(mToFt(m) / 5280).toFixed(2)} mi` : fmtFt(m));
const fmtMph = (ms: number): string => (Number.isFinite(ms) ? `${msToMph(ms).toFixed(0)} mph` : '–');
const fmtCars = (perHour: number): string => Math.round(perHour).toLocaleString();
/** Speeding up and braking, in what a speedometer would show. */
const fmtPace = (ms2: number): string => `${msToMph(ms2).toFixed(1)} mph per second`;
const fmtClock = (t: number): string => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;

const cfg: SimConfig = makeConfig();
const state = {
  scenario: SCENARIOS[0] as Scenario,
  demand: [...SCENARIOS[0].level.demand] as [number, number],
  truckShare: SCENARIOS[0].level.truckShare,
  seed: 1,
  speed: 4,
  paused: false,
  selected: null as Vehicle | null,
  follow: false,
};

let net!: LaneNetwork;
let sim!: Simulation;

// ---------- DOM ----------

const app = document.getElementById('app') as HTMLDivElement;
app.classList.add('sandbox', 'desk');
const overviewCanvas = el('canvas', { id: 'overview' });
const stage = el('div', { id: 'stage' }, el('div', { class: 'hint on-paper' }, 'Drag to pan, scroll to zoom. Click a car to see what it is doing. Space pauses.'));
const overviewWrap = el('div', { id: 'overviewWrap' }, overviewCanvas);
const panel = el('div', { id: 'panel', class: 'paper on-paper' });
const clock = el('span', { class: 'clock' }, '0:00');
const pauseBtn = el('button', { class: 'btn' }, 'Pause');
const speedBtns = SPEEDS.map((s) => el('button', { class: 'btn' }, `${s}×`));
const scenarioSelect = el('select', { class: 'level-pick', 'aria-label': 'Work zone' }, ...SCENARIOS.map((s) => el('option', { value: s.id }, titleCase(s.name))));
const restartBtn = el('button', { class: 'btn' }, 'Restart');
restartBtn.addEventListener('click', () => restart());
const newTrafficBtn = el('button', { class: 'btn' }, 'New Traffic');
newTrafficBtn.addEventListener('click', () => {
  state.seed++;
  restart();
});
tooltip(scenarioSelect, () => tip('Work Zone', ['Pick a ready-made setup to watch.']));
tooltip(pauseBtn, () => tip('Pause', ['Freezes the traffic.'], 'Space'));
speedBtns.forEach((b, i) => tooltip(b, () => tip(`${SPEEDS[i]}× Speed`, ['How fast time passes.'], String(i + 1))));
tooltip(restartBtn, () => tip('Restart', ['Starts again on an empty road, with the same cars.']));
tooltip(newTrafficBtn, () => tip('New Traffic', ['Starts again with different cars and drivers.']));
tooltip(clock, () => tip('Traffic Clock', ['Minutes of simulated traffic so far.']));

const topbar = el(
  'header',
  { id: 'topbar' },
  el('a', { class: 'bar-btn', href: './?free=1' }, '← Free Play'),
  el('strong', { class: 'level-name' }, 'Traffic Sandbox'),
  scenarioSelect,
  el('span', { class: 'test-controls' }, pauseBtn, el('span', { class: 'group' }, ...speedBtns), restartBtn, newTrafficBtn),
  el('span', { class: 'spacer' }),
  clock,
);
app.append(
  topbar,
  el('section', { id: 'road', 'aria-label': 'The road' }, overviewWrap, stage),
  el('aside', { class: 'clipboard', 'aria-label': 'Numbers and settings' }, binderClip(), panel),
);

const viewport = new Viewport(stage);
const cam = viewport.cam;
const overview = new Overview(overviewCanvas);

// ---------- panel ----------

const heading = el('h2');
const description = el('p');
const readoutBody = el('tbody');
const inspectBox = el('div', { class: 'inspect' });
const evalBox = el('div', { class: 'eval' });
const evalBtn = el('button', { class: 'paper-btn main' }, 'Measure This Setup');

function cfgSlider(label: string, key: keyof SimConfig, min: number, max: number, step: number, format: (v: number) => string, help: string): HTMLElement {
  return slider({
    label,
    min,
    max,
    step,
    help,
    format,
    get: () => cfg[key],
    set: (v) => {
      cfg[key] = v;
      cfg.revision++;
    },
  });
}

/** Two columns of numbers, one for each direction. */
const bothWays = (body: HTMLElement): HTMLElement =>
  el('table', {}, el('thead', {}, el('tr', {}, el('th'), ...state.scenario.level.directionNames.map((n) => el('th', { scope: 'col' }, n)))), body);

function buildPanel(): void {
  const demandSliders = DIRS.map((dir) => {
    const i = dirIndex(dir);
    return slider({
      label: `${state.scenario.level.directionNames[i]} Traffic`,
      min: 0,
      max: 3000,
      step: 50,
      help: 'How many cars and trucks arrive each hour.',
      format: (v) => `${fmtCars(v)} an hour`,
      get: () => state.demand[i],
      set: (v) => {
        state.demand[i] = v;
        sim.demand[i] = v;
      },
    });
  });
  const pct = (v: number): string => `${Math.round(v * 100)}%`;
  const trucks = slider({
    label: 'Trucks',
    min: 0,
    max: 0.3,
    step: 0.01,
    help: 'The share of the traffic that is trucks. They are longer, and slower to speed up.',
    format: pct,
    get: () => state.truckShare,
    set: (v) => {
      state.truckShare = v;
      sim.truckShare = v;
    },
  });

  panel.append(
    heading,
    description,
    section('What the Traffic Is Doing', bothWays(readoutBody)),
    section('Selected Car', inspectBox),
    section('Measure', el('p', {}, 'Lets the road fill for 5 minutes, then measures 15 minutes. Takes a few seconds.'), evalBtn, evalBox),
    section('Traffic', ...demandSliders, trucks),
    section(
      'Drivers',
      cfgSlider('Following Time', 'headwayMean', 0.8, 2.0, 0.05, (v) => `${v.toFixed(2)} s`, 'How many seconds behind the car ahead drivers like to stay.'),
      cfgSlider('Gap When Stopped', 'minGap', 1, 4, 0.1, fmtFt, 'The space drivers leave to the car ahead in a queue.'),
      cfgSlider('Speeding Up', 'carAccel', 0.6, 3, 0.1, fmtPace, 'How quickly cars pick up speed.'),
      cfgSlider('Normal Braking', 'carDecel', 1, 4, 0.1, fmtPace, 'How hard drivers brake when nothing is wrong.'),
      cfgSlider('Usual Speed', 'speedFactorMean', 0.85, 1.25, 0.01, (v) => `${pct(v)} of limit`, 'How fast drivers go on an empty road, compared with the speed limit.'),
      cfgSlider('Speed Differences', 'speedFactorSd', 0, 0.15, 0.01, pct, 'How much that speed differs from one driver to the next.'),
    ),
    section(
      'Changing Lanes',
      cfgSlider('Politeness', 'politeness', 0, 1, 0.05, pct, 'How much drivers care about the cars they would cut in front of.'),
      cfgSlider('Gain Needed', 'lcThreshold', 0, 1, 0.05, fmtPace, 'How much better the other lane must be before a driver changes.'),
      cfgSlider('Keeping Right', 'keepRightBias', 0, 0.6, 0.05, fmtPace, 'How strongly drivers prefer the right lane.'),
      cfgSlider('Courteous Drivers', 'cooperativeShare', 0, 1, 0.05, pct, 'The share who slow down to let a merging car in.'),
      cfgSlider('Late Mergers', 'lateMergerShare', 0, 1, 0.05, pct, 'The share who stay in a closing lane until near its end.'),
    ),
    section(
      'Near the Work',
      cfgSlider('Cones Seen From', 'conePerceive', 100, 1000, 25, fmtFt, 'How far ahead drivers move out of a lane that cones close.'),
      cfgSlider('Bare Work Seen From', 'workPerceive', 30, 300, 5, fmtFt, 'How far ahead drivers notice a blocked lane with no cones.'),
      cfgSlider('Extra Following Time', 'workZoneHeadwayFactor', 1, 1.5, 0.01, (v) => `${Math.round((v - 1) * 100)}% more`, 'Drivers hang back more beside work and cones.'),
      cfgSlider('Extra Following Time, Single File', 'singleFileHeadwayFactor', 1, 1.6, 0.01, (v) => `${Math.round((v - 1) * 100)}% more`, 'Drivers hang back the most going past a closed lane.'),
    ),
  );
}

evalBtn.addEventListener('click', () => {
  evalBtn.disabled = true;
  evalBtn.textContent = 'Measuring…';
  // Let the button repaint first.
  setTimeout(() => {
    const res = runPhase(new LaneNetwork(state.scenario.level, state.scenario.input, cfg), cfg, {
      seed: state.seed,
      demand: [...state.demand],
      truckShare: state.truckShare,
    });
    const rows = [
      ['Cars Out per Hour', ...res.dirs.map((d) => fmtCars(d.flowOut))],
      ['Average Delay', ...res.dirs.map((d) => `${d.avgDelay.toFixed(0)} s`)],
      ['Longest Queue', ...res.dirs.map((d) => (d.maxQueue > 0 ? fmtLen(d.maxQueue) : 'None'))],
      ['Got Through', ...res.dirs.map((d) => `${(d.throughput * 100).toFixed(0)}%`)],
      ['Average Speed', ...res.dirs.map((d) => fmtMph(d.meanSpeed))],
      ['Status', ...res.dirs.map((d) => (d.gridlock ? 'GRIDLOCK' : 'Moving'))],
    ];
    evalBox.replaceChildren(bothWays(el('tbody', {}, ...rows.map((r) => el('tr', {}, ...r.map((c, i) => (i ? el('td', { class: c === 'GRIDLOCK' ? 'bad' : '' }, c) : el('th', { scope: 'row' }, c))))))));
    evalBtn.disabled = false;
    evalBtn.textContent = 'Measure Again';
  }, 40);
});

function updateReadouts(): void {
  const m = sim.metrics;
  const both = (f: (i: 0 | 1) => string): string[] => [f(0), f(1)];
  const rows: [string, string[]][] = [
    ['Cars Out per Hour', both((i) => fmtCars(m.recentFlow(i === 0 ? 1 : -1, sim.t)))],
    ['Average Speed', both((i) => fmtMph(m.currentSpeed[i]))],
    ['On the Road', both((i) => `${m.onRoad[i]}`)],
    ['Waiting to Enter', both((i) => `${sim.pending[i].length}`)],
    ['Queue Now', both((i) => (m.currentQueue[i] > 0 ? fmtLen(m.currentQueue[i]) : 'None'))],
    ['Longest Queue', both((i) => (m.maxQueue[i] > 0 ? fmtLen(m.maxQueue[i]) : 'None'))],
    ['Average Delay', both((i) => `${(m.delay[i] / Math.max(1, m.arrivals[i])).toFixed(0)} s`)],
    ['Status', both((i) => (m.isGridlocked(i === 0 ? 1 : -1, sim) ? 'GRIDLOCK' : 'Moving'))],
  ];
  readoutBody.replaceChildren(
    ...rows.map(([label, vals]) => el('tr', {}, el('th', { scope: 'row' }, label), ...vals.map((v) => el('td', { class: v === 'GRIDLOCK' ? 'bad' : '' }, v)))),
  );
  clock.textContent = fmtClock(sim.t);

  const v = state.selected;
  if (v && !v.removed) {
    const lane = net.lanes[v.lane];
    const [way, side] = lane.id.split('-');
    const where = `${state.scenario.level.directionNames[way === 'eb' ? 0 : 1].toLowerCase()} ${side === 'in' ? 'inside' : 'outside'} lane`;
    const doing = v.mandatory ? `Merging. The lane ends in ${fmtFt(v.dEnd)}.` : v.yieldTo ? 'Slowing down to let a car in.' : 'Driving along.';
    const follow = el('button', { class: 'paper-btn' }, state.follow ? 'Stop Following' : 'Follow This Car');
    follow.addEventListener('click', () => {
      state.follow = !state.follow;
      updateReadouts();
    });
    // Rebuilt four times a second: keep the keyboard on the button.
    const focused = inspectBox.contains(document.activeElement);
    inspectBox.replaceChildren(
      el('p', {}, el('b', {}, `${v.truck ? 'Truck' : 'Car'} ${v.id}`), ` (${where})`),
      el('p', {}, `Going ${fmtMph(v.v)}, would like ${fmtMph(v.v0)}. Lost ${v.delay.toFixed(0)} seconds so far.`),
      el('p', {}, doing),
      el('p', {}, `Stays ${v.T.toFixed(1)} seconds behind the car ahead. ${v.cooperative ? 'Lets others in' : "Doesn't let others in"}, and merges ${v.eagerness < 0.5 ? 'late' : 'early'}.`),
      follow,
    );
    if (focused) follow.focus();
  } else if (v) {
    state.selected = null;
    state.follow = false;
    inspectBox.replaceChildren(el('p', {}, 'That car has left the road. Click another.'));
  }
}

// ---------- simulation lifecycle ----------

function deselect(): void {
  state.selected = null;
  state.follow = false;
  inspectBox.replaceChildren(el('p', {}, 'Click a car on the road to see what it is doing.'));
}

function restart(): void {
  net = new LaneNetwork(state.scenario.level, state.scenario.input, cfg);
  sim = new Simulation(net, cfg, { seed: state.seed, demand: [...state.demand], truckShare: state.truckShare });
  deselect();
  evalBox.replaceChildren();
  evalBtn.textContent = 'Measure This Setup';
}

function setScenario(id: string): void {
  const sc = SCENARIOS.find((s) => s.id === id) ?? SCENARIOS[0];
  state.scenario = sc;
  heading.textContent = titleCase(sc.name);
  description.textContent = sc.description;
  scenarioSelect.value = sc.id;
  restart();
  focusOnWork();
}

/** Point the camera at the interesting part of the scenario. */
function focusOnWork(): void {
  const input = state.scenario.input;
  const stations = [
    ...input.activeZones.flatMap((z) => [z.sMin, z.sMax]),
    ...input.control.cones.flatMap((c) => [c.a.s, c.b.s]),
    ...input.control.lanes.flatMap((l) => l.handles.map((h) => h.s)),
  ];
  const s = stations.length ? Math.min(...stations) + 150 : net.length / 2;
  const p = net.centerline.toWorld(s, 0);
  cam.cx = p.x;
  cam.cy = p.y;
  cam.scale = Math.max(4.5, cam.width / 280);
}

function setSpeed(s: number): void {
  state.speed = s;
  speedBtns.forEach((b, i) => b.classList.toggle('active', SPEEDS[i] === s));
}

function togglePause(): void {
  state.paused = !state.paused;
  pauseBtn.textContent = state.paused ? 'Resume' : 'Pause';
}

// ---------- input ----------

pauseBtn.addEventListener('click', togglePause);
speedBtns.forEach((b, i) => b.addEventListener('click', () => setSpeed(SPEEDS[i])));
scenarioSelect.addEventListener('change', () => setScenario(scenarioSelect.value));

viewport.onManualPan = () => (state.follow = false);
viewport.onClick = (w) => pickVehicle(w);
viewport.onResize = () => {
  const o = overviewWrap.getBoundingClientRect();
  overview.resize(o.width, o.height, window.devicePixelRatio || 1);
};
overview.attach(
  () => net.length,
  (s) => {
    viewport.centerOn(net.centerline.toWorld(s, 0));
    state.follow = false;
  },
);

function pickVehicle(w: { x: number; y: number }): void {
  let best: Vehicle | null = null;
  let bestDist = Math.max(4, 10 / cam.scale);
  for (const v of sim.vehicles) {
    const p = vehiclePose(sim, v);
    const d = Math.hypot(p.x - w.x, p.y - w.y) - v.length / 3;
    if (d < bestDist) {
      bestDist = d;
      best = v;
    }
  }
  if (best) state.selected = best;
  else deselect();
  updateReadouts();
}

window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
  // Space on a button presses that button.
  if (e.code === 'Space') {
    if (e.target instanceof HTMLButtonElement) return;
    e.preventDefault();
    togglePause();
  } else if (e.key >= '1' && e.key <= '4') setSpeed(SPEEDS[Number(e.key) - 1]);
  else if (e.key === 'f' && state.selected) state.follow = !state.follow;
  else if (e.key === 'Escape') deselect();
});

// ---------- loop ----------

function draw(): void {
  const alpha = state.paused ? 1 : Math.min(1, acc / cfg.dt);
  if (state.follow && state.selected && !state.selected.removed) {
    const p = vehiclePose(sim, state.selected, alpha);
    cam.cx = p.x;
    cam.cy = p.y;
  }
  const ctx = viewport.begin();
  const view = visibleRange(net, cam);
  drawRoad(ctx, net, view);
  drawQueues(ctx, sim, view, QUEUE_EDGE);
  drawTraffic(ctx, sim, view, state.selected?.id ?? null, alpha);
  drawSpillLabels(ctx, sim, cam, QUEUE_EDGE, fmtLen);
  overview.draw(sim, view, fmtLen);
}

let last = performance.now();
let acc = 0;
let lastUi = 0;
function frame(now: number): void {
  const realDt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (!state.paused) {
    acc += realDt * state.speed;
    let steps = 0;
    while (acc >= cfg.dt && steps < 2000) {
      sim.step();
      acc -= cfg.dt;
      steps++;
    }
    if (steps >= 2000) acc = 0;
  }
  draw();
  if (now - lastUi > 250) {
    lastUi = now;
    updateReadouts();
  }
  requestAnimationFrame(frame);
}

/**
 * URL options, handy for sharing a moment or for automated screenshots:
 *   ?scenario=crossover&warm=600&s=1300&zoom=4&speed=16&paused=1
 * warm = seconds to simulate before showing; s = station to centre on; zoom = px per meter.
 */
function applyUrlOptions(): void {
  const q = new URLSearchParams(location.search);
  setScenario(q.get('scenario') ?? SCENARIOS[0].id);
  const num = (k: string): number | null => (q.has(k) && Number.isFinite(Number(q.get(k))) ? Number(q.get(k)) : null);
  const warm = num('warm');
  if (warm !== null) while (sim.t < warm) sim.step();
  const s = num('s');
  if (s !== null) {
    const p = net.centerline.toWorld(s, 0);
    cam.cx = p.x;
    cam.cy = p.y;
  }
  const zoom = num('zoom');
  if (zoom !== null) cam.scale = zoom;
  const speed = num('speed');
  if (speed !== null && SPEEDS.includes(speed)) setSpeed(speed);
  if (q.get('paused') === '1') togglePause();
  updateReadouts();
}

buildPanel();
viewport.resize();
setSpeed(state.speed);
applyUrlOptions();
requestAnimationFrame(frame);
