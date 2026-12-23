import type { Level } from '../core/model/level';
import { workZones, type Phase, type Plan } from '../core/model/plan';
import { coverage } from '../core/model/planEdit';
import type { ToolId } from './tools';

/**
 * The steps of planning a job, how far a plan has got, and what to do next.
 * Worked out from the plan alone. The steps only guide: every tool can be used
 * at any time.
 */

export type StepId = 'phases' | 'assign' | 'traffic' | 'play' | 'results';

export interface Step {
  id: StepId;
  label: string;
  /** What to know about it, in a few words: "1 Problem", "Best $28,000". Often nothing. */
  detail: string;
  done: boolean;
}

/** The tools of each step you plan in. Look is always there, and is all that adding phases needs. */
export const STEP_TOOLS: Record<'phases' | 'assign' | 'traffic', ToolId[]> = {
  phases: [],
  assign: ['work'],
  traffic: ['split', 'lanes', 'cones', 'pave', 'signs'],
};
export type ToolStep = keyof typeof STEP_TOOLS;

/** The step a tool belongs to, or null for Look, which belongs to all of them. */
export const stepOfTool = (tool: ToolId): ToolStep | null => (Object.keys(STEP_TOOLS) as ToolStep[]).find((s) => STEP_TOOLS[s].includes(tool)) ?? null;

/** What a step can't tell from the plan itself. */
export interface PlayedSoFar {
  /** Rules the plan breaks: it can't be played until they are fixed. */
  problems: number;
  /** The last finished play, and whether the plan is still the one that was played. */
  last: { profit: number; passed: boolean; current: boolean } | null;
  /** The most money a test of this job has made, or null if none has. */
  best: number | null;
}

/** Does this phase have anything that guides traffic past its work? */
export const hasControl = ({ control: c }: Phase): boolean => c.lanes.length + c.cones.length + c.paving.length + (c.signs?.length ?? 0) > 0 || c.speedLimitMph !== undefined;

/** The phases with work, and those of them with no traffic control yet (as indexes). */
function trafficStatus(plan: Plan): { working: number[]; bare: number[] } {
  const working = plan.phases.flatMap((p, i) => (p.workZoneIds.length ? [i] : []));
  return { working, bare: working.filter((i) => !hasControl(plan.phases[i])) };
}

const count = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;
const money = (n: number): string => `$${Math.round(n).toLocaleString('en-US')}`;

export function planSteps(level: Level, plan: Plan, played: PlayedSoFar): Step[] {
  const cov = coverage(level, plan);
  const { working, bare } = trafficStatus(plan);
  const { last, best, problems } = played;
  const paid = last !== null && last.passed && last.profit > 0;
  return [
    // One phase is enough, and every plan starts with one.
    { id: 'phases', label: 'Add Phase(s)', detail: '', done: plan.phases.length > 0 },
    { id: 'assign', label: 'Assign Work', detail: '', done: cov.unassigned.length === 0 },
    {
      id: 'traffic',
      label: 'Add Traffic Control',
      detail: problems ? count(problems, 'Problem') : '',
      done: working.length > 0 && bare.length === 0 && problems === 0,
    },
    { id: 'play', label: 'Test Your Plan', detail: last && !last.current ? 'Plan Changed' : '', done: last?.current ?? false },
    { id: 'results', label: 'Review Results', detail: last?.current ? (paid ? money(last.profit) : last.passed ? 'No Profit' : 'Failed') : best !== null ? `Best ${money(best)}` : '', done: paid && last.current },
  ];
}

/** What the main button does. */
export type NextAction =
  | { kind: 'place'; zone: string; label: string }
  | { kind: 'traffic'; phase: number; label: string }
  | { kind: 'fix'; label: string }
  | { kind: 'play'; label: string }
  | { kind: 'results'; label: string };

export function nextAction(level: Level, plan: Plan, played: PlayedSoFar, step: ToolStep): NextAction {
  const { unassigned } = coverage(level, plan);
  if (unassigned.length) return { kind: 'place', zone: unassigned[0], label: step === 'assign' ? `Next: Place ${count(unassigned.length, unassigned.length === workZones(level, plan).length ? 'Piece' : 'More Piece')}` : 'Next: Assign Work' };
  const [phase] = trafficStatus(plan).bare;
  if (phase !== undefined) return { kind: 'traffic', phase, label: `Next: Phase ${phase + 1} Traffic` };
  if (played.problems) return { kind: 'fix', label: `Next: Fix ${count(played.problems, 'Problem')}` };
  return played.last?.current ? { kind: 'results', label: 'Review Results' } : { kind: 'play', label: 'Test Your Plan' };
}

/** What is unfinished in a plan about to be played, as sentences. Empty when it is ready. */
export function playGaps(level: Level, plan: Plan): string[] {
  const { unassigned, total } = coverage(level, plan);
  const { bare } = trafficStatus(plan);
  const gaps: string[] = [];
  if (unassigned.length) gaps.push(`${unassigned.length} of ${count(total, 'piece')} of work ${unassigned.length === 1 ? 'is' : 'are'} not in a phase. Every piece must be built.`);
  if (bare.length) {
    const names = bare.map((i) => i + 1);
    const list = names.length > 1 ? `Phases ${names.slice(0, -1).join(', ')} and ${names[names.length - 1]} have` : `Phase ${names[0]} has`;
    gaps.push(`${list} no traffic control. Nothing guides drivers past the work.`);
  }
  return gaps;
}
