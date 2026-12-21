import type { SurfacePatch } from '../geometry/crossSection';
import type { StationOffset } from '../geometry/lanePath';
import type { DeviceKind, SignKind } from './devices';
import type { ShiftKind } from './shifts';
import type { Dir, Level, Rect } from './level';

export type { StationOffset };

/** A lane shift: the lane's offset at chosen stations, with smooth transitions between them. */
export interface LaneControl {
  laneId: string;
  handles: StationOffset[];
}

/** A line of cones (or drums) between two road positions. Cars cannot cross it. */
export interface ConeLine {
  a: StationOffset;
  b: StationOffset;
  /** What the line is made of; absent means cones. */
  device?: DeviceKind;
}

/** Temporary pavement: a polygon of at least 3 corners in road coordinates. */
export interface PavePatch {
  points: StationOffset[];
  /** Made by "Pave under" for this lane, so it can be removed with the lane's paving. */
  lane?: string;
  /** Placed as an emergency pull-off, so it moves and goes as a whole. */
  bay?: true;
}

/** A sign or board at station s, facing the traffic that travels in direction `dir` (1 = toward +s). */
export interface Sign {
  kind: SignKind;
  s: number;
  dir: Dir;
  /** Where it stands sideways; absent means the old fixed spot beyond the shoulder (see signD). */
  d?: number;
}

export interface PhaseControl {
  lanes: LaneControl[];
  cones: ConeLine[];
  paving: PavePatch[];
  /** Posted limit over the work stretch, in mph. Absent means the road's normal limit. */
  speedLimitMph?: number;
  /** Signs and boards; absent means none. */
  signs?: Sign[];
}

export interface Phase {
  id: string;
  name: string;
  /** When the crew works; absent means the day shift. */
  shift?: ShiftKind;
  workZoneIds: string[];
  control: PhaseControl;
}

/** Everything the player decides. */
export interface Plan {
  levelId: string;
  /** Stations that split the project limits into segments. */
  splits: number[];
  phases: Phase[];
}

/** What the traffic simulation needs to know about one phase. */
export interface PhaseInput {
  /** Work under way this phase: closed to traffic. */
  activeZones: Rect[];
  /** Work finished in earlier phases: new ground traffic may now use. */
  builtPatches: SurfacePatch[];
  control: PhaseControl;
}

export interface WorkZone {
  id: string;
  itemId: string;
  segment: number;
  rect: Rect;
  length: number;
}

export const emptyControl = (): PhaseControl => ({ lanes: [], cones: [], paving: [] });

export function planSegments(level: Level, plan: Plan): { sMin: number; sMax: number }[] {
  const { sMin, sMax } = level.projectLimits;
  const cuts = [...new Set(plan.splits.filter((s) => s > sMin && s < sMax))].sort((a, b) => a - b);
  const edges = [sMin, ...cuts, sMax];
  const out: { sMin: number; sMax: number }[] = [];
  for (let i = 0; i + 1 < edges.length; i++) out.push({ sMin: edges[i], sMax: edges[i + 1] });
  return out;
}

export const workZoneId = (itemId: string, segment: number): string => `${itemId}@${segment}`;

/** Every (work item x segment) cell the player can assign to a phase. */
export function workZones(level: Level, plan: Plan): WorkZone[] {
  const out: WorkZone[] = [];
  planSegments(level, plan).forEach((seg, segment) => {
    for (const item of level.workItems) {
      const sMin = Math.max(seg.sMin, item.footprint.sMin);
      const sMax = Math.min(seg.sMax, item.footprint.sMax);
      if (sMax - sMin < 1) continue;
      out.push({
        id: workZoneId(item.id, segment),
        itemId: item.id,
        segment,
        rect: { sMin, sMax, dMin: item.footprint.dMin, dMax: item.footprint.dMax },
        length: sMax - sMin,
      });
    }
  });
  return out;
}

export function buildPhaseInput(level: Level, plan: Plan, phaseIndex: number): PhaseInput {
  const zones = new Map(workZones(level, plan).map((z) => [z.id, z]));
  const items = new Map(level.workItems.map((w) => [w.id, w]));
  const builtPatches: SurfacePatch[] = [];
  for (let p = 0; p < phaseIndex; p++) {
    for (const id of plan.phases[p].workZoneIds) {
      const zone = zones.get(id);
      const item = zone && items.get(zone.itemId);
      if (!zone || !item) continue;
      for (const r of item.result) {
        builtPatches.push({ sMin: zone.rect.sMin, sMax: zone.rect.sMax, dMin: r.dMin, dMax: r.dMax, surface: r.surface });
      }
    }
  }
  const phase = plan.phases[phaseIndex];
  const activeZones = phase.workZoneIds.flatMap((id) => {
    const z = zones.get(id);
    return z ? [z.rect] : [];
  });
  return { activeZones, builtPatches, control: phase.control };
}
