import { describe, expect, it, vi } from 'vitest';
import { init, use, type EChartsType } from 'echarts/core';
import { LineChart } from 'echarts/charts';
import { GridComponent, MarkAreaComponent, MarkLineComponent } from 'echarts/components';
import { SVGRenderer } from 'echarts/renderers';
import {
  addWeightBorder, mergedWeightGrid, moveWeightBorder, regionsToWeights, removeWeightBorder,
  unitWeightRegions, weightModelGrids, weightsToRegions,
} from '../weights';
import { attachWeightOverlayDrag, weightOverlaySeries } from '../weightOverlay';
import { displayField } from '../eprMath';
import { rulerMarkLine } from '../spectrum';

describe('Fortran weight grids', () => {
  it('uses the modeled sweep and inherited grid rather than the measured points', () => {
    const first = { nfld: 5, keyIparm: 0, b0: 3320, fieldI: -20, fieldF: 20 };
    const later = { nfld: 3, keyIparm: 1, b0: 3410, fieldI: 10, fieldF: -10 };
    expect(weightModelGrids([first, { ...later, keyIparm: 0 }, later, null])).toEqual([
      [3300, 3310, 3320, 3330, 3340],
      [3300, 3310, 3320, 3330, 3340],
      [3420, 3410, 3400],
      [],
    ]);
  });

  it('caps the modeled point count and keeps B0 + FieldI for a one-point model', () => {
    const base = { nfld: 1, keyIparm: 1, b0: 3310, fieldI: -10, fieldF: 30 };
    const [one, capped, absent] = weightModelGrids([base, { ...base, nfld: 5000 }, { ...base, nfld: 0 }]);
    expect(one).toEqual([3300]);
    expect(capped).toHaveLength(4096);
    expect(capped.at(-1)).toBeCloseTo(3340, 12);
    expect(absent).toEqual([]);
  });
});

describe('weight regions', () => {
  it('round-trips changing coefficients on a descending file grid, including a signed coefficient', () => {
    const field = [3400, 3380, 3350, 3300, 3200, 3150];
    const values = [5, 5, -2, 0, 1, 1];
    const profile = weightsToRegions(field, values);
    expect(profile).toEqual({ borders: [3250, 3325, 3365], regionWeights: [1, 0, -2, 5] });
    expect(regionsToWeights(field, profile.borders, profile.regionWeights)).toEqual(values);
  });

  it('uses the weight on the high-field side at exact boundary points and on differently sampled spectra', () => {
    const profile = { borders: [3300, 3320], regionWeights: [1, 0, 5] };
    expect(regionsToWeights([3290, 3300, 3319, 3320, 3330], profile.borders, profile.regionWeights))
      .toEqual([1, 0, 0, 5, 5]);
    expect(regionsToWeights([3330, 3320, 3295], profile.borders, profile.regionWeights)).toEqual([5, 5, 1]);
  });

  it('moves and removes a border without losing sampled regions', () => {
    const grid = mergedWeightGrid([[3400, 3380, 3360], [3380, 3390, 3420]]);
    expect(grid).toEqual([3360, 3380, 3390, 3400, 3420]);
    const first = addWeightBorder(unitWeightRegions(), grid);
    expect(first).toEqual({ profile: { borders: [3385], regionWeights: [1, 1] }, index: 0 });
    const next = addWeightBorder(first!.profile, grid, 3410);
    expect(next).toEqual({ profile: { borders: [3385, 3410], regionWeights: [1, 1, 1] }, index: 1 });
    const weighted = { ...next!.profile, regionWeights: [1, 0, 5] };
    const moved = moveWeightBorder(weighted, grid, 0, 3395);
    expect(moved).toEqual({ profile: { borders: [3395, 3410], regionWeights: [1, 0, 5] }, index: 0 });
    expect(moveWeightBorder(moved.profile, grid, 1, 3350)).toEqual({
      profile: { borders: [3370, 3395], regionWeights: [1, 0, 5] }, index: 0,
    });
    expect(removeWeightBorder(moved.profile, 0)).toEqual({ borders: [3410], regionWeights: [1, 5] });
    expect(regionsToWeights(grid, weighted.borders, weighted.regionWeights)).toEqual([1, 1, 0, 0, 5]);
  });

  it('moves a boundary across multiple neighbors and returns its new position', () => {
    const grid = [10, 20, 30, 40, 50, 60, 70];
    const profile = { borders: [15, 25, 45], regionWeights: [1, 0, 5, 2] };
    const moved = moveWeightBorder(profile, grid, 0, 58);
    expect(moved).toEqual({ profile: { borders: [25, 45, 58], regionWeights: [1, 0, 5, 2] }, index: 2 });
  });

  it('skips occupied sample cuts during a crossing and keeps one sampled point per region', () => {
    const grid = [10, 20, 30, 40, 50, 60];
    const profile = { borders: [15, 25, 35], regionWeights: [1, 0, 5, 2] };
    const moved = moveWeightBorder(profile, grid, 0, 27);
    expect(moved).toEqual({ profile: { borders: [25, 35, 45], regionWeights: [1, 0, 5, 2] }, index: 2 });
  });

  it('adds a boundary at the clicked field without changing sampled weights', () => {
    const grid = [10, 20, 30, 40, 50];
    const profile = { borders: [35], regionWeights: [1, 5] };
    const added = addWeightBorder(profile, grid, 22);
    expect(added).toEqual({ profile: { borders: [22, 35], regionWeights: [1, 1, 5] }, index: 0 });
  });

  it('handles a one-field grid and rejects ambiguous profiles or malformed samples', () => {
    expect(weightsToRegions([3200, 3200], [2, 2])).toEqual({ borders: [], regionWeights: [2] });
    expect(addWeightBorder(unitWeightRegions(), [3200])).toBeNull();
    expect(() => weightsToRegions([3200, 3200], [1, 0])).toThrow('same field');
    expect(() => weightsToRegions([1, 3, 2], [1, 1, 1])).toThrow('monotonic');
    expect(() => weightsToRegions([1], [])).toThrow('lengths differ');
    expect(() => regionsToWeights([1], [1, 1], [1, 2, 3])).toThrow('ordered');
  });
});

describe('weight chart overlay', () => {
  it('clips to the model grid and maps reversed display units without filling the unit region', () => {
    const marker = weightOverlaySeries({
      grid: [30, 20, 10],
      profile: { borders: [5, 12, 19, 40], regionWeights: [9, 0, 1, 5, 0] },
      theme: 'dark', selectedBorder: 2, toDisplay: (field) => 100 / field,
    });
    expect(marker.markArea?.data).toEqual([
      [{ xAxis: 100 / 12, itemStyle: { color: 'rgba(248,113,113,.18)' } }, { xAxis: 10 }],
      [{ xAxis: 100 / 30, itemStyle: { color: 'rgba(128,173,242,.16)' } }, { xAxis: 100 / 19 }],
    ]);
    expect(marker.markLine?.data).toMatchObject([
      { xAxis: 100 / 12, lineStyle: { width: 1 } }, { xAxis: 100 / 19, lineStyle: { width: 2 } },
    ]);
  });

  it('renders markers with empty overlay data in real ECharts without modifying Y-axis limits', () => {
    use([LineChart, GridComponent, MarkAreaComponent, MarkLineComponent, SVGRenderer]);
    const chart = init(null, null, { renderer: 'svg', ssr: true, width: 400, height: 240 });
    try {
      chart.setOption({
        xAxis: { type: 'value', min: 10, max: 30 },
        yAxis: { type: 'value', scale: true },
        series: [
          { type: 'line', data: [[10, 100], [30, 140]] },
          weightOverlaySeries({
            profile: { borders: [20], regionWeights: [0, 5] }, grid: [10, 20, 30],
            selectedBorder: 0, theme: 'dark',
          }),
        ],
      });
      const svg = chart.renderToSVGString();
      expect(svg).toContain('fill="rgb(248,113,113)"');
      expect(svg).toContain('fill="rgb(128,173,242)"');
      expect(svg).toContain('#fbbf24');
      expect(svg).not.toContain('>0</text>');
    } finally {
      chart.dispose();
    }
  });

  it.each(['gauss', 'mt'] as const)('aligns the ruler, weight line and shaded region on the %s axis', (axis) => {
    use([LineChart, GridComponent, MarkAreaComponent, MarkLineComponent, SVGRenderer]);
    const chart = init(null, null, { renderer: 'svg', ssr: true, width: 730, height: 240 });
    try {
      const field = 3360.067;
      const toDisplay = (value: number) => displayField(value, axis);
      const grid = [3359.9, 3360.1, 3360.3];
      const domain = [toDisplay(grid[0]), toDisplay(grid[2])].sort((a, b) => a - b);
      chart.setOption({
        grid: { left: 30, right: 20, top: 20, bottom: 30 },
        xAxis: { type: 'value', min: domain[0], max: domain[1] },
        yAxis: { type: 'value', min: 0, max: 1 },
        series: [
          { type: 'line', data: [[domain[0], 0], [domain[1], 1]],
            markLine: rulerMarkLine([field], toDisplay, { ink: '#0251a3', foreground: '#fff' }) },
          weightOverlaySeries({
            profile: { borders: [field], regionWeights: [0, 1] }, grid,
            selectedBorder: 0, theme: 'dark', toDisplay,
          }),
        ],
      });
      const expectedPixel = chart.convertToPixel({ xAxisIndex: 0 }, toDisplay(field));
      const svg = chart.renderToSVGString();
      const paths = svg.match(/<path [^>]+>/g) ?? [];
      for (const stroke of ['#0251a3', '#fbbf24']) {
        const path = paths.find((value) => value.includes(`stroke="${stroke}"`));
        const firstPoint = path?.match(/\bd="M([-\d.]+)/);
        expect(firstPoint, path).toBeDefined();
        expect(Math.abs(Number(firstPoint![1]) - expectedPixel)).toBeLessThan(1);
      }
      const area = svg.match(/<polygon [^>]+fill="rgb\(248,113,113\)"[^>]+>/)?.[0];
      const coordinates = area?.match(/\bpoints="([^"]+)"/)?.[1].split(' ').map(Number) ?? [];
      const xPositions = coordinates.filter((_, index) => index % 2 === 0);
      expect(xPositions.some((position) => Math.abs(position - expectedPixel) < 1), area).toBe(true);
    } finally {
      chart.dispose();
    }
  });

  it('moves a graphical handle in the current unit, preserves its grab offset and removes it on exit', () => {
    let scheduled: FrameRequestCallback | undefined;
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { scheduled = callback; return 1; });
    vi.stubGlobal('cancelAnimationFrame', () => { scheduled = undefined; });
    vi.stubGlobal('ResizeObserver', class {
      observe() {}
      disconnect() {}
    });
    const setOption = vi.fn();
    const chart = {
      on: vi.fn(),
      off: vi.fn(),
      getDom: () => ({}),
      isDisposed: () => false,
      setOption,
      containPixel: () => true,
      convertToPixel: (_axis: unknown, value: number) => value * 10,
      convertFromPixel: (_axis: unknown, value: number) => value / 10,
    } as unknown as EChartsType;
    const selectBorder = vi.fn();
    const moveBorder = vi.fn();
    const cleanup = attachWeightOverlayDrag(chart, {
      profile: { borders: [3300], regionWeights: [0, 5] },
      grid: [3270, 3290, 3300, 3310, 3330],
      theme: 'dark', selectedBorder: 0, canEdit: true, selectBorder, moveBorder,
      toDisplay: (field) => field / 10,
      fromDisplay: (field) => field * 10,
    });
    try {
      scheduled?.(0);
      const handle = setOption.mock.calls[0][0].graphic[0].elements[0];
      expect(handle).toMatchObject({ x: 3300, draggable: 'horizontal' });
      handle.ondragstart({ offsetX: 3304 });
      handle.ondragend({ offsetX: 3304 });
      expect(selectBorder).toHaveBeenCalledWith(0);
      expect(moveBorder).not.toHaveBeenCalled();
      handle.ondragstart({ offsetX: 3304 });
      handle.ondragend({ offsetX: 3314 });
      expect(moveBorder).toHaveBeenCalledWith(0, 3310);
    } finally {
      cleanup();
      vi.unstubAllGlobals();
    }
    expect(setOption.mock.lastCall?.[0].graphic[0].elements).toEqual([
      { id: 'weight-boundaries.0', $action: 'remove' },
    ]);
  });
});
