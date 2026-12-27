import type { SeriesSpectrum } from './api';

export const seriesSources = ['experiment', 'start', 'finish'] as const;
export type SeriesSource = typeof seriesSources[number];
export type SeriesLayout = 'stack' | 'tiles';
export type SeriesPoint = [number, number];
export type SeriesVisibility = Record<SeriesSource, boolean>;
export type PreparedSpectrum = {
  entry: SeriesSpectrum;
  curves: Record<SeriesSource, SeriesPoint[]>;
  amplitude: number;
};

const OFFSET = 2.25;
export const seriesRowSpacing = OFFSET;

function points(x?: number[] | null, y?: number[] | null): SeriesPoint[] {
  return (x ?? []).slice(0, y?.length ?? 0).flatMap((value, i) => {
    const sample = y![i];
    return Number.isFinite(value) && Number.isFinite(sample) ? [[value, sample]] : [];
  });
}

export function prepareSeries(spectra: readonly SeriesSpectrum[]) {
  let xMin = Infinity;
  let xMax = -Infinity;
  let absoluteYMax = 0;
  let hasPoints = false;
  const rows: PreparedSpectrum[] = spectra.map((entry) => {
    const curves = {
      experiment: points(entry.exp?.hExp, entry.exp?.sExp),
      start: points(entry.start?.hMod, entry.start?.sModTotal),
      finish: points(entry.finish?.hMod, entry.finish?.sModTotal),
    };
    let peak = 0;
    for (const source of seriesSources) for (const [field, value] of curves[source]) {
      hasPoints = true;
      xMin = Math.min(xMin, field);
      xMax = Math.max(xMax, field);
      peak = Math.max(peak, Math.abs(value));
    }
    absoluteYMax = Math.max(absoluteYMax, peak);
    return { entry, curves, amplitude: peak };
  });
  const fieldBounds: [number, number] = !hasPoints ? [0, 1]
    : xMin === xMax ? [xMin - 1, xMax + 1] : [xMin, xMax];
  return { rows, fieldBounds, absoluteYMax: absoluteYMax || 1, hasPoints };
}

export function stackBaseline(position: number, count: number) {
  return (count - 1 - position) * OFFSET;
}

export function normalizedSeriesPoints(row: PreparedSpectrum, source: SeriesSource, baseline: number): SeriesPoint[] {
  const scale = row.amplitude || 1;
  return row.curves[source].map(([field, value]) => [field, baseline + value / scale]);
}

export function highLossIndices(spectra: readonly SeriesSpectrum[]): Set<number> {
  const available = spectra.flatMap((entry) => entry.sseW != null && Number.isFinite(entry.sseW)
    ? [{ index: entry.index, loss: entry.sseW }] : []);
  if (available.length < 2) return new Set();
  const ranking = available.map((entry) => entry.loss).sort((a, b) => b - a);
  const minimum = ranking[ranking.length - 1];
  const cutoff = ranking[Math.max(1, Math.floor(ranking.length / 4)) - 1];
  return new Set(available.filter(({ loss }) => loss >= cutoff && loss > minimum).map(({ index }) => index));
}
