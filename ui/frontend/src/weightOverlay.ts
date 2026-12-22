import type { LineSeriesOption } from 'echarts/charts';
import type { GraphicComponentOption } from 'echarts/components';
import type { EChartsType } from 'echarts/core';
import type { Theme } from './api';
import { fieldMarkPrecision } from './spectrum';
import type { WeightRegions } from './weights';

type WeightOverlayOptions = {
  profile: WeightRegions;
  grid: readonly number[];
  theme: Theme;
  selectedBorder: number | null;
  toDisplay?(field: number): number;
};

type WeightDragOptions = WeightOverlayOptions & {
  canEdit: boolean;
  moveBorder(index: number, field: number): void;
  selectBorder(index: number): void;
  fromDisplay?(field: number): number;
  plotTop?: number;
};

const colors = {
  dark: {
    zero: 'rgba(248,113,113,.18)', lower: 'rgba(227,177,108,.12)', higher: 'rgba(128,173,242,.16)',
    border: '#a2a8b3', active: '#fbbf24', handle: '#202327',
  },
  light: {
    zero: 'rgba(185,28,28,.13)', lower: 'rgba(180,83,9,.10)', higher: 'rgba(22,163,74,.12)',
    border: '#666e7c', active: '#9a580a', handle: '#ffffff',
  },
};

type MarkAreaData = NonNullable<NonNullable<LineSeriesOption['markArea']>['data']>;
type MarkLineData = NonNullable<NonNullable<LineSeriesOption['markLine']>['data']>;
type GraphicElements = NonNullable<Extract<GraphicComponentOption, { elements?: unknown }>['elements']>;

const sameField = (field: number) => field;
const overlayId = 'weight-boundaries';

function gridExtent(grid: readonly number[]): [number, number] {
  const first = grid[0];
  const last = grid[grid.length - 1];
  return first <= last ? [first, last] : [last, first];
}

/** Separate marker series so weighting does not replace the plot fit window. */
export function weightOverlaySeries({
  profile, grid, theme, selectedBorder, toDisplay = sameField,
}: WeightOverlayOptions): LineSeriesOption {
  const paint = colors[theme];
  const [minimum, maximum] = gridExtent(grid);
  const starts = [minimum, ...profile.borders];
  const ends = [...profile.borders, maximum];
  const areas: MarkAreaData = [];
  const lines: MarkLineData = [];
  for (let i = 0; i < profile.regionWeights.length; i++) {
    const weight = Math.abs(profile.regionWeights[i]);
    const left = Math.max(minimum, starts[i]);
    const right = Math.min(maximum, ends[i]);
    if (weight === 1 || !(left < right)) continue;
    const a = toDisplay(left);
    const b = toDisplay(right);
    if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
    const color = weight === 0 ? paint.zero : weight < 1 ? paint.lower : paint.higher;
    areas.push([{ xAxis: Math.min(a, b), itemStyle: { color } }, { xAxis: Math.max(a, b) }]);
  }
  for (let i = 0; i < profile.borders.length; i++) {
    if (!grid.length) break;
    const field = profile.borders[i];
    if (field < minimum || field > maximum) continue;
    const xAxis = toDisplay(field);
    if (!Number.isFinite(xAxis)) continue;
    const selected = i === selectedBorder;
    lines.push({ xAxis, lineStyle: {
      color: selected ? paint.active : paint.border,
      width: selected ? 2 : 1,
      type: selected ? 'solid' : 'dashed',
    } });
  }
  return {
    id: 'weight-regions', name: 'Weight regions', type: 'line', silent: true, tooltip: { show: false },
    data: [], xAxisIndex: 0, yAxisIndex: 0, z: 0,
    markArea: { silent: true, label: { show: false }, data: areas },
    markLine: { silent: true, symbol: 'none', precision: fieldMarkPrecision, label: { show: false }, data: lines },
  };
}

/** Keep editable boundary handles aligned after data zoom, resize, or axis conversion. */
export function attachWeightOverlayDrag(chart: EChartsType, {
  profile, grid, theme, selectedBorder, canEdit, selectBorder, moveBorder,
  toDisplay = sameField, fromDisplay = sameField, plotTop = 24,
}: WeightDragOptions): () => void {
  if (!canEdit || !profile.borders.length || !grid.length) return () => {};
  const paint = colors[theme];
  const [minimum, maximum] = gridExtent(grid);
  let drawn = new Set<string>();
  let frame: number | null = null;
  let dragging = false;
  let grabX = 0;

  function draw() {
    frame = null;
    if (chart.isDisposed() || dragging) return;
    const elements: GraphicElements = [];
    const visible = new Set<string>();
    for (let i = 0; i < profile.borders.length; i++) {
      const field = profile.borders[i];
      if (field < minimum || field > maximum) continue;
      const display = toDisplay(field);
      if (!Number.isFinite(display)) continue;
      const x = chart.convertToPixel({ xAxisIndex: 0 }, display);
      const y = plotTop + 7;
      if (typeof x !== 'number' || !Number.isFinite(x) || !chart.containPixel({ gridIndex: 0 }, [x, y])) continue;
      const id = `${overlayId}.${i}`;
      visible.add(id);
      const selected = i === selectedBorder;
      elements.push({
        id, type: 'circle', x, y, z: 100,
        shape: { cx: 0, cy: 0, r: selected ? 6 : 5 },
        style: { fill: selected ? paint.active : paint.handle, stroke: selected ? paint.active : paint.border, lineWidth: 2 },
        cursor: 'ew-resize', draggable: 'horizontal',
        onclick: () => selectBorder(i),
        ondragstart: (event) => {
          dragging = true;
          grabX = event.offsetX;
        },
        ondragend: (event) => {
          dragging = false;
          const difference = event.offsetX - grabX;
          if (Math.abs(difference) < 2) {
            selectBorder(i);
          } else {
            const coord = chart.convertFromPixel({ xAxisIndex: 0 }, x + difference);
            if (typeof coord === 'number' && Number.isFinite(coord)) {
              const gauss = fromDisplay(coord);
              if (Number.isFinite(gauss)) moveBorder(i, gauss);
            }
          }
          schedule();
        },
      });
    }
    for (const id of drawn) {
      if (!visible.has(id)) elements.push({ id, $action: 'remove' });
    }
    drawn = visible;
    if (elements.length) chart.setOption({ graphic: [{ id: overlayId, elements }] });
  }

  function schedule() {
    if (frame === null) frame = requestAnimationFrame(draw);
  }

  chart.on('datazoom', schedule);
  const observer = new ResizeObserver(schedule);
  observer.observe(chart.getDom());
  schedule();
  return () => {
    observer.disconnect();
    if (frame !== null) cancelAnimationFrame(frame);
    if (chart.isDisposed()) return;
    chart.off('datazoom', schedule);
    if (drawn.size > 0) chart.setOption({
      graphic: [{ id: overlayId, elements: [...drawn].map((id) => ({ id, $action: 'remove' })) }],
    });
  };
}
