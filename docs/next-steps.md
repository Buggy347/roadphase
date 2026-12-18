# Next round: finish step 8, then free-form temporary paving, then realism features

## Context
Milestone 1 steps 1–7 are built (editor, play, scoring; 57 tests, nothing committed). After playing it, the user liked lane shifting and asked for more freedom to build temporary lanes with pavement, instead of only a median crossover, and asked what else adds realism and player freedom.

Decisions from Q&A:
- **Paving goes in after step 8**, not before. Step 8 (crossover and shared-pavement tests, tuning) finishes first.
- **Shape**: corner-by-corner polygons, plus a "pave under this lane" helper.
- **Cost**: per area, with removal, each location built once.
- **Features to plan next** (all four picked): work-zone speed limit and safety score, barriers and signing, time of day and night work, incidents.

Why paving is cheap to add: the sim already has a `'temp'` surface (capped at `tempSurfaceSpeed`, 45 mph), and a crossover is only a `'temp'` rectangle across the median (`laneNetwork.ts` ~l.127–134). So paving generalizes the crossover rather than adding a new mechanism. The costs are the plan file format, the editor tool, the cost model and re-checking the stars.

## Part A: finish step 8 (as already planned)
- **Tests**:
  - A plan with crossovers, scored end to end: no gridlock, crossover cost counted once even if it appears in several phases.
  - Opposing lanes overlapping in a plan starve one direction and fail the phase (the scenario `opposing-overlap` exists; add the scored version).
  - Shared-pavement fairness: first come, first served, with neither direction starving at moderate demand.
- **Tuning**: run `npm run score`; confirm the three reference plans still land at ~$277k, ~$183k and ~$115k, and re-check `level01.scoring.starCosts`.
- **Files**: `tests/sim.test.ts`, `tests/score.test.ts`, `tests/fixtures/level01Plans.ts`.
- The user has not yet commented on the three scoring-rule changes from step 7 (one crew per work item, 60% throughput floor, delay above today's road). Treat them as accepted unless told otherwise.

## Part B: free-form temporary paving (replaces the Crossover tool)

**Status 2026-12-17: built** (model, cost, Pave tool, pave-under-lane, v2 plan files, 75 tests). Star re-check done: `level01PavedShift` (all lanes shifted 3.6 m onto temporary paving) passes but costs ~$217k (1 star), because paving adds ~$67k and the 45 mph cap adds delay. The 3-star target did not move, so `starCosts` stay. Plan below is kept for reference. **Next: Part C step 1, work-zone speed limit and safety score.**

**Model**
- `src/core/geometry/polygon.ts` (new): `pointInPolygon`, `polygonArea`, `polygonBounds`, `isSimple` (rejects self-crossing), `rectPolygon(sMin, sMax, dMin, dMax)`.
- `plan.ts`: `PavePatch { points: StationOffset[] }` (3 or more corners, in road coordinates). `PhaseControl.paving: PavePatch[]` replaces `crossovers`. Patches belong to a phase like cones do. "Add with same traffic control" and "Copy control" carry them.
- `crossSection.ts`: `SurfaceMap` gains polygon patches (`bounds` check first, then point-in-polygon). **A `'temp'` patch only replaces grass**, so paving drawn over real pavement or shoulder never slows it down to 45 mph.
- `laneNetwork.ts`: build polygon patches from `control.paving` instead of `crossoverPatches`. Nothing else in the sim changes: surface caps, the grass crawl and shared-pavement conflict zones already key off `surfaceAt`.
- Plan files: `serializePlan` writes version 2. `parsePlan` reads versions 1 and 2, migrating each old crossover `{sMin, sMax}` to a rectangle over `level.median`, and validates polygons (at least 3 points, finite numbers, not self-crossing, within a sane `d` range).

**Cost** (`src/core/model/paving.ts`, new; used by `planEdit.fixedCosts` and `score.ts`)
- Charged area = cells (on a fixed grid, about 2 m by 0.25 m, deterministic) covered by a patch **and sitting on ground that is not yet permanent pavement or shoulder in that phase**. The union over all phases counts once, so the same crossover in three phases is built once. Paving over existing or already-built pavement costs nothing.
- `level.costs.tempPavingPerSqm` (build plus removal) replaces `crossoverEach`. Calibrate (about $7 per m²) so the reference crossover (about 300 m by 12 m) stays near $25k.
- `PlanScore.costs.crossovers` becomes `costs.paving`; update `playView.ts`, the cost box in `main.ts`, and the tests.
- Not modelled yet: construction time for paving, or curing.

**Editor** (`src/game/tools.ts`, `overlay.ts`, `main.ts`)
- The "Crossover" tool becomes **Pave** (key B). Drag = rectangle (the quick path, which makes the old crossover a one-gesture job). Click corners = polygon, closed by clicking the first corner, Enter or double-click; Escape cancels. Drag a corner to reshape, right-click a corner to remove it, right-click inside to delete the patch.
- Snapping, reusing `snapStation` and `snapD`: stations to 25 ft; `d` to pavement and shoulder edges (built and unbuilt), median edges, lane edges, and other patches' corners. Alt turns snapping off.
- Readout while drawing: area (sq ft) and its cost.
- **"Pave under lane"**: with a lane pinned in the Lanes tool, a button creates one polygon per stretch where that lane's footprint (path, lane width, small margin) leaves existing or built pavement. Pure function `pavePolygonsUnderLane(...)` in `paving.ts`, using the phase's surface without temp patches. Undoable as one step.
- Rendering: polygon fill in `roadRenderer.ts` (reuse `toWorld`); outlines in `overview.ts`; handles in `overlay.ts` (replaces `drawCrossoverHandles`).
- The sandbox scenarios using crossovers (`src/levels/scenarios.ts`) convert to `rectPolygon` patches.

**Verification**
- Unit tests: point-in-polygon and area, self-crossing rejected; `'temp'` only replaces grass; cost union (overlaps and repeats across phases counted once, paving over pavement is free); `pavePolygonsUnderLane` covers the footprint where it leaves pavement; v1 to v2 migration (a saved crossover plan still loads, still plays).
- Sim tests: a lane shifted onto temp paving runs at ≤ 45 mph, and on grass at the crawl speed; the existing clean-crossover and starvation tests still pass.
- Editor tests (the synthetic pointer pattern in `tests/editor.test.ts`): drag-rectangle, click-polygon and close, corner drag, corner delete, patch delete, Escape cancel, "pave under lane".
- **Re-calibrate the stars once, after paving is in**: add a reference plan that builds temporary paving (for example shifting traffic onto a paved temporary lane during the widening), and see whether the 3-star target moves. Run `npm run score`, update `starCosts` and the fixtures, and note it in the README.
- Visual check with headless Chrome (`?tool=pave&example=1&play=1`).
- `npm run typecheck`, `npx vitest run`, `npm run build` all clean.

## Part C: realism roadmap (each its own plan cycle, in this order)
Order matters: each step gives the next one its reason to exist.

1. **Work-zone speed limit and safety score. (Built 2026-12-17; uncommitted. At level 1's event prices a lower limit never pays for itself, since the delay it adds costs more than the events it removes. Tune `safetyPerEvent` if that should change.)** A reduced speed limit per phase (applied over the work-zone stretch, with drivers' usual spread above it). New counters in `Metrics`: hard braking (> ~4.5 m/s²), close following (time gap < ~1 s at speed), merge conflicts, per direction. Score gains a safety cost from a per-event cost in level data, so lower limits trade delay against safety. Sanity check: a bare work zone gets more events than a cone taper (the calibration already shows 93 s against 59 s).
2. **Barriers and signing. (Built 2026-12-17: barriers/drums committed; signs — advance warning, arrow board, speed sign — built after, uncommitted.)** Cone lines get a device (cone, drum, concrete barrier) with a cost per ft, setup and removal; barriers give bigger clearance and protect workers (a worker-exposure counter feeding the safety score). Point devices: advance warning sign, arrow board, speed sign. They raise how early drivers merge (the existing `perceiveDistance` by kind) and mark where a reduced limit starts. Plan file version 3.
3. **Time of day and night work. (Built 2026-12-17, uncommitted. Scoring runs go in the same per-frame chunks as before, so no Web Worker was needed; revisit if plans with many phases feel slow.)** Level gets an hourly demand profile. Each phase gets work hours, and its lane closures apply only during them. Scoring simulates a few representative hours per phase (peak, midday, evening, night) and weights them, with a night premium and slower night crews. This is the biggest change to scoring and run time (several runs per phase), so run scoring in a Web Worker (core is already DOM-free).
4. **Incidents. (Built 2026-12-17, uncommitted: two breakdown test runs per phase and period rather than many random seeds, scored as expected cost.)** Seeded random breakdowns and crashes (rates by hour once step 3 exists), each blocking a lane for minutes unless there is a shoulder to pull onto. A plan is scored over several seeds, so shoulders and escape room have value. Needs a sim API to hold a vehicle stopped; the headless runner and tests stay deterministic per seed.

**Other ideas, not planned yet**: per-lane width and narrow lanes (the sim already has width caps), budgets and deadlines with bonuses and penalties, crew and equipment limits, curing time for new pavement, wide-load and emergency access, weather days; plus the already-planned later levels (intersections, two-lane roads with flaggers, curves, ramps).

## Critical files (Part B)
`src/core/geometry/crossSection.ts`, `src/core/geometry/polygon.ts` (new), `src/core/model/plan.ts`, `src/core/model/planEdit.ts`, `src/core/model/paving.ts` (new), `src/core/model/level.ts`, `src/levels/level01.ts`, `src/levels/scenarios.ts`, `src/core/sim/laneNetwork.ts`, `src/core/scoring/score.ts`, `src/render/roadRenderer.ts`, `src/render/overview.ts`, `src/game/tools.ts`, `src/game/overlay.ts`, `src/game/main.ts`, `src/game/playView.ts`, `tests/*`, `tests/fixtures/level01Plans.ts`.

Reuse: `SurfaceMap`, `StationOffset`, `PlanStore` begin/live/end for undoable drags, `Editor.startDrag` / `snapStation` / `snapD`, `fixedCosts`, `scorePlan`, the headless `scripts/scorePlan.ts`, and the editor test harness in `tests/editor.test.ts`.
