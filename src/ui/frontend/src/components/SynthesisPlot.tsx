import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, RotateCcw, ScanSearch, SlidersHorizontal } from 'lucide-react';
import { format as chartFormat, init, use, type EChartsType } from 'echarts/core';
import { LineChart, type LineSeriesOption } from 'echarts/charts';
import {
  AxisPointerComponent, DataZoomComponent, GridComponent, MarkLineComponent, TooltipComponent,
  type TooltipComponentOption,
} from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import type { Language, ParFile, SynthesisResult, Theme } from '../api';
import { displayField, integrateFirst, measureField, physicalField, type FieldAxis } from '../eprMath';
import type { Text } from '../i18n';
import type { SynthesisLabels } from '../i18n/synthesisStrings';
import { uiStrings } from '../i18n/uiStrings';
import { buildSelectionBox, classifyBoxZoom, spectrumGridBounds, type PlotPoint, type SelectionBoxRect } from '../boxZoom';
import { formatScientific } from '../runHistory';
import {
  rulerMarkLine, findNearestMarkerIndex, sampleCurveAtX, spectrumTooltipPosition, type Point,
} from '../spectrum';
import type { synthesizePreview } from '../synthesisMath';
import {
  buildZoomActionBatch, FULL_ZOOM_SNAPSHOT, isFullZoomSnapshot, popZoomSnapshot, pushZoomSnapshot,
  readChartZoomSnapshot, type ZoomSnapshot,
} from '../zoomHistory';
import { chartPalettes } from './SpectrumPanel';
import { SpectrumTools } from './SpectrumTools';
import { SpectrumExport } from './SpectrumExport';

use([LineChart, AxisPointerComponent, DataZoomComponent, GridComponent, MarkLineComponent, TooltipComponent, CanvasRenderer]);

type Props = {
  par?: ParFile | null;
  result: SynthesisResult | null;
  preview: ReturnType<typeof synthesizePreview> | null;
  fractions: number[];
  drift: boolean;
  distortionsActive: boolean;
  showDistortions: boolean;
  onToggleDistortions: () => void;
  showComponents: boolean;
  onToggleComponents: () => void;
  distortionsBar?: ReactNode;
  language: Language;
  theme: Theme;
  t: Text;
  labels: SynthesisLabels;
  empty: string;
};

type Curve = {
  id: string;
  name: string;
  displayLabel: string;
  points: Point[];
  color: string;
  width: number;
  style: 'solid' | 'dashed' | 'dotted';
  disabled?: boolean;
  component?: boolean;
  fraction?: number;
};

function axisNumber(value: number): string {
  return formatScientific(value, 5);
}

function toPoints(fields: readonly number[], values: readonly number[], absorption: boolean): Point[] {
  const n = Math.min(fields.length, values.length);
  if (!n) return [];
  const yValues = absorption ? integrateFirst(fields, values) : values;
  const pts: Point[] = [];
  for (let i = 0; i < n; i++) {
    const x = fields[i];
    const y = yValues[i];
    if (Number.isFinite(x) && Number.isFinite(y)) pts.push([x, y]);
  }
  return pts;
}

function synthesisTooltip(
  fieldLabel: string,
  signalLabel: string,
  curves: readonly { label: string; color: string; points: Point[] }[],
): TooltipComponentOption['formatter'] {
  return (params) => {
    const samples = Array.isArray(params) ? params : [params];
    const sample = samples[0];
    if (!sample || !('axisValue' in sample) || typeof sample.axisValue !== 'number' || !Number.isFinite(sample.axisValue)) {
      return '';
    }
    const x = sample.axisValue;
    const escape = chartFormat.encodeHTML;
    const rows: string[] = [];
    for (const curve of curves) {
      const y = sampleCurveAtX(curve.points, x);
      if (y === undefined) continue;
      rows.push(
        `<div class="spectrum-tooltip-row"><span class="spectrum-tooltip-name">`
        + `<span class="spectrum-tooltip-dot" style="background:${escape(curve.color)}"></span>`
        + `${escape(curve.label)}</span>`
        + `<strong class="spectrum-tooltip-value">${escape(axisNumber(y))}</strong></div>`,
      );
    }
    if (!rows.length) return '';
    return `<div class="spectrum-tooltip" role="tooltip"><strong class="spectrum-tooltip-field">`
      + `${escape(fieldLabel)} · ${escape(axisNumber(x))}</strong>`
      + `<section><div class="spectrum-tooltip-title">${escape(signalLabel)}</div>${rows.join('')}</section></div>`;
  };
}

export function SynthesisPlot({
  par, result, preview, fractions, drift, distortionsActive, showDistortions, onToggleDistortions,
  showComponents, onToggleComponents, distortionsBar, language, theme, t, labels, empty,
}: Props) {
  const u = uiStrings[language] ?? uiStrings.en;
  const [axis, setAxis] = useState<FieldAxis>('gauss');
  const [absorption, setAbsorption] = useState(false);
  const [rulerActive, setRulerActive] = useState(false);
  const [markers, setMarkers] = useState<number[]>([]);
  const [boxZoomActive, setBoxZoomActive] = useState(false);
  const [draggingBox, setDraggingBox] = useState(false);
  const [selectionBox, setSelectionBox] = useState<(SelectionBoxRect & { label: string }) | null>(null);
  const [hidden, setHidden] = useState<Set<string>>(() => new Set());
  const plot = useRef<HTMLDivElement>(null);
  const chart = useRef<EChartsType | null>(null);
  const viewport = useRef<{ min: number; max: number; axis: FieldAxis }>();
  const fieldBoundsRef = useRef<{ minGauss: number; maxGauss: number }>({ minGauss: Infinity, maxGauss: -Infinity });
  const zoomHistoryRef = useRef<ZoomSnapshot[]>([]);
  const lastSettledZoomRef = useRef<ZoomSnapshot>(FULL_ZOOM_SNAPSHOT);
  const skipZoomHistoryRef = useRef(false);
  const wheelZoomTimerRef = useRef<number | null>(null);
  const palette = chartPalettes[theme];
  const hasData = !!result && !!preview;
  const unitName = useMemo(() => ({ gauss: labels.synthGauss, mt: labels.synthMt }), [labels]);
  const fieldLabel = axis === 'mt' ? t.fieldMilliTesla : t.field;
  const signalLabel = absorption ? t.absorptionUnit : t.intensity;
  const fraction = useMemo(() => new Intl.NumberFormat(language, { minimumFractionDigits: 1, maximumFractionDigits: 1 }), [language]);
  const metricFormat = useMemo(() => new Intl.NumberFormat(language, { maximumSignificantDigits: 5 }), [language]);

  const curves = useMemo<Curve[]>(() => result && preview ? [
    {
      id: 'output',
      name: labels.synthOutput,
      displayLabel: labels.synthOutput,
      points: toPoints(result.hMod, preview.signal, absorption),
      color: palette.exp,
      width: 2.35,
      style: 'solid',
    },
    {
      id: 'clean',
      name: labels.synthClean,
      displayLabel: labels.synthClean,
      points: toPoints(result.hMod, result.sModTotal, absorption),
      color: palette.start,
      width: 2.2,
      style: 'solid',
    },
    {
      id: 'baseline',
      name: labels.synthBaseline,
      displayLabel: labels.synthBaseline,
      points: absorption ? [] : toPoints(result.hMod, preview.baseline, false),
      color: palette.ink,
      width: 1.85,
      style: 'dashed',
      disabled: !drift || absorption,
    },
    ...(result.components ?? []).map((values, i): Curve => ({
      id: `site-${i + 1}`,
      name: `${t.site} ${i + 1}`,
      displayLabel: String(i + 1),
      points: toPoints(result.hMod, values, absorption),
      color: palette.sites[i % palette.sites.length],
      width: 2.25,
      style: 'dotted',
      component: true,
      fraction: fractions[i],
    })),
  ] : [], [result, preview, labels, palette, drift, absorption, t.site, fractions]);

  const mainCurves = useMemo(() => curves.filter((c) => !c.component), [curves]);
  const componentCurves = useMemo(() => curves.filter((c) => c.component), [curves]);

  const [minGauss, maxGauss] = useMemo(() => {
    if (!result?.hMod?.length) return [Infinity, -Infinity];
    let lo = Infinity;
    let hi = -Infinity;
    for (const h of result.hMod) {
      if (Number.isFinite(h)) {
        if (h < lo) lo = h;
        if (h > hi) hi = h;
      }
    }
    return [lo, hi];
  }, [result]);
  fieldBoundsRef.current = { minGauss, maxGauss };

  const distance = markers.length === 2 ? measureField(markers[0], markers[1]) : undefined;

  const resetZoom = () => {
    zoomHistoryRef.current = [];
    lastSettledZoomRef.current = FULL_ZOOM_SNAPSHOT;
    if (wheelZoomTimerRef.current !== null) {
      window.clearTimeout(wheelZoomTimerRef.current);
      wheelZoomTimerRef.current = null;
    }
    skipZoomHistoryRef.current = true;
    try {
      chart.current?.dispatchAction({
        type: 'dataZoom',
        batch: [
          { dataZoomIndex: 0, start: 0, end: 100 },
          { dataZoomIndex: 1, start: 0, end: 100 },
        ],
      });
    } finally {
      skipZoomHistoryRef.current = false;
    }
  };

  const resetView = () => {
    setHidden(new Set());
    setAxis('gauss');
    setAbsorption(false);
    setRulerActive(false);
    setBoxZoomActive(false);
    setMarkers([]);
    resetZoom();
  };

  useEffect(() => {
    const node = plot.current;
    if (!node) return;
    const instance = init(node, undefined, { renderer: 'canvas' });
    chart.current = instance;
    const handleDataZoom = () => {
      const { minGauss: lo, maxGauss: hi } = fieldBoundsRef.current;
      const currentSnap = readChartZoomSnapshot(instance, viewport.current?.axis ?? 'gauss', lo, hi);
      if (skipZoomHistoryRef.current) {
        lastSettledZoomRef.current = currentSnap;
        return;
      }
      if (wheelZoomTimerRef.current === null) {
        zoomHistoryRef.current = pushZoomSnapshot(zoomHistoryRef.current, lastSettledZoomRef.current, currentSnap);
      } else {
        window.clearTimeout(wheelZoomTimerRef.current);
      }
      wheelZoomTimerRef.current = window.setTimeout(() => {
        wheelZoomTimerRef.current = null;
        lastSettledZoomRef.current = currentSnap;
      }, 350);
    };
    instance.on('datazoom', handleDataZoom);
    const observer = new ResizeObserver(() => instance.resize());
    observer.observe(node);
    return () => {
      if (wheelZoomTimerRef.current !== null) {
        window.clearTimeout(wheelZoomTimerRef.current);
        wheelZoomTimerRef.current = null;
      }
      instance.off('datazoom', handleDataZoom);
      observer.disconnect();
      chart.current = null;
      viewport.current = undefined;
      instance.dispose();
    };
  }, [hasData]);

  useEffect(() => {
    const instance = chart.current;
    if (!instance || !result) return;
    const dispMin = Number.isFinite(minGauss) && Number.isFinite(maxGauss)
      ? Math.min(displayField(minGauss, axis), displayField(maxGauss, axis))
      : NaN;
    const dispMax = Number.isFinite(minGauss) && Number.isFinite(maxGauss)
      ? Math.max(displayField(minGauss, axis), displayField(maxGauss, axis))
      : NaN;

    const visibleCurves = curves.filter((curve) => !curve.disabled && !hidden.has(curve.id) && curve.points.length > 0);
    const displayCurves = visibleCurves.map((curve) => ({
      ...curve,
      displayPoints: curve.points.map(([h, y]): Point => [displayField(h, axis), y]),
    }));

    const series: LineSeriesOption[] = displayCurves.map((curve) => ({
      id: curve.id,
      name: curve.name,
      type: 'line',
      showSymbol: false,
      animation: false,
      clip: true,
      lineStyle: { color: curve.color, width: curve.width, type: curve.style === 'dotted' ? [4, 3] : curve.style },
      itemStyle: { color: curve.color },
      emphasis: { disabled: true },
      data: curve.displayPoints,
      z: curve.id === 'output' ? 5 : curve.component ? 2 : 3,
    }));

    if (markers.length) {
      series.push({
        id: 'synth.markers',
        type: 'line',
        silent: true,
        tooltip: { show: false },
        data: [],
        markLine: rulerMarkLine(markers, (field) => displayField(field, axis), palette),
      });
    }

    const resetViewport = !viewport.current
      || viewport.current.axis !== axis
      || !Object.is(viewport.current.min, dispMin)
      || !Object.is(viewport.current.max, dispMax);
    if (resetViewport) {
      zoomHistoryRef.current = [];
      lastSettledZoomRef.current = FULL_ZOOM_SNAPSHOT;
    }
    viewport.current = { min: dispMin, max: dispMax, axis };

    const hideAxisPointer = boxZoomActive || draggingBox;
    const hideTooltipContent = hideAxisPointer || rulerActive;
    const tooltipCurves = displayCurves.map((c) => ({
      label: c.component ? `${t.site} ${c.displayLabel}` : c.name,
      color: c.color,
      points: c.displayPoints,
    }));

    skipZoomHistoryRef.current = true;
    try {
      const { fontFamily } = getComputedStyle(instance.getDom());
      instance.setOption({
        animation: false,
        textStyle: { fontFamily, color: palette.ink },
        dataZoom: [
          {
            id: 'synth-zoom',
            type: 'inside',
            xAxisIndex: 0,
            filterMode: 'none',
            zoomOnMouseWheel: true,
            moveOnMouseMove: !boxZoomActive,
            ...(resetViewport ? { start: 0, end: 100 } : {}),
          },
          {
            id: 'synth-signal-zoom',
            type: 'inside',
            yAxisIndex: 0,
            filterMode: 'none',
            zoomOnMouseWheel: false,
            moveOnMouseMove: !boxZoomActive,
            ...(resetViewport ? { start: 0, end: 100 } : {}),
          },
        ],
        grid: { left: 74, right: 18, top: 26, bottom: 52 },
        tooltip: {
          show: !hideAxisPointer,
          showContent: !hideTooltipContent,
          trigger: 'axis',
          enterable: false,
          transitionDuration: 0,
          axisPointer: { type: hideAxisPointer ? 'none' : 'line', snap: false, label: { show: false } },
          confine: true,
          renderMode: 'html',
          extraCssText: 'pointer-events: none !important; user-select: none;',
          position: (point, _params, _dom, _rect, size) => spectrumTooltipPosition(
            [point[0], point[1]],
            size.contentSize as [number, number],
            size.viewSize as [number, number],
          ),
          backgroundColor: palette.background,
          borderColor: palette.rule,
          textStyle: { color: palette.foreground, fontSize: 13, fontFamily },
          formatter: synthesisTooltip(fieldLabel, signalLabel, tooltipCurves),
        } satisfies TooltipComponentOption,
        axisPointer: {
          show: !hideAxisPointer,
          type: hideAxisPointer ? 'none' : 'line',
          snap: false,
          label: { show: false },
          lineStyle: { color: palette.rule },
        },
        xAxis: {
          type: 'value',
          name: fieldLabel,
          nameLocation: 'middle',
          nameGap: 30,
          nameTextStyle: { color: palette.ink, fontSize: 14, fontFamily },
          scale: true,
          min: Number.isFinite(dispMin) ? dispMin : undefined,
          max: Number.isFinite(dispMax) ? dispMax : undefined,
          axisLabel: { color: palette.ink, fontSize: 13, fontFamily, hideOverlap: true, formatter: axisNumber },
          axisLine: { lineStyle: { color: palette.rule } },
          axisPointer: { show: !hideAxisPointer, type: hideAxisPointer ? 'none' : 'line', snap: false, label: { show: false } },
          splitLine: { show: false },
        },
        yAxis: {
          type: 'value',
          name: signalLabel,
          nameLocation: 'end',
          nameGap: 6,
          nameTextStyle: { color: palette.ink, fontSize: 14, fontFamily, align: 'left', verticalAlign: 'bottom' },
          scale: true,
          axisLine: { show: true, lineStyle: { color: palette.rule } },
          axisTick: { show: false },
          axisLabel: { color: palette.ink, fontSize: 13, fontFamily, hideOverlap: true, formatter: axisNumber },
          axisPointer: { show: false },
          splitLine: { lineStyle: { color: palette.grid } },
        },
        series,
      }, { replaceMerge: ['series', 'tooltip'] });
    } finally {
      skipZoomHistoryRef.current = false;
    }

    if (hideTooltipContent) {
      instance.dispatchAction({ type: 'hideTip' });
    }
    if (hideAxisPointer) {
      instance.dispatchAction({ type: 'updateAxisPointer', currTrigger: 'leave' });
    }
  }, [axis, fieldLabel, signalLabel, curves, hidden, palette, result, minGauss, maxGauss, markers, boxZoomActive, draggingBox, rulerActive, t.site]);

  // ΔH ruler marker placement (left-click)
  useEffect(() => {
    const instance = chart.current;
    if (!instance || !rulerActive || !hasData) return;
    const element = instance.getDom();
    let press: [number, number] | null = null;
    const plotPosition = (event: MouseEvent): [number, number] => {
      const bounds = element.getBoundingClientRect();
      return [event.clientX - bounds.left, event.clientY - bounds.top];
    };
    const fieldAt = (x: number, y: number) => {
      if (!instance.containPixel({ gridIndex: 0 }, [x, y])) return NaN;
      const coordinate = instance.convertFromPixel({ xAxisIndex: 0 }, x);
      return typeof coordinate === 'number' ? physicalField(coordinate, axis) : NaN;
    };
    const nearPress = (event: MouseEvent) => press && Math.hypot(event.clientX - press[0], event.clientY - press[1]) <= 4;
    const clearPress = () => { press = null; };
    function pointerDown(event: PointerEvent) {
      clearPress();
      if (!event.isPrimary || event.button !== 0 || event.shiftKey) return;
      const [x, y] = plotPosition(event);
      if (!Number.isFinite(fieldAt(x, y))) return;
      press = [event.clientX, event.clientY];
    }
    function pointerMove(event: PointerEvent) {
      if (press && !nearPress(event)) clearPress();
    }
    function click(event: MouseEvent) {
      const place = nearPress(event) && !event.shiftKey;
      clearPress();
      if (!place) return;
      const [x, y] = plotPosition(event);
      const field = fieldAt(x, y);
      if (!Number.isFinite(field)) return;
      setMarkers((previous) => previous.length === 1 ? [previous[0], field] : [field]);
    }
    const listeners = new AbortController();
    const opts = { signal: listeners.signal };
    element.addEventListener('pointerdown', pointerDown, opts);
    element.addEventListener('pointermove', pointerMove, opts);
    element.addEventListener('pointerleave', clearPress, opts);
    element.addEventListener('pointercancel', clearPress, opts);
    element.addEventListener('click', click, opts);
    return () => { listeners.abort(); };
  }, [rulerActive, hasData, axis]);

  // Right-click: delete nearest ΔH marker, or undo the last zoom (including Shift+drag)
  useEffect(() => {
    const instance = chart.current;
    const canDeleteMarker = markers.length > 0;
    const canUndoZoom = hasData;
    if (!instance || (!canDeleteMarker && !canUndoZoom)) return;
    const element = instance.getDom();

    function onContextMenu(event: MouseEvent) {
      const bounds = element.getBoundingClientRect();
      const x = event.clientX - bounds.left;
      const y = event.clientY - bounds.top;
      if (!instance!.containPixel({ gridIndex: 0 }, [x, y])) return;

      if (canDeleteMarker) {
        const markerPixels = markers.map((field) => {
          const px = instance!.convertToPixel({ xAxisIndex: 0 }, displayField(field, axis));
          return typeof px === 'number' ? px : NaN;
        });
        const hit = findNearestMarkerIndex(x, markerPixels, 18);
        if (hit >= 0) {
          event.preventDefault();
          setMarkers((previous) => previous.filter((_, idx) => idx !== hit));
          return;
        }
        if (rulerActive) {
          event.preventDefault();
          setMarkers((previous) => previous.slice(0, -1));
          return;
        }
      }

      // Shift+drag records history even when the box-zoom tool is off.
      if (canUndoZoom && (boxZoomActive || zoomHistoryRef.current.length > 0)) {
        event.preventDefault();
        if (wheelZoomTimerRef.current !== null) {
          window.clearTimeout(wheelZoomTimerRef.current);
          wheelZoomTimerRef.current = null;
        }
        const { snapshot, nextStack } = popZoomSnapshot(zoomHistoryRef.current);
        zoomHistoryRef.current = nextStack;
        let target = snapshot;
        if (!target) {
          const { minGauss: lo, maxGauss: hi } = fieldBoundsRef.current;
          const current = readChartZoomSnapshot(instance!, axis, lo, hi);
          if (!isFullZoomSnapshot(current)) target = FULL_ZOOM_SNAPSHOT;
        }
        if (target) {
          skipZoomHistoryRef.current = true;
          try {
            instance!.dispatchAction({ type: 'dataZoom', batch: buildZoomActionBatch(target, axis) });
            lastSettledZoomRef.current = target;
          } finally {
            skipZoomHistoryRef.current = false;
          }
        }
      }
    }

    element.addEventListener('contextmenu', onContextMenu);
    return () => { element.removeEventListener('contextmenu', onContextMenu); };
  }, [hasData, axis, markers, rulerActive, boxZoomActive]);

  // 2D Box-Zoom (drag rectangle or Shift+drag) + double-click reset
  useEffect(() => {
    const instance = chart.current;
    if (!instance || !hasData) return;
    const element = instance.getDom();
    let dragStart: PlotPoint | null = null;
    let dragRect: SelectionBoxRect | null = null;
    const unitShort = axis === 'mt' ? t.milliTesla : t.gauss;

    function formatBoxLabel(rect: SelectionBoxRect): string {
      const a = instance!.convertFromPixel({ xAxisIndex: 0 }, rect.x1);
      const b = instance!.convertFromPixel({ xAxisIndex: 0 }, rect.x2);
      if (typeof a !== 'number' || typeof b !== 'number' || !Number.isFinite(a) || !Number.isFinite(b)) return '';
      return `${axisNumber(a)} … ${axisNumber(b)} ${unitShort}`;
    }

    function clearDrag() {
      dragStart = null;
      dragRect = null;
      setDraggingBox(false);
      setSelectionBox(null);
    }

    function onPointerDown(event: PointerEvent) {
      if (!event.isPrimary || event.button !== 0) return;
      const shiftBox = event.shiftKey && !rulerActive;
      if (!boxZoomActive && !shiftBox) return;
      const bounds = element.getBoundingClientRect();
      const x = event.clientX - bounds.left;
      const y = event.clientY - bounds.top;
      if (!instance!.containPixel({ gridIndex: 0 }, [x, y])) return;
      event.preventDefault();
      event.stopPropagation();
      instance!.dispatchAction({ type: 'hideTip' });
      instance!.dispatchAction({ type: 'updateAxisPointer', currTrigger: 'leave' });
      dragStart = { x, y };
      dragRect = buildSelectionBox(dragStart, dragStart, spectrumGridBounds(bounds.width, bounds.height, false));
      setDraggingBox(true);
      setSelectionBox({ ...dragRect, label: '' });
    }

    function onPointerMove(event: PointerEvent) {
      if (!dragStart) return;
      instance!.dispatchAction({ type: 'hideTip' });
      const bounds = element.getBoundingClientRect();
      const current = { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
      const rect = buildSelectionBox(dragStart, current, spectrumGridBounds(bounds.width, bounds.height, false));
      dragRect = rect;
      setSelectionBox({ ...rect, label: rect.width >= 10 ? formatBoxLabel(rect) : '' });
    }

    function onPointerUp() {
      if (!dragStart || !dragRect) {
        clearDrag();
        return;
      }
      const rect = dragRect;
      clearDrag();
      const { applyX, applyY } = classifyBoxZoom(rect);
      if (!applyX && !applyY) return;
      const batch: Array<{ dataZoomIndex: number; startValue: number; endValue: number }> = [];
      if (applyX) {
        const xA = instance!.convertFromPixel({ xAxisIndex: 0 }, rect.x1);
        const xB = instance!.convertFromPixel({ xAxisIndex: 0 }, rect.x2);
        if (typeof xA === 'number' && typeof xB === 'number' && Number.isFinite(xA) && Number.isFinite(xB)) {
          const xStart = Math.min(xA, xB);
          const xEnd = Math.max(xA, xB);
          if (xEnd > xStart) batch.push({ dataZoomIndex: 0, startValue: xStart, endValue: xEnd });
        }
      }
      if (applyY) {
        const yA = instance!.convertFromPixel({ yAxisIndex: 0 }, rect.y1);
        const yB = instance!.convertFromPixel({ yAxisIndex: 0 }, rect.y2);
        if (typeof yA === 'number' && typeof yB === 'number' && Number.isFinite(yA) && Number.isFinite(yB)) {
          const yStart = Math.min(yA, yB);
          const yEnd = Math.max(yA, yB);
          if (yEnd - yStart > 1e-12) batch.push({ dataZoomIndex: 1, startValue: yStart, endValue: yEnd });
        }
      }
      if (batch.length > 0) {
        if (wheelZoomTimerRef.current !== null) {
          window.clearTimeout(wheelZoomTimerRef.current);
          wheelZoomTimerRef.current = null;
        }
        const { minGauss: lo, maxGauss: hi } = fieldBoundsRef.current;
        const beforeSnap = readChartZoomSnapshot(instance!, axis, lo, hi);
        const xBatch = batch.find((item) => item.dataZoomIndex === 0);
        const yBatch = batch.find((item) => item.dataZoomIndex === 1);
        const nextSnap: ZoomSnapshot = {
          x: xBatch
            ? (() => {
                const a = physicalField(xBatch.startValue, axis);
                const b = physicalField(xBatch.endValue, axis);
                return [Math.min(a, b), Math.max(a, b)];
              })()
            : beforeSnap.x,
          y: yBatch ? [yBatch.startValue, yBatch.endValue] : beforeSnap.y,
        };
        zoomHistoryRef.current = pushZoomSnapshot(zoomHistoryRef.current, beforeSnap, nextSnap);
        skipZoomHistoryRef.current = true;
        try {
          instance!.dispatchAction({ type: 'dataZoom', batch });
          lastSettledZoomRef.current = nextSnap;
        } finally {
          skipZoomHistoryRef.current = false;
        }
      }
    }

    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      if (dragStart) {
        event.preventDefault();
        event.stopPropagation();
        clearDrag();
      } else if (boxZoomActive) {
        setBoxZoomActive(false);
      }
    }

    function onDoubleClick(event: MouseEvent) {
      if (rulerActive) return;
      const bounds = element.getBoundingClientRect();
      const x = event.clientX - bounds.left;
      const y = event.clientY - bounds.top;
      if (!instance!.containPixel({ gridIndex: 0 }, [x, y])) return;
      resetZoom();
    }

    const listeners = new AbortController();
    const { signal } = listeners;
    element.addEventListener('pointerdown', onPointerDown, { capture: true, signal });
    element.addEventListener('dblclick', onDoubleClick, { signal });
    window.addEventListener('pointermove', onPointerMove, { signal });
    window.addEventListener('pointerup', onPointerUp, { signal });
    window.addEventListener('pointercancel', clearDrag, { signal });
    window.addEventListener('keydown', onKeyDown, { capture: true, signal });
    return () => {
      listeners.abort();
      setDraggingBox(false);
      setSelectionBox(null);
    };
  }, [boxZoomActive, hasData, axis, rulerActive, t.gauss, t.milliTesla]);

  const metrics = [
    ['peak', labels.synthPeak, preview?.peak],
    ['snr', labels.synthSnr, preview ? (preview.sigma > 0 ? preview.peak / preview.sigma : preview.peak > 0 ? Infinity : undefined) : undefined],
    ['sigma', labels.synthSigma, preview?.sigma],
  ] as const;

  const toggleCurve = (id: string) => setHidden((previous) => {
    const next = new Set(previous);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });

  const exportInputs = useMemo(() => (par ? { pars: [par], odf: null } : undefined), [par]);

  return <section className="spectrum-panel synth-plot-panel" aria-label={t.spectrum}>
    <header className="panel-title spectrum-tools">
      <div className="field-axis-control">
        <div className="segmented" aria-label={labels.synthAxis}>
          {(['gauss', 'mt'] as const).map((unit) => <button type="button" key={unit}
            aria-pressed={axis === unit} onClick={() => setAxis(unit)}>{unitName[unit]}</button>)}
        </div>
      </div>
      <div className="spectrum-modes">
        <button type="button" className="button" data-testid="synth-distortions-toggle"
          aria-pressed={showDistortions} aria-expanded={showDistortions} onClick={onToggleDistortions}>
          <SlidersHorizontal size={14} />{labels.synthDistortions}
          {distortionsActive && <span className="activity-dot" aria-hidden="true" />}
        </button>
      </div>
      <div className="spectrum-actions">
        <SpectrumTools
          t={t}
          available={hasData}
          absorption={absorption}
          ruler={rulerActive}
          weightsOpen={false}
          toggleAbsorption={() => {
            setAbsorption((prev) => !prev);
            chart.current?.dispatchAction({ type: 'dataZoom', dataZoomIndex: 1, start: 0, end: 100 });
          }}
          toggleRuler={() => {
            setRulerActive((prev) => {
              if (!prev) setBoxZoomActive(false);
              return !prev;
            });
          }}
        />
        <button
          type="button"
          className="icon-btn"
          data-testid="synth-box-zoom-toggle"
          aria-pressed={boxZoomActive}
          title={u.boxZoomHint}
          aria-label={u.boxZoom}
          disabled={!hasData}
          onClick={() => setBoxZoomActive((prev) => { if (!prev) setRulerActive(false); return !prev; })}
        >
          <ScanSearch size={17} />
        </button>
        <button
          type="button"
          className="icon-btn"
          data-testid="synth-reset-zoom-btn"
          title={labels.synthZoomReset}
          aria-label={labels.synthZoomReset}
          disabled={!hasData}
          onClick={resetZoom}
        >
          <RotateCcw size={16} />
        </button>
      </div>
      <SpectrumExport
        chart={chart}
        language={language}
        background={palette.background}
        spectrum={0}
        inputs={exportInputs}
        result={null}
        view={null}
        plotReady={hasData}
        startFractions={fractions}
        finishFractions={[]}
      />
    </header>
    {(rulerActive || markers.length > 0) && <div className="epr-strip ruler-strip">
      {markers.length === 0 && <span>{t.rulerClickA}</span>}
      {markers.map((field, index) => <span key={index}><b>{index === 0 ? 'A' : 'B'}</b> {formatScientific(field, 7)} {t.gauss}</span>)}
      {rulerActive && markers.length === 1 && <span>{t.rulerClickB}</span>}
      {distance && <span><b>ΔH</b> {formatScientific(distance.deltaGauss)} {t.gauss} · {formatScientific(distance.deltaMT)} {t.milliTesla}</span>}
      {!!markers.length && <button type="button" className="icon-btn push-right" title={t.resetMarkers} aria-label={t.resetMarkers}
        onClick={() => setMarkers([])}><RotateCcw size={14} /></button>}
    </div>}
    <div className="metric-strip">
      {metrics.map(([id, name, value]) => <div key={id}>
        <span>{name}</span>
        <strong data-testid={`synth-metric-${id}`} data-value={value}>
          {value === undefined ? t.none : metricFormat.format(value)}
        </strong>
      </div>)}
    </div>
    <div className="spectrum-plot">
      {/* ECharts clears its host on dispose. Never reuse that node for the React placeholder. */}
      {hasData
        ? <>
          <div
            key="synthesis-chart"
            className="chart"
            ref={plot}
            data-testid="synth-chart"
            data-ruler={rulerActive || undefined}
            data-box-zoom={boxZoomActive || undefined}
            data-dragging-box={selectionBox ? 'true' : undefined}
            role="img"
            aria-label={`${signalLabel}, ${fieldLabel}`}
          />
          {selectionBox && (selectionBox.width >= 3 || selectionBox.height >= 3) && (
            <div
              className="box-zoom-rect"
              data-testid="synth-box-zoom-rect"
              style={{
                left: selectionBox.left,
                top: selectionBox.top + 3,
                width: selectionBox.width,
                height: selectionBox.height,
              }}
            >
              {selectionBox.label && <span className="box-zoom-badge mono">{selectionBox.label}</span>}
            </div>
          )}
        </>
        : <div className="chart-empty" role="status"><strong>{t.spectrum}</strong><span>{empty}</span></div>}
    </div>
    {showDistortions && distortionsBar}
    {hasData && <div className="legend">
      <div className="curve-options">
        {mainCurves.map((curve) => {
          const checked = !curve.disabled && !hidden.has(curve.id);
          return <label key={curve.id} className="curve-toggle" data-curve-id={curve.id}>
            <input type="checkbox" data-testid={`synth-curve-${curve.id}`} checked={checked}
              disabled={curve.disabled} onChange={() => toggleCurve(curve.id)} />
            <span className="line-key" style={{ borderTopColor: curve.color, borderTopStyle: curve.style, borderTopWidth: 2.5 }} />
            <span>{curve.displayLabel}</span>
          </label>;
        })}
      </div>
      <div className="legend-actions">
        {componentCurves.length > 0 && (
          <button type="button" className="button subtle" onClick={onToggleComponents} aria-expanded={showComponents}>
            <ChevronDown size={14} style={showComponents ? { transform: 'rotate(180deg)' } : undefined} />
            {showComponents ? t.hideComponents : t.components}
          </button>
        )}
        <button
          type="button"
          className="button subtle"
          data-testid="synth-reset-view-btn"
          title={u.resetViewHint}
          aria-label={u.resetView}
          onClick={resetView}
        >
          <RotateCcw size={14} />{u.resetView}
        </button>
      </div>
      {showComponents && componentCurves.length > 0 && (
        <div className="component-options">
          <div data-component-group="synth-sites">
            <strong>{labels.synthSites}</strong>
            <div className="component-sites">{componentCurves.map((curve) => {
              const checked = !hidden.has(curve.id);
              const pct = curve.fraction === undefined ? undefined : `${fraction.format(curve.fraction)}\u202f%`;
              return <label key={curve.id} className="curve-toggle" data-curve-id={curve.id} title={curve.name}>
                <input type="checkbox" aria-label={[curve.name, pct].filter(Boolean).join(' · ')} data-testid={`synth-curve-${curve.id}`} checked={checked}
                  onChange={() => toggleCurve(curve.id)} />
                <span className="line-key" style={{ borderTopColor: curve.color, borderTopStyle: curve.style, borderTopWidth: 3 }} />
                <span className="curve-name">{curve.displayLabel}</span>
                {pct && <span className="spin-fraction">{pct}</span>}
              </label>;
            })}</div>
          </div>
        </div>
      )}
    </div>}
  </section>;
}
