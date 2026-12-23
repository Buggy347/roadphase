import type { Level } from '../core/model/level';
import { DEVICE_KINDS, SIGN_KINDS, deviceOf, type DeviceKind, type SignKind } from '../core/model/devices';
import { planSegments, type Phase, type Plan } from '../core/model/plan';
import { parseZoneId } from '../core/model/planEdit';
import { titleCase } from '../ui/words';

/** What a phase builds and how it guides traffic, in a few words for its card. */

const NAMES: Record<string, [one: string, many: string]> = {
  widen: ['New Lane', 'New Lanes'],
  tiein: ['Tie-In', 'Tie-Ins'],
  lines: ['Lane Lines', 'Lane Lines'],
  'pipe-in': ['Inside Pipe Half', 'Inside Pipe Halves'],
  'pipe-out': ['Outside Pipe Half', 'Outside Pipe Halves'],
  resurface: ['Resurfacing', 'Resurfacing'],
  rebuild: ['Lane Rebuild', 'Lane Rebuilds'],
  guardrail: ['Guardrail', 'Guardrail'],
};

const list = (words: (string | number)[]): string => (words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}` : `${words[0]}`);

/** The kind of work of an item, and which pipe it is: a job can have several ("eb-pipe2-in"). */
function kindOf(itemId: string): { kind: string; pipe: string } {
  const rest = itemId.replace(/^(eb|wb)-/, '');
  return { kind: rest.replace(/\d+/, ''), pipe: /\d+/.exec(rest)?.[0] ?? '' };
}

/** "Northbound New Lane and Tie-In": work on one side of the road, for its tag on the road. Three kinds or more: "Northbound New Lane and 2 More". */
export function sideWords(level: Level, itemIds: string[], dir: 1 | -1): string {
  const names = [...new Set(level.workItems.filter((w) => itemIds.includes(w.id)).map((w) => NAMES[kindOf(w.id).kind]?.[0] ?? titleCase(w.label)))];
  return `${level.directionNames[dir > 0 ? 0 : 1]} ${names.length > 2 ? `${names[0]} and ${names.length - 1} More` : list(names)}`;
}

/** "Inside Pipe Halves, Both Sides". Empty for a phase with no work. */
export function workWords(level: Level, plan: Plan, phase: number): string {
  const segments = new Map<string, Set<number>>();
  for (const id of plan.phases[phase].workZoneIds) {
    const z = parseZoneId(id);
    if (z) segments.set(z.itemId, (segments.get(z.itemId) ?? new Set()).add(z.segment));
  }
  // The same kind of work on both sides of the road is one group.
  const allPipes = new Set(level.workItems.map((w) => kindOf(w.id).pipe).filter(Boolean));
  const groups = new Map<string, { count: number; dirs: Set<number>; pipes: Set<string>; label: string }>();
  for (const item of level.workItems) {
    if (!segments.has(item.id)) continue;
    const { kind, pipe } = kindOf(item.id);
    const g = groups.get(kind) ?? { count: 0, dirs: new Set(), pipes: new Set(), label: item.label };
    g.count++;
    g.dirs.add(item.dir);
    if (pipe) g.pipes.add(pipe);
    groups.set(kind, g);
  }
  if (!groups.size) return '';

  const side = (dirs: Set<number>): string => (dirs.size > 1 ? 'Both Sides' : level.directionNames[dirs.has(1) ? 0 : 1]);
  const sides = [...groups.values()].map((g) => side(g.dirs));
  const same = sides.every((s) => s === sides[0]);
  const names = [...groups].map(([kind, g], i) => {
    const which = g.pipes.size && g.pipes.size < allPipes.size ? ` (Pipe ${list([...g.pipes])})` : '';
    const name = `${NAMES[kind]?.[g.count > 1 ? 1 : 0] ?? titleCase(g.label)}${which}`;
    return same ? name : g.dirs.size > 1 ? `${name} on Both Sides` : `${sides[i]} ${name}`;
  });

  // With the road split, say which stretches this phase builds.
  const total = planSegments(level, plan).length;
  const stretches = [...segments.values()].map((s) => [...s].sort((a, b) => a - b).map((n) => n + 1));
  const first = stretches[0];
  const alike = stretches.every((s) => s.join() === first.join());
  const where = !alike ? ', Different Stretches' : first.length < total ? `, Stretch${first.length > 1 ? 'es' : ''} ${list(first)} of ${total}` : '';
  return `${names.join(', ')}${same ? `, ${sides[0]}` : ''}${where}`;
}

const LINE: Record<DeviceKind, string> = { cone: 'Cone Line', drum: 'Drum Line', barrier: 'Barrier Line' };
const SIGN: Record<SignKind, string> = { warning: 'Warning Sign', arrow: 'Arrow Board', speed: 'Speed Sign' };

/** "8 Cone Lines, 1 Arrow Board". Empty when nothing is set up. The speed limit has its own box. */
export function controlWords({ control: c }: Phase): string {
  const some = (n: number, one: string): string[] => (n > 0 ? [`${n} ${one}${n === 1 ? '' : 's'}`] : []);
  return [
    ...some(c.lanes.length, 'Moved Lane'),
    ...DEVICE_KINDS.flatMap((k) => some(c.cones.filter((l) => deviceOf(l) === k).length, LINE[k])),
    ...some(c.paving.filter((p) => !p.bay).length, 'Paved Area'),
    ...some(c.paving.filter((p) => p.bay).length, 'Pull-Off'),
    ...SIGN_KINDS.flatMap((k) => some((c.signs ?? []).filter((s) => s.kind === k).length, SIGN[k])),
  ].join(', ');
}
