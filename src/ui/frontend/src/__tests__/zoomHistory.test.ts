import { describe, expect, it } from 'vitest';
import {
  buildZoomActionBatch,
  FULL_ZOOM_SNAPSHOT,
  isFullZoomSnapshot,
  MAX_ZOOM_HISTORY,
  popZoomSnapshot,
  pushZoomSnapshot,
  sameZoomSnapshot,
  type ZoomSnapshot,
} from '../zoomHistory';

describe('zoomHistory', () => {
  it('pushes and pops multi-step zoom snapshots cleanly in LIFO order', () => {
    const z1: ZoomSnapshot = { x: [3300, 3400], y: [-1, 1] };
    const z2: ZoomSnapshot = { x: [3330, 3370], y: [-0.4, 0.5] };
    let stack: ZoomSnapshot[] = [];
    stack = pushZoomSnapshot(stack, FULL_ZOOM_SNAPSHOT, z1);
    stack = pushZoomSnapshot(stack, z1, z2);
    expect(stack).toHaveLength(2);

    const p1 = popZoomSnapshot(stack);
    expect(p1.snapshot).toEqual(z1);
    const p2 = popZoomSnapshot(p1.nextStack);
    expect(p2.snapshot).toEqual(FULL_ZOOM_SNAPSHOT);
    expect(isFullZoomSnapshot(p2.snapshot!)).toBe(true);
    const p3 = popZoomSnapshot(p2.nextStack);
    expect(p3.snapshot).toBeNull();
  });

  it('deduplicates identical consecutive snapshots and caps history depth', () => {
    const z1: ZoomSnapshot = { x: [3300, 3400], y: null };
    let stack = pushZoomSnapshot([], FULL_ZOOM_SNAPSHOT, FULL_ZOOM_SNAPSHOT);
    expect(stack).toHaveLength(0);

    stack = pushZoomSnapshot(stack, FULL_ZOOM_SNAPSHOT, z1);
    stack = pushZoomSnapshot(stack, FULL_ZOOM_SNAPSHOT, z1);
    expect(stack).toHaveLength(1);

    for (let i = 0; i < MAX_ZOOM_HISTORY + 10; i++) {
      stack = pushZoomSnapshot(stack, { x: [3300 + i, 3400 - i * 0.5], y: null });
    }
    expect(stack).toHaveLength(MAX_ZOOM_HISTORY);
    expect(sameZoomSnapshot(stack[stack.length - 1], { x: [3300 + MAX_ZOOM_HISTORY + 9, 3400 - (MAX_ZOOM_HISTORY + 9) * 0.5], y: null })).toBe(true);
  });

  it('converts physical Gauss snapshots to G and mT dataZoom action batches', () => {
    const snap: ZoomSnapshot = { x: [3300, 3400], y: [-2, 2] };
    expect(buildZoomActionBatch(snap, 'gauss')).toEqual([
      { dataZoomIndex: 0, startValue: 3300, endValue: 3400 },
      { dataZoomIndex: 1, startValue: -2, endValue: 2 },
    ]);
    expect(buildZoomActionBatch(snap, 'mt')).toEqual([
      { dataZoomIndex: 0, startValue: 330, endValue: 340 },
      { dataZoomIndex: 1, startValue: -2, endValue: 2 },
    ]);
    expect(buildZoomActionBatch(FULL_ZOOM_SNAPSHOT, 'gauss')).toEqual([
      { dataZoomIndex: 0, start: 0, end: 100 },
      { dataZoomIndex: 1, start: 0, end: 100 },
    ]);
  });
});
