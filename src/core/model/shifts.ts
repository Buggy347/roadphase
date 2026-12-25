/**
 * When a phase's crew works. Lane closures and work zones only exist during the shift;
 * outside it the road is open as usual.
 */
export type ShiftKind = 'day' | 'night' | 'allDay';

export const SHIFT_KINDS: ShiftKind[] = ['day', 'night', 'allDay'];

export interface ShiftInfo {
  label: string;
  /** Hours of the day (0-23) the crew is on the road. */
  hours: number[];
  /** Work done per day compared with one normal day crew. */
  crew: number;
  /** Day's wages each crew is paid per working day: round the clock takes two shifts. */
  wages: number;
  /** Night work costs extra, to set up and in wages (see level costs). */
  premium: boolean;
}

const range = (from: number, to: number): number[] => Array.from({ length: to - from }, (_, i) => from + i);

export const SHIFTS: Record<ShiftKind, ShiftInfo> = {
  day: { label: 'Day shift (7 am to 5 pm)', hours: range(7, 17), crew: 1, wages: 1, premium: false },
  night: { label: 'Night shift (9 pm to 5 am)', hours: [...range(21, 24), ...range(0, 5)], crew: 0.75, wages: 1, premium: true },
  allDay: { label: 'Round the clock', hours: range(0, 24), crew: 1.75, wages: 2, premium: true },
};

export const shiftOf = (phase: { shift?: ShiftKind }): ShiftKind => phase.shift ?? 'day';
