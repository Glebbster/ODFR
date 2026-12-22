export type { RunComparison, RunFractionDiff, RunParameterDiff } from './api';

export const DIFF_EPS = 1e-12;

export function valuesDiffer(a: number, b: number): boolean {
  if (!Number.isFinite(a) || !Number.isFinite(b)) return !Object.is(a, b);
  return Math.abs(b - a) > DIFF_EPS * Math.max(1, Math.abs(a), Math.abs(b));
}

export function comparisonDelta(a?: number, b?: number): number | undefined {
  if (a === undefined || b === undefined || !Number.isFinite(a) || !Number.isFinite(b)) return undefined;
  return b - a;
}

export function comparisonPercent(a?: number, b?: number): number | undefined {
  if (a === undefined || b === undefined || !Number.isFinite(a) || !Number.isFinite(b) || a === 0) return undefined;
  return ((b - a) / Math.abs(a)) * 100;
}
