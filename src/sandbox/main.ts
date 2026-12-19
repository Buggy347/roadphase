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
import { el, section, slider, type Slider } from '../ui/dom';
import '../ui/app.css';

/**
 * Traffic sandbox: one phase of level 1 with live tuning, for getting the
 * traffic to feel right before the editor is built on top of it.
 */

const QUEUE_EDGE = 22.5;
const SPEEDS = [1, 4, 16, 64];

const fmtFt = (m: number): string => `${Math.round(mToFt(m)).toLocaleString()} ft`;
const fmtLen = (m: number): string => (mToFt(m) >= 2640 ? `${(mToFt(m) / 5280).toFixed(2)} mi` : fmtFt(m));
const fmtMph = (ms: number): string => (Number.isFinite(ms) ? `${msToMph(ms).toFixed(0)} mph` : '–');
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
const overviewCanvas = el('canvas', { id: 'overview' });
const stage = el('div', { id: 'stage' }, el('div', { class: 'hint' }, 'Drag to pan · scroll to zoom · click a car to inspect · Space pauses'));
const overviewWrap = el('div', { id: 'overviewWrap' }, overviewCanvas);
const panel = el('aside', { id: 'panel' });
const clock = el('span', { class: 'clock' }, '0:00');
const pauseBtn = el('button', { class: 'btn' }, 'Pause');
const speedBtns = SPEEDS.map((s) => el('button', { class: 'btn speed' }, `${s}×`));
const scenarioSelect = el('select', { id: 'scenario' }, ...SCENARIOS.map((s) => el('option', { value: s.id }, s.name)));
const legend = el(
  'span',
  { class: 'legend' },
  el('span', {}, 'stopped'),
  el('span', { class: 'ramp' }),
  el('span', {}, '65 mph'),
  el('span', { class: 'queue-swatch' }),
  el('span', {}, 'queue'),
);
const topbar = el(
  'header',
  { id: 'topbar' },
  el('strong', {}, 'Traffic sandbox'),
  scenarioSelect,
  pauseBtn,
  el('span', { class: 'group' }, ...speedBtns),
  (() => {
    const b = el('button', { class: 'btn' }, 'Restart');
    b.addEventListener('click', () => restart());
    return b;
  })(),
  (() => {
    const b = el('button', { class: 'btn', title: 'Restart with different random traffic' }, 'New traffic');
    b.addEventListener('click', () => {
      state.seed++;
      restart();
    });
    return b;
  })(),
  clock,
  el('span', { class: 'spacer' }),
  legend,
);
app.append(topbar, overviewWrap, stage, panel);

const viewport = new Viewport(stage);
const cam = viewport.cam;
const overview = new Overview(overviewCanvas);

// ---------- panel ----------

const description = el('p', { class: 'desc' });
const readoutBody = el('tbody');
const inspectBox = el('div', { class: 'inspect' }, 'Click a car to see what it is doing.');
const evalBox = el('div', { class: 'eval' });
const evalBtn = el('button', { class: 'btn wide' }, 'Measure this setup (5 min warm-up + 15 min)');
const sliders: Slider[] = [];

function cfgSlider(label: string, key: keyof SimConfig, min: number, max: number, step: number, format: (v: number) => string, hint?: string): HTMLElement {
  const s = slider({
    label,
    min,
    max,
    step,
    hint,
    format,
    get: () => cfg[key],
    set: (v) => {
      cfg[key] = v;
      cfg.revision++;
    },
  });
  sliders.push(s);
  return s.root;
}

function buildPanel(): void {
  const demandSliders = DIRS.map((dir) => {
    const i = dirIndex(dir);
    const s = slider({
      label: `${state.scenario.level.directionNames[i]} demand`,
      min: 0,
      max: 3000,
      step: 50,
      format: (v) => `${v} veh/h`,
      get: () => state.demand[i],
      set: (v) => {
        state.demand[i] = v;
        sim.demand[i] = v;
      },
    });
    sliders.push(s);
    return s.root;
  });
  const trucks = slider({
    label: 'Trucks',
    min: 0,
    max: 0.3,
    step: 0.01,
    format: (v) => `${Math.round(v * 100)}%`,
    get: () => state.truckShare,
    set: (v) => {
      state.truckShare = v;
      sim.truckShare = v;
    },
  });
  sliders.push(trucks);
  const pct = (v: number): string => `${Math.round(v * 100)}%`;

  panel.append(
    description,
    section('What the traffic is doing', el('table', { class: 'readout' }, el('thead', {}, el('tr', {}, el('th'), el('th', {}, 'EB'), el('th', {}, 'WB'))), readoutBody)),
    section('Selected car', inspectBox),
    section('Traffic', ...demandSliders, trucks.root),
    section(
      'Drivers',
      cfgSlider('Time gap to car ahead', 'headwayMean', 0.8, 2.0, 0.05, (v) => `${v.toFixed(2)} s`, 'Average following time gap (IDM T)'),
      cfgSlider('Minimum gap when stopped', 'minGap', 1, 4, 0.1, (v) => fmtFt(v), 'IDM s0'),
      cfgSlider('Car acceleration', 'carAccel', 0.6, 3, 0.1, (v) => `${v.toFixed(1)} m/s²`),
      cfgSlider('Comfortable braking', 'carDecel', 1, 4, 0.1, (v) => `${v.toFixed(1)} m/s²`),
      cfgSlider('Desired speed', 'speedFactorMean', 0.85, 1.25, 0.01, (v) => `${pct(v)} of limit`),
      cfgSlider('Speed spread', 'speedFactorSd', 0, 0.15, 0.01, pct),
    ),
    section(
      'Lane changing',
      cfgSlider('Politeness', 'politeness', 0, 1, 0.05, (v) => v.toFixed(2), 'How much drivers weigh the cars they cut in front of (MOBIL p)'),
      cfgSlider('Change threshold', 'lcThreshold', 0, 1, 0.05, (v) => `${v.toFixed(2)} m/s²`, 'Advantage needed before changing lanes'),
      cfgSlider('Keep-right bias', 'keepRightBias', 0, 0.6, 0.05, (v) => `${v.toFixed(2)} m/s²`),
      cfgSlider('Courteous drivers', 'cooperativeShare', 0, 1, 0.05, pct, 'Share who ease off to let a merging car in'),
      cfgSlider('Late mergers', 'lateMergerShare', 0, 1, 0.05, pct, 'Share who stay in a closing lane until near its end'),
    ),
    section(
      'Work zones',
      cfgSlider('Merge warning with cones', 'conePerceive', 100, 1000, 25, fmtFt, 'How far ahead drivers know to merge out of a lane closed by a cone taper'),
      cfgSlider('Notice of a bare work zone', 'workPerceive', 30, 300, 5, fmtFt, 'How far ahead drivers realise a lane is blocked with no cones'),
      cfgSlider('Time gap beside work', 'workZoneHeadwayFactor', 1, 1.5, 0.01, (v) => `×${v.toFixed(2)}`, 'Drivers hang back more next to work and cones'),
    ),
    section('Measure', evalBtn, evalBox),
  );
}

evalBtn.addEventListener('click', () => {
  evalBox.textContent = 'Running…';
  setTimeout(() => {
    const started = performance.now();
    const res = runPhase(new LaneNetwork(state.scenario.level, state.scenario.input, cfg), cfg, {
      seed: state.seed,
      demand: [...state.demand],
      truckShare: state.truckShare,
    });
    const ms = performance.now() - started;
    const rows = [
      ['Flow out', ...res.dirs.map((d) => `${d.flowOut.toFixed(0)} veh/h`)],
      ['Avg delay', ...res.dirs.map((d) => `${d.avgDelay.toFixed(0)} s`)],
      ['Max queue', ...res.dirs.map((d) => fmtLen(d.maxQueue))],
      ['Got through', ...res.dirs.map((d) => `${(d.throughput * 100).toFixed(0)}%`)],
      ['Mean speed', ...res.dirs.map((d) => fmtMph(d.meanSpeed))],
      ['Status', ...res.dirs.map((d) => (d.gridlock ? 'GRIDLOCK' : 'moving'))],
    ];
    evalBox.replaceChildren(
      el(
        'table',
        { class: 'readout' },
        el('thead', {}, el('tr', {}, el('th'), el('th', {}, 'EB'), el('th', {}, 'WB'))),
        el('tbody', {}, ...rows.map((r) => el('tr', {}, ...r.map((c, i) => el(i ? 'td' : 'th', {}, c))))),
      ),
      el('p', { class: 'muted' }, `Simulated 20 minutes in ${(ms / 1000).toFixed(1)} s.`),
    );
  }, 20);
});

function updateReadouts(): void {
  const m = sim.metrics;
  const both = (f: (i: 0 | 1) => string): string[] => [f(0), f(1)];
  const rows: [string, string[], boolean[]?][] = [
    ['Flow out (5 min)', both((i) => `${m.recentFlow(i === 0 ? 1 : -1, sim.t).toFixed(0)} veh/h`)],
    ['Mean speed', both((i) => fmtMph(m.currentSpeed[i]))],
    ['On the road', both((i) => `${m.onRoad[i]}`)],
    ['Waiting off map', both((i) => `${sim.pending[i].length}`)],
    ['Queue now', both((i) => (m.currentQueue[i] > 0 ? fmtLen(m.currentQueue[i]) : '–'))],
    ['Longest queue', both((i) => (m.maxQueue[i] > 0 ? fmtLen(m.maxQueue[i]) : '–'))],
    ['Avg delay so far', both((i) => `${(m.delay[i] / Math.max(1, m.arrivals[i])).toFixed(0)} s`)],
    ['Status', both((i) => (m.isGridlocked(i === 0 ? 1 : -1, sim) ? 'GRIDLOCK' : 'moving'))],
  ];
  readoutBody.replaceChildren(
    ...rows.map(([label, vals]) =>
      el('tr', {}, el('th', {}, label), ...vals.map((v) => el('td', { class: v === 'GRIDLOCK' ? 'bad' : '' }, v))),
    ),
  );
  clock.textContent = fmtClock(sim.t);

  const v = state.selected;
  if (v && !v.removed) {
    const lane = net.lanes[v.lane];
    const mode = v.mandatory ? `merging out (lane ends in ${fmtFt(v.dEnd)})` : v.yieldTo ? 'easing off to let a car in' : 'driving';
    inspectBox.replaceChildren(
      el('div', {}, el('b', {}, `${v.truck ? 'Truck' : 'Car'} #${v.id}`), ` · ${lane.id}`),
      el('div', {}, `Speed ${fmtMph(v.v)} (wants ${fmtMph(v.v0)})`),
      el('div', {}, `Doing: ${mode}`),
      el('div', {}, `Time gap ${v.T.toFixed(2)} s · ${v.cooperative ? 'courteous' : 'not courteous'} · ${v.eagerness < 0.5 ? 'late merger' : 'early merger'}`),
      el('div', {}, `Delay so far ${v.delay.toFixed(0)} s`),
      (() => {
        const b = el('button', { class: 'btn' }, state.follow ? 'Stop following' : 'Follow');
        b.addEventListener('click', () => {
          state.follow = !state.follow;
        });
        return b;
      })(),
    );
  } else if (v) {
    state.selected = null;
    state.follow = false;
    inspectBox.textContent = 'That car has left the road.';
  }
}

// ---------- simulation lifecycle ----------

function restart(): void {
  net = new LaneNetwork(state.scenario.level, state.scenario.input, cfg);
  sim = new Simulation(net, cfg, { seed: state.seed, demand: [...state.demand], truckShare: state.truckShare });
  state.selected = null;
  state.follow = false;
  inspectBox.textContent = 'Click a car to see what it is doing.';
  evalBox.replaceChildren();
}

function setScenario(id: string): void {
  const sc = SCENARIOS.find((s) => s.id === id) ?? SCENARIOS[0];
  state.scenario = sc;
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
  pauseBtn.textContent = state.paused ? 'Play' : 'Pause';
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
  state.selected = best;
  if (!best) state.follow = false;
  updateReadouts();
}

window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
  if (e.code === 'Space') {
    e.preventDefault();
    togglePause();
  } else if (e.key >= '1' && e.key <= '4') setSpeed(SPEEDS[Number(e.key) - 1]);
  else if (e.key === 'f' && state.selected) state.follow = !state.follow;
  else if (e.key === 'Escape') {
    state.selected = null;
    state.follow = false;
  }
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
