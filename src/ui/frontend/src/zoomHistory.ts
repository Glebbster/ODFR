import type { EChartsType } from 'echarts/core';
import type { DataZoomComponentOption } from 'echarts/components';
import { displayField, physicalField, type FieldAxis } from './eprMath';

export type ZoomSnapshot = {
  /** Physical field range in Gauss, or null when X axis is at full 0..100%. */
  x: [number, number] | null;
  /** Signal range on Y axis, or null when Y axis is at full 0..100%. */
  y: [number, number] | null;
};

export const FULL_ZOOM_SNAPSHOT: ZoomSnapshot = { x: null, y: null };
export const MAX_ZOOM_HISTORY = 30;

function closePair(a: [number, number] | null, b: [number, number] | null): boolean {
  if (a === null || b === null) return a === b;
  const tol0 = 1e-7 * Math.max(1, Math.abs(a[0]), Math.abs(b[0]));
  const tol1 = 1e-7 * Math.max(1, Math.abs(a[1]), Math.abs(b[1]));
  return Math.abs(a[0] - b[0]) <= tol0 && Math.abs(a[1] - b[1]) <= tol1;
}

export function sameZoomSnapshot(a: ZoomSnapshot, b: ZoomSnapshot): boolean {
  return closePair(a.x, b.x) && closePair(a.y, b.y);
}

export function isFullZoomSnapshot(snapshot: ZoomSnapshot): boolean {
  return snapshot.x === null && snapshot.y === null;
}

export function pushZoomSnapshot(
  stack: readonly ZoomSnapshot[],
  previous: ZoomSnapshot,
  next?: ZoomSnapshot,
): ZoomSnapshot[] {
  if (next && sameZoomSnapshot(previous, next)) return [...stack];
  const top = stack.at(-1);
  if (top && sameZoomSnapshot(top, previous)) return [...stack];
  const updated = [...stack, previous];
  return updated.length > MAX_ZOOM_HISTORY ? updated.slice(updated.length - MAX_ZOOM_HISTORY) : updated;
}

export function popZoomSnapshot(stack: readonly ZoomSnapshot[]): {
  snapshot: ZoomSnapshot | null;
  nextStack: ZoomSnapshot[];
} {
  if (!stack.length) return { snapshot: null, nextStack: [] };
  return {
    snapshot: stack[stack.length - 1],
    nextStack: stack.slice(0, -1),
  };
}

export function readChartZoomSnapshot(
  instance: EChartsType,
  axis: FieldAxis,
  fullMinGauss: number,
  fullMaxGauss: number,
): ZoomSnapshot {
  const option = instance.getOption() as { dataZoom?: DataZoomComponentOption[] } | undefined;
  const zoomX = option?.dataZoom?.[0];
  const zoomY = option?.dataZoom?.[1];

  let x: [number, number] | null = null;
  if (zoomX) {
    const xFull = typeof zoomX.start === 'number' && typeof zoomX.end === 'number'
      && zoomX.start <= 0.01 && zoomX.end >= 99.99;
    if (!xFull) {
      let startVal = typeof zoomX.startValue === 'number' && Number.isFinite(zoomX.startValue) ? zoomX.startValue : NaN;
      let endVal = typeof zoomX.endValue === 'number' && Number.isFinite(zoomX.endValue) ? zoomX.endValue : NaN;
      if ((!Number.isFinite(startVal) || !Number.isFinite(endVal))
        && typeof zoomX.start === 'number' && typeof zoomX.end === 'number'
        && Number.isFinite(fullMinGauss) && Number.isFinite(fullMaxGauss)) {
        const dispBounds = [displayField(fullMinGauss, axis), displayField(fullMaxGauss, axis)].sort((a, b) => a - b);
        const span = dispBounds[1] - dispBounds[0];
        if (span > 0) {
          startVal = dispBounds[0] + (zoomX.start / 100) * span;
          endVal = dispBounds[0] + (zoomX.end / 100) * span;
        }
      }
      if (Number.isFinite(startVal) && Number.isFinite(endVal)) {
        const a = physicalField(startVal, axis);
        const b = physicalField(endVal, axis);
        if (Number.isFinite(a) && Number.isFinite(b) && Math.abs(b - a) > 1e-12) {
          x = [Math.min(a, b), Math.max(a, b)];
        }
      }
    }
  }

  let y: [number, number] | null = null;
  if (zoomY) {
    const yFull = typeof zoomY.start === 'number' && typeof zoomY.end === 'number'
      && zoomY.start <= 0.01 && zoomY.end >= 99.99;
    if (!yFull && typeof zoomY.startValue === 'number' && typeof zoomY.endValue === 'number'
      && Number.isFinite(zoomY.startValue) && Number.isFinite(zoomY.endValue)) {
      const low = Math.min(zoomY.startValue, zoomY.endValue);
      const high = Math.max(zoomY.startValue, zoomY.endValue);
      if (high - low > 1e-12) y = [low, high];
    }
  }

  return { x, y };
}

export type ZoomBatchItem =
  | { dataZoomIndex: number; start: number; end: number }
  | { dataZoomIndex: number; startValue: number; endValue: number };

export function buildZoomActionBatch(snapshot: ZoomSnapshot, axis: FieldAxis): ZoomBatchItem[] {
  const xItem: ZoomBatchItem = snapshot.x
    ? (() => {
        const a = displayField(snapshot.x[0], axis);
        const b = displayField(snapshot.x[1], axis);
        return { dataZoomIndex: 0, startValue: Math.min(a, b), endValue: Math.max(a, b) };
      })()
    : { dataZoomIndex: 0, start: 0, end: 100 };

  const yItem: ZoomBatchItem = snapshot.y
    ? { dataZoomIndex: 1, startValue: snapshot.y[0], endValue: snapshot.y[1] }
    : { dataZoomIndex: 1, start: 0, end: 100 };

  return [xItem, yItem];
}
