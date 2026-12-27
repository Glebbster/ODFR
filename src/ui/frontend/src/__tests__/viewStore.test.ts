import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_SPLIT,
  DEFAULT_TASK_VIEW,
  MAX_TASK_VIEWS,
  MAX_ZOOMS,
  VIEW_STORAGE_KEY,
  hydrateViewStore,
  resetViewStoreForTests,
  spectrumZoomKey,
  taskViewKey,
  useViewStore,
} from '../store/viewStore';

function createMemoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear() {
      data.clear();
    },
    getItem(key: string) {
      return data.get(key) ?? null;
    },
    key(index: number) {
      return [...data.keys()][index] ?? null;
    },
    removeItem(key: string) {
      data.delete(key);
    },
    setItem(key: string, value: string) {
      data.set(key, String(value));
    },
  };
}

describe('viewStore', () => {
  let storage: Storage;

  beforeEach(() => {
    storage = createMemoryStorage();
    vi.stubGlobal('window', { localStorage: storage });
    resetViewStoreForTests(true);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    resetViewStoreForTests();
  });

  it('builds normalized task and spectrum keys and returns empty string when incomplete', () => {
    expect(taskViewKey('', 'C:/work/namODFR.nam')).toBe('');
    expect(taskViewKey('C:/work', '')).toBe('');
    expect(taskViewKey(undefined, 'nam.nam')).toBe('');
    expect(spectrumZoomKey('C:/work', '')).toBe('');

    const winKey = taskViewKey('C:\\Work\\Sample\\', 'C:\\Work\\Sample\\namODFR.nam', 0);
    const posixWinKey = taskViewKey('c:/Work/Sample', 'c:/Work/Sample/namODFR.nam', 0);
    expect(winKey).toBe('c:/Work/Sample|c:/Work/Sample/namODFR.nam|0');
    expect(posixWinKey).toBe(winKey);

    const z0 = spectrumZoomKey('C:\\Work\\Sample', 'C:\\Work\\Sample\\namODFR.nam', 0, 0);
    const z1 = spectrumZoomKey('C:\\Work\\Sample', 'C:\\Work\\Sample\\namODFR.nam', 0, 1);
    expect(z0).toBe(`${winKey}|0`);
    expect(z1).toBe(`${winKey}|1`);
    expect(z0).not.toBe(z1);
  });

  it('shares curve and site visibility across spectra while storing isolated per-spectrum physical Gauss zoom', () => {
    const tKey = taskViewKey('C:/work', 'C:/work/namODFR.nam', 0);
    const zoom0 = spectrumZoomKey('C:/work', 'C:/work/namODFR.nam', 0, 0);
    const zoom1 = spectrumZoomKey('C:/work', 'C:/work/namODFR.nam', 0, 1);

    useViewStore.getState().toggleCurve(tKey, 'start');
    useViewStore.getState().toggleCurve(tKey, 'finish:0');
    useViewStore.getState().patchTaskView(tKey, { showComponents: true, showResidual: true, axisMode: 'mt' });

    useViewStore.getState().setZoom(zoom0, { minGauss: 3100, maxGauss: 3300 });
    useViewStore.getState().setZoom(zoom1, { minGauss: 3380, maxGauss: 3320 });

    const viewForSpec0 = useViewStore.getState().getTaskView(tKey);
    const viewForSpec1 = useViewStore.getState().getTaskView(tKey);
    expect(viewForSpec0).toEqual(viewForSpec1);
    expect(viewForSpec0.visible.start).toBe(false);
    expect(viewForSpec0.visible['finish:0']).toBe(true);
    expect(viewForSpec0.showComponents).toBe(true);
    expect(viewForSpec0.showResidual).toBe(true);
    expect(viewForSpec0.axisMode).toBe('mt');

    // Physical Gauss zoom ranges stay sorted and independent per spectrum.
    expect(useViewStore.getState().zooms[zoom0]).toEqual({ minGauss: 3100, maxGauss: 3300 });
    expect(useViewStore.getState().zooms[zoom1]).toEqual({ minGauss: 3320, maxGauss: 3380 });

    // Degenerate zero-span or null clears only that spectrum's zoom entry.
    useViewStore.getState().setZoom(zoom0, { minGauss: 3300, maxGauss: 3300 });
    expect(useViewStore.getState().zooms[zoom0]).toBeUndefined();
    expect(useViewStore.getState().zooms[zoom1]).toEqual({ minGauss: 3320, maxGauss: 3380 });

    useViewStore.getState().setZoom(zoom1, null);
    expect(useViewStore.getState().zooms[zoom1]).toBeUndefined();
  });

  it('persists and hydrates physical Gauss zoom and task settings through localStorage', () => {
    const tKey = taskViewKey('C:/series', 'C:/series/namODFR.nam', 1);
    const zKey = spectrumZoomKey('C:/series', 'C:/series/namODFR.nam', 1, 2);

    useViewStore.getState().toggleCurve(tKey, 'experiment');
    useViewStore.getState().patchTaskView(tKey, {
      showComponents: true,
      showResidual: true,
      axisMode: 'mt',
      absorption: true,
      leftView: 'series',
      seriesLayout: 'tiles',
    });
    useViewStore.getState().setZoom(zKey, { minGauss: 3100.5, maxGauss: 3300.25 });
    useViewStore.getState().setSplit(61);

    expect(storage.getItem(VIEW_STORAGE_KEY)).toBeTruthy();

    resetViewStoreForTests(false);
    expect(useViewStore.getState().tasks).toEqual({});
    expect(useViewStore.getState().zooms).toEqual({});
    expect(useViewStore.getState().split).toBe(DEFAULT_SPLIT);

    hydrateViewStore();
    expect(useViewStore.getState().split).toBe(61);
    expect(useViewStore.getState().zooms[zKey]).toEqual({ minGauss: 3100.5, maxGauss: 3300.25 });
    expect(useViewStore.getState().getTaskView(tKey)).toEqual({
      visible: {
        experiment: false,
        start: true,
        finish: true,
        live: true,
        compare: true,
      },
      showComponents: true,
      showResidual: true,
      axisMode: 'mt',
      absorption: true,
      leftView: 'series',
      seriesLayout: 'tiles',
    });
  });

  it('drops legacy percentage zooms cleanly and recovers from corrupt localStorage payloads', () => {
    storage.setItem(VIEW_STORAGE_KEY, '{not valid json');
    expect(() => hydrateViewStore()).not.toThrow();
    expect(useViewStore.getState().tasks).toEqual({});
    expect(useViewStore.getState().split).toBe(DEFAULT_SPLIT);

    storage.setItem(VIEW_STORAGE_KEY, JSON.stringify({
      split: 'huge',
      tasks: {
        ok: {
          visible: { start: false, bogus: true, experiment: 'nope', 'finish:2': true },
          showComponents: 'yes',
          showResidual: true,
          axisMode: 'invalid-axis',
          absorption: true,
          removeDrift: 123,
          leftView: 'unknown',
          seriesLayout: 'tiles',
        },
        broken: 42,
      },
      zooms: {
        legacyPercent: { start: 10, end: 30 },
        goodGauss: { minGauss: 3400, maxGauss: 3200 },
        degenerate: { minGauss: 3300, maxGauss: 3300 },
        nan: { minGauss: Number.NaN, maxGauss: 3300 },
      },
    }));
    hydrateViewStore();
    expect(useViewStore.getState().split).toBe(DEFAULT_SPLIT);
    expect(useViewStore.getState().tasks.broken).toBeUndefined();
    expect(useViewStore.getState().tasks.ok).toEqual({
      visible: {
        experiment: true,
        start: false,
        finish: true,
        live: true,
        compare: true,
        'finish:2': true,
      },
      showComponents: false,
      showResidual: true,
      axisMode: 'gauss',
      absorption: true,
      leftView: 'spectrum',
      seriesLayout: 'tiles',
    });
    expect(useViewStore.getState().zooms).toEqual({ goodGauss: { minGauss: 3200, maxGauss: 3400 } });

    const throwingStorage: Storage = {
      ...storage,
      setItem() {
        throw new Error('QuotaExceededError');
      },
    };
    vi.stubGlobal('window', { localStorage: throwingStorage });
    expect(() => useViewStore.getState().setSplit(45)).not.toThrow();
    expect(useViewStore.getState().split).toBe(45);
  });

  it('resets task view and targeted spectrum zoom explicitly via resetTaskView', () => {
    const tKey = taskViewKey('C:/work', 'C:/work/namODFR.nam', 0);
    const z0 = spectrumZoomKey('C:/work', 'C:/work/namODFR.nam', 0, 0);
    const z1 = spectrumZoomKey('C:/work', 'C:/work/namODFR.nam', 0, 1);

    useViewStore.getState().toggleCurve(tKey, 'finish');
    useViewStore.getState().patchTaskView(tKey, {
      showComponents: true,
      showResidual: true,
      axisMode: 'mt',
      absorption: true,
      leftView: 'series',
      seriesLayout: 'tiles',
    });
    useViewStore.getState().setZoom(z0, { minGauss: 3100, maxGauss: 3300 });
    useViewStore.getState().setZoom(z1, { minGauss: 3250, maxGauss: 3450 });

    useViewStore.getState().resetTaskView(tKey, z0);
    expect(useViewStore.getState().getTaskView(tKey)).toEqual(DEFAULT_TASK_VIEW);
    expect(useViewStore.getState().tasks[tKey]).toEqual(DEFAULT_TASK_VIEW);
    expect(useViewStore.getState().zooms[z0]).toBeUndefined();
    expect(useViewStore.getState().zooms[z1]).toEqual({ minGauss: 3250, maxGauss: 3450 });
  });

  it('enforces LRU bounds for both tasks (32) and zooms (96)', () => {
    for (let i = 0; i < MAX_TASK_VIEWS; i++) {
      useViewStore.getState().patchTaskView(`task-${i}`, { showResidual: true });
    }
    useViewStore.getState().toggleCurve('task-0', 'start');
    useViewStore.getState().patchTaskView('task-overflow', { showComponents: true });

    expect(Object.keys(useViewStore.getState().tasks)).toHaveLength(MAX_TASK_VIEWS);
    expect(useViewStore.getState().tasks['task-0']).toBeDefined();
    expect(useViewStore.getState().tasks['task-1']).toBeUndefined();
    expect(useViewStore.getState().tasks['task-overflow']).toBeDefined();

    for (let i = 0; i < MAX_ZOOMS; i++) {
      useViewStore.getState().setZoom(`zoom-${i}`, { minGauss: 3100 + i, maxGauss: 3300 + i });
    }
    useViewStore.getState().setZoom('zoom-0', { minGauss: 3150, maxGauss: 3350 });
    useViewStore.getState().setZoom('zoom-overflow', { minGauss: 3200, maxGauss: 3400 });

    expect(Object.keys(useViewStore.getState().zooms)).toHaveLength(MAX_ZOOMS);
    expect(useViewStore.getState().zooms['zoom-0']).toEqual({ minGauss: 3150, maxGauss: 3350 });
    expect(useViewStore.getState().zooms['zoom-1']).toBeUndefined();
    expect(useViewStore.getState().zooms['zoom-overflow']).toEqual({ minGauss: 3200, maxGauss: 3400 });
  });

  it('re-enables hidden curves with ensureCurveVisible and clamps split to 34..72', () => {
    const tKey = taskViewKey('C:/work', 'C:/work/namODFR.nam', 0);

    useViewStore.getState().ensureCurveVisible(tKey, 'compare');
    expect(useViewStore.getState().tasks[tKey]).toBeUndefined();

    useViewStore.getState().toggleCurve(tKey, 'compare');
    expect(useViewStore.getState().getTaskView(tKey).visible.compare).toBe(false);

    useViewStore.getState().ensureCurveVisible(tKey, 'compare');
    expect(useViewStore.getState().getTaskView(tKey).visible.compare).toBe(true);

    useViewStore.getState().ensureCurveVisible(tKey, 'finish:1');
    expect(useViewStore.getState().getTaskView(tKey).visible['finish:1']).toBe(true);

    useViewStore.getState().setSplit(10);
    expect(useViewStore.getState().split).toBe(34);
    useViewStore.getState().setSplit(95);
    expect(useViewStore.getState().split).toBe(72);
    useViewStore.getState().setSplit(Number.NaN);
    expect(useViewStore.getState().split).toBe(72);
  });
});
