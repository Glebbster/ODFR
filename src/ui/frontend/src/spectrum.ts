import type { LineSeriesOption } from 'echarts/charts';
import type { Spectrum } from './api';

// ECharts rounds one-coordinate markLine items to two decimals by default.
// Negative precision preserves the physical coordinate on every display axis.
export const fieldMarkPrecision = -1;

export type FieldWindowOverlay = {
  excludedAreas: [number, number][];
  boundaryLines: number[];
  active: boolean;
};

export function fieldWindowOverlays(
  windowBounds: readonly number[] | undefined,
  xmin: number,
  xmax: number,
  edgeToleranceFraction = 0.006,
): FieldWindowOverlay {
  if (!windowBounds || windowBounds.length !== 2 || !Number.isFinite(xmin) || !Number.isFinite(xmax) || xmin >= xmax) {
    return { excludedAreas: [], boundaryLines: [], active: false };
  }
  const low = Math.min(windowBounds[0], windowBounds[1]);
  const high = Math.max(windowBounds[0], windowBounds[1]);
  if (!Number.isFinite(low) || !Number.isFinite(high)) {
    return { excludedAreas: [], boundaryLines: [], active: false };
  }
  const span = xmax - xmin;
  const tol = span * edgeToleranceFraction;
  if (low <= xmin + tol && high >= xmax - tol) {
    return { excludedAreas: [], boundaryLines: [], active: false };
  }
  if (high <= xmin || low >= xmax) {
    return { excludedAreas: [[xmin, xmax]], boundaryLines: [], active: true };
  }
  const excludedAreas: [number, number][] = [];
  const boundaryLines: number[] = [];
  if (low > xmin + tol) {
    excludedAreas.push([xmin, Math.min(low, xmax)]);
    if (low < xmax - tol) boundaryLines.push(low);
  }
  if (high < xmax - tol) {
    excludedAreas.push([Math.max(high, xmin), xmax]);
    if (high > xmin + tol) boundaryLines.push(high);
  }
  return { excludedAreas, boundaryLines, active: excludedAreas.length > 0 || boundaryLines.length > 0 };
}

export function buildSpectrumMarkLine(
  boundaryLines: readonly number[],
  markers: readonly number[],
  toDisplay: (field: number) => number,
  colors: { ink: string; foreground: string; windowLine: string },
): NonNullable<LineSeriesOption['markLine']> {
  const data: NonNullable<NonNullable<LineSeriesOption['markLine']>['data']> = [];
  for (const boundary of boundaryLines) {
    data.push({
      xAxis: boundary,
      lineStyle: { color: colors.windowLine, type: 'dashed', width: 1 },
      label: { show: false },
    });
  }
  for (let index = 0; index < markers.length; index++) {
    data.push({
      name: index === 0 ? 'A' : 'B',
      xAxis: toDisplay(markers[index]),
      lineStyle: { color: colors.ink, type: 'dashed', width: 1.2 },
      label: { show: true, formatter: '{b}', color: colors.foreground, fontSize: 12, position: 'insideEndTop', rotate: 0 },
    });
  }
  return {
    silent: true,
    symbol: 'none',
    precision: fieldMarkPrecision,
    animation: false,
    data,
  };
}

export function rulerMarkLine(
  markers: readonly number[], toDisplay: (field: number) => number, colors: { ink: string; foreground: string },
): NonNullable<LineSeriesOption['markLine']> {
  return {
    silent: true, symbol: 'none', precision: fieldMarkPrecision,
    label: { show: true, formatter: '{b}', color: colors.foreground, fontSize: 12, position: 'insideEndTop', rotate: 0 },
    lineStyle: { color: colors.ink, type: 'dashed', width: 1.2 },
    data: markers.map((field, index) => ({ name: index === 0 ? 'A' : 'B', xAxis: toDisplay(field) })),
  };
}

export const primaryCurves = ['experiment', 'start', 'finish', 'live'] as const;
export type PrimaryCurve = typeof primaryCurves[number];
export type CurveKey = PrimaryCurve | 'compare' | `start:${number}` | `finish:${number}`;
export type Visibility = Partial<Record<CurveKey, boolean>>;
export const defaultVisibility: Visibility = { experiment: true, start: true, finish: true, live: true, compare: true };
export type Point = [number, number | null];

export function toggleCurve(visibility: Visibility, key: CurveKey): Visibility {
  return { ...visibility, [key]: !visibility[key] };
}

export function pairedPoints(x: number[] | null | undefined, y: (number | null)[] | null | undefined): Point[] {
  return (x ?? []).slice(0, y?.length ?? 0).map((field, i) => [field, y![i]]);
}

export function deltaSse(start: Spectrum | null | undefined, finish: Spectrum | null | undefined): number | undefined {
  const before = metric(start, 'sse_w');
  const after = metric(finish, 'sse_w');
  return before === undefined || after === undefined ? undefined : after - before;
}

export function metric(curve: Spectrum | null | undefined, key: string): number | undefined {
  const value = curve?.metadata?.[key];
  if (typeof value !== 'number' && (typeof value !== 'string' || value.trim() === '')) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/**
 * Samples a monotonic curve (ascending in H or descending in g) at display coordinate x
 * via binary search and linear interpolation so tooltips never flicker between curves
 * with non-matching X grids.
 */
export function sampleCurveAtX(points: readonly Point[], x: number): number | undefined {
  const n = points.length;
  if (n === 0 || !Number.isFinite(x)) return undefined;
  const firstX = points[0][0];
  const lastX = points[n - 1][0];
  if (!Number.isFinite(firstX) || !Number.isFinite(lastX)) return undefined;
  if (n === 1) {
    const y = points[0][1];
    return typeof y === 'number' && Number.isFinite(y) ? y : undefined;
  }
  const ascending = firstX <= lastX;
  const minX = ascending ? firstX : lastX;
  const maxX = ascending ? lastX : firstX;
  const eps = Math.max(1e-9, (maxX - minX) * 1e-6);
  if (x < minX - eps || x > maxX + eps) return undefined;

  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    const mx = points[mid][0];
    if (ascending ? mx <= x : mx >= x) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  const [x0, y0] = points[lo];
  const [x1, y1] = points[hi];
  const valid0 = typeof y0 === 'number' && Number.isFinite(y0);
  const valid1 = typeof y1 === 'number' && Number.isFinite(y1);
  if (!valid0 && !valid1) return undefined;
  if (!valid0) return Math.abs(x - x1) <= Math.abs(x1 - x0) * 0.5 ? (y1 as number) : undefined;
  if (!valid1) return Math.abs(x - x0) <= Math.abs(x1 - x0) * 0.5 ? (y0 as number) : undefined;
  const dx = x1 - x0;
  if (Math.abs(dx) < 1e-15) return y0 as number;
  const t = Math.max(0, Math.min(1, (x - x0) / dx));
  return (y0 as number) + t * ((y1 as number) - (y0 as number));
}

export function spectrumTooltipPosition(
  point: [number, number],
  contentSize: [number, number],
  viewSize: [number, number],
): [number, number] {
  const gap = 18;
  const pad = 8;
  const [px, py] = point;
  const [cw, ch] = contentSize;
  const [vw, vh] = viewSize;
  const rightX = px + gap;
  const leftX = px - cw - gap;
  let x = rightX + cw + pad <= vw ? rightX : leftX >= pad ? leftX : Math.max(pad, vw - cw - pad);
  if (x < pad) x = pad;
  let y = py - Math.round(ch / 2);
  if (y < pad) y = pad;
  if (y + ch + pad > vh) y = Math.max(pad, vh - ch - pad);
  return [Math.round(x), Math.round(y)];
}

export function stripFileExtension(path: string | undefined): string {
  const raw = path?.trim();
  if (!raw) return '';
  const base = raw.split(/[\\/]/).at(-1)?.trim() ?? '';
  if (!base) return '';
  const stem = base.replace(/\.[^.]+$/, '').trim();
  return stem || base;
}

type SavedCurve = Pick<Spectrum, 'path' | 'metadata'>;

function relativeSource(path: string | undefined, dir: string) {
  const clean = (value: string) => value.trim().replaceAll('\\', '/').replace(/^(?:\.\/)+/, '');
  const value = clean(path ?? '');
  const prefix = clean(dir).replace(/\/+$/, '') + '/';
  const windows = /^[a-z]:|^\/\//i.test(prefix);
  const key = (s: string) => windows ? s.toLowerCase() : s;
  return dir && key(value).startsWith(key(prefix)) ? value.slice(prefix.length) : value;
}

// A NAM edit changes the next run's inputs and destinations, not saved DAT
// samples. The DAT header identifies the *input* PAR even after a fit.
export function resolveSpectrumSources({ dir = '', parIn, parOut, start, finish }: {
  dir?: string; parIn?: string; parOut?: string; start?: SavedCurve | null; finish?: SavedCurve | null;
}) {
  const raw = start?.metadata?.parameter_file;
  const recorded = relativeSource(typeof raw === 'string' ? raw : undefined, dir);
  const selected = relativeSource(parIn, dir);
  const startDat = relativeSource(start?.path, dir);
  const finishDat = relativeSource(finish?.path, dir);
  const key = (path: string) => /^[a-z]:|^\/\//i.test(dir.replaceAll('\\', '/')) ? path.toLowerCase() : path;
  const differentStart = !!start && (!recorded || key(recorded) !== key(selected));
  const differentResult = !!finishDat && !!parOut &&
    key(stripFileExtension(finishDat)) !== key(stripFileExtension(parOut));
  return {
    startFile: start ? recorded || startDat : selected,
    finishFile: finish ? finishDat : parOut,
    startDat, differentStart, differentResult, unknownStart: !!start && !recorded,
  };
}

function parentPlusStem(path: string | undefined): string {
  const raw = path?.trim();
  if (!raw) return '';
  const parts = raw.split(/[\\/]/).filter(Boolean);
  const stem = stripFileExtension(raw);
  if (parts.length < 2) return stem;
  const parent = parts[parts.length - 2];
  return parent && parent !== '.' ? `${parent}/${stem}` : stem;
}

export type CurveFileLabels = {
  experiment: string;
  start: string;
  finish: string;
  experimentTitle: string;
  startTitle: string;
  finishTitle: string;
};

/**
 * Resolves compact legend/tooltip names for experiment, start, and finish curves
 * from their configured filenames without file extensions (e.g. start.par -> start).
 * Disambiguates colliding stems (such as params/000.par vs outputs/000.par) with
 * their immediate parent folder while keeping single-folder names concise.
 */
export function resolveCurveFileLabels(opts: {
  specIn?: string;
  parIn?: string;
  parOut?: string;
  fallbackExp: string;
  fallbackStart: string;
  fallbackFinish: string;
}): CurveFileLabels {
  const items = [
    { key: 'experiment' as const, path: opts.specIn, fallback: opts.fallbackExp },
    { key: 'start' as const, path: opts.parIn, fallback: opts.fallbackStart },
    { key: 'finish' as const, path: opts.parOut, fallback: opts.fallbackFinish },
  ];
  const stems = items.map((item) => stripFileExtension(item.path) || item.fallback);
  const counts = new Map<string, number>();
  for (const s of stems) {
    const k = s.toLowerCase();
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const resolved = items.map((item, idx) => {
    const stem = stems[idx];
    if ((counts.get(stem.toLowerCase()) ?? 0) <= 1 || !item.path?.trim()) {
      return stem;
    }
    const withParent = parentPlusStem(item.path);
    return withParent || stem;
  });
  // If two items still collide after parent prefix (e.g. same-dir 000.esr & 000.par), append role fallback.
  const finalCounts = new Map<string, number>();
  for (const s of resolved) {
    const k = s.toLowerCase();
    finalCounts.set(k, (finalCounts.get(k) ?? 0) + 1);
  }
  const labels = resolved.map((label, idx) => (
    (finalCounts.get(label.toLowerCase()) ?? 0) > 1 ? `${label} (${items[idx].fallback})` : label
  ));
  const titleFor = (path: string | undefined, fallback: string) => {
    const base = path?.trim().split(/[\\/]/).at(-1)?.trim();
    return base ? `${base} · ${fallback}` : fallback;
  };
  return {
    experiment: labels[0],
    start: labels[1],
    finish: labels[2],
    experimentTitle: titleFor(opts.specIn, opts.fallbackExp),
    startTitle: titleFor(opts.parIn, opts.fallbackStart),
    finishTitle: titleFor(opts.parOut, opts.fallbackFinish),
  };
}

export type FilePairLabels = {
  input: string;
  result: string;
  inputTitle: string;
  resultTitle: string;
};

/**
 * Resolves compact source-toggle labels (e.g. `start` / `res`, `ODF` / `ODFres`)
 * from input and result file paths without extensions, disambiguating colliding
 * stems via immediate parent folder and falling back to role names when absent.
 */
export function resolveFilePairLabels(opts: {
  inputPath?: string;
  resultPath?: string;
  fallbackInput: string;
  fallbackResult: string;
}): FilePairLabels {
  const inputStem = stripFileExtension(opts.inputPath) || opts.fallbackInput;
  const resultStem = stripFileExtension(opts.resultPath) || opts.fallbackResult;
  let input = inputStem;
  let result = resultStem;
  if (input.toLowerCase() === result.toLowerCase()) {
    const inputWithParent = opts.inputPath?.trim() ? parentPlusStem(opts.inputPath) : inputStem;
    const resultWithParent = opts.resultPath?.trim() ? parentPlusStem(opts.resultPath) : resultStem;
    input = inputWithParent || inputStem;
    result = resultWithParent || resultStem;
    if (input.toLowerCase() === result.toLowerCase()) {
      input = `${input} (${opts.fallbackInput})`;
      result = `${result} (${opts.fallbackResult})`;
    }
  }
  const titleFor = (path: string | undefined, fallback: string) => {
    const base = path?.trim().split(/[\\/]/).at(-1)?.trim();
    return base ? `${base} · ${fallback}` : fallback;
  };
  return {
    input,
    result,
    inputTitle: titleFor(opts.inputPath, opts.fallbackInput),
    resultTitle: titleFor(opts.resultPath, opts.fallbackResult),
  };
}

/**
 * Returns the index of the marker/border closest in pixel X to `clickX`
 * within `tolerancePx`, or `-1` if none is close enough.
 */
export function findNearestMarkerIndex(
  clickX: number,
  markerXs: readonly number[],
  tolerancePx = 18,
): number {
  if (!Number.isFinite(clickX)) return -1;
  let bestIndex = -1;
  let bestDistance = tolerancePx;
  for (let i = 0; i < markerXs.length; i++) {
    const mx = markerXs[i];
    if (!Number.isFinite(mx)) continue;
    const dist = Math.abs(clickX - mx);
    if (dist <= bestDistance) {
      bestDistance = dist;
      bestIndex = i;
    }
  }
  return bestIndex;
}
