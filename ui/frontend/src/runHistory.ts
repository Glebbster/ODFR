import type { Language, LossPoint, RunFinishedEvent, RunSummary, Step } from './api';
import { metric } from './spectrum';

export type RunSort = 'recent' | 'name' | 'loss';
export type FinishedRunStatus = 'finished' | 'stopped' | 'terminated' | 'failed';

export function finishedRunStatus({ status, error }: RunFinishedEvent): FinishedRunStatus {
  if (status === 'terminated') return 'terminated';
  if (error || status === 'failed') return 'failed';
  if (status === 'stopped' || status === 'canceled' || status === 'cancelled') return 'stopped';
  return 'finished';
}

export function sortRuns(runs: readonly RunSummary[], sort: RunSort, language: Language): RunSummary[] {
  return [...runs].sort((a, b) => {
    const byName = a.label.localeCompare(b.label, language, { numeric: true, sensitivity: 'base' });
    if (sort === 'name') return byName;
    if (sort === 'loss') {
      if (a.finishSSEW !== b.finishSSEW) {
        if (a.finishSSEW == null) return 1;
        if (b.finishSSEW == null) return -1;
        return a.finishSSEW - b.finishSSEW;
      }
    }
    const aTime = Date.parse(a.modifiedAt);
    const bTime = Date.parse(b.modifiedAt);
    return ((Number.isFinite(bTime) ? bTime : 0) - (Number.isFinite(aTime) ? aTime : 0)) || byName;
  });
}

export function lossFromStep(step: Step): LossPoint | undefined {
  const sseW = metric(step, 'sse_w');
  if (sseW === undefined) return undefined;
  const sseUnw = metric(step, 'sse_unw');
  return { iter: step.iteration, sseW, sseUnw, sampled: true };
}

export type LiveLoss = Record<number, { exact: boolean; points: LossPoint[] }>;

export function recordLoss(history: LiveLoss, task: number, point: LossPoint, exact: boolean): LiveLoss {
  if (!Number.isInteger(task) || task < 0 || !Number.isInteger(point.iter) || point.iter < 0 ||
      !Number.isFinite(point.sseW) || point.sseW < 0) return history;
  const previous = history[task];
  if (previous?.exact && !exact) return history;
  const points = exact && previous && !previous.exact ? [] : previous?.points ?? [];
  const existing = points.findIndex((entry) => entry.iter === point.iter);
  const old = points[existing];
  if (old?.sseW === point.sseW && old.sseUnw === point.sseUnw) return history;
  const next = existing === -1
    ? [...points, point].sort((a, b) => a.iter - b.iter)
    : points.map((entry, index) => index === existing
      ? { ...point, sseUnw: point.sseUnw ?? entry.sseUnw } : entry);
  return { ...history, [task]: { exact, points: next } };
}

export function formatScientific(value?: number | null, digits = 6): string {
  if (value == null || !Number.isFinite(value)) return '—';
  if (value === 0) return '0';
  if (Math.abs(value) < 0.001 || Math.abs(value) >= 1e5) return value.toExponential(digits - 1).replace('-', '−');
  return Number(value.toPrecision(digits)).toString().replace('-', '−');
}

const lossMetric = '(?:SSE_(?:W|UNW)(?:_SP)?|RED_(?:W|UNW))';
const nonNumericToken = String.raw`(?:[+-]?(?:NaN|Inf(?:inity)?)|\*{2,})`;
const lossSummary = new RegExp(String.raw`^\s*${lossMetric}\s*=`, 'i');
const invalidLossValue = new RegExp(String.raw`(\b${lossMetric}\s*=\s*)${nonNumericToken}(?=\s|$)`, 'gi');
const invalidFortranNumber = new RegExp(`^${nonNumericToken}$`, 'i');
const fortranNumber = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eEdDqQ][+-]?\d+|[+-]\d+)?$/;

export function formatSolverLogLine(line = '', nonNumericValue: string): string {
  if (lossSummary.test(line)) {
    return line.replace(invalidLossValue, (_, prefix: string) => prefix + nonNumericValue);
  }

  // The unlabelled Fortran contribution row is a spectrum index, point
  // count, and five numeric fields. Keep messages and paths verbatim.
  const [spectrum, points, ...values] = line.trim().split(/\s+/);
  if (!/^\d+$/.test(spectrum) || !/^\d+$/.test(points ?? '') || values.length !== 5 ||
      !values.every(value => fortranNumber.test(value) || invalidFortranNumber.test(value))) return line;
  return line.replace(/\S+/g, value => invalidFortranNumber.test(value) ? nonNumericValue : value);
}
