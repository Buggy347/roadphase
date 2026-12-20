import type { Level } from '../core/model/level';
import type { Phase, Plan } from '../core/model/plan';
import { newPlan, parsePlan, serializePlan } from '../core/model/planEdit';
import type { KeyValueStore } from '../platform/storage';

/**
 * The plan being edited, the active phase, and undo history.
 *
 * Edits change `plan` in place. A one-shot edit goes through `edit(fn)`. A drag
 * calls `begin()` on press, `live()` on each move and `end()` on release, so the
 * whole drag is one undo step and the traffic preview restarts once.
 */
export type ChangeKind = 'live' | 'commit';

interface Snapshot {
  plan: string;
  active: number;
}

const HISTORY = 200;

export class PlanStore {
  plan: Plan;
  active = 0;
  private undoStack: Snapshot[] = [];
  private redoStack: Snapshot[] = [];
  private pending: Snapshot | null = null;
  private listeners: ((kind: ChangeKind) => void)[] = [];

  /** Where the plan autosaves: free play keeps one plan per level, a career job its own (see `key`). */
  private readonly key: string;

  constructor(
    readonly level: Level,
    private readonly storage: KeyValueStore,
    key?: string,
  ) {
    this.key = key ?? `plan:${level.id}`;
    this.plan = this.loadSaved() ?? newPlan(level);
  }

  private loadSaved(): Plan | null {
    const text = this.storage.get(this.key);
    if (!text) return null;
    try {
      return parsePlan(text, this.level);
    } catch {
      return null;
    }
  }

  get phase(): Phase {
    return this.plan.phases[this.active];
  }

  subscribe(fn: (kind: ChangeKind) => void): void {
    this.listeners.push(fn);
  }

  private emit(kind: ChangeKind): void {
    for (const fn of this.listeners) fn(kind);
  }

  private snapshot(): Snapshot {
    return { plan: JSON.stringify(this.plan), active: this.active };
  }

  begin(): void {
    this.pending ??= this.snapshot();
  }

  live(): void {
    this.emit('live');
  }

  end(): void {
    const before = this.pending;
    this.pending = null;
    if (!before) return;
    if (before.plan !== JSON.stringify(this.plan)) {
      this.undoStack.push(before);
      if (this.undoStack.length > HISTORY) this.undoStack.shift();
      this.redoStack = [];
      this.save();
    }
    this.emit('commit');
  }

  /** Abandon a drag in progress, restoring the plan as it was at begin(). */
  cancel(): void {
    if (!this.pending) return;
    this.restore(this.pending);
    this.pending = null;
    this.emit('commit');
  }

  edit(fn: (plan: Plan) => void): void {
    this.begin();
    fn(this.plan);
    this.end();
  }

  setActive(i: number): void {
    if (i === this.active || !this.plan.phases[i]) return;
    this.active = i;
    this.emit('commit');
  }

  /** Replace the whole plan (new plan, or opened from a file) as one undoable step. */
  replace(plan: Plan): void {
    this.begin();
    this.plan = plan;
    this.active = 0;
    this.end();
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  undo(): void {
    const s = this.undoStack.pop();
    if (!s) return;
    this.redoStack.push(this.snapshot());
    this.restore(s);
    this.save();
    this.emit('commit');
  }

  redo(): void {
    const s = this.redoStack.pop();
    if (!s) return;
    this.undoStack.push(this.snapshot());
    this.restore(s);
    this.save();
    this.emit('commit');
  }

  private restore(s: Snapshot): void {
    this.plan = JSON.parse(s.plan) as Plan;
    this.active = Math.min(s.active, this.plan.phases.length - 1);
  }

  save(): void {
    this.storage.set(this.key, serializePlan(this.plan));
  }
}
