import type { Level } from '../core/model/level';
import type { PlanScore } from '../core/scoring/score';
import { mToFt } from '../core/units';
import { el, tip, tooltip } from '../ui/dom';

/** Numbers in words, and what each part of the score means. Shared by the cost details, the test and its results. */

const fmtFt = (m: number): string => `${Math.round(mToFt(m)).toLocaleString()} ft`;
export const fmtLen = (m: number): string => (m <= 0 ? '–' : mToFt(m) >= 2640 ? `${(mToFt(m) / 5280).toFixed(2)} mi` : fmtFt(m));
export const fmtMoney = (n: number): string => `$${Math.round(n).toLocaleString()}`;
export const fmtClock = (t: number): string => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
/** A share as a percentage, never rounded up to a certainty it isn't. */
export const fmtShare = (x: number): string => `${x < 0.995 ? Math.min(99, Math.round(x * 100)) : 100}%`;
export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** What each part of the score means and how it is worked out, from the level's prices. */
export function costTips(level: Level): Record<keyof PlanScore['costs'], { label: string; tip: () => HTMLElement }> {
  const c = level.costs;
  const s = c.safetyPerEvent;
  const perSqFt = (c.tempPavingPerSqm / 10.7639).toFixed(2);
  return {
    setup: {
      label: 'Phase Setup',
      tip: () =>
        tip('Phase Setup', [
          `Each phase with work costs ${fmtMoney(c.setupPerPhase)} to set up. This covers moving crews and equipment, and placing and removing traffic control.`,
          ...(c.nightPremium > 0 ? [`Night and round-the-clock phases cost ${Math.round(c.nightPremium * 100)}% more.`] : []),
          'Phases with no work are free.',
        ]),
    },
    crews: {
      label: 'Crew Wages',
      tip: () =>
        tip('Crew Wages', [
          `Each crew is paid ${fmtMoney(c.crewPerDay)} for every working day. Each piece of work in a phase has its own crew.`,
          ...(c.nightPremium > 0 ? [`Night work costs ${Math.round(c.nightPremium * 100)}% more. Round the clock pays two shifts a day, at the night price.`] : ['Round the clock pays two shifts a day.']),
        ]),
    },
    paving: {
      label: 'Temporary Paving',
      tip: () =>
        tip('Temporary Paving', [
          `About $${perSqFt} per square foot, including taking it away again.`,
          'Paving over existing road or shoulder is free.',
        ]),
    },
    devices: {
      label: 'Drums and Barriers',
      tip: () =>
        tip('Drums and Barriers', [
          `Drums cost ${fmtMoney(c.devicePerFt.drum)} and concrete barrier ${fmtMoney(c.devicePerFt.barrier)} per foot of line. Cones are free.`,
          'A line kept in the same place through several phases is only bought once.',
        ]),
    },
    signs: {
      label: 'Signs and Boards',
      tip: () =>
        tip('Signs and Boards', [
          `Road work ahead sign ${fmtMoney(c.signEach.warning)}, arrow board ${fmtMoney(c.signEach.arrow)}, reduced speed sign ${fmtMoney(c.signEach.speed)}.`,
          'The same sign in the same place in several phases is only bought once.',
        ]),
    },
    lines: {
      label: 'Line Painting',
      tip: () =>
        tip('Line Painting', [
          `Moving a lane costs $${c.lineMovePerFt.toFixed(2)} per foot of line, about ${fmtMoney(c.lineMovePerFt * 5280)} per mile. This covers painting temporary lines and grinding off the old ones.`,
          'Charged each time a lane moves, including when it goes back at the end.',
          'A lane that stays in place from one phase to the next costs nothing.',
        ]),
    },
    delay: {
      label: 'Driver Delay',
      tip: () =>
        tip('Driver Delay', [
          `Extra time drivers lose compared with today's road, at ${fmtMoney(c.valueOfTimePerVehHour)} per vehicle-hour.`,
          'Counted for every vehicle on every working day.',
        ]),
    },
    safety: {
      label: 'Safety',
      tip: () =>
        tip('Safety', [
          "Near misses the work zone causes, above what today's road already has:",
          [`Hard braking: ${fmtMoney(s.hardBraking)} each`, `Last-moment forced merge: ${fmtMoney(s.mergeConflict)} each`, `Tailgating: $${s.closeFollowing.toFixed(2)} each`],
          `Traffic passing close to workers costs $${(c.workerExposurePerVehKm * 1.609).toFixed(2)} for each mile a vehicle drives beside them. It is less behind drums or barrier, and at lower speeds.`,
        ]),
    },
    incidents: {
      label: 'Breakdowns',
      tip: () =>
        tip('Breakdowns', [
          `The expected cost of vehicles breaking down. About ${level.incidents.perHourAtDesign} breakdowns an hour at busy times, ${level.incidents.workZoneFactor}× as often where work is going on.`,
          'A failing car looks for a shoulder or an emergency pull-off. If it reaches one, it costs nothing.',
          `If it doesn't, it blocks its lane until it is towed. That costs ${fmtMoney(c.stuckCar)} for the tow, police and crash risk, plus the delay behind it.`,
          'Add pull-offs with the Pave tool where work takes away the shoulder.',
        ]),
    },
    total: {
      label: 'Total',
      tip: () => tip('Total', [`All the costs above added up. The job pays ${fmtMoney(level.scoring.pay)}, and you keep what is left.`]),
    },
  };
}

/** A two-column table of the score's costs, each row explained in a tooltip. */
export function costTable(level: Level, costs: PlanScore['costs'], withTotal = false): HTMLElement {
  const tips = costTips(level);
  const keys: (keyof PlanScore['costs'])[] = ['setup', 'crews', 'paving', 'devices', 'signs', 'lines', 'delay', 'safety', 'incidents'];
  if (withTotal) keys.push('total');
  return el(
    'table',
    { class: 'facts' },
    el(
      'tbody',
      {},
      ...keys.map((k) => el('tr', { class: k === 'total' ? 'total-row' : '' }, tooltip(el('th', {}, tips[k].label), tips[k].tip, 'left'), el('td', {}, fmtMoney(costs[k])))),
    ),
  );
}
