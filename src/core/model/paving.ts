import { SurfaceMap } from '../geometry/crossSection';
import { pointInPolygon, polygonBounds } from '../geometry/polygon';
import { LanePath, type StationOffset } from '../geometry/lanePath';
import type { Level } from './level';
import { buildPhaseInput, type PavePatch, type Plan } from './plan';

/** Temporary paving is charged on a fixed grid so the same ground is never charged twice. */
export const CELL_S = 2;
export const CELL_D = 0.25;
const CELL_AREA = CELL_S * CELL_D;
const D_KEY = 2000;

/** Offsets beyond this are not plausible road ground. */
export const MAX_ABS_D = 100;

/** Grid cells (as numeric keys) whose center is inside the patch and on ground that is still bare. */
export function chargedCells(surface: SurfaceMap, patch: PavePatch, into: Set<number> = new Set()): Set<number> {
  const b = polygonBounds(patch.points);
  const i0 = Math.floor(b.sMin / CELL_S), i1 = Math.ceil(b.sMax / CELL_S);
  const j0 = Math.floor(b.dMin / CELL_D), j1 = Math.ceil(b.dMax / CELL_D);
  for (let i = i0; i < i1; i++) {
    const s = (i + 0.5) * CELL_S;
    for (let j = j0; j < j1; j++) {
      const d = (j + 0.5) * CELL_D;
      if (!pointInPolygon(patch.points, s, d)) continue;
      if (surface.baseSurfaceAt(s, d) !== 'grass') continue;
      into.add(i * 4 * D_KEY + (j + D_KEY));
    }
  }
  return into;
}

/** The ground as a phase sees it before any temporary paving: the road plus work finished earlier. */
export function groundAt(level: Level, plan: Plan, phaseIndex: number): SurfaceMap {
  return new SurfaceMap(level.strips, buildPhaseInput(level, plan, phaseIndex).builtPatches);
}

/** Square meters of temporary paving built over the whole plan; the same ground in several phases counts once. */
export function pavingArea(level: Level, plan: Plan): number {
  const cells = new Set<number>();
  plan.phases.forEach((phase, i) => {
    if (phase.control.paving.length === 0) return;
    const ground = groundAt(level, plan, i);
    for (const patch of phase.control.paving) chargedCells(ground, patch, cells);
  });
  return cells.size * CELL_AREA;
}

export const pavingCost = (level: Level, plan: Plan): number => Math.round(pavingArea(level, plan) * level.costs.tempPavingPerSqm);

/** Square meters one patch would add on bare ground in the given phase (for the editor readout). */
export function patchArea(level: Level, plan: Plan, phaseIndex: number, patch: PavePatch): number {
  return chargedCells(groundAt(level, plan, phaseIndex), patch).size * CELL_AREA;
}

/**
 * Paving that carries one lane where its footprint (lane width plus a margin) leaves
 * existing or built pavement: one polygon per stretch, as a ribbon along the lane.
 */
export function pavePolygonsUnderLane(
  ground: SurfaceMap,
  baseD: number,
  width: number,
  handles: readonly StationOffset[],
  length: number,
  margin = 0.3,
): PavePatch[] {
  const path = new LanePath(baseD, handles);
  const half = width / 2 + margin;
  const step = 2;
  const n = Math.floor(length / step);
  const bare = (s: number): boolean => {
    const c = path.dAt(s);
    for (let o = -half; o <= half + 1e-9; o += 0.5) if (ground.baseSurfaceAt(s, c + o) === 'grass') return true;
    return false;
  };
  const out: PavePatch[] = [];
  let start = -1;
  const close = (end: number): void => {
    // Reach one sample past each end so the ribbon covers the whole bare stretch.
    const s0 = Math.max(0, (start - 1) * step);
    const s1 = Math.min(length, (end + 1) * step);
    const stations: number[] = [s0];
    for (let s = Math.ceil((s0 + 1e-6) / 10) * 10; s < s1 - 1e-6; s += 10) stations.push(s);
    stations.push(s1);
    const left = stations.map((s) => ({ s, d: path.dAt(s) - half }));
    const right = stations.map((s) => ({ s, d: path.dAt(s) + half })).reverse();
    out.push({ points: [...left, ...right].map((p) => ({ s: Math.round(p.s * 100) / 100, d: Math.round(p.d * 100) / 100 })) });
  };
  for (let i = 0; i <= n; i++) {
    const isBare = bare(Math.min(length, i * step));
    if (isBare && start < 0) start = i;
    if (!isBare && start >= 0) {
      close(i - 1);
      start = -1;
    }
  }
  if (start >= 0) close(n);
  return out;
}
