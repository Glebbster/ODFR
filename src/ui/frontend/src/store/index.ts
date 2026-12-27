import { create } from 'zustand';
import type { Inheritance, NamFile, Snapshot, Task, TaskInputs } from '../api';

export const MAX_UNDO = 60;
const DEFAULT_RESTORE_LABEL = 'Восстановлен черновик';
// Keep manual-save operations with their editor snapshots, outside the backend payload.
const manualChanges = new WeakMap<Snapshot, readonly symbol[]>();

export function requiresManualSave(draft: Snapshot | null, saved: Snapshot | null): boolean {
  if (!draft) return false;
  const savedChanges = saved && manualChanges.get(saved);
  return manualChanges.get(draft)?.some((change) => !savedChanges?.includes(change)) ?? false;
}

export type ChangeOptions = {
  manualSave?: boolean;
  replaceHistory?: boolean;
  label?: string | ((before: Snapshot, after: Snapshot) => string);
};

type Editor = {
  draft: Snapshot | null;
  saved: Snapshot | null;
  past: Snapshot[];
  pastLabels: string[];
  future: Snapshot[];
  futureLabels: string[];
  load(value: Snapshot): void;
  syncSaved(value: Snapshot, checkpoint: Snapshot): void;
  change(edit: (draft: Snapshot) => void, options?: ChangeOptions): void;
  undo(): void;
  undoSteps(count: number): void;
  redo(): void;
  restoreCachedDraft(nam: NamFile, tasks: TaskInputs[], label?: string): void;
};

export const useEditor = create<Editor>()((set) => ({
  draft: null,
  saved: null,
  past: [],
  pastLabels: [],
  future: [],
  futureLabels: [],
  load: (value) => {
    manualChanges.delete(value);
    set({ draft: value, saved: value, past: [], pastLabels: [], future: [], futureLabels: [] });
  },
  syncSaved: (value, checkpoint) => set(({ draft, saved, past, future }) => {
    if (saved?.dir !== value.dir || saved.nam?.path !== value.nam?.path) return {};
    const changes = manualChanges.get(checkpoint);
    if (changes) manualChanges.set(value, changes);
    const replace = (snapshot: Snapshot) => snapshot === checkpoint ? value : snapshot;
    return { saved: value, draft: draft && replace(draft), past: past.map(replace), future: future.map(replace) };
  }),
  change: (edit, options) => set(({ draft, past, pastLabels }) => {
    if (!draft) return {};
    const next = structuredClone(draft);
    edit(next);
    if (JSON.stringify(next) === JSON.stringify(draft)) return {};
    const changes = manualChanges.get(draft);
    if (options?.manualSave) manualChanges.set(next, [...(changes ?? []), Symbol()]);
    else if (changes) manualChanges.set(next, changes);
    const resolveLabel = (baseline: Snapshot) => {
      if (typeof options?.label === 'function') return options.label(baseline, next).trim();
      return options?.label?.trim() || '';
    };
    if (options?.replaceHistory) {
      const baseline = past.length > 0 ? past[past.length - 1] : draft;
      const label = resolveLabel(baseline);
      const nextPastLabels = label && pastLabels.length > 0
        ? [...pastLabels.slice(0, -1), label]
        : pastLabels;
      return { draft: next, past, pastLabels: nextPastLabels, future: [], futureLabels: [] };
    }
    const label = resolveLabel(draft);
    return {
      draft: next,
      past: [...past.slice(1 - MAX_UNDO), draft],
      pastLabels: [...pastLabels.slice(1 - MAX_UNDO), label],
      future: [],
      futureLabels: [],
    };
  }),
  undo: () => set(({ draft, past, pastLabels, future, futureLabels }) => draft && past.length ? {
    draft: past[past.length - 1],
    past: past.slice(0, -1),
    pastLabels: pastLabels.slice(0, -1),
    future: [draft, ...future],
    futureLabels: [pastLabels[pastLabels.length - 1] ?? '', ...futureLabels],
  } : {}),
  undoSteps: (count) => set(({ draft, past, pastLabels, future, futureLabels }) => {
    if (!draft || !past.length || !Number.isFinite(count)) return {};
    const steps = Math.min(Math.floor(count), past.length);
    if (steps <= 0) return {};
    const cut = past.length - steps;
    return {
      draft: past[cut],
      past: past.slice(0, cut),
      pastLabels: pastLabels.slice(0, cut),
      future: [...past.slice(cut + 1), draft, ...future],
      futureLabels: [...pastLabels.slice(cut), ...futureLabels],
    };
  }),
  redo: () => set(({ draft, past, pastLabels, future, futureLabels }) => draft && future.length ? {
    draft: future[0],
    past: [...past, draft],
    pastLabels: [...pastLabels, futureLabels[0] ?? ''],
    future: future.slice(1),
    futureLabels: futureLabels.slice(1),
  } : {}),
  restoreCachedDraft: (nam, tasks, label) => set(({ draft, past, pastLabels }) => {
    if (!draft) return {};
    const next = structuredClone(draft);
    next.nam = structuredClone(nam);
    next.tasks = tasks.map((taskInput, index): Task => {
      const cloned = structuredClone(taskInput);
      const existing = draft.tasks?.[index];
      const pars = Array.isArray(cloned.pars) ? cloned.pars : [];
      const inheritance: Inheritance[] = pars.map((_, specIndex) =>
        existing?.inheritance?.[specIndex] ? { ...existing.inheritance[specIndex] } : {},
      );
      return {
        pars,
        odf: cloned.odf ?? null,
        diagnostics: existing?.diagnostics ? structuredClone(existing.diagnostics) : [],
        inheritance,
        variables: existing?.variables ? structuredClone(existing.variables) : [],
      };
    });
    // Restored drafts ALWAYS require explicit manual Save (Auto-Calc must never auto-overwrite disk).
    const changes = manualChanges.get(draft);
    manualChanges.set(next, [...(changes ?? []), Symbol()]);
    const stepLabel = label?.trim() || DEFAULT_RESTORE_LABEL;
    return {
      draft: next,
      past: [...past.slice(1 - MAX_UNDO), draft],
      pastLabels: [...pastLabels.slice(1 - MAX_UNDO), stepLabel],
      future: [],
      futureLabels: [],
    };
  }),
}));
