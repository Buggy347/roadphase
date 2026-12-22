import type { CrewKind, Level, WorkItem } from '../core/model/level';
import { workZones, type Plan } from '../core/model/plan';
import { phaseDays } from '../core/model/planEdit';
import { SHIFTS, shiftOf } from '../core/model/shifts';

/**
 * The steps each kind of work goes through while a phase plays, and how far along
 * each one is. A step has its own machine and leaves the ground in a new state;
 * the next step's crew starts once there is room behind it. Only for show: the
 * score depends on `ratePerDay` alone.
 */

export type Machine =
  | 'mill' | 'tack' | 'paver' | 'roller' | 'dozer' | 'breaker' | 'digger' | 'grader'
  | 'crane' | 'auger' | 'mixer' | 'pickup' | 'painter'
  | 'saw' | 'trench' | 'pipelayer' | 'backfill' | 'patch' | 'smooth';

/** What a step leaves behind it. `done` is the finished surface of the work item. */
export type Ground =
  | 'milled' | 'tack' | 'hot' | 'done' | 'dirt' | 'rubble' | 'subgrade' | 'gravel'
  | 'noRail' | 'holes' | 'posts' | 'rail' | 'dots' | 'lines' | 'reflectors'
  | 'cut' | 'trench' | 'pipe' | 'filled' | 'patched';

export interface WorkStep {
  label: string;
  machine: Machine;
  leaves: Ground;
  /** How long it takes compared with the other steps. */
  time: number;
  /** Stays right behind the step before it (a roller behind its paver). */
  follows?: boolean;
}

const PAVE: WorkStep[] = [
  { label: 'Paving', machine: 'paver', leaves: 'hot', time: 2 },
  { label: 'Rolling', machine: 'roller', leaves: 'done', time: 2, follows: true },
];

export const WORK_STEPS: Record<CrewKind, WorkStep[]> = {
  resurface: [
    { label: 'Milling off old asphalt', machine: 'mill', leaves: 'milled', time: 3 },
    { label: 'Sweeping and spraying tar', machine: 'tack', leaves: 'tack', time: 1.5 },
    ...PAVE,
  ],
  widen: [
    { label: 'Clearing the ground', machine: 'dozer', leaves: 'dirt', time: 2 },
    { label: 'Digging out', machine: 'digger', leaves: 'subgrade', time: 4 },
    { label: 'Spreading gravel', machine: 'grader', leaves: 'gravel', time: 2.5 },
    ...PAVE,
  ],
  rebuild: [
    { label: 'Breaking up old pavement', machine: 'breaker', leaves: 'rubble', time: 2.5 },
    { label: 'Digging out', machine: 'digger', leaves: 'subgrade', time: 3 },
    { label: 'Spreading gravel', machine: 'grader', leaves: 'gravel', time: 2 },
    ...PAVE,
  ],
  guardrail: [
    { label: 'Taking down old rail', machine: 'crane', leaves: 'noRail', time: 2 },
    { label: 'Drilling post holes', machine: 'auger', leaves: 'holes', time: 3 },
    { label: 'Setting posts in concrete', machine: 'mixer', leaves: 'posts', time: 2.5 },
    { label: 'Bolting on new rail', machine: 'crane', leaves: 'rail', time: 2 },
  ],
  stripe: [
    { label: 'Marking out lines', machine: 'pickup', leaves: 'dots', time: 1 },
    { label: 'Painting lines', machine: 'painter', leaves: 'lines', time: 1 },
    { label: 'Placing reflectors', machine: 'pickup', leaves: 'reflectors', time: 1 },
  ],
  // Done on the spot, one step after another, across the road rather than along it.
  pipe: [
    { label: 'Sawing the pavement', machine: 'saw', leaves: 'cut', time: 1 },
    { label: 'Digging the trench', machine: 'trench', leaves: 'trench', time: 3 },
    { label: 'Laying pipe', machine: 'pipelayer', leaves: 'pipe', time: 2 },
    { label: 'Filling the trench', machine: 'backfill', leaves: 'filled', time: 1.5 },
    { label: 'Patching', machine: 'patch', leaves: 'patched', time: 1 },
    { label: 'Rolling', machine: 'smooth', leaves: 'done', time: 1 },
  ],
};

export const crewOf = (item: WorkItem): CrewKind => item.crew ?? 'rebuild';

/** Road (m) kept between one crew and the next, so machines and their trucks do not overlap. */
const CREW_GAP = 45;
const FOLLOW_GAP = 20;
/** On long jobs crews spread out: at least this share of the work apart. */
const CREW_GAP_SHARE = 0.12;

/** When each step runs, as shares (0-1) of the whole job. No crew ever catches up with the one ahead. */
export function stepTimes(kind: CrewKind, length: number): { start: number; end: number }[] {
  const out: { start: number; end: number }[] = [];
  for (const step of WORK_STEPS[kind]) {
    const prev = out[out.length - 1];
    if (!prev) {
      out.push({ start: 0, end: step.time });
      continue;
    }
    const apart = kind === 'pipe' ? 1 : Math.min(1, step.follows ? FOLLOW_GAP / length : Math.max(CREW_GAP_SHARE, CREW_GAP / length));
    const before = prev.end - prev.start;
    // Far enough behind when it starts, and still far enough behind when the one ahead finishes.
    const start = Math.max(prev.start + apart * before, prev.end - (1 - apart) * step.time);
    out.push({ start, end: start + step.time });
  }
  const total = out[out.length - 1].end;
  return out.map((t) => ({ start: t.start / total, end: t.end / total }));
}

/** A stretch of road a crew works through without a break. */
export interface Span {
  sMin: number;
  sMax: number;
}

export interface StepState {
  step: WorkStep;
  /** Meters of the job this step has covered. */
  reach: number;
  /** Its crew is at work now. */
  active: boolean;
}

/** One work item's progress in the phase being played. */
export interface JobState {
  item: WorkItem;
  /** Where it works, in the order it gets there. */
  spans: Span[];
  length: number;
  steps: StepState[];
}

interface Job {
  item: WorkItem;
  spans: Span[];
  length: number;
  start: number;
  end: number;
}

/** Digging pipes comes before surfacing the same ground, and painting comes last. */
const rank = (item: WorkItem): number => (crewOf(item) === 'pipe' ? 0 : crewOf(item) === 'stripe' ? 2 : 1);

function sameGround(a: Job, b: Job): boolean {
  const [p, q] = [a.item.footprint, b.item.footprint];
  // Neighbours share a little working room; that does not count.
  if (Math.min(p.dMax, q.dMax) - Math.max(p.dMin, q.dMin) < 1) return false;
  return a.spans.some((x) => b.spans.some((y) => Math.min(x.sMax, y.sMax) - Math.max(x.sMin, y.sMin) > 0));
}

/** The phase's jobs with their start and end as shares (0-1) of the phase. */
function phaseJobs(level: Level, plan: Plan, phase: number): Job[] {
  const ids = new Set(plan.phases[phase]?.workZoneIds ?? []);
  const crew = SHIFTS[shiftOf(plan.phases[phase])].crew;
  const zones = workZones(level, plan).filter((z) => ids.has(z.id));
  const jobs = level.workItems.flatMap((item): Job[] => {
    const mine = zones.filter((z) => z.itemId === item.id).sort((a, b) => a.rect.sMin - b.rect.sMin);
    if (!mine.length) return [];
    const spans: Span[] = [];
    for (const { rect } of mine) {
      const last = spans[spans.length - 1];
      if (last && rect.sMin - last.sMax < 0.01) last.sMax = rect.sMax;
      else spans.push({ sMin: rect.sMin, sMax: rect.sMax });
    }
    if (item.dir < 0) spans.reverse();
    const length = mine.reduce((sum, z) => sum + z.length, 0);
    return [{ item, spans, length, start: 0, end: length / (item.ratePerDay * crew) }];
  });
  // Crews that need the same ground (or finished work) follow one another.
  const placed: Job[] = [];
  for (const job of [...jobs].sort((a, b) => rank(a.item) - rank(b.item))) {
    const first = placed.filter((p) => job.item.after?.includes(p.item.id) || (rank(p.item) < rank(job.item) && sameGround(p, job)));
    const wait = Math.max(0, ...first.map((p) => p.end));
    job.start += wait;
    job.end += wait;
    placed.push(job);
  }
  const days = Math.max(phaseDays(level, plan, phase), ...jobs.map((j) => j.end));
  return placed.map((j) => ({ ...j, start: j.start / days, end: j.end / days }));
}

/** How far every step of the phase's work has got, in the order to draw it: earlier work underneath. `progress` is how far through the phase the play is (0-1). */
export function workState(level: Level, plan: Plan, phase: number, progress: number): JobState[] {
  return phaseJobs(level, plan, phase).map(({ item, spans, length, start, end }) => {
    const kind = crewOf(item);
    const at = (progress - start) / (end - start);
    const steps = stepTimes(kind, length).map((t, i): StepState => {
      const share = at >= 1 ? 1 : Math.max(0, Math.min(1, (at - t.start) / (t.end - t.start)));
      return { step: WORK_STEPS[kind][i], reach: share * length, active: at >= t.start && share < 1 };
    });
    return { item, spans, length, steps };
  });
}

/** The road station a crew has got to after `reach` meters, and the span it is in. */
export function stationAt(job: JobState, reach: number): { s: number; span: Span } {
  let left = reach;
  for (const [i, span] of job.spans.entries()) {
    const len = span.sMax - span.sMin;
    if (left <= len || i === job.spans.length - 1) {
      const along = Math.min(len, left);
      return { s: job.item.dir > 0 ? span.sMin + along : span.sMax - along, span };
    }
    left -= len;
  }
  return { s: 0, span: { sMin: 0, sMax: 0 } };
}

/** The stretches of road covered after `reach` meters. */
export function covered(job: JobState, reach: number): Span[] {
  const out: Span[] = [];
  let left = reach;
  for (const span of job.spans) {
    if (left <= 0) break;
    const len = Math.min(left, span.sMax - span.sMin);
    left -= len;
    out.push(job.item.dir > 0 ? { sMin: span.sMin, sMax: span.sMin + len } : { sMin: span.sMax - len, sMax: span.sMax });
  }
  return out;
}
