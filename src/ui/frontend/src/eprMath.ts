import type { Spectrum } from './api';

export type FieldAxis = 'gauss' | 'mt';

function positiveFinite(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

export function displayField(field: number, axis: FieldAxis): number {
  return axis === 'mt' ? field / 10 : field;
}

export function physicalField(value: number, axis: FieldAxis): number {
  return axis === 'mt' ? value * 10 : value;
}

export function measureField(a: number, b: number) {
  const deltaGauss = Math.abs(b - a);
  return {
    deltaGauss,
    deltaMT: deltaGauss / 10,
  };
}

export function integrateFirst(xs: readonly number[], ys: readonly number[]): number[] {
  if (!xs.length || xs.length !== ys.length) return [];
  if (!Number.isFinite(xs[0]) || !Number.isFinite(ys[0])) return [];
  const output = [0];
  const direction = Math.sign(xs.at(-1)! - xs[0]);
  let previous = ys[0];
  for (let i = 1; i < xs.length; i++) {
    const width = xs[i] - xs[i - 1];
    if (width !== 0 && Math.sign(width) !== direction) return [];
    const current = ys[i];
    const integrated = output[i - 1] + 0.5 * (current + previous) * width;
    if (!Number.isFinite(integrated)) return [];
    output.push(integrated);
    previous = current;
  }
  return output;
}

export function doubleIntegral(xs: readonly number[], ys: readonly number[]): number | undefined {
  if (xs.length < 2) return undefined;
  // The integration constant is zero at the low-field end, regardless of the input order.
  const reverse = xs[0] > xs.at(-1)!;
  const field = reverse ? [...xs].reverse() : xs;
  const signal = reverse ? [...ys].reverse() : ys;
  return integrateFirst(field, integrateFirst(field, signal)).at(-1);
}

export function spinFractions(spectrum: Spectrum | null | undefined, siteCount?: number): number[] {
  const field = spectrum?.hMod;
  if (!field) return [];
  const traces = spectrum.components?.length ? spectrum.components
    : siteCount === 1 && spectrum.sModTotal?.length ? [spectrum.sModTotal] : [];
  if (siteCount !== undefined && traces.length !== siteCount) return [];
  const areas = traces.map((trace) => doubleIntegral(field, trace));
  if (areas.some((area) => area === undefined)) return [];
  const absolute = areas.map((area) => Math.abs(area!));
  const total = absolute.reduce((sum, area) => sum + area, 0);
  return positiveFinite(total) ? absolute.map((area) => 100 * (area / total)) : [];
}
