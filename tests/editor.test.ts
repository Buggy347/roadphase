import { beforeEach, describe, expect, it } from 'vitest';
import { buildPhaseInput, workZoneId as zid } from '../src/core/model/plan';
import { polygonBounds } from '../src/core/geometry/polygon';
import { phaseOfZone } from '../src/core/model/planEdit';
import { makeConfig } from '../src/core/sim/config';
import { LaneNetwork } from '../src/core/sim/laneNetwork';
import { ftToM } from '../src/core/units';
import { PlanStore } from '../src/game/store';
import { Editor, type ToolId } from '../src/game/tools';
import { level01 } from '../src/levels/level01';
import { memoryStore } from '../src/platform/storage';
import { Camera } from '../src/render/camera';

/**
 * Drives the editor tools with synthetic pointer events. Level 1 is straight
 * along +x, so world (x, y) is road (s, d).
 */

const cfg = makeConfig();
let store: PlanStore;
let editor: Editor;
let net: LaneNetwork;
let messages: string[];

const ev = (opts: Partial<PointerEvent> = {}): PointerEvent => ({ button: 0, shiftKey: false, altKey: false, ...opts }) as PointerEvent;

function drag(tool: ToolId, from: [number, number], to: [number, number], opts: Partial<PointerEvent> = {}): boolean {
  editor.tool = tool;
  const took = editor.pointer.down!({ x: from[0], y: from[1] }, ev(opts));
  if (!took) return false;
  // A few intermediate moves, as a real drag would send.
  for (const t of [0.25, 0.5, 0.75, 1]) {
    editor.pointer.drag!({ x: from[0] + (to[0] - from[0]) * t, y: from[1] + (to[1] - from[1]) * t }, ev(opts));
  }
  editor.pointer.up!({ x: to[0], y: to[1] }, ev(opts));
  return true;
}

const click = (tool: ToolId, at: [number, number], opts: Partial<PointerEvent> = {}): boolean => drag(tool, at, at, opts);

beforeEach(() => {
  store = new PlanStore(level01, memoryStore());
  const cam = new Camera();
  cam.scale = 4;
  messages = [];
  const rebuild = (): LaneNetwork => new LaneNetwork(level01, buildPhaseInput(level01, store.plan, store.active), cfg);
  net = rebuild();
  store.subscribe(() => (net = rebuild()));
  editor = new Editor({ level: level01, cfg, store, cam, net: () => net, message: (m) => messages.push(m) });
});

describe('editor tools', () => {
  it('split: click adds a split on a 25 ft grid, drag moves it, right-click removes it, all undoable', () => {
    expect(click('split', [1000, 0])).toBe(true);
    expect(store.plan.splits).toHaveLength(1);
    expect(store.plan.splits[0]).toBeCloseTo(ftToM(3275), 5);

    drag('split', [store.plan.splits[0], 5], [1200, 5]);
    expect(store.plan.splits).toHaveLength(1);
    expect(Math.abs(store.plan.splits[0] - 1200)).toBeLessThan(ftToM(12.5));

    // Outside the project there is nothing to split; the press falls through to panning.
    expect(click('split', [200, 0])).toBe(false);

    click('split', [store.plan.splits[0], 0], { button: 2 });
    expect(store.plan.splits).toEqual([]);
    store.undo();
    expect(store.plan.splits).toHaveLength(1);
    store.undo();
    store.undo();
    expect(store.plan.splits).toEqual([]);
    expect(store.canUndo).toBe(false);
  });

  it('work: click toggles a zone in the selected phase; dragging paints several', () => {
    click('split', [1000, 0]);
    click('split', [1500, 0]);
    click('work', [800, 17]);
    expect(phaseOfZone(store.plan, zid('eb-widen', 0))).toBe(0);
    click('work', [800, 17]);
    expect(phaseOfZone(store.plan, zid('eb-widen', 0))).toBe(-1);

    // Where the widening and tie-in footprints overlap, the nearer middle wins.
    click('work', [800, 12]);
    expect(phaseOfZone(store.plan, zid('eb-tiein', 0))).toBe(0);

    drag('work', [700, -17], [1900, -17]);
    expect([0, 1, 2].map((i) => phaseOfZone(store.plan, zid('wb-widen', i)))).toEqual([0, 0, 0]);
    // Painting is one undo step.
    store.undo();
    expect([0, 1, 2].map((i) => phaseOfZone(store.plan, zid('wb-widen', i)))).toEqual([-1, -1, -1]);
  });

  it('lanes: pinning a lane and dragging the pin shifts it, snapping onto the new lane', () => {
    expect(click('lanes', [1000, 12.6])).toBe(true);
    const lc = store.phase.control.lanes.find((l) => l.laneId === 'eb-out')!;
    // Pinned at both road ends, plus the new pin.
    expect(lc.handles.map((h) => h.s)).toEqual([0, expect.closeTo(1000, 0), net.length]);
    // Pin where the shift starts, too; it stays even though it moves nothing yet.
    click('lanes', [800, 12.6]);
    expect(lc.handles).toHaveLength(4);

    drag('lanes', [1000, 12.6], [1000, 16.05], { shiftKey: true });
    const pin = lc.handles.find((h) => Math.abs(h.s - 1000) < 2)!;
    expect(pin.d).toBeCloseTo(16.2, 5); // pulled onto the new lane's centre
    expect(net.laneById('eb-out')!.path.dAt(pin.s)).toBeCloseTo(16.2, 5);
    const start = lc.handles.find((h) => Math.abs(h.s - 800) < 2)!;
    expect(net.laneById('eb-out')!.path.dAt(start.s)).toBeCloseTo(12.6, 5);
    expect(net.laneById('eb-out')!.path.dAt((start.s + pin.s) / 2)).toBeCloseTo((12.6 + 16.2) / 2, 5);

    // Right-click both pins: only the end anchors are left, so the lane goes back to normal.
    click('lanes', [pin.s, pin.d], { button: 2 });
    expect(store.phase.control.lanes).toHaveLength(1);
    click('lanes', [800, 12.6], { button: 2 });
    expect(store.phase.control.lanes).toHaveLength(0);
  });

  it('cones: dragging draws a line, a tiny drag draws nothing, right-click removes', () => {
    drag('cones', [500, 14.4], [700, 10.8]);
    expect(store.phase.control.cones).toHaveLength(1);
    const c = store.phase.control.cones[0];
    expect(c.a.d).toBeCloseTo(14.4, 5);
    expect(c.b.d).toBeCloseTo(10.8, 5);

    drag('cones', [900, 3], [900.5, 3]);
    expect(store.phase.control.cones).toHaveLength(1);

    // Shift keeps the new end at the same offset as the start.
    drag('cones', [800, 10.8], [1200, 12], { shiftKey: true });
    expect(store.phase.control.cones[1].b.d).toBeCloseTo(10.8, 5);

    click('cones', [600, 12.6], { button: 2 });
    expect(store.phase.control.cones).toHaveLength(1);
  });

  it('pave: drag makes a rectangle in either direction, and a corner can be dragged', () => {
    drag('pave', [800, 6], [500, -6]);
    const ps = store.phase.control.paving;
    expect(ps).toHaveLength(1);
    const b = polygonBounds(ps[0].points);
    expect(b.sMax - b.sMin).toBeGreaterThan(280);
    expect(b.dMin).toBeCloseTo(-6, 1);
    expect(b.dMax).toBeCloseTo(6, 1);
    expect(net.surface.surfaceAt(650, 0)).toBe('temp');

    const corner = ps[0].points.find((c) => c.s === b.sMax && c.d === b.dMax)!;
    drag('pave', [corner.s, corner.d], [1000, 6]);
    expect(polygonBounds(store.phase.control.paving[0].points).sMax).toBeGreaterThan(990);
    expect(net.surface.surfaceAt(900, 4)).toBe('temp');
    expect(store.canUndo).toBe(true);
  });

  it('pave: clicking corners outlines a polygon, closed by the first corner or Enter', () => {
    for (const at of [[600, -6], [900, -6], [900, 6]] as [number, number][]) {
      expect(click('pave', at)).toBe(true);
    }
    expect(editor.draft).toHaveLength(3);
    expect(store.phase.control.paving).toHaveLength(0);
    click('pave', [600, -6]); // back on the first corner
    expect(editor.draft).toBeNull();
    const ps = store.phase.control.paving;
    expect(ps).toHaveLength(1);
    expect(ps[0].points).toHaveLength(3);
    expect(net.surface.surfaceAt(800, -3)).toBe('temp');
    expect(net.surface.surfaceAt(700, 4)).toBe('grass'); // outside the triangle

    // Enter closes a second outline; Escape cancels another.
    for (const at of [[1200, -6], [1400, -6], [1400, 6], [1200, 6]] as [number, number][]) click('pave', at);
    expect(editor.finishDraft()).toBe(true);
    expect(store.phase.control.paving).toHaveLength(2);
    click('pave', [1600, -6]);
    click('pave', [1700, -6]);
    editor.cancelDrag();
    expect(editor.draft).toBeNull();
    expect(store.phase.control.paving).toHaveLength(2);
  });

  it('pave: a self-crossing outline is refused', () => {
    for (const at of [[600, -6], [900, 6], [900, -6], [600, 6]] as [number, number][]) click('pave', at);
    editor.finishDraft();
    expect(store.phase.control.paving).toHaveLength(0);
    expect(messages.some((m) => /crosses itself/.test(m))).toBe(true);
  });

  it('pave: right-click removes a corner, then the patch', () => {
    for (const at of [[600, -6], [900, -6], [900, 6], [600, 6]] as [number, number][]) click('pave', at);
    editor.finishDraft();
    expect(store.phase.control.paving[0].points).toHaveLength(4);
    click('pave', [900, 6], { button: 2 });
    expect(store.phase.control.paving[0].points).toHaveLength(3);
    click('pave', [750, -4], { button: 2 });
    expect(store.phase.control.paving).toHaveLength(0);
  });

  it('cones: new lines are made of the chosen device', () => {
    drag('cones', [800, 10.8], [1200, 10.8]);
    expect(store.phase.control.cones[0].device).toBeUndefined();
    editor.coneDevice = 'barrier';
    drag('cones', [800, 14.4], [1200, 14.4]);
    expect(store.phase.control.cones[1].device).toBe('barrier');
  });

  it('signs: click puts one up facing that side, drag moves it, right-click removes it', () => {
    editor.signKind = 'arrow';
    click('signs', [700, 14]);
    const signs = store.phase.control.signs!;
    expect(signs).toHaveLength(1);
    expect(signs[0]).toMatchObject({ kind: 'arrow', dir: 1 });
    click('signs', [900, -14]);
    expect(store.phase.control.signs![1].dir).toBe(-1);
    drag('signs', [signs[0].s, 19.5], [1000, 19.5]);
    expect(Math.abs(store.phase.control.signs![0].s - 1000)).toBeLessThan(ftToM(13));
    click('signs', [store.phase.control.signs![0].s, 19.5], { button: 2 });
    expect(store.phase.control.signs).toHaveLength(1);
    click('signs', [store.phase.control.signs![0].s, -19.5], { button: 2 });
    expect(store.phase.control.signs).toBeUndefined();
  });

  it('Escape during a drag puts things back', () => {
    editor.tool = 'cones';
    editor.pointer.down!({ x: 500, y: 14.4 }, ev());
    editor.pointer.drag!({ x: 700, y: 10.8 }, ev());
    expect(store.phase.control.cones).toHaveLength(1);
    editor.cancelDrag();
    expect(store.phase.control.cones).toHaveLength(0);
    expect(store.canUndo).toBe(false);
  });

  it('edits go to the selected phase only', () => {
    store.edit((plan) => {
      plan.phases.push({ id: 'phase-2', name: 'Phase 2', workZoneIds: [], control: { lanes: [], cones: [], paving: [] } });
    });
    store.setActive(1);
    drag('cones', [500, 14.4], [700, 10.8]);
    expect(store.plan.phases[0].control.cones).toHaveLength(0);
    expect(store.plan.phases[1].control.cones).toHaveLength(1);
  });

  it('autosaves and reloads the plan', () => {
    const storage = memoryStore();
    const a = new PlanStore(level01, storage);
    a.edit((plan) => plan.splits.push(1234));
    const b = new PlanStore(level01, storage);
    expect(b.plan.splits).toEqual([1234]);
  });
});
