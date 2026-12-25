import { deviceOf, type DeviceKind, type SignKind } from '../model/devices';
import type { Level } from '../model/level';
import type { Phase, Plan } from '../model/plan';
import { shiftOf } from '../model/shifts';
import { laneMoves } from '../model/striping';

/**
 * Equipment for the contractor career. In a career job you can only use what
 * you own: a plan needs, of each item, the most it uses in any one phase (gear
 * moves on from one phase to the next). Machines are needed or not. Upgrades are
 * never needed: they make jobs cheaper (see upgrades.ts).
 */

/** The machines: you either have one or you don't. */
export type MachineId = 'lightTowers' | 'paver' | 'lineTruck';
/** Bought on top of something you own, to make jobs cheaper. */
export type UpgradeId = 'coneTruck' | 'ledTowers' | 'fastLineTruck' | 'widePaver' | 'barrierTruck';
export type KitItemId = 'cone' | 'drum' | 'barrier' | 'warningSign' | 'speedSign' | 'arrowBoard' | MachineId | UpgradeId;

/** What contracts can ask for. */
export const EQUIPMENT: KitItemId[] = ['cone', 'drum', 'barrier', 'warningSign', 'speedSign', 'arrowBoard', 'lightTowers', 'paver', 'lineTruck'];
export const UPGRADES: UpgradeId[] = ['coneTruck', 'ledTowers', 'fastLineTruck', 'widePaver', 'barrierTruck'];
export const KIT_ITEMS: KitItemId[] = [...EQUIPMENT, ...UPGRADES];

export interface KitItemInfo {
  /** Name in lists: "Cones". */
  label: string;
  /** Words for one and for several, in sentences: "cone", "cones". */
  one: string;
  many: string;
  help: string;
  /** Dollars to buy one. Selling one back returns part of this. */
  price: number;
  /** How many a new career starts with. */
  start: number;
  kind: 'count' | 'machine';
  /** Devices placed along a line: meters of line one unit covers. */
  spacing?: number;
  /** Machines: what they let you do, for "needed for ..." and locked controls. */
  unlocks?: string;
  /** Upgrades: what you need to own first. */
  upgradeOf?: KitItemId;
}

// Balanced with `npm run balance`: a decent player owns all of it after 20 to 25 jobs, and every upgrade earns its price back.
export const KIT: Record<KitItemId, KitItemInfo> = {
  cone: { label: 'Cones', one: 'cone', many: 'cones', help: 'Plain traffic cones. A cone line uses one every 33 ft.', price: 30, start: 150, kind: 'count', spacing: 10 },
  drum: { label: 'Drums', one: 'drum', many: 'drums', help: 'Orange drums. Drivers give them more room, and they protect workers a little. One every 33 ft of line.', price: 75, start: 0, kind: 'count', spacing: 10 },
  barrier: { label: 'Concrete barrier', one: 'barrier section', many: 'barrier sections', help: 'Concrete barrier in 20 ft sections. Shields workers almost completely, and is required between fast lanes going opposite ways. One section per 20 ft of line.', price: 700, start: 0, kind: 'count', spacing: 6 },
  warningSign: { label: 'Road work ahead signs', one: 'road work ahead sign', many: 'road work ahead signs', help: 'Drivers past it start moving over earlier.', price: 500, start: 2, kind: 'count' },
  speedSign: { label: 'Reduced speed signs', one: 'reduced speed sign', many: 'reduced speed signs', help: "Starts a phase's lower speed limit ahead of the work.", price: 400, start: 0, kind: 'count' },
  arrowBoard: { label: 'Arrow boards', one: 'arrow board', many: 'arrow boards', help: 'A flashing board that shows drivers which way to merge, so they move over much earlier.', price: 10_000, start: 0, kind: 'count' },
  lightTowers: { label: 'Light towers', one: 'set of light towers', many: 'sets of light towers', help: 'Lights up the work after dark.', price: 20_000, start: 0, kind: 'machine', unlocks: 'night shifts and round-the-clock work' },
  paver: { label: 'Paving machine', one: 'paving machine', many: 'paving machines', help: 'Lays temporary pavement.', price: 110_000, start: 0, kind: 'machine', unlocks: 'the Pave tool and "Pave Under"' },
  lineTruck: { label: 'Line painting truck', one: 'line painting truck', many: 'line painting trucks', help: 'Paints temporary lane lines and grinds off the old ones.', price: 65_000, start: 0, kind: 'machine', unlocks: 'shifting lanes (the Lanes tool)' },
  coneTruck: { label: 'Cone truck', one: 'cone truck', many: 'cone trucks', help: 'Crews set out cones from a moving truck. Setting up a phase costs 25% less.', price: 50_000, start: 0, kind: 'machine', upgradeOf: 'cone' },
  ledTowers: { label: 'LED light towers', one: 'set of LED light towers', many: 'sets of LED light towers', help: 'Bright and cheap to run. Night and round-the-clock phases no longer cost 25% extra.', price: 20_000, start: 0, kind: 'machine', upgradeOf: 'lightTowers' },
  fastLineTruck: { label: 'Fast line truck', one: 'fast line truck', many: 'fast line trucks', help: 'Paints two lines at once. Moving lanes costs 60% less.', price: 35_000, start: 0, kind: 'machine', upgradeOf: 'lineTruck' },
  widePaver: { label: 'Wide paver', one: 'wide paver', many: 'wide pavers', help: 'Lays a whole lane in one pass. Temporary paving costs 40% less.', price: 65_000, start: 0, kind: 'machine', upgradeOf: 'paver' },
  barrierTruck: { label: 'Barrier truck', one: 'barrier truck', many: 'barrier trucks', help: 'Lifts and places barrier as it drives. Placing barrier costs 70% less.', price: 15_000, start: 0, kind: 'machine', upgradeOf: 'barrier' },
};

export type Kit = Record<KitItemId, number>;

const DEVICE_ITEM: Record<DeviceKind, KitItemId> = { cone: 'cone', drum: 'drum', barrier: 'barrier' };
const SIGN_ITEM: Record<SignKind, KitItemId> = { warning: 'warningSign', speed: 'speedSign', arrow: 'arrowBoard' };

export const deviceItem = (k: DeviceKind): KitItemId => DEVICE_ITEM[k];
export const signItem = (k: SignKind): KitItemId => SIGN_ITEM[k];

/** A kit with the given amounts and nothing else. */
export function makeKit(amounts: Partial<Kit> = {}): Kit {
  const kit = {} as Kit;
  for (const id of KIT_ITEMS) kit[id] = amounts[id] ?? 0;
  return kit;
}

export function startingKit(): Kit {
  const kit = makeKit();
  for (const id of KIT_ITEMS) kit[id] = KIT[id].start;
  return kit;
}

/** How many devices a line of this length needs. */
export function unitsForLine(item: KitItemId, length: number): number {
  const spacing = KIT[item].spacing ?? 10;
  return Math.max(1, Math.ceil(length / spacing - 1e-6));
}

/** What one phase uses, whether or not it has work. */
export function phaseKit(level: Level, phase: Phase): Kit {
  const kit = makeKit();
  for (const c of phase.control.cones) {
    const item = DEVICE_ITEM[deviceOf(c)];
    kit[item] += unitsForLine(item, Math.hypot(c.b.s - c.a.s, c.b.d - c.a.d));
  }
  for (const s of phase.control.signs ?? []) kit[SIGN_ITEM[s.kind]]++;
  if (shiftOf(phase) !== 'day') kit.lightTowers = 1;
  if (phase.control.paving.length > 0) kit.paver = 1;
  if (phase.control.lanes.some((lc) => laneMoves(level, lc))) kit.lineTruck = 1;
  return kit;
}

/** For each item, the most any phase with work uses, and the first phase that uses that many (-1 when none does). */
export function kitUse(level: Level, plan: Plan): Record<KitItemId, { n: number; phase: number }> {
  const use = {} as Record<KitItemId, { n: number; phase: number }>;
  for (const id of KIT_ITEMS) use[id] = { n: 0, phase: -1 };
  plan.phases.forEach((p, i) => {
    // Phases without work are not built, so they need nothing.
    if (p.workZoneIds.length === 0) return;
    const kit = phaseKit(level, p);
    for (const id of KIT_ITEMS) if (kit[id] > use[id].n) use[id] = { n: kit[id], phase: i };
  });
  return use;
}

/** What a plan needs: the most of each item used in any phase with work. */
export function kitNeeded(level: Level, plan: Plan): Kit {
  const use = kitUse(level, plan);
  return makeKit(Object.fromEntries(KIT_ITEMS.map((id) => [id, use[id].n])) as Partial<Kit>);
}

/** How many of each item are missing. */
export function kitShortfall(needed: Kit, owned: Kit): Kit {
  return makeKit(Object.fromEntries(KIT_ITEMS.map((id) => [id, Math.max(0, needed[id] - owned[id])])) as Partial<Kit>);
}

/** What buying this kit costs. */
export function kitPrice(kit: Kit): number {
  return KIT_ITEMS.reduce((sum, id) => sum + kit[id] * KIT[id].price, 0);
}

/** "Buy it in the yard": the sentence a locked control shows. */
export function machineMessage(item: MachineId): string {
  const k = KIT[item];
  return `You need a ${k.one} for ${k.unlocks}. Buy one in the yard for $${k.price.toLocaleString()}.`;
}

/** Why a phase needs a machine, and what else the player could do. */
function machineReason(item: MachineId, phase: Phase): { does: string; instead: string } {
  if (item === 'lightTowers') return { does: shiftOf(phase) === 'night' ? 'works at night' : 'works round the clock', instead: 'switch it to the day shift' };
  if (item === 'paver') return { does: 'has temporary paving', instead: 'remove the paving' };
  return { does: 'shifts lanes', instead: 'put the lanes back where they normally are' };
}

/** Sentences for everything the plan uses that you don't own. Play is refused while there are any. */
export function kitProblems(level: Level, plan: Plan, owned: Kit): string[] {
  const use = kitUse(level, plan);
  const out: string[] = [];
  for (const id of KIT_ITEMS) {
    const { n, phase } = use[id];
    if (n <= owned[id] || phase < 0) continue;
    const k = KIT[id];
    const name = plan.phases[phase].name;
    if (k.kind === 'machine') {
      const why = machineReason(id as MachineId, plan.phases[phase]);
      out.push(`${name} ${why.does}, which needs a ${k.one}. Buy one in the yard, or ${why.instead}.`);
    } else {
      const have = owned[id] === 0 ? 'none' : `${owned[id]}`;
      const more = n - owned[id];
      out.push(`${name} uses ${n} ${n === 1 ? k.one : k.many} but you own ${have}. Buy ${more} more in the yard, or use fewer.`);
    }
  }
  return out;
}
