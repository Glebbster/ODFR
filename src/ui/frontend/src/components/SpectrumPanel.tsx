import { solverNote } from '../solverNote';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ChevronDown, Copy, Info, RotateCcw, ScanSearch, Terminal, TrendingDown, X } from 'lucide-react';
import { OdfrLogo } from './OdfrLogo';
import { format as chartFormat, init, use, type ComposeOption, type EChartsType } from 'echarts/core';
import { LineChart, type LineSeriesOption } from 'echarts/charts';
import {
  AxisPointerComponent, DataZoomComponent, GraphicComponent, GridComponent, MarkAreaComponent, MarkLineComponent, TooltipComponent,
  type DataZoomComponentOption, type GridComponentOption, type TooltipComponentOption,
} from 'echarts/components';
import type { XAXisComponentOption, YAXisComponentOption } from 'echarts';
import { CanvasRenderer } from 'echarts/renderers';
import type { Language, LossPoint, RunResult, Spectrum, Step, TaskInputs, Theme, View } from '../api';
import type { Text } from '../i18n';
import { compareStrings } from '../i18n/compareStrings';
import { modelingStrings } from '../i18n/modelingStrings';
import { uiStrings } from '../i18n/uiStrings';
import {
  buildSpectrumMarkLine, defaultVisibility, deltaSse, fieldWindowOverlays, findNearestMarkerIndex, metric, pairedPoints,
  resolveCurveFileLabels, type resolveSpectrumSources, sampleCurveAtX, spectrumTooltipPosition, toggleCurve,
  type CurveKey, type Point,
} from '../spectrum';
import { getMetricTooltip, type TooltipEntry } from '../tooltips';
import { InfoTooltip } from './InfoTooltip';
import { ConvergenceChart } from './ConvergenceChart';
import { SpectrumTools } from './SpectrumTools';
import { SpectrumExport } from './SpectrumExport';
import { displayField, physicalField, integrateFirst, measureField, type FieldAxis } from '../eprMath';
import { formatScientific, formatSolverLogLine } from '../runHistory';
import { WeightEditorBar, type WeightEditorController } from './WeightEditorBar';
import { attachWeightOverlayDrag, weightOverlaySeries } from '../weightOverlay';
import { buildSelectionBox, classifyBoxZoom, spectrumGridBounds, type PlotPoint, type SelectionBoxRect } from '../boxZoom';
import {
  buildZoomActionBatch, FULL_ZOOM_SNAPSHOT, isFullZoomSnapshot, popZoomSnapshot, pushZoomSnapshot,
  readChartZoomSnapshot, type ZoomSnapshot,
} from '../zoomHistory';
import { DEFAULT_TASK_VIEW, useViewStore } from '../store/viewStore';
import './runCompare.css';

use([LineChart, AxisPointerComponent, DataZoomComponent, GraphicComponent, GridComponent, MarkAreaComponent, MarkLineComponent, TooltipComponent, CanvasRenderer]);

type PlotOptions = ComposeOption<LineSeriesOption | DataZoomComponentOption | GridComponentOption | TooltipComponentOption | XAXisComponentOption | YAXisComponentOption>;

export type ChartPalette = {
  ink: string;
  rule: string;
  grid: string;
  exp: string;
  start: string;
  finish: string;
  live: string;
  compare: string;
  sites: readonly [string, string, string, string];
  window: string;
  windowLine: string;
  background: string;
  foreground: string;
};

export const chartPalettes: Record<Theme, ChartPalette> = {
  light: {
    ink: '#52665a',
    rule: '#9aa8a0',
    grid: '#e4e7e5',
    exp: '#111827',
    start: '#d97706',
    finish: '#dc2626',
    live: '#0284c7',
    compare: '#7c3aed',
    sites: ['#0066ff', '#00b853', '#a21caf', '#ff1e8a'],
    window: 'rgba(15, 23, 42, 0.055)',
    windowLine: 'rgba(71, 85, 105, 0.45)',
    background: '#ffffff',
    foreground: '#111827',
  },
  dark: {
    ink: '#a7afba',
    rule: '#626b78',
    grid: '#353a41',
    exp: '#dce1e9',
    start: '#e3b16c',
    finish: '#ee8680',
    live: '#76bfdc',
    compare: '#b59be5',
    sites: ['#80adf2', '#72c7ce', '#bf97e4', '#e58db6'],
    window: 'rgba(148, 163, 184, 0.08)',
    windowLine: 'rgba(148, 163, 184, 0.42)',
    background: '#202327',
    foreground: '#dce1e9',
  },
};

export type CurveLineStyle = 'solid' | 'dashed' | 'dotted' | number[];
export type CurveAppearance = {
  tone: string;
  line: CurveLineStyle;
  width: number;
  opacity: number;
  legendStyle: 'solid' | 'dashed' | 'dotted';
};

export function curveStyle(id: CurveKey, theme: Theme): CurveAppearance {
  const palette = chartPalettes[theme];
  if (id === 'experiment') {
    return { tone: palette.exp, line: 'solid', width: 2.35, opacity: 1, legendStyle: 'solid' };
  }
  if (id === 'start') {
    return { tone: palette.start, line: 'solid', width: 2.2, opacity: 1, legendStyle: 'solid' };
  }
  if (id === 'finish') {
    return { tone: palette.finish, line: 'solid', width: 2.5, opacity: 1, legendStyle: 'solid' };
  }
  if (id === 'live') {
    return { tone: palette.live, line: 'solid', width: 2.4, opacity: 1, legendStyle: 'solid' };
  }
  if (id === 'compare') {
    return { tone: palette.compare, line: 'solid', width: 2.35, opacity: 1, legendStyle: 'solid' };
  }
  const [kind, rawIndex] = id.split(':');
  const siteIndex = Math.max(0, Number.parseInt(rawIndex ?? '0', 10) || 0);
  const tone = palette.sites[siteIndex % palette.sites.length];
  if (kind === 'start') {
    return { tone, line: [4, 3], width: 2.15, opacity: 0.85, legendStyle: 'dotted' };
  }
  return { tone, line: [4, 3], width: 2.35, opacity: 1, legendStyle: 'dotted' };
}

type Curve = CurveAppearance & {
  id: CurveKey;
  label: string;
  displayLabel?: string;
  title?: string;
  points: Point[];
  fraction?: number;
};

function spectrumPoints(xs: number[] | null | undefined, ys: number[] | null | undefined, absorption: boolean): Point[] {
  if (!absorption) return pairedPoints(xs, ys);
  if (!xs?.length || !ys) return [];
  const reverse = xs[0] > xs.at(-1)!;
  const field = reverse ? [...xs].reverse() : xs;
  const signal = reverse ? [...ys].reverse() : ys;
  return pairedPoints(field, integrateFirst(field, signal));
}

const axisNumber = (x: number) => Number(x.toPrecision(5)).toString().replace('-', '−');
const fromStep = (step: Step | null, spectrum: number): Spectrum | null => step
  ? step.spectra?.find((curve) => curve.spectrumIndex === spectrum + 1) ?? (step.spectrumIndex === spectrum + 1 ? step : null) : null;

export function SpectrumPanel({
  data, step, accepted, spectrum, theme, language = 'ru', t, logs, identity, busy, showLog, lossHistory,
  startFractions, finishFractions, inputs, result, weights, iwflag, onSetIwflag,
  compareView = null, compareLabel = null, onClearCompare, seriesCount, psiAngle, taskKey, zoomKey, spectrumFiles,
}: {
  data: View | null;
  step: Step | null;
  accepted: boolean;
  spectrum: number;
  theme: Theme;
  language?: Language;
  t: Text;
  logs: { line: string; stream: string }[];
  identity: string;
  resetSignal?: number;
  busy: boolean;
  showLog: boolean; lossHistory?: LossPoint[] | null;
  startFractions: readonly number[]; finishFractions: readonly number[];
  inputs: TaskInputs | undefined; result: RunResult | null;
  weights: WeightEditorController; iwflag?: number; onSetIwflag(): void;
  compareView?: View | null;
  compareLabel?: string | null;
  onClearCompare?(): void;
  seriesCount?: number;
  psiAngle?: number | null;
  taskKey?: string;
  zoomKey?: string;
  spectrumFiles?: ReturnType<typeof resolveSpectrumSources> & { specIn?: string };
}) {
  const persistedTaskView = useViewStore((state) => (taskKey ? state.tasks[taskKey] ?? DEFAULT_TASK_VIEW : DEFAULT_TASK_VIEW));
  const [localVisible, setLocalVisible] = useState(defaultVisibility);
  const [localShowResidual, setLocalShowResidual] = useState(false);
  const [localAxisMode, setLocalAxisMode] = useState<FieldAxis>('gauss');
  const [localAbsorption, setLocalAbsorption] = useState(false);
  const [localShowComponents, setLocalComponents] = useState(false);
  const visible = taskKey ? persistedTaskView.visible : localVisible;
  const showResidual = taskKey ? persistedTaskView.showResidual : localShowResidual;
  const axisMode = taskKey ? persistedTaskView.axisMode : localAxisMode;
  const absorption = taskKey ? persistedTaskView.absorption : localAbsorption;
  const showComponents = taskKey ? persistedTaskView.showComponents : localShowComponents;
  const [rulerActive, setRulerActive] = useState(false);
  const [boxZoomActive, setBoxZoomActive] = useState(false);
  const [draggingBox, setDraggingBox] = useState(false);
  const [selectionBox, setSelectionBox] = useState<(SelectionBoxRect & { label: string }) | null>(null);
  const [markers, setMarkers] = useState<number[]>([]);
  const percent = useMemo(() => new Intl.NumberFormat(language, { minimumFractionDigits: 1, maximumFractionDigits: 1 }), [language]);
  const [showConvergence, setShowConvergence] = useState(false);
  const [logOpen, setLogOpen] = useState(false);
  const convergencePanelId = useId();
  const plotElement = useRef<HTMLDivElement>(null);
  const chart = useRef<EChartsType | null>(null);
  const log = useRef<HTMLPreElement>(null);
  const followLog = useRef(true);
  const zoomKeyRef = useRef(zoomKey);
  zoomKeyRef.current = zoomKey;
  const zoomAxisRef = useRef<{ axis: FieldAxis; fieldMin: number; fieldMax: number }>({
    axis: 'gauss',
    fieldMin: Infinity,
    fieldMax: -Infinity,
  });
  const hasPlotDataRef = useRef(false);
  const suppressZoomSave = useRef(false);
  const pendingZoomReset = useRef(false);
  const zoomHistoryRef = useRef<ZoomSnapshot[]>([]);
  const lastSettledZoomRef = useRef<ZoomSnapshot>(FULL_ZOOM_SNAPSHOT);
  const skipZoomHistoryRef = useRef(false);
  const wheelZoomTimerRef = useRef<number | null>(null);
  const prevPlot = useRef<{
    identity: string;
    zoomKey?: string;
    showResidual: boolean;
    axis: FieldAxis;
    zoomApplied: boolean;
  } | null>(null);
  const live = fromStep(step, spectrum);
  const metrics = live ?? data?.finish ?? data?.start;
  const note = solverNote(metrics?.metadata?.solver_mode, metrics?.metadata?.fit_status, language);
  const experimental = data?.experiment ?? live ?? data?.finish ?? data?.start;
  const c = compareStrings[language] ?? compareStrings.ru;
  const u = uiStrings[language] ?? uiStrings.ru;
  const isMultiSeries = (seriesCount ?? 0) > 1;
  const spectrumLossWeighted = metric(metrics, 'sse_w_sp');
  const lossWeightedLabel = isMultiSeries ? `${t.lossWeighted} · ${u.seriesScope} (${seriesCount})` : t.lossWeighted;
  const psiSuffix = psiAngle != null && Number.isFinite(psiAngle) ? ` (ψ = ${Number(psiAngle.toPrecision(4))}°)` : '';

  const handleToggleCurve = (id: CurveKey) => {
    if (taskKey) {
      useViewStore.getState().toggleCurve(taskKey, id);
    } else {
      setLocalVisible((previous) => toggleCurve(previous, id));
    }
  };
  const setShowResidual = (next: boolean) => {
    if (taskKey) {
      useViewStore.getState().patchTaskView(taskKey, { showResidual: next });
    } else {
      setLocalShowResidual(next);
    }
  };
  const setAxisMode = (next: FieldAxis) => {
    if (taskKey) {
      useViewStore.getState().patchTaskView(taskKey, { axisMode: next });
    } else {
      setLocalAxisMode(next);
    }
  };
  const setAbsorption = (next: boolean) => {
    if (zoomKey) {
      const existingZoom = useViewStore.getState().zooms[zoomKey];
      if (existingZoom && (existingZoom.minY !== undefined || existingZoom.maxY !== undefined)) {
        const fullSpan = fieldMax - fieldMin;
        const xIsFull = Number.isFinite(fullSpan) && fullSpan > 0
          && existingZoom.minGauss <= fieldMin + fullSpan * 1e-3
          && existingZoom.maxGauss >= fieldMax - fullSpan * 1e-3;
        useViewStore.getState().setZoom(zoomKey, xIsFull ? null : { minGauss: existingZoom.minGauss, maxGauss: existingZoom.maxGauss });
      }
    }
    chart.current?.dispatchAction({ type: 'dataZoom', dataZoomIndex: 1, start: 0, end: 100 });
    if (taskKey) {
      useViewStore.getState().patchTaskView(taskKey, { absorption: next });
    } else {
      setLocalAbsorption(next);
    }
  };
  const setComponents = (next: boolean) => {
    if (taskKey) {
      useViewStore.getState().patchTaskView(taskKey, { showComponents: next });
    } else {
      setLocalComponents(next);
    }
  };

  useEffect(() => {
    if (!taskKey) setLocalVisible(defaultVisibility);
    setMarkers([]);
  }, [identity, taskKey]);
  useEffect(() => {
    if (compareLabel != null) {
      if (taskKey) {
        useViewStore.getState().ensureCurveVisible(taskKey, 'compare');
      } else {
        setLocalVisible((previous) => (previous.compare ? previous : { ...previous, compare: true }));
      }
    }
  }, [compareLabel, taskKey]);
  useEffect(() => {
    if (logOpen && log.current && followLog.current) log.current.scrollTop = log.current.scrollHeight;
  }, [logs, logOpen]);

  const colors = chartPalettes[theme];
  const curveFileLabels = useMemo(() => resolveCurveFileLabels({
    specIn: spectrumFiles?.specIn,
    parIn: spectrumFiles?.startFile ?? inputs?.pars[spectrum]?.path,
    parOut: spectrumFiles?.finishFile ?? data?.finish?.path,
    fallbackExp: t.exp,
    fallbackStart: t.start,
    fallbackFinish: t.finish,
  }), [spectrumFiles?.specIn, spectrumFiles?.startFile, spectrumFiles?.finishFile, inputs?.pars, spectrum, data?.finish?.path, t.exp, t.start, t.finish]);

  const { main, residual, starts, finishes, compareEntry } = useMemo(() => {
    const start = data?.start;
    const finish = data?.finish;
    const compareActive = compareLabel != null && !!compareView && !showLog;
    const compareSource = compareActive ? (compareView.finish ?? compareView.start) : null;
    const compareResidual = compareActive ? (compareView.finish ? compareView.residualFinish : compareView.residualStart) : null;
    const m = modelingStrings[language] ?? modelingStrings.ru;
    const compareEntry: Curve | null = compareActive && compareSource ? {
      id: 'compare',
      label: `${c.compareShort} · ${compareLabel || m.baseShort}${compareView.finish ? '' : ` (${t.start})`}`,
      ...curveStyle('compare', theme),
      points: spectrumPoints(compareSource.hMod, compareSource.sModTotal, absorption),
    } : null;
    const starts: Curve[] = (start?.components ?? []).map((ys, i) => {
      const id: CurveKey = `start:${i}`;
      return {
        id,
        label: `${curveFileLabels.start} · ${i + 1}`,
        displayLabel: String(i + 1),
        title: `${curveFileLabels.start} · ${t.site} ${i + 1}`,
        ...curveStyle(id, theme),
        points: spectrumPoints(start?.hMod, ys, absorption),
        fraction: startFractions[i],
      };
    });
    const finishes: Curve[] = (finish?.components ?? []).map((ys, i) => {
      const id: CurveKey = `finish:${i}`;
      return {
        id,
        label: `${curveFileLabels.finish} · ${i + 1}`,
        displayLabel: String(i + 1),
        title: `${curveFileLabels.finish} · ${t.site} ${i + 1}`,
        ...curveStyle(id, theme),
        points: spectrumPoints(finish?.hMod, ys, absorption),
        fraction: finishFractions[i],
      };
    });
    const main: Curve[] = [
      {
        id: 'experiment',
        label: curveFileLabels.experiment,
        title: curveFileLabels.experimentTitle,
        ...curveStyle('experiment', theme),
        points: spectrumPoints(experimental?.hExp, experimental?.sExp, absorption),
      },
      {
        id: 'start',
        label: curveFileLabels.start,
        title: curveFileLabels.startTitle,
        ...curveStyle('start', theme),
        points: spectrumPoints(start?.hMod, start?.sModTotal, absorption),
      },
      {
        id: 'finish',
        label: curveFileLabels.finish,
        title: curveFileLabels.finishTitle,
        ...curveStyle('finish', theme),
        points: spectrumPoints(finish?.hMod, finish?.sModTotal, absorption),
      },
      {
        id: 'live',
        label: accepted ? t.accepted : t.live,
        ...curveStyle('live', theme),
        points: spectrumPoints(live?.hMod, live?.sModTotal, absorption),
      },
      ...(compareEntry ? [compareEntry] : []),
    ];
    const residualSources: readonly (readonly [number[] | null | undefined, (number | null)[] | null | undefined])[] = [
      [start?.hMod, data?.residualStart],
      [finish?.hMod, data?.residualFinish],
      [live?.hMod, live?.residual],
      ...(compareEntry ? [[compareSource?.hMod, compareResidual] as const] : []),
    ];
    const residual = main.slice(1).map((curve, i) => ({
      ...curve,
      line: 'solid' as const,
      legendStyle: 'solid' as const,
      points: pairedPoints(residualSources[i]?.[0], residualSources[i]?.[1]),
    }));
    return { main, residual, starts, finishes, compareEntry };
  }, [data, experimental, live, compareView, compareLabel, showLog, theme, language, t, c, accepted, absorption, startFractions, finishFractions, curveFileLabels]);

  const shown = useMemo(
    () => [...main, ...starts, ...finishes].filter((curve) => curve.points.length && visible[curve.id]),
    [main, starts, finishes, visible],
  );
  const shownResiduals = useMemo(
    () => residual.filter((curve) => curve.points.length && visible[curve.id]),
    [residual, visible],
  );
  const available = main.some((curve) => curve.points.length);
  const availableComponents = starts.length > 0 || finishes.length > 0;
  const weightProfile = weights.open ? weights.profile : null;
  const weightGrid = weights.open ? weights.grid : undefined;
  const availableWeightPlot = !!weightProfile && !!weightGrid?.length;
  const weightActions = useRef({ select: weights.selectBorder, move: weights.moveBorder, add: weights.addBorder, remove: weights.removeBorder });
  weightActions.current = { select: weights.selectBorder, move: weights.moveBorder, add: weights.addBorder, remove: weights.removeBorder };
  const visiblePlot = (available && shown.length > 0) || availableWeightPlot;
  const [fieldMin, fieldMax] = useMemo(() => {
    let low = Infinity;
    let high = -Infinity;
    for (const curve of main) for (const [field] of curve.points) {
      low = Math.min(low, field);
      high = Math.max(high, field);
    }
    for (const field of [weightGrid?.[0], weightGrid?.at(-1)]) {
      if (field !== undefined) { low = Math.min(low, field); high = Math.max(high, field); }
    }
    return [low, high];
  }, [main, weightGrid]);
  const axis: FieldAxis = axisMode === 'mt' ? 'mt' : 'gauss';
  const fieldLabel = axis === 'mt' ? t.fieldMilliTesla : t.field;
  const signalLabel = absorption ? t.absorptionUnit : t.intensity;
  const residualLabel = absorption ? t.derivativeResidual : `${t.residualUnit} · Exp − Mod`;
  zoomAxisRef.current = { axis, fieldMin, fieldMax };
  const distance = markers.length === 2 ? measureField(markers[0], markers[1]) : undefined;
  const fieldUnit = axis === 'mt' ? t.milliTesla : t.gauss;
  const windowOverlay = useMemo(() => {
    if (!Number.isFinite(fieldMin) || !Number.isFinite(fieldMax)) {
      return fieldWindowOverlays(undefined, 0, 0);
    }
    const toDisp = (field: number) => displayField(field, axis);
    const endpoints = [toDisp(fieldMin), toDisp(fieldMax)].sort((a, b) => a - b);
    let [xmin, xmax] = endpoints;
    if (xmin === xmax) {
      const margin = axis === 'mt' ? 0.1 : 1;
      xmin -= margin;
      xmax += margin;
    }
    const bounds = data?.fieldWindow?.map(toDisp);
    return fieldWindowOverlays(bounds, xmin, xmax);
  }, [data?.fieldWindow, fieldMin, fieldMax, axis]);
  const fieldWindowTooltip = useMemo(() => {
    if (data?.fieldWindow?.length !== 2) return undefined;
    const formatted = data.fieldWindow.map((field) => formatScientific(displayField(field, axis), 6));
    return `${formatted.join(' – ')} ${fieldUnit}`;
  }, [data?.fieldWindow, axis, fieldUnit]);

  useEffect(() => {
    if (!plotElement.current) return;
    hasPlotDataRef.current = false;
    const instance = init(plotElement.current, undefined, { renderer: 'canvas' });
    chart.current = instance;
    const handleDataZoom = () => {
      if (suppressZoomSave.current || !hasPlotDataRef.current) return;
      const currentZoomKey = zoomKeyRef.current;
      if (!currentZoomKey) return;
      const currentOption = instance.getOption() as { dataZoom?: DataZoomComponentOption[] } | undefined;
      const zoomX = currentOption?.dataZoom?.[0];
      const zoomY = currentOption?.dataZoom?.[1];
      if (!zoomX) return;

      const yFull = !zoomY
        || (typeof zoomY.start === 'number' && typeof zoomY.end === 'number' && zoomY.start <= 0.01 && zoomY.end >= 99.99);
      let yRange: { minY: number; maxY: number } | undefined;
      if (!yFull && zoomY && typeof zoomY.startValue === 'number' && typeof zoomY.endValue === 'number'
          && Number.isFinite(zoomY.startValue) && Number.isFinite(zoomY.endValue)) {
        const lowY = Math.min(zoomY.startValue, zoomY.endValue);
        const highY = Math.max(zoomY.startValue, zoomY.endValue);
        if (highY - lowY > 1e-12) yRange = { minY: lowY, maxY: highY };
      }

      const { axis: currentAxis, fieldMin: lowField, fieldMax: highField } = zoomAxisRef.current;
      const fullSpan = highField - lowField;
      let xFull = typeof zoomX.start === 'number' && typeof zoomX.end === 'number' && zoomX.start <= 0.01 && zoomX.end >= 99.99;
      let gaussLimits: [number, number] | null = null;
      if (!xFull) {
        let startVal = typeof zoomX.startValue === 'number' && Number.isFinite(zoomX.startValue) ? zoomX.startValue : NaN;
        let endVal = typeof zoomX.endValue === 'number' && Number.isFinite(zoomX.endValue) ? zoomX.endValue : NaN;
        if (!Number.isFinite(startVal) || !Number.isFinite(endVal)) {
          if (typeof zoomX.start === 'number' && typeof zoomX.end === 'number' && Number.isFinite(lowField) && Number.isFinite(highField)) {
            const dispBounds = [displayField(lowField, currentAxis), displayField(highField, currentAxis)].sort((a, b) => a - b);
            const dispSpan = dispBounds[1] - dispBounds[0];
            if (Number.isFinite(dispSpan) && dispSpan > 0) {
              startVal = dispBounds[0] + dispSpan * (zoomX.start / 100);
              endVal = dispBounds[0] + dispSpan * (zoomX.end / 100);
            }
          }
        }
        if (Number.isFinite(startVal) && Number.isFinite(endVal)) {
          const sorted = [
            physicalField(startVal, currentAxis),
            physicalField(endVal, currentAxis),
          ].sort((a, b) => a - b);
          if (sorted.every(Number.isFinite) && sorted[0] < sorted[1]) {
            if (Number.isFinite(fullSpan) && fullSpan > 0
                && sorted[0] <= lowField + fullSpan * 1e-3
                && sorted[1] >= highField - fullSpan * 1e-3) {
              xFull = true;
            } else {
              gaussLimits = [sorted[0], sorted[1]];
            }
          }
        }
      }

      if (xFull && !yRange) {
        useViewStore.getState().setZoom(currentZoomKey, null);
      } else {
        const xBounds = gaussLimits ?? (Number.isFinite(lowField) && Number.isFinite(highField) && lowField < highField
          ? [lowField, highField] as [number, number]
          : null);
        if (xBounds) {
          useViewStore.getState().setZoom(currentZoomKey, {
            minGauss: xBounds[0],
            maxGauss: xBounds[1],
            ...(yRange ?? {}),
          });
        }
      }

      const currentSnap = readChartZoomSnapshot(instance, currentAxis, lowField, highField);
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
    observer.observe(plotElement.current);
    return () => {
      if (wheelZoomTimerRef.current !== null) {
        window.clearTimeout(wheelZoomTimerRef.current);
        wheelZoomTimerRef.current = null;
      }
      instance.off('datazoom', handleDataZoom);
      observer.disconnect();
      instance.dispose();
      chart.current = null;
      hasPlotDataRef.current = false;
      prevPlot.current = null;
    };
  }, [identity]);

  useEffect(() => {
    const instance = chart.current;
    if (!instance) return;
    const previous = prevPlot.current;
    const identityChanged = previous !== null && previous.identity !== identity;
    const zoomKeyChanged = previous !== null && previous.zoomKey !== zoomKey;
    const contextChanged = previous === null || identityChanged || zoomKeyChanged;
    const layoutSwitched = previous !== null && previous.showResidual !== showResidual;
    const axisChanged = previous !== null && previous.axis !== axis;
    const resetZoomPending = pendingZoomReset.current;
    pendingZoomReset.current = false;
    if (contextChanged) {
      zoomHistoryRef.current = [];
      if (wheelZoomTimerRef.current !== null) {
        window.clearTimeout(wheelZoomTimerRef.current);
        wheelZoomTimerRef.current = null;
      }
      const restored = zoomKey ? useViewStore.getState().zooms[zoomKey] : undefined;
      lastSettledZoomRef.current = restored
        ? {
            x: Number.isFinite(restored.minGauss) && Number.isFinite(restored.maxGauss) && restored.maxGauss > restored.minGauss
              ? [restored.minGauss, restored.maxGauss]
              : null,
            y: restored.minY !== undefined && restored.maxY !== undefined && restored.maxY > restored.minY
              ? [restored.minY, restored.maxY]
              : null,
          }
        : FULL_ZOOM_SNAPSHOT;
    }
    const shouldRestoreZoom = !resetZoomPending && visiblePlot && (contextChanged || !previous?.zoomApplied);
    const nextZoomApplied = resetZoomPending || contextChanged
      ? visiblePlot
      : (previous?.zoomApplied ?? false) || visiblePlot;
    prevPlot.current = { identity, zoomKey, showResidual, axis, zoomApplied: nextZoomApplied };

    const toDisplay = (field: number) => displayField(field, axis);
    let preservedZoom: Pick<DataZoomComponentOption, 'startValue' | 'endValue'> | undefined;
    let preservedYZoom: Pick<DataZoomComponentOption, 'startValue' | 'endValue'> | undefined;
    if (previous && !contextChanged && !shouldRestoreZoom && !resetZoomPending && axisChanged) {
      const currentOption = instance.getOption() as { dataZoom?: DataZoomComponentOption[] } | undefined;
      const zoom = currentOption?.dataZoom?.[0];
      if (zoom && ((zoom.start ?? 0) > 0 || (zoom.end ?? 100) < 100) &&
          typeof zoom.startValue === 'number' && typeof zoom.endValue === 'number') {
        const limits = [zoom.startValue, zoom.endValue]
          .map((value) => toDisplay(physicalField(value, previous.axis)))
          .sort((a, b) => a - b);
        if (limits.every(Number.isFinite) && limits[0] < limits[1]) {
          preservedZoom = { startValue: limits[0], endValue: limits[1] };
        }
      }
      const zoomY = currentOption?.dataZoom?.[1];
      if (zoomY && ((zoomY.start ?? 0) > 0.01 || (zoomY.end ?? 100) < 99.99)
          && typeof zoomY.startValue === 'number' && typeof zoomY.endValue === 'number') {
        const yLow = Math.min(zoomY.startValue, zoomY.endValue);
        const yHigh = Math.max(zoomY.startValue, zoomY.endValue);
        if (Number.isFinite(yLow) && Number.isFinite(yHigh) && yHigh - yLow > 1e-12) {
          preservedYZoom = { startValue: yLow, endValue: yHigh };
        }
      }
    }
    const storedZoom = shouldRestoreZoom && zoomKey ? useViewStore.getState().zooms[zoomKey] : undefined;
    let restoredZoom: Pick<DataZoomComponentOption, 'startValue' | 'endValue'> | undefined;
    let restoredYZoom: Pick<DataZoomComponentOption, 'startValue' | 'endValue'> | undefined;
    if (storedZoom && Number.isFinite(fieldMin) && Number.isFinite(fieldMax)
        && storedZoom.maxGauss > fieldMin && storedZoom.minGauss < fieldMax) {
      const limits = [storedZoom.minGauss, storedZoom.maxGauss]
        .map((value) => toDisplay(value))
        .sort((a, b) => a - b);
      if (limits.every(Number.isFinite) && limits[0] < limits[1]) {
        restoredZoom = { startValue: limits[0], endValue: limits[1] };
      }
      if (typeof storedZoom.minY === 'number' && typeof storedZoom.maxY === 'number'
          && Number.isFinite(storedZoom.minY) && Number.isFinite(storedZoom.maxY)
          && storedZoom.maxY - storedZoom.minY > 1e-12) {
        restoredYZoom = { startValue: storedZoom.minY, endValue: storedZoom.maxY };
      }
    }
    const zoomOption: Pick<DataZoomComponentOption, 'start' | 'end' | 'startValue' | 'endValue'> | undefined =
      shouldRestoreZoom ? restoredZoom : preservedZoom;
    const yZoomOption: Pick<DataZoomComponentOption, 'start' | 'end' | 'startValue' | 'endValue'> | undefined =
      shouldRestoreZoom ? restoredYZoom : preservedYZoom;

    const endpoints = [toDisplay(fieldMin), toDisplay(fieldMax)].sort((a, b) => a - b);
    let [xmin, xmax] = endpoints;
    if (xmin === xmax) {
      const margin = axis === 'mt' ? 0.1 : 1;
      xmin -= margin;
      xmax += margin;
    }

    const tooltipSignalCurves: TooltipCurve[] = shown.map((curve) => ({
      label: curve.label,
      tone: curve.tone,
      points: curve.points.map(([field, value]): Point => [toDisplay(field), value]),
    }));
    const tooltipResidualCurves: TooltipCurve[] = showResidual
      ? shownResiduals.map((curve) => ({
        label: curve.label,
        tone: curve.tone,
        points: curve.points.map(([field, value]): Point => [toDisplay(field), value]),
      }))
      : [];

    const series: LineSeriesOption[] = showResidual
      ? [...shown.map((curve, i) => asLine(curve, 0, tooltipSignalCurves[i].points)), ...shownResiduals.map((curve, i) => asLine(curve, 1, tooltipResidualCurves[i].points))]
      : shown.map((curve, i) => asLine(curve, 0, tooltipSignalCurves[i].points));

    if (shown.length) {
      series[0].markArea = { data: [] };
      series[0].markLine = { data: [] };
    }
    if (!weightProfile && shown.length && windowOverlay.excludedAreas.length) {
      series[0].markArea = {
        silent: true,
        itemStyle: { color: colors.window },
        label: { show: false },
        data: windowOverlay.excludedAreas.map(([startX, endX]) => [{ xAxis: startX }, { xAxis: endX }]),
      };
    }
    const boundaryLines = !weightProfile ? windowOverlay.boundaryLines : [];
    if (shown.length && (boundaryLines.length || markers.length)) {
      series[0].markLine = buildSpectrumMarkLine(boundaryLines, markers, toDisplay, colors);
    }
    if (showResidual && shownResiduals.length) {
      series[shown.length].markLine = {
        silent: true,
        symbol: 'none',
        label: { show: false },
        lineStyle: { color: colors.rule, type: 'solid' },
        data: [{ yAxis: 0 }],
      };
    }

    if (weightProfile && weightGrid?.length) {
      series.push(weightOverlaySeries({
        profile: weightProfile, grid: weightGrid, theme, selectedBorder: weights.selectedBorder, toDisplay,
      }));
    }

    const xMinValue = Number.isFinite(xmin) ? xmin : 'dataMin';
    const xMaxValue = Number.isFinite(xmax) ? xmax : 'dataMax';
    const gridIndices = showResidual ? [0, 1] : [0];
    const bottomAxisIndex = showResidual ? 1 : 0;

    const hideAxisPointer = boxZoomActive || draggingBox;
    const hideTooltipContent = hideAxisPointer || rulerActive;

    const { fontFamily } = getComputedStyle(instance.getDom());
    const xAxis: XAXisComponentOption[] = gridIndices.map((gridIndex) => ({
      gridIndex,
      type: 'value',
      scale: true,
      min: xMinValue,
      max: xMaxValue,
      splitNumber: 5,
      name: gridIndex === bottomAxisIndex ? fieldLabel : '',
      nameLocation: 'middle',
      nameGap: 30,
      nameTextStyle: { color: colors.ink, fontSize: 14, fontFamily },
      axisLine: { lineStyle: { color: colors.rule } },
      axisTick: { show: gridIndex === bottomAxisIndex },
      axisLabel: {
        show: gridIndex === bottomAxisIndex,
        color: colors.ink,
        fontSize: 13,
        fontFamily,
        hideOverlap: true,
        formatter: (field: number) => axisNumber(field),
      },
      axisPointer: {
        show: !hideAxisPointer,
        type: hideAxisPointer ? 'none' : 'line',
        snap: false,
        label: { show: false },
      },
      splitLine: { show: false },
    }));

    const yAxis: YAXisComponentOption[] = gridIndices.map((gridIndex) => ({
      gridIndex,
      type: 'value',
      scale: gridIndex === 0,
      name: gridIndex === 0 ? signalLabel : residualLabel,
      nameLocation: 'end',
      nameGap: 6,
      nameTextStyle: { color: colors.ink, fontSize: 14, fontFamily, align: 'left', verticalAlign: 'bottom' },
      splitNumber: gridIndex === 0 ? 5 : 3,
      axisLine: { show: true, lineStyle: { color: colors.rule } },
      axisTick: { show: false },
      axisLabel: { color: colors.ink, fontSize: 13, fontFamily, hideOverlap: true, formatter: axisNumber },
      axisPointer: { show: false },
      splitLine: { lineStyle: { color: colors.grid } },
    }));

    const grid: GridComponentOption[] = showResidual
      ? [
          { left: 74, right: 18, top: 26, bottom: '42%' },
          { left: 74, right: 18, top: '66%', bottom: 52 },
        ]
      : [{ left: 74, right: 18, top: 26, bottom: 52 }];

    const options: PlotOptions = {
      animation: false,
      textStyle: { fontFamily, color: colors.ink },
      grid,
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
        backgroundColor: colors.background,
        borderColor: colors.rule,
        textStyle: { color: colors.foreground, fontSize: 13, fontFamily },
        formatter: spectrumTooltip(
          fieldLabel,
          signalLabel,
          residualLabel,
          axis,
          tooltipSignalCurves,
          tooltipResidualCurves,
        ),
      },
      axisPointer: {
        show: !hideAxisPointer,
        type: hideAxisPointer ? 'none' : 'line',
        snap: false,
        label: { show: false },
        link: showResidual ? [{ xAxisIndex: [0, 1] }] : [],
        lineStyle: { color: colors.rule },
      },
      xAxis,
      yAxis,
      dataZoom: [
        {
          id: 'field-zoom',
          type: 'inside',
          xAxisIndex: gridIndices,
          filterMode: 'none',
          zoomOnMouseWheel: true,
          moveOnMouseMove: !boxZoomActive,
          ...(zoomOption ?? {}),
        },
        {
          id: 'signal-zoom',
          type: 'inside',
          yAxisIndex: 0,
          filterMode: 'none',
          zoomOnMouseWheel: false,
          moveOnMouseMove: !boxZoomActive,
          ...(yZoomOption ?? {}),
        },
      ],
      series,
    };

    suppressZoomSave.current = true;
    try {
      if (contextChanged || shouldRestoreZoom || axisChanged || resetZoomPending) {
        instance.setOption(options, { notMerge: true, lazyUpdate: !weightProfile && !shouldRestoreZoom });
      } else {
        const replaceMerge = layoutSwitched ? ['grid', 'xAxis', 'yAxis', 'series', 'tooltip'] : ['series', 'tooltip'];
        instance.setOption(options, { replaceMerge, lazyUpdate: !weightProfile && !rulerActive });
      }
    } finally {
      suppressZoomSave.current = false;
    }
    if (hideTooltipContent) {
      instance.dispatchAction({ type: 'hideTip' });
    }
    if (hideAxisPointer) {
      instance.dispatchAction({ type: 'updateAxisPointer', currTrigger: 'leave' });
    }
    hasPlotDataRef.current = visiblePlot;
  }, [data, fieldMin, fieldMax, shown, shownResiduals, showResidual, identity, zoomKey, visiblePlot, colors, axis, fieldLabel, signalLabel, residualLabel, markers,
    windowOverlay, weightProfile, weightGrid, theme, weights.selectedBorder, boxZoomActive, draggingBox, rulerActive]);

  useEffect(() => {
    const instance = chart.current;
    if (!instance || !weightProfile || !weightGrid?.length) return;
    return attachWeightOverlayDrag(instance, {
      profile: weightProfile, grid: weightGrid, theme, selectedBorder: weights.selectedBorder,
      canEdit: weights.canEdit,
      selectBorder: (index) => weightActions.current.select(index),
      moveBorder: (index, field) => weightActions.current.move(index, field),
      toDisplay: (field) => displayField(field, axis),
      fromDisplay: (field) => physicalField(field, axis),
    });
  }, [weightProfile, weightGrid, weights.selectedBorder, weights.canEdit, theme, identity, axis, showResidual]);

  useEffect(() => {
    const instance = chart.current;
    const canMark = rulerActive && available && !weights.open;
    if (!instance || (!canMark && !weights.canAddBorder)) return;
    const surface = instance.getZr();
    const fieldAt = (x: number, y: number) => {
      if (!instance.containPixel({ gridIndex: 0 }, [x, y])) return NaN;
      const coordinate = instance.convertFromPixel({ xAxisIndex: 0 }, x);
      return typeof coordinate === 'number' ? physicalField(coordinate, axis) : NaN;
    };
    // ZRender can discard a click when zoom, split residual grids, or hover changes
    // the underlying graphic between press and release. Use DOM coordinates directly.
    const element = instance.getDom();
    let press: [number, number] | null = null;
    function plotPosition(event: MouseEvent): [number, number] {
      const bounds = element.getBoundingClientRect();
      return [event.clientX - bounds.left, event.clientY - bounds.top];
    }
    function nearPress(event: MouseEvent) {
      return press && Math.hypot(event.clientX - press[0], event.clientY - press[1]) <= 4;
    }
    function clearPress() { press = null; }
    function pointerDown(event: PointerEvent) {
      clearPress();
      if (!event.isPrimary || event.button !== 0) return;
      if (canMark) {
        if (event.shiftKey) return;
        const [x, y] = plotPosition(event);
        if (!Number.isFinite(fieldAt(x, y))) return;
        press = [event.clientX, event.clientY];
        return;
      }
      if (!event.shiftKey) return;
      const [x, y] = plotPosition(event);
      if (!Number.isFinite(fieldAt(x, y)) || surface.findHover(x, y)?.target?.draggable) return;
      press = [event.clientX, event.clientY];
    }
    function pointerMove(event: PointerEvent) {
      if (press && !nearPress(event)) clearPress();
    }
    function click(event: MouseEvent) {
      const place = nearPress(event) && (canMark ? !event.shiftKey : event.shiftKey);
      clearPress();
      if (!place) return;
      const [x, y] = plotPosition(event);
      const field = fieldAt(x, y);
      if (!Number.isFinite(field)) return;
      if (canMark) {
        setMarkers((previous) => previous.length === 1 ? [previous[0], field] : [field]);
        return;
      }
      if (!surface.findHover(x, y)?.target?.draggable) weightActions.current.add(field);
    }
    const listeners = new AbortController();
    const options = { signal: listeners.signal };
    element.addEventListener('pointerdown', pointerDown, options);
    element.addEventListener('pointermove', pointerMove, options);
    element.addEventListener('pointerleave', clearPress, options);
    element.addEventListener('pointercancel', clearPress, options);
    element.addEventListener('click', click, options);
    return () => { listeners.abort(); };
  }, [rulerActive, available, identity, axis, weights.open, weights.canAddBorder]);

  useEffect(() => {
    const instance = chart.current;
    const canDeleteWeight = weights.open && weights.canEdit && !!weightProfile?.borders.length;
    const canDeleteMarker = markers.length > 0;
    const canUndoZoom = visiblePlot;
    if (!instance || (!canDeleteWeight && !canDeleteMarker && !canUndoZoom)) return;
    const element = instance.getDom();

    function onContextMenu(event: MouseEvent) {
      const bounds = element.getBoundingClientRect();
      const x = event.clientX - bounds.left;
      const y = event.clientY - bounds.top;
      if (!instance!.containPixel({ gridIndex: 0 }, [x, y])) return;

      if (canDeleteWeight && weightProfile) {
        const borderPixels = weightProfile.borders.map((field) => {
          const px = instance!.convertToPixel({ xAxisIndex: 0 }, displayField(field, axis));
          return typeof px === 'number' ? px : NaN;
        });
        const hit = findNearestMarkerIndex(x, borderPixels, 18);
        if (hit >= 0) {
          event.preventDefault();
          weightActions.current.remove(hit);
          return;
        }
      }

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
          const current = readChartZoomSnapshot(instance!, axis, zoomAxisRef.current.fieldMin, zoomAxisRef.current.fieldMax);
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
  }, [identity, axis, markers, rulerActive, weights.open, weights.canEdit, weightProfile, boxZoomActive, visiblePlot]);

  useEffect(() => {
    const instance = chart.current;
    if (!instance || !visiblePlot) return;
    const element = instance.getDom();
    const surface = instance.getZr();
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
      const shiftBox = event.shiftKey && !weights.canAddBorder && !rulerActive;
      if (!boxZoomActive && !shiftBox) return;
      const bounds = element.getBoundingClientRect();
      const x = event.clientX - bounds.left;
      const y = event.clientY - bounds.top;
      if (!instance!.containPixel({ gridIndex: 0 }, [x, y])) return;
      if (surface.findHover(x, y)?.target?.draggable) return;
      event.preventDefault();
      event.stopPropagation();
      instance!.dispatchAction({ type: 'hideTip' });
      instance!.dispatchAction({ type: 'updateAxisPointer', currTrigger: 'leave' });
      dragStart = { x, y };
      dragRect = buildSelectionBox(dragStart, dragStart, spectrumGridBounds(bounds.width, bounds.height, showResidual));
      setDraggingBox(true);
      setSelectionBox({ ...dragRect, label: '' });
    }

    function onPointerMove(event: PointerEvent) {
      if (!dragStart) return;
      instance!.dispatchAction({ type: 'hideTip' });
      const bounds = element.getBoundingClientRect();
      const current = { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
      const rect = buildSelectionBox(dragStart, current, spectrumGridBounds(bounds.width, bounds.height, showResidual));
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
        const { fieldMin: lowField, fieldMax: highField } = zoomAxisRef.current;
        const beforeSnap = readChartZoomSnapshot(instance!, axis, lowField, highField);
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
      if (rulerActive || weights.open) return;
      const bounds = element.getBoundingClientRect();
      const x = event.clientX - bounds.left;
      const y = event.clientY - bounds.top;
      if (!instance!.containPixel({ gridIndex: 0 }, [x, y])) return;
      zoomHistoryRef.current = [];
      lastSettledZoomRef.current = FULL_ZOOM_SNAPSHOT;
      if (wheelZoomTimerRef.current !== null) {
        window.clearTimeout(wheelZoomTimerRef.current);
        wheelZoomTimerRef.current = null;
      }
      const currentZoomKey = zoomKeyRef.current;
      if (currentZoomKey) useViewStore.getState().setZoom(currentZoomKey, null);
      skipZoomHistoryRef.current = true;
      try {
        instance!.dispatchAction({
          type: 'dataZoom',
          batch: [
            { dataZoomIndex: 0, start: 0, end: 100 },
            { dataZoomIndex: 1, start: 0, end: 100 },
          ],
        });
      } finally {
        skipZoomHistoryRef.current = false;
      }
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
  }, [boxZoomActive, visiblePlot, identity, axis, showResidual, rulerActive, weights.open, weights.canAddBorder, t.gauss, t.milliTesla]);

  function resetPlotZoom() {
    zoomHistoryRef.current = [];
    lastSettledZoomRef.current = FULL_ZOOM_SNAPSHOT;
    if (wheelZoomTimerRef.current !== null) {
      window.clearTimeout(wheelZoomTimerRef.current);
      wheelZoomTimerRef.current = null;
    }
    if (zoomKey) useViewStore.getState().setZoom(zoomKey, null);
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
  }

  function handleResetView() {
    if (axis !== 'gauss') pendingZoomReset.current = true;
    if (taskKey) {
      useViewStore.getState().resetTaskView(taskKey, zoomKey);
    } else {
      if (zoomKey) useViewStore.getState().setZoom(zoomKey, null);
      setLocalVisible(defaultVisibility);
      setLocalShowResidual(false);
      setLocalAxisMode('gauss');
      setLocalAbsorption(false);
      setLocalComponents(false);
    }
    setMarkers([]);
    setBoxZoomActive(false);
    resetPlotZoom();
  }

  function curveToggle(curve: Curve) {
    const fraction = curve.fraction === undefined ? undefined : `${percent.format(curve.fraction)}\u202f%`;
    const baseTitle = curve.title ?? curve.label;
    return <label className="curve-toggle" key={curve.id} data-curve-id={curve.id}
      title={fraction ? `${baseTitle} · ${curve.fraction!.toPrecision(6)}% · ${t.spinFractionHint}` : baseTitle}>
      <input
        type="checkbox"
        aria-label={curve.displayLabel ? [baseTitle, fraction].filter(Boolean).join(' · ') : undefined}
        checked={!!visible[curve.id] && curve.points.length > 0}
        disabled={!curve.points.length}
        onChange={() => handleToggleCurve(curve.id)}
      />
      <span
        className="line-key"
        data-line={curve.legendStyle}
        style={{
          color: curve.tone,
          borderTopColor: curve.tone,
          borderTopStyle: curve.legendStyle,
          borderTopWidth: curve.legendStyle === 'dotted' ? 3 : 2.5,
          opacity: curve.opacity,
          width: curve.legendStyle === 'dashed' ? 22 : 18,
        }}
      />
      <span className="curve-name">{curve.displayLabel ?? curve.label}</span>
      {fraction && <span className="spin-fraction">{fraction}</span>}
    </label>;
  }

  return <section className="spectrum-panel" aria-label={t.spectrum}>
    <header className="panel-title spectrum-tools">
      <div className="field-axis-control">
        <div className="segmented" aria-label={t.field}>
          {([['gauss', t.gauss], ['mt', t.milliTesla]] as const).map(([unit, label]) => <button
            key={unit} type="button" aria-pressed={axis === unit}
            title={label} onClick={() => setAxisMode(unit)}>{label}</button>)}
        </div>
      </div>
      <div className="spectrum-modes">
        <button type="button" className="button subtle" aria-pressed={weights.open} disabled={!weights.grid.length}
          onClick={() => { weights.setOpen(!weights.open); if (!weights.open) { setRulerActive(false); setBoxZoomActive(false); } }}>{t.weights}</button>
        <button
          type="button"
          className="residual-toggle"
          aria-pressed={showResidual}
          title={t.residualMethod}
          onClick={() => setShowResidual(!showResidual)}
        >
          {t.showResidual}
        </button>
      </div>
      <div className="spectrum-actions">
        <SpectrumTools t={t} available={available} absorption={absorption} ruler={rulerActive} weightsOpen={weights.open}
          toggleAbsorption={() => setAbsorption(!absorption)}
          toggleRuler={() => { setRulerActive((previous) => { if (!previous) setBoxZoomActive(false); return !previous; }); }} />
        <button
          type="button"
          className="icon-btn"
          data-testid="box-zoom-toggle"
          aria-pressed={boxZoomActive}
          title={u.boxZoomHint}
          aria-label={u.boxZoom}
          disabled={!visiblePlot}
          onClick={() => setBoxZoomActive((previous) => { if (!previous) setRulerActive(false); return !previous; })}
        >
          <ScanSearch size={16} />
        </button>
        <button
          type="button"
          className="icon-btn"
          data-testid="reset-zoom-btn"
          title={t.resetZoom}
          aria-label={t.resetZoom}
          disabled={!visiblePlot}
          onClick={resetPlotZoom}
        >
          <RotateCcw size={16} />
        </button>
      </div>
      <SpectrumExport chart={chart} language={language} background={colors.background} spectrum={spectrum}
        inputs={inputs} result={result} view={data}
        startFractions={spectrumFiles?.differentStart ? [] : startFractions}
        finishFractions={spectrumFiles?.differentResult ? [] : finishFractions} />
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
      <Metric
        testId="metric-loss-weighted"
        name={lossWeightedLabel}
        value={formatScientific(metric(metrics, 'sse_w'), 5)}
        tooltip={getMetricTooltip('lossWeighted', language)}
      />
      {isMultiSeries && spectrumLossWeighted !== undefined && (
        <Metric
          testId="metric-spectrum-loss"
          name={`${t.lossWeighted} · ${u.spectrumScope} ${spectrum + 1}/${seriesCount}${psiSuffix}`}
          value={formatScientific(spectrumLossWeighted, 5)}
        />
      )}
      <Metric
        name={t.loss}
        value={formatScientific(metric(metrics, 'sse_unw'), 5)}
        tooltip={getMetricTooltip('loss', language)}
      />
      <Metric
        name={t.deltaLossWeighted}
        value={formatScientific(deltaSse(data?.start, data?.finish), 5)}
        tooltip={getMetricTooltip('deltaLossWeighted', language)}
      />
      {step && <Metric name={t.iteration} value={String(step.iteration)} title={step.evaluations > 0 ? `${t.evaluations} ${step.evaluations}` : undefined} />}
    </div>
    {note && <p className="solver-note">{t.mode} · {note}</p>}
    <div className="spectrum-plot">
      <div
        ref={plotElement}
        className="chart"
        data-ruler={rulerActive || undefined}
        data-box-zoom={boxZoomActive || undefined}
        data-dragging-box={selectionBox ? 'true' : undefined}
        role="img"
        aria-label={showResidual ? `${signalLabel}, ${residualLabel}, ${fieldLabel}` : `${signalLabel}, ${fieldLabel}`}
        style={{ visibility: visiblePlot ? 'visible' : 'hidden' }}
      />
      {selectionBox && (selectionBox.width >= 3 || selectionBox.height >= 3) && (
        <div
          className="box-zoom-rect"
          data-testid="box-zoom-rect"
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
      {!visiblePlot && <div className="chart-empty"><OdfrLogo size={42} />
        <strong>{available ? t.noCurvesSelected : busy ? t.busy : t.noSpectrum}</strong>
        {!available && !busy && <span>{t.noSpectrumHint}</span>}
      </div>}
    </div>
    <WeightEditorBar editor={weights} language={language} iwflag={iwflag} onSetIwflag={onSetIwflag} />
    <div className="legend">
      <div className="curve-options">
        {main.filter((curve) => curve.id !== 'compare' && (curve.id !== 'live' || curve.points.length)).map(curveToggle)}
        {compareEntry && compareEntry.points.length > 0 && (
          <span className="compare-legend-item">
            {curveToggle(compareEntry)}
            <button
              type="button"
              className="icon-btn compare-dismiss"
              data-testid="clear-compare-legend"
              aria-label={c.clearCompare}
              title={c.clearCompare}
              onClick={onClearCompare}
            >
              <X size={13} />
            </button>
          </span>
        )}
        {spectrumFiles?.differentStart && (
          <span className="saved-curve-notice" data-testid="previous-start" title={spectrumFiles.startDat}>
            {spectrumFiles.unknownStart ? u.unknownStart : u.previousStart}
          </span>
        )}
        {!weightProfile && windowOverlay.active && <span className="field-key" title={fieldWindowTooltip}>{t.fieldWindow}</span>}
      </div>
      <div className="legend-actions">
        {availableComponents && (
          <button type="button" className="button subtle" onClick={() => setComponents(!showComponents)} aria-expanded={showComponents}>
            <ChevronDown size={14} style={showComponents ? { transform: 'rotate(180deg)' } : undefined} />
            {showComponents ? t.hideComponents : t.components}
          </button>
        )}
        <button
          type="button"
          className="button subtle"
          data-testid="reset-view-btn"
          title={u.resetViewHint}
          aria-label={u.resetView}
          onClick={handleResetView}
        >
          <RotateCcw size={13} />
          {u.resetView}
        </button>
        <button
          type="button"
          className="button subtle convergence-toggle"
          data-testid="convergence-toggle"
          aria-expanded={showConvergence}
          aria-controls={convergencePanelId}
          onClick={() => setShowConvergence((previous) => !previous)}
        >
          <TrendingDown size={13} />
          {t.convergence}
        </button>
      </div>
      {showComponents && availableComponents && <div className="component-options">
        {starts.length > 0 && <div data-component-group="start">
          <strong title={curveFileLabels.startTitle}>{curveFileLabels.start}</strong>
          <div className="component-sites">{starts.map(curveToggle)}</div>
        </div>}
        {finishes.length > 0 && <div data-component-group="finish">
          <strong title={curveFileLabels.finishTitle}>{curveFileLabels.finish}</strong>
          <div className="component-sites">{finishes.map(curveToggle)}</div>
        </div>}
      </div>}
    </div>
    {showConvergence && (lossHistory?.length
      ? <ConvergenceChart id={convergencePanelId} points={lossHistory} theme={theme} language={language} onClose={() => setShowConvergence(false)} />
      : <section id={convergencePanelId} className="convergence-chart convergence-empty" aria-label={u.fitConvergence}>
          <header>
            <span>{u.fitConvergence}</span>
            <button
              type="button"
              className="convergence-close"
              data-testid="convergence-close"
              aria-label={u.closeConvergence}
              title={u.closeConvergence}
              onClick={() => setShowConvergence(false)}
            >
              <X size={13} />
            </button>
          </header>
          <p className="fit-empty-meta">{t.noConvergence}</p>
        </section>)}
    {!!data?.issues?.length && <ul className="notice-list">{data.issues.map((issue, i) => <li key={i}>{issue}</li>)}</ul>}
    <details className="log-drawer" open={logOpen} onToggle={(e) => {
      if (e.currentTarget.open && !logOpen) followLog.current = true;
      setLogOpen(e.currentTarget.open);
    }}>
      <summary><Terminal size={15} />{t.log}{logs.length > 0 && <span className="code">{logs.length}</span>}</summary>
      {!!logs.length && <button type="button" className="icon-btn copy-log" aria-label={t.copy} title={t.copy}
        onClick={() => void navigator.clipboard.writeText(logs.map((item) => item.line).join('\n'))}><Copy size={14} /></button>}
      <pre ref={log} className="run-log" onScroll={(e) => {
        const node = e.currentTarget;
        followLog.current = node.scrollHeight - node.scrollTop - node.clientHeight < 40;
      }}>{logs.length ? logs.map((item, i) => <span key={i} data-stream={item.stream}>
        {item.stream === 'stdout' || item.stream === 'stderr' ? formatSolverLogLine(item.line, t.nonNumericValue) : item.line}{'\n'}
      </span>) : t.noLog}</pre>
    </details>
  </section>;
}

function Metric({ name, value, tooltip, title, testId }: {
  name: string; value: string; tooltip?: TooltipEntry; title?: string; testId?: string;
}) {
  if (!tooltip) {
    return <div title={title} data-testid={testId}><span>{name}</span><strong>{value}</strong></div>;
  }
  return <div data-testid={testId}>
    <InfoTooltip entry={tooltip}>
      <span style={{ display: 'grid', gap: 1 }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          {name}
          <Info size={12} aria-hidden="true" style={{ opacity: 0.72, flexShrink: 0 }} />
        </span>
        <strong>{value}</strong>
      </span>
    </InfoTooltip>
  </div>;
}

type TooltipCurve = {
  label: string;
  tone: string;
  points: Point[];
};

function asLine(curve: Curve, axis: number, dataPoints: Point[]): LineSeriesOption {
  const opacity = curve.opacity ?? 1;
  return {
    id: `${axis}.${curve.id}`,
    name: curve.label,
    type: 'line',
    xAxisIndex: axis,
    yAxisIndex: axis,
    data: dataPoints,
    showSymbol: false,
    connectNulls: false,
    clip: true,
    itemStyle: { color: curve.tone, opacity },
    lineStyle: { color: curve.tone, type: curve.line, width: curve.width, opacity },
    emphasis: { disabled: true },
    z: curve.id.startsWith('start:') ? 1
      : curve.id.startsWith('finish:') ? 2
      : curve.id === 'experiment' ? 3
      : curve.id === 'start' ? 4
      : curve.id === 'finish' ? 5
      : curve.id === 'compare' ? 5.5
      : 6,
  };
}

function spectrumTooltip(
  fieldLabel: string,
  signalLabel: string,
  residualLabel: string,
  _axis: FieldAxis,
  signalCurves: readonly TooltipCurve[],
  residualCurves: readonly TooltipCurve[],
): TooltipComponentOption['formatter'] {
  return (params) => {
    const samples = Array.isArray(params) ? params : [params];
    const sample = samples[0];
    if (!sample || !('axisValue' in sample) || typeof sample.axisValue !== 'number' || !Number.isFinite(sample.axisValue)) {
      return '';
    }
    const x = sample.axisValue;
    const field = axisNumber(x);
    const escape = chartFormat.encodeHTML;
    const renderGroup = (title: string, curves: readonly TooltipCurve[]) => {
      if (!curves.length) return '';
      const rows: string[] = [];
      for (const curve of curves) {
        const y = sampleCurveAtX(curve.points, x);
        if (y === undefined) continue;
        rows.push(
          `<div class="spectrum-tooltip-row"><span class="spectrum-tooltip-name">`
          + `<span class="spectrum-tooltip-dot" style="background:${escape(curve.tone)}"></span>`
          + `${escape(curve.label)}</span>`
          + `<strong class="spectrum-tooltip-value">${escape(axisNumber(y))}</strong></div>`,
        );
      }
      return rows.length
        ? `<section><div class="spectrum-tooltip-title">${escape(title)}</div>${rows.join('')}</section>`
        : '';
    };
    const body = renderGroup(signalLabel, signalCurves) + renderGroup(residualLabel, residualCurves);
    if (!body) return '';
    return `<div class="spectrum-tooltip" role="tooltip"><strong class="spectrum-tooltip-field">`
      + `${escape(fieldLabel)} · ${escape(field)}</strong>${body}</div>`;
  };
}
