import { create } from 'zustand';
import type { FieldAxis } from '../eprMath';
import type { SeriesLayout } from '../series';
import { defaultVisibility, toggleCurve as toggleCurveVisibility, type CurveKey, type Visibility } from '../spectrum';

export const VIEW_STORAGE_KEY = 'odfr5-ui:view:v1';
export const MAX_TASK_VIEWS = 32;
export const MAX_ZOOMS = 96;
export const DEFAULT_SPLIT = 52;
const MIN_SPLIT = 34;
const MAX_SPLIT = 72;
const MIN_ZOOM_SPAN_GAUSS = 1e-9;
const MIN_ZOOM_SPAN_Y = 1e-12;

// Spectrum zoom is persisted in physical magnetic-field coordinates (Gauss)
// so non-linear / inverted axis switches (G <-> mT <-> g) preserve the exact
// physical field window across remounts, spectrum switches, and app restarts.
// Optional minY/maxY capture 2D box-zoom intensity bounds on the main plot.
export type ZoomRange = {
  minGauss: number;
  maxGauss: number;
  minY?: number;
  maxY?: number;
};

export type TaskViewState = {
  visible: Visibility;
  showComponents: boolean;
  showResidual: boolean;
  axisMode: FieldAxis;
  absorption: boolean;
  leftView: 'spectrum' | 'series';
  seriesLayout: SeriesLayout;
};

export const DEFAULT_TASK_VIEW: TaskViewState = {
  visible: { ...defaultVisibility },
  showComponents: false,
  showResidual: false,
  axisMode: 'gauss',
  absorption: false,
  leftView: 'spectrum',
  seriesLayout: 'stack',
};

function cloneDefaultTaskView(): TaskViewState {
  return {
    ...DEFAULT_TASK_VIEW,
    visible: { ...DEFAULT_TASK_VIEW.visible },
  };
}

function normalizePath(value: string): string {
  const forward = value.trim().replace(/\\/g, '/');
  const trimmed = forward.length > 1 && !/^[A-Za-z]:\/$/.test(forward)
    ? forward.replace(/\/+$/, '')
    : forward;
  return /^[A-Za-z]:/.test(trimmed)
    ? trimmed[0].toLowerCase() + trimmed.slice(1)
    : trimmed;
}

export function taskViewKey(dir?: string, namPath?: string, task = 0): string {
  const normDir = dir ? normalizePath(dir) : '';
  const normNam = namPath ? normalizePath(namPath) : '';
  if (!normDir || !normNam) return '';
  const taskIndex = Number.isFinite(task) ? Math.max(0, Math.trunc(task)) : 0;
  return `${normDir}|${normNam}|${taskIndex}`;
}

export function spectrumZoomKey(dir?: string, namPath?: string, task = 0, spectrum = 0): string {
  const base = taskViewKey(dir, namPath, task);
  if (!base) return '';
  const spectrumIndex = Number.isFinite(spectrum) ? Math.max(0, Math.trunc(spectrum)) : 0;
  return `${base}|${spectrumIndex}`;
}

function clampSplit(value: number): number {
  return Math.max(MIN_SPLIT, Math.min(MAX_SPLIT, value));
}

function normalizeZoom(range: ZoomRange | null): ZoomRange | null {
  if (!range || !Number.isFinite(range.minGauss) || !Number.isFinite(range.maxGauss)) return null;
  const minGauss = Math.min(range.minGauss, range.maxGauss);
  const maxGauss = Math.max(range.minGauss, range.maxGauss);
  if (maxGauss - minGauss <= MIN_ZOOM_SPAN_GAUSS) return null;
  const result: ZoomRange = { minGauss, maxGauss };
  if (typeof range.minY === 'number' && typeof range.maxY === 'number'
      && Number.isFinite(range.minY) && Number.isFinite(range.maxY)) {
    const minY = Math.min(range.minY, range.maxY);
    const maxY = Math.max(range.minY, range.maxY);
    if (maxY - minY > MIN_ZOOM_SPAN_Y) {
      result.minY = minY;
      result.maxY = maxY;
    }
  }
  return result;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const NAMED_CURVE_KEYS = new Set<string>(['experiment', 'start', 'finish', 'live', 'compare']);
const SITE_CURVE_KEY = /^(?:start|finish):\d+$/;

function isValidCurveKey(key: string): key is CurveKey {
  return NAMED_CURVE_KEYS.has(key) || SITE_CURVE_KEY.test(key);
}

function sanitizeVisibility(raw: unknown): Visibility {
  const result: Visibility = { ...defaultVisibility };
  if (!isRecord(raw)) return result;
  for (const [key, value] of Object.entries(raw)) {
    if (isValidCurveKey(key) && typeof value === 'boolean') {
      result[key] = value;
    }
  }
  return result;
}

function sanitizeTaskView(raw: unknown): TaskViewState | null {
  if (!isRecord(raw)) return null;
  const axisMode: FieldAxis = raw.axisMode === 'mt' ? 'mt' : 'gauss';
  const leftView: 'spectrum' | 'series' = raw.leftView === 'series' ? 'series' : 'spectrum';
  const seriesLayout: SeriesLayout = raw.seriesLayout === 'tiles' ? 'tiles' : 'stack';
  return {
    visible: sanitizeVisibility(raw.visible),
    showComponents: typeof raw.showComponents === 'boolean' ? raw.showComponents : false,
    showResidual: typeof raw.showResidual === 'boolean' ? raw.showResidual : false,
    axisMode,
    absorption: typeof raw.absorption === 'boolean' ? raw.absorption : false,
    leftView,
    seriesLayout,
  };
}

function sanitizeZoom(raw: unknown): ZoomRange | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.minGauss !== 'number' || typeof raw.maxGauss !== 'number') return null;
  return normalizeZoom({
    minGauss: raw.minGauss,
    maxGauss: raw.maxGauss,
    minY: typeof raw.minY === 'number' ? raw.minY : undefined,
    maxY: typeof raw.maxY === 'number' ? raw.maxY : undefined,
  });
}

function sanitizeLruCollection<T>(
  rawMap: unknown,
  rawOrder: unknown,
  sanitizeItem: (value: unknown) => T | null,
  limit: number,
): { map: Record<string, T>; order: string[] } {
  if (!isRecord(rawMap)) return { map: {}, order: [] };
  const valid: Record<string, T> = {};
  for (const [key, value] of Object.entries(rawMap)) {
    if (!key) continue;
    const cleaned = sanitizeItem(value);
    if (cleaned !== null) valid[key] = cleaned;
  }
  const seen = new Set<string>();
  const order: string[] = [];
  if (Array.isArray(rawOrder)) {
    for (const entry of rawOrder) {
      if (typeof entry === 'string' && entry in valid && !seen.has(entry)) {
        seen.add(entry);
        order.push(entry);
      }
    }
  }
  for (const key of Object.keys(valid)) {
    if (!seen.has(key)) {
      seen.add(key);
      order.push(key);
    }
  }
  if (order.length <= limit) return { map: valid, order };
  const keptOrder = order.slice(order.length - limit);
  const keptMap: Record<string, T> = {};
  for (const key of keptOrder) keptMap[key] = valid[key];
  return { map: keptMap, order: keptOrder };
}

function putLru<T>(
  map: Record<string, T>,
  order: readonly string[],
  key: string,
  value: T,
  limit: number,
): { map: Record<string, T>; order: string[] } {
  const nextOrder = [...order.filter((existing) => existing !== key), key];
  const nextMap: Record<string, T> = { ...map, [key]: value };
  if (nextOrder.length > limit) {
    const excess = nextOrder.length - limit;
    for (let i = 0; i < excess; i++) {
      delete nextMap[nextOrder[i]];
    }
    return { map: nextMap, order: nextOrder.slice(excess) };
  }
  return { map: nextMap, order: nextOrder };
}

function removeLru<T>(
  map: Record<string, T>,
  order: readonly string[],
  key: string,
): { map: Record<string, T>; order: string[] } {
  if (!(key in map)) return { map, order: [...order] };
  const nextMap = { ...map };
  delete nextMap[key];
  return { map: nextMap, order: order.filter((existing) => existing !== key) };
}

type PersistedViewData = {
  tasks: Record<string, TaskViewState>;
  taskOrder: string[];
  zooms: Record<string, ZoomRange>;
  zoomOrder: string[];
  split: number;
};

function emptyPersistedData(): PersistedViewData {
  return {
    tasks: {},
    taskOrder: [],
    zooms: {},
    zoomOrder: [],
    split: DEFAULT_SPLIT,
  };
}

function getStorage(): Storage | null {
  try {
    if (typeof window === 'undefined') return null;
    const storage = window.localStorage;
    if (!storage || typeof storage.getItem !== 'function' || typeof storage.setItem !== 'function') {
      return null;
    }
    return storage;
  } catch {
    return null;
  }
}

function loadPersistedView(): PersistedViewData {
  const storage = getStorage();
  if (!storage) return emptyPersistedData();
  try {
    const raw = storage.getItem(VIEW_STORAGE_KEY);
    if (!raw) return emptyPersistedData();
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return emptyPersistedData();
    const { map: tasks, order: taskOrder } = sanitizeLruCollection(
      parsed.tasks,
      parsed.taskOrder,
      sanitizeTaskView,
      MAX_TASK_VIEWS,
    );
    const { map: zooms, order: zoomOrder } = sanitizeLruCollection(
      parsed.zooms,
      parsed.zoomOrder,
      sanitizeZoom,
      MAX_ZOOMS,
    );
    const split = typeof parsed.split === 'number' && Number.isFinite(parsed.split)
      ? clampSplit(parsed.split)
      : DEFAULT_SPLIT;
    return { tasks, taskOrder, zooms, zoomOrder, split };
  } catch {
    return emptyPersistedData();
  }
}

function savePersistedView(data: PersistedViewData): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(VIEW_STORAGE_KEY, JSON.stringify({
      version: 2,
      split: data.split,
      taskOrder: data.taskOrder,
      tasks: data.tasks,
      zoomOrder: data.zoomOrder,
      zooms: data.zooms,
    }));
  } catch {
    // Ignore storage quota or restricted-context errors.
  }
}

type ViewStore = PersistedViewData & {
  getTaskView(key: string): TaskViewState;
  toggleCurve(key: string, curveId: CurveKey): void;
  ensureCurveVisible(key: string, curveId: CurveKey): void;
  patchTaskView(key: string, patch: Partial<TaskViewState>): void;
  setZoom(zoomKey: string, range: ZoomRange | null): void;
  resetTaskView(taskKey: string, zoomKey?: string): void;
  setSplit(value: number): void;
};

export const useViewStore = create<ViewStore>()((set, get) => ({
  ...loadPersistedView(),

  getTaskView: (key) => {
    if (!key) return DEFAULT_TASK_VIEW;
    return get().tasks[key] ?? DEFAULT_TASK_VIEW;
  },

  toggleCurve: (key, curveId) => set((state) => {
    if (!key) return {};
    const current = state.tasks[key] ?? cloneDefaultTaskView();
    const nextView: TaskViewState = {
      ...current,
      visible: toggleCurveVisibility(current.visible, curveId),
    };
    const { map: tasks, order: taskOrder } = putLru(state.tasks, state.taskOrder, key, nextView, MAX_TASK_VIEWS);
    const next: PersistedViewData = {
      tasks,
      taskOrder,
      zooms: state.zooms,
      zoomOrder: state.zoomOrder,
      split: state.split,
    };
    savePersistedView(next);
    return { tasks, taskOrder };
  }),

  ensureCurveVisible: (key, curveId) => set((state) => {
    if (!key) return {};
    const current = state.tasks[key] ?? cloneDefaultTaskView();
    if (current.visible[curveId] === true) return {};
    const nextView: TaskViewState = {
      ...current,
      visible: { ...current.visible, [curveId]: true },
    };
    const { map: tasks, order: taskOrder } = putLru(state.tasks, state.taskOrder, key, nextView, MAX_TASK_VIEWS);
    const next: PersistedViewData = {
      tasks,
      taskOrder,
      zooms: state.zooms,
      zoomOrder: state.zoomOrder,
      split: state.split,
    };
    savePersistedView(next);
    return { tasks, taskOrder };
  }),

  patchTaskView: (key, patch) => set((state) => {
    if (!key) return {};
    const current = state.tasks[key] ?? cloneDefaultTaskView();
    const nextView: TaskViewState = {
      ...current,
      ...patch,
      visible: patch.visible ? { ...patch.visible } : { ...current.visible },
    };
    const { map: tasks, order: taskOrder } = putLru(state.tasks, state.taskOrder, key, nextView, MAX_TASK_VIEWS);
    const next: PersistedViewData = {
      tasks,
      taskOrder,
      zooms: state.zooms,
      zoomOrder: state.zoomOrder,
      split: state.split,
    };
    savePersistedView(next);
    return { tasks, taskOrder };
  }),

  setZoom: (zoomKey, range) => set((state) => {
    if (!zoomKey) return {};
    const normalized = normalizeZoom(range);
    if (!normalized) {
      if (!(zoomKey in state.zooms)) return {};
      const { map: zooms, order: zoomOrder } = removeLru(state.zooms, state.zoomOrder, zoomKey);
      const next: PersistedViewData = {
        tasks: state.tasks,
        taskOrder: state.taskOrder,
        zooms,
        zoomOrder,
        split: state.split,
      };
      savePersistedView(next);
      return { zooms, zoomOrder };
    }
    const { map: zooms, order: zoomOrder } = putLru(state.zooms, state.zoomOrder, zoomKey, normalized, MAX_ZOOMS);
    const next: PersistedViewData = {
      tasks: state.tasks,
      taskOrder: state.taskOrder,
      zooms,
      zoomOrder,
      split: state.split,
    };
    savePersistedView(next);
    return { zooms, zoomOrder };
  }),

  resetTaskView: (taskKey, zoomKey) => set((state) => {
    if (!taskKey && !zoomKey) return {};
    let tasks = state.tasks;
    let taskOrder = state.taskOrder;
    if (taskKey) {
      const updated = putLru(tasks, taskOrder, taskKey, cloneDefaultTaskView(), MAX_TASK_VIEWS);
      tasks = updated.map;
      taskOrder = updated.order;
    }
    let zooms = state.zooms;
    let zoomOrder = state.zoomOrder;
    if (zoomKey && zoomKey in zooms) {
      const updated = removeLru(zooms, zoomOrder, zoomKey);
      zooms = updated.map;
      zoomOrder = updated.order;
    }
    const next: PersistedViewData = {
      tasks,
      taskOrder,
      zooms,
      zoomOrder,
      split: state.split,
    };
    savePersistedView(next);
    return { tasks, taskOrder, zooms, zoomOrder };
  }),

  setSplit: (value) => set((state) => {
    if (!Number.isFinite(value)) return {};
    const split = clampSplit(value);
    if (split === state.split) return {};
    const next: PersistedViewData = {
      tasks: state.tasks,
      taskOrder: state.taskOrder,
      zooms: state.zooms,
      zoomOrder: state.zoomOrder,
      split,
    };
    savePersistedView(next);
    return { split };
  }),
}));

export function hydrateViewStore(): void {
  useViewStore.setState(loadPersistedView());
}

export function resetViewStoreForTests(clearStorage = false): void {
  if (clearStorage) {
    const storage = getStorage();
    try {
      storage?.removeItem(VIEW_STORAGE_KEY);
    } catch {
      // Ignore storage errors during test cleanup.
    }
  }
  useViewStore.setState(emptyPersistedData());
}
