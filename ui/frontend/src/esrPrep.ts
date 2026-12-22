import type { Snapshot } from './api';

export type FieldUnit = 'G' | 'mT' | 'T';
export type BaselineOrder = -1 | 0 | 1 | 2 | 3;
export type SgWindow = 0 | 5 | 7 | 11 | 15 | 21;

export type EsrPrepOptions = {
  fieldUnit: FieldUnit;
  cropMin: number | null;
  cropMax: number | null;
  invert: boolean;
  baselineOrder: BaselineOrder;
  wingPercent: number;
  sgWindow: SgWindow;
};

export type EsrPrepResult = {
  h: number[];
  y: number[];
  baseline: number[];
  wingRanges: [number, number][];
  warnings: string[];
  hasNonPositiveField: boolean;
  rawH: number[];
  rawY: number[];
  rawCount: number;
  pointCount: number;
  duplicatesAveraged: number;
  reversed: boolean;
  exceedsMaxPoints: boolean;
  nonUniformGrid: boolean;
};

export type InspectSpectrumRequest = {
  dir?: string;
  path: string;
  xCol: number;
  yCol: number;
};

export type InspectedSpectrum = {
  path: string;
  format: 'bes3t' | 'ascii' | 'esr' | string;
  sourceName: string;
  x: number[];
  y: number[];
  freqGHz: number;
  detectedUnit: FieldUnit;
  columnCount: number;
  columnNames: string[] | null;
  xCol: number;
  yCol: number;
  warnings: string[] | null;
};

export type SavePreparedEsrRequest = {
  dir: string;
  namPath: string;
  task: number;
  spectrum: number;
  sourcePath: string;
  xCol: number;
  yCol: number;
  options: EsrPrepOptions;
  freqGHz: number;
  saveMode: 'new' | 'replace';
  newFilename: string;
  attachToNam: boolean;
};

export type SavePreparedEsrResult = {
  workspace: Snapshot;
  filename: string;
  backup: string;
};

export const MIN_ESR_POINTS = 4;
export const MAX_ESR_POINTS = 4096;
export const MIN_WING_PERCENT = 2;
export const MAX_WING_PERCENT = 50;
export const BASELINE_ORDERS: readonly BaselineOrder[] = [-1, 0, 1, 2, 3];
export const SG_WINDOWS: readonly SgWindow[] = [0, 5, 7, 11, 15, 21];

const SG_DEGREE = 3;

export function defaultEsrPrepOptions(fieldUnit: FieldUnit = 'G'): EsrPrepOptions {
  return {
    fieldUnit,
    cropMin: null,
    cropMax: null,
    invert: false,
    baselineOrder: -1,
    wingPercent: 10,
    sgWindow: 0,
  };
}

function fieldUnitFactor(unit: string): number {
  switch (unit) {
    case '':
    case 'G':
      return 1;
    case 'mT':
      return 10;
    case 'T':
      return 10000;
    default:
      throw new Error(`Unsupported magnetic field unit: ${String(unit)}`);
  }
}

export function fieldToGauss(value: number, unit: FieldUnit | '' = 'G'): number {
  if (!Number.isFinite(value)) {
    throw new Error('Magnetic field value must be finite.');
  }
  const out = value * fieldUnitFactor(unit);
  if (!Number.isFinite(out)) {
    throw new Error('Converted magnetic field overflows float64.');
  }
  return out;
}

export type NormalizedRawSpectrum = {
  h: number[];
  y: number[];
  duplicatesAveraged: number;
  reversed: boolean;
};

export function normalizeRawSpectrumGauss(
  rawX: readonly number[],
  rawY: readonly number[],
  fieldUnit: FieldUnit | '' = 'G',
): NormalizedRawSpectrum {
  if (rawX.length !== rawY.length) {
    throw new Error(`Field (${rawX.length}) and signal (${rawY.length}) array lengths differ.`);
  }
  const factor = fieldUnitFactor(fieldUnit);
  const n = rawX.length;
  const pts: { h: number; y: number; index: number }[] = new Array(n);

  for (let i = 0; i < n; i++) {
    const xVal = rawX[i];
    const yVal = rawY[i];
    if (!Number.isFinite(xVal) || !Number.isFinite(yVal)) {
      throw new Error(`Non-finite value in raw spectrum at point ${i + 1}.`);
    }
    const hVal = xVal * factor;
    if (!Number.isFinite(hVal)) {
      throw new Error(`Field conversion to Gauss overflows at point ${i + 1}.`);
    }
    pts[i] = { h: hVal, y: yVal, index: i };
  }

  const reversed = n >= 2 && pts[0].h > pts[n - 1].h;
  pts.sort((a, b) => (a.h < b.h ? -1 : a.h > b.h ? 1 : a.index - b.index));

  const h: number[] = [];
  const y: number[] = [];
  let duplicatesAveraged = 0;

  for (let i = 0; i < n;) {
    let j = i + 1;
    while (j < n && pts[j].h === pts[i].h) {
      j++;
    }
    const count = j - i;
    let yMean: number;
    if (count === 1) {
      yMean = pts[i].y;
    } else if (count === 2) {
      const a = pts[i].y;
      const b = pts[i + 1].y;
      const sum = a + b;
      yMean = Number.isFinite(sum) ? sum / 2 : a / 2 + b / 2;
    } else {
      let mean = pts[i].y;
      for (let k = 1; k < count; k++) {
        const v = pts[i + k].y;
        const denom = k + 1;
        const diff = v - mean;
        if (Number.isFinite(diff)) {
          mean += diff / denom;
        } else {
          mean += v / denom - mean / denom;
        }
      }
      yMean = mean;
    }
    h.push(pts[i].h);
    y.push(yMean);
    duplicatesAveraged += count - 1;
    i = j;
  }

  return { h, y, duplicatesAveraged, reversed };
}

function evalPoly(coeff: readonly number[], x: number): number {
  let acc = 0;
  for (let i = coeff.length - 1; i >= 0; i--) {
    acc = acc * x + coeff[i];
  }
  return acc;
}

function solveLinear(a: readonly (readonly number[])[], b: readonly number[]): number[] {
  const m = b.length;
  const mat = a.map((row) => [...row]);
  const rhs = [...b];

  for (let col = 0; col < m; col++) {
    let pivot = col;
    let best = Math.abs(mat[col][col]);
    for (let r = col + 1; r < m; r++) {
      const cand = Math.abs(mat[r][col]);
      if (cand > best) {
        best = cand;
        pivot = r;
      }
    }
    if (!Number.isFinite(best) || best <= 1e-30) {
      throw new Error('Singular linear system in polynomial fit.');
    }
    if (pivot !== col) {
      const tmpRow = mat[col];
      mat[col] = mat[pivot];
      mat[pivot] = tmpRow;
      const tmpVal = rhs[col];
      rhs[col] = rhs[pivot];
      rhs[pivot] = tmpVal;
    }
    const diag = mat[col][col];
    for (let r = col + 1; r < m; r++) {
      const factor = mat[r][col] / diag;
      mat[r][col] = 0;
      for (let c = col + 1; c < m; c++) {
        mat[r][c] -= factor * mat[col][c];
      }
      rhs[r] -= factor * rhs[col];
    }
  }

  const x = new Array<number>(m).fill(0);
  for (let r = m - 1; r >= 0; r--) {
    let sum = rhs[r];
    for (let c = r + 1; c < m; c++) {
      sum -= mat[r][c] * x[c];
    }
    const val = sum / mat[r][r];
    if (!Number.isFinite(val)) {
      throw new Error('Non-finite solution in polynomial fit.');
    }
    x[r] = val;
  }
  return x;
}

function fitAndSubtractBaseline(
  h: readonly number[],
  y: number[],
  degree: 0 | 1 | 2 | 3,
  wingPercent: number,
): { baseline: number[]; wingRanges: [number, number][] } {
  const n = h.length;
  const t = new Array<number>(n);
  const span = h[n - 1] - h[0];
  if (Number.isFinite(span) && span > 0) {
    for (let i = 0; i < n; i++) {
      t[i] = 2 * ((h[i] - h[0]) / span) - 1;
    }
  } else {
    const halfSpan = h[n - 1] / 2 - h[0] / 2;
    const mid = h[0] / 2 + h[n - 1] / 2;
    for (let i = 0; i < n; i++) {
      t[i] = (h[i] - mid) / halfSpan;
    }
  }

  const wp = Math.min(MAX_WING_PERCENT, Math.max(MIN_WING_PERCENT, wingPercent));
  const k = Math.max(degree + 1, Math.round((n * wp) / 100));
  const fitIndices: number[] = [];
  const wingRanges: [number, number][] = [];

  if (wp < 50 && 2 * k < n) {
    for (let i = 0; i < k; i++) fitIndices.push(i);
    for (let i = n - k; i < n; i++) fitIndices.push(i);
    wingRanges.push([h[0], h[k - 1]], [h[n - k], h[n - 1]]);
  } else {
    for (let i = 0; i < n; i++) fitIndices.push(i);
  }

  let peak = 0;
  for (const idx of fitIndices) {
    const a = Math.abs(y[idx]);
    if (a > peak) peak = a;
  }
  const baseline = new Array<number>(n).fill(0);
  if (peak === 0) {
    return { baseline, wingRanges };
  }
  const scale = peak > 1e100 || peak < 1e-100 ? peak : 1;

  const m = degree + 1;
  const mat: number[][] = Array.from({ length: m }, () => new Array<number>(m).fill(0));
  const rhs = new Array<number>(m).fill(0);
  const powers = new Array<number>(2 * degree + 1);

  for (const idx of fitIndices) {
    const ti = t[idx];
    const yi = y[idx] / scale;
    powers[0] = 1;
    for (let p = 1; p < powers.length; p++) {
      powers[p] = powers[p - 1] * ti;
    }
    for (let r = 0; r < m; r++) {
      rhs[r] += powers[r] * yi;
      for (let c = 0; c < m; c++) {
        mat[r][c] += powers[r + c];
      }
    }
  }

  const coeff = solveLinear(mat, rhs);
  for (let i = 0; i < n; i++) {
    const bVal = evalPoly(coeff, t[i]) * scale;
    if (!Number.isFinite(bVal) || !Number.isFinite(y[i] - bVal)) {
      throw new Error(`Overflow during baseline subtraction at point ${i + 1}.`);
    }
    baseline[i] = bVal;
    y[i] -= bVal;
  }

  return { baseline, wingRanges };
}

function fitSGEdge(
  normalMat: readonly (readonly number[])[],
  seg: readonly number[],
  half: number,
): { coeff: number[]; scale: number } {
  let peak = 0;
  for (let k = 0; k < seg.length; k++) {
    const a = Math.abs(seg[k]);
    if (a > peak) peak = a;
  }
  if (peak === 0) {
    return { coeff: [0, 0, 0, 0], scale: 1 };
  }
  const scale = peak > 1e100 || peak < 1e-100 ? peak : 1;
  const rhs = [0, 0, 0, 0];
  for (let k = 0; k < seg.length; k++) {
    const u = k - half;
    const ys = seg[k] / scale;
    let p = 1;
    for (let r = 0; r < 4; r++) {
      rhs[r] += p * ys;
      p *= u;
    }
  }
  const coeff = solveLinear(normalMat, rhs);
  return { coeff, scale };
}

function applySavitzkyGolay(
  h: readonly number[],
  y: readonly number[],
  window: number,
): { out: number[]; warnings: string[]; nonUniformGrid: boolean } {
  const n = y.length;
  const warnings: string[] = [];
  if (n < window) {
    warnings.push(`Для окна SG=${window} недостаточно точек (${n})`);
    return { out: [...y], warnings, nonUniformGrid: false };
  }

  let minStep = Infinity;
  let maxStep = 0;
  for (let i = 1; i < n; i++) {
    const step = h[i] - h[i - 1];
    if (step < minStep) minStep = step;
    if (step > maxStep) maxStep = step;
  }
  const nonUniformGrid = minStep > 0 && maxStep / minStep > 1.05;
  if (nonUniformGrid) {
    warnings.push('Сетка поля неравномерна — сглаживание Савицкого–Голея предполагает равномерный шаг');
  }

  const mSize = SG_DEGREE + 1;
  const half = Math.floor(window / 2);
  const normalMat: number[][] = Array.from({ length: mSize }, () => new Array<number>(mSize).fill(0));
  for (let k = 0; k < window; k++) {
    const u = k - half;
    const pow = new Array<number>(2 * SG_DEGREE + 1);
    pow[0] = 1;
    for (let p = 1; p < pow.length; p++) {
      pow[p] = pow[p - 1] * u;
    }
    for (let r = 0; r < mSize; r++) {
      for (let c = 0; c < mSize; c++) {
        normalMat[r][c] += pow[r + c];
      }
    }
  }

  const invRow0 = solveLinear(normalMat, [1, 0, 0, 0]);
  const weights = new Array<number>(window);
  for (let k = 0; k < window; k++) {
    weights[k] = evalPoly(invRow0, k - half);
  }

  let peak = 0;
  for (let i = 0; i < n; i++) {
    const a = Math.abs(y[i]);
    if (a > peak) peak = a;
  }
  const convScale = peak > 1e150 || (peak > 0 && peak < 1e-150) ? peak : 1;

  const out = new Array<number>(n);
  for (let i = half; i < n - half; i++) {
    let acc = 0;
    for (let k = 0; k < window; k++) {
      acc += weights[k] * (y[i - half + k] / convScale);
    }
    const val = acc * convScale;
    if (!Number.isFinite(val)) {
      throw new Error(`Overflow during Savitzky-Golay smoothing at point ${i + 1}.`);
    }
    out[i] = val;
  }

  // Left edge 0..half-1 via degree-3 fit on 0..window-1 (mode='interp').
  const left = fitSGEdge(normalMat, y.slice(0, window), half);
  for (let i = 0; i < half; i++) {
    const val = evalPoly(left.coeff, i - half) * left.scale;
    if (!Number.isFinite(val)) {
      throw new Error(`Overflow on left edge of Savitzky-Golay smoothing at point ${i + 1}.`);
    }
    out[i] = val;
  }

  // Right edge n-half..n-1 via degree-3 fit on n-window..n-1 (mode='interp').
  const base = n - window;
  const right = fitSGEdge(normalMat, y.slice(base, n), half);
  for (let i = n - half; i < n; i++) {
    const val = evalPoly(right.coeff, (i - base) - half) * right.scale;
    if (!Number.isFinite(val)) {
      throw new Error(`Overflow on right edge of Savitzky-Golay smoothing at point ${i + 1}.`);
    }
    out[i] = val;
  }

  return { out, warnings, nonUniformGrid };
}

export function preprocessSpectrum(
  rawX: readonly number[],
  rawY: readonly number[],
  opts: EsrPrepOptions,
): EsrPrepResult {
  if (!BASELINE_ORDERS.includes(opts.baselineOrder)) {
    throw new Error(`Unsupported baseline order: ${String(opts.baselineOrder)}`);
  }
  if (!SG_WINDOWS.includes(opts.sgWindow)) {
    throw new Error(`Unsupported Savitzky-Golay window size: ${String(opts.sgWindow)}`);
  }
  if (opts.cropMin !== null && !Number.isFinite(opts.cropMin)) {
    throw new Error('Crop minimum field must be finite.');
  }
  if (opts.cropMax !== null && !Number.isFinite(opts.cropMax)) {
    throw new Error('Crop maximum field must be finite.');
  }
  if (opts.cropMin !== null && opts.cropMax !== null && opts.cropMin > opts.cropMax) {
    throw new Error('Crop minimum field must not exceed maximum field.');
  }
  if (!Number.isFinite(opts.wingPercent)) {
    throw new Error('Baseline wing percentage must be finite.');
  }

  // 1. Unit conversion, finite validation, ascending stable sort, overflow-safe duplicate averaging.
  const normalized = normalizeRawSpectrumGauss(rawX, rawY, opts.fieldUnit);

  // 2. Inclusive crop [cropMin, cropMax], requiring >= 4 points.
  const h: number[] = [];
  let y: number[] = [];
  for (let i = 0; i < normalized.h.length; i++) {
    const field = normalized.h[i];
    if (opts.cropMin !== null && field < opts.cropMin) continue;
    if (opts.cropMax !== null && field > opts.cropMax) continue;
    h.push(field);
    y.push(normalized.y[i]);
  }
  if (h.length < MIN_ESR_POINTS) {
    throw new Error('После обрезки должно остаться минимум 4 точки');
  }

  // 3. Sign inversion (×−1).
  if (opts.invert) {
    for (let i = 0; i < y.length; i++) {
      y[i] = y[i] === 0 ? 0 : -y[i];
    }
  }

  // 4. Polynomial baseline subtraction.
  let baseline: number[] = [];
  let wingRanges: [number, number][] = [];
  const warnings: string[] = [];
  if (opts.baselineOrder !== -1) {
    const fitted = fitAndSubtractBaseline(h, y, opts.baselineOrder, opts.wingPercent);
    baseline = fitted.baseline;
    wingRanges = fitted.wingRanges;
  }

  // 5. Cubic Savitzky-Golay smoothing.
  let nonUniformGrid = false;
  if (opts.sgWindow > 0) {
    const sg = applySavitzkyGolay(h, y, opts.sgWindow);
    y = sg.out;
    warnings.push(...sg.warnings);
    nonUniformGrid = sg.nonUniformGrid;
  }

  // 6. Post-checks and warnings.
  const hasNonPositiveField = h[0] <= 0;
  if (hasNonPositiveField) {
    warnings.push('В спектре есть неположительные значения поля. Установите Hmin > 0');
  }
  const exceedsMaxPoints = h.length > MAX_ESR_POINTS;
  if (exceedsMaxPoints) {
    warnings.push(`В спектре ${h.length} точек (> 4096): решатель ODFR5 проредит сетку при чтении`);
  }

  return {
    h,
    y,
    baseline,
    wingRanges,
    warnings,
    hasNonPositiveField,
    rawH: normalized.h,
    rawY: normalized.y,
    rawCount: normalized.h.length,
    pointCount: h.length,
    duplicatesAveraged: normalized.duplicatesAveraged,
    reversed: normalized.reversed,
    exceedsMaxPoints,
    nonUniformGrid,
  };
}
