import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FolderOpen, RotateCcw, X } from 'lucide-react';
import { init, use, type EChartsType } from 'echarts/core';
import { LineChart, type LineSeriesOption } from 'echarts/charts';
import {
  AxisPointerComponent, DataZoomComponent, GridComponent, MarkAreaComponent, TooltipComponent,
} from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import { app, type Language, type Theme } from '../api';
import {
  BASELINE_ORDERS,
  MAX_WING_PERCENT,
  MIN_WING_PERCENT,
  SG_WINDOWS,
  defaultEsrPrepOptions,
  normalizeRawSpectrumGauss,
  preprocessSpectrum,
  type BaselineOrder,
  type EsrPrepOptions,
  type FieldUnit,
  type InspectSpectrumRequest,
  type InspectedSpectrum,
  type SavePreparedEsrRequest,
  type SavePreparedEsrResult,
  type SgWindow,
} from '../esrPrep';
import type { Text } from '../i18n';
import { esrPrepStrings } from '../i18n/esrPrepStrings';
import { NumberInput } from './Fields';
import { chartPalettes } from './SpectrumPanel';
import { findNearestMarkerIndex } from '../spectrum';
import './esrPrep.css';

use([
  LineChart, AxisPointerComponent, DataZoomComponent, GridComponent, MarkAreaComponent, TooltipComponent, CanvasRenderer,
]);

type EsrPrepBackend = {
  InspectRawSpectrum(req: InspectSpectrumRequest): Promise<InspectedSpectrum>;
  SavePreparedEsr(req: SavePreparedEsrRequest): Promise<SavePreparedEsrResult>;
};

function esrPrepApi(): EsrPrepBackend {
  return app() as unknown as EsrPrepBackend;
}

export type EsrPrepDialogMode = 'import' | 'prepare';

export type EsrPrepDialogProps = {
  mode: EsrPrepDialogMode;
  dir: string;
  namPath: string;
  task?: number;
  spectrum?: number;
  initialSourcePath?: string;
  targetEsrPath?: string;
  language: Language;
  theme: Theme;
  t: Text;
  onClose(): void;
  onSaved(result: SavePreparedEsrResult): void;
};

function fileBasename(path: string): string {
  return path.trim().split(/[\\/]/).at(-1) ?? '';
}

function defaultOutputFilename(sourcePath: string, mode: EsrPrepDialogMode): string {
  const base = fileBasename(sourcePath);
  if (!base) return 'prepared.esr';
  const stem = base.replace(/\.[^.]+$/, '') || 'prepared';
  if (mode === 'prepare' || base.toLowerCase().endsWith('.esr')) {
    return `${stem}_prep.esr`;
  }
  return `${stem}.esr`;
}

function formatFormatLabel(format: string): string {
  switch (format.toLowerCase()) {
    case 'bes3t': return 'BES3T';
    case 'esr': return 'ESR';
    case 'ascii': return 'ASCII';
    default: return format.toUpperCase();
  }
}

function formatFieldPlaceholder(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value)) return '';
  return Number(value.toFixed(2)).toString();
}

function formatFieldRangeValue(value: number): string {
  if (!Number.isFinite(value)) return '—';
  const abs = Math.abs(value);
  if (abs >= 100) return Number(value.toFixed(1)).toString().replace('-', '−');
  return Number(value.toPrecision(5)).toString().replace('-', '−');
}

function axisNumber(value: number): string {
  if (!Number.isFinite(value)) return '—';
  return Number(value.toPrecision(5)).toString().replace('-', '−');
}

export function EsrPrepDialog({
  mode,
  dir,
  namPath,
  task = 0,
  spectrum = 0,
  initialSourcePath = '',
  targetEsrPath,
  language,
  theme,
  t,
  onClose,
  onSaved,
}: EsrPrepDialogProps) {
  const labels = esrPrepStrings[language];
  const dialogRef = useRef<HTMLDialogElement>(null);
  const chartNodeRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<EChartsType | null>(null);
  const viewportKeyRef = useRef('');
  const submittingRef = useRef(false);

  const [sourcePath, setSourcePath] = useState(initialSourcePath);
  const [columns, setColumns] = useState<{ xCol: number; yCol: number }>({ xCol: -1, yCol: -1 });
  const [inspected, setInspected] = useState<InspectedSpectrum | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [saving, setSaving] = useState(false);

  const [options, setOptions] = useState<EsrPrepOptions>(() => defaultEsrPrepOptions('G'));
  const canReplace = mode === 'prepare' && !!(targetEsrPath || sourcePath.toLowerCase().endsWith('.esr'));
  const [saveMode, setSaveMode] = useState<'new' | 'replace'>('new');
  const [newFilename, setNewFilename] = useState(() => defaultOutputFilename(initialSourcePath, mode));
  const [attachToNam, setAttachToNam] = useState(mode === 'prepare' && !!namPath);

  const [showRaw, setShowRaw] = useState(true);
  const [showResult, setShowResult] = useState(true);
  const [showBaseline, setShowBaseline] = useState(true);
  const [invalidFields, setInvalidFields] = useState<Record<string, boolean>>({});
  const lastLoadedSourceRef = useRef('');

  const markValidity = useCallback((field: string, valid: boolean) => {
    setInvalidFields((prev) => {
      const nextInvalid = !valid;
      if (!!prev[field] === nextInvalid) return prev;
      return { ...prev, [field]: nextInvalid };
    });
  }, []);

  useEffect(() => {
    const node = dialogRef.current;
    if (node && !node.open) node.showModal();
    return () => { if (node?.open) node.close(); };
  }, []);

  // Load and inspect source spectrum whenever sourcePath or selected columns change.
  useEffect(() => {
    if (!sourcePath.trim()) {
      setInspected(null);
      setLoading(false);
      setLoadError('');
      return;
    }
    let current = true;
    const pathChanged = lastLoadedSourceRef.current !== sourcePath;
    setLoading(true);
    setLoadError('');
    setSaveError('');
    esrPrepApi().InspectRawSpectrum({ dir, path: sourcePath, xCol: columns.xCol, yCol: columns.yCol })
      .then((data) => {
        if (!current) return;
        lastLoadedSourceRef.current = sourcePath;
        setInspected(data);
        const detectedUnit: FieldUnit = data.detectedUnit === 'mT' || data.detectedUnit === 'T' ? data.detectedUnit : 'G';
        if (pathChanged) {
          setOptions(defaultEsrPrepOptions(detectedUnit));
          setNewFilename(defaultOutputFilename(data.sourceName || data.path || sourcePath, mode));
          setSaveMode('new');
          setAttachToNam(mode === 'prepare' && !!namPath);
        } else {
          setOptions((prev) => ({ ...prev, fieldUnit: detectedUnit, cropMin: null, cropMax: null }));
        }
      })
      .catch((reason: unknown) => {
        if (!current) return;
        setInspected(null);
        setLoadError(reason instanceof Error ? reason.message : String(reason));
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => { current = false; };
  }, [dir, sourcePath, columns.xCol, columns.yCol, mode, targetEsrPath, namPath]);

  const rawNormalized = useMemo(() => {
    if (!inspected?.x?.length || !inspected?.y?.length) return null;
    try {
      return normalizeRawSpectrumGauss(inspected.x, inspected.y, options.fieldUnit);
    } catch {
      return null;
    }
  }, [inspected, options.fieldUnit]);

  const processed = useMemo(() => {
    if (!inspected?.x?.length || !inspected?.y?.length) {
      return { result: null, error: '' };
    }
    try {
      return { result: preprocessSpectrum(inspected.x, inspected.y, options), error: '' };
    } catch (reason: unknown) {
      return {
        result: null,
        error: reason instanceof Error ? reason.message : String(reason),
      };
    }
  }, [inspected, options]);

  const result = processed.result;
  const rawMinGauss = rawNormalized?.h[0];
  const rawMaxGauss = rawNormalized?.h[rawNormalized.h.length - 1];
  const rawMinPlaceholder = formatFieldPlaceholder(rawMinGauss);
  const rawMaxPlaceholder = formatFieldPlaceholder(rawMaxGauss);

  // Build live metadata string for .esr-prep-preview-head (never empty!).
  const previewMeta = useMemo(() => {
    if (!inspected) return '';
    const parts: string[] = [];
    if (inspected.format) parts.push(formatFormatLabel(inspected.format));
    if (result) {
      const pts = result.pointCount < result.rawCount
        ? `${result.pointCount} / ${result.rawCount} ${labels.pointsUnit}`
        : `${result.pointCount} ${labels.pointsUnit}`;
      parts.push(pts);
      if (result.h.length >= 2) {
        parts.push(`${formatFieldRangeValue(result.h[0])} – ${formatFieldRangeValue(result.h[result.h.length - 1])} ${t.gauss}`);
      }
    } else if (rawNormalized) {
      parts.push(`${rawNormalized.h.length} ${labels.pointsUnit}`);
      if (rawNormalized.h.length >= 2) {
        parts.push(`${formatFieldRangeValue(rawNormalized.h[0])} – ${formatFieldRangeValue(rawNormalized.h[rawNormalized.h.length - 1])} ${t.gauss}`);
      }
    }
    return parts.join(' · ');
  }, [inspected, result, rawNormalized, labels.pointsUnit, t.gauss]);

  const hasChartData = !!rawNormalized?.h.length;
  const palette = chartPalettes[theme];

  useEffect(() => {
    const node = chartNodeRef.current;
    if (!node || !hasChartData) return;
    const instance = init(node, undefined, { renderer: 'canvas' });
    chartRef.current = instance;
    const observer = new ResizeObserver(() => instance.resize());
    observer.observe(node);
    return () => {
      observer.disconnect();
      chartRef.current = null;
      viewportKeyRef.current = '';
      instance.dispose();
    };
  }, [hasChartData]);

  useEffect(() => {
    const instance = chartRef.current;
    if (!instance || !rawNormalized?.h.length) return;

    const series: LineSeriesOption[] = [];

    // Original spectrum (sorted in Gauss, before invert/baseline/smoothing).
    if (showRaw) {
      const rawData: [number, number][] = rawNormalized.h.map((x, i) => [x, rawNormalized.y[i]]);
      const cropped = (options.cropMin !== null || options.cropMax !== null) && !!result && result.h.length >= 2;
      series.push({
        id: 'raw',
        name: labels.curveRaw,
        type: 'line',
        showSymbol: false,
        animation: false,
        itemStyle: { color: palette.ink, opacity: 0.78 },
        lineStyle: { color: palette.ink, width: 1.85, opacity: 0.78 },
        data: rawData,
        z: 2,
        markArea: cropped ? {
          silent: true,
          itemStyle: { color: palette.window },
          label: { show: false },
          data: [[{ xAxis: result.h[0] }, { xAxis: result.h[result.h.length - 1] }]],
        } : { data: [] },
      });
    }

    // Baseline overlay: negate when options.invert is active so the dashed orange curve
    // aligns directly on top of the original spectrum's wings (saved result.y math is untouched).
    if (result && options.baselineOrder >= 0 && result.baseline.length === result.h.length && showBaseline) {
      const displayedBaseline = options.invert
        ? result.baseline.map((v) => (v === 0 ? 0 : -v))
        : result.baseline;
      series.push({
        id: 'baseline',
        name: labels.curveBaseline,
        type: 'line',
        showSymbol: false,
        animation: false,
        itemStyle: { color: palette.start },
        lineStyle: { color: palette.start, width: 2.0, type: [8, 5] },
        data: result.h.map((x, i) => [x, displayedBaseline[i]]),
        z: 4,
        markArea: result.wingRanges.length > 0 ? {
          silent: true,
          itemStyle: { color: theme === 'dark' ? 'rgba(245,158,11,0.08)' : 'rgba(217,119,6,0.08)' },
          label: { show: false },
          data: result.wingRanges.map(([start, end]) => [{ xAxis: start }, { xAxis: end }]),
        } : { data: [] },
      });
    }

    // Final processed spectrum.
    if (result && showResult) {
      series.push({
        id: 'result',
        name: labels.curveResult,
        type: 'line',
        showSymbol: false,
        animation: false,
        itemStyle: { color: palette.exp },
        lineStyle: { color: palette.exp, width: 2.35 },
        data: result.h.map((x, i) => [x, result.y[i]]),
        z: 5,
      });
    }

    const xMin = rawNormalized.h[0];
    const xMax = rawNormalized.h[rawNormalized.h.length - 1];
    const nextViewportKey = `${sourcePath}|${columns.xCol}|${columns.yCol}|${options.fieldUnit}`;
    const resetViewport = viewportKeyRef.current !== nextViewportKey;
    viewportKeyRef.current = nextViewportKey;

    const { fontFamily } = getComputedStyle(instance.getDom());
    instance.setOption({
      animation: false,
      ...(resetViewport
        ? { dataZoom: [{ id: 'esr-prep-zoom', type: 'inside', filterMode: 'none', zoomOnMouseWheel: true, moveOnMouseMove: true, start: 0, end: 100 }] }
        : {}),
      grid: { top: 24, right: 18, bottom: 44, left: 64 },
      tooltip: {
        trigger: 'axis',
        confine: true,
        backgroundColor: palette.background,
        borderColor: palette.rule,
        textStyle: { color: palette.foreground, fontSize: 13, fontFamily },
        valueFormatter: (value: unknown) => typeof value === 'number' ? axisNumber(value) : '—',
      },
      axisPointer: { lineStyle: { color: palette.rule } },
      xAxis: {
        type: 'value',
        name: t.field,
        nameLocation: 'middle',
        nameGap: 28,
        nameTextStyle: { color: palette.ink, fontSize: 13, fontFamily },
        scale: true,
        min: xMin,
        max: xMax,
        axisLine: { lineStyle: { color: palette.rule } },
        axisLabel: { color: palette.ink, fontSize: 13, fontFamily, hideOverlap: true, formatter: axisNumber },
        splitLine: { show: false },
      },
      yAxis: {
        type: 'value',
        name: t.intensity,
        nameTextStyle: { color: palette.ink, fontSize: 13, fontFamily, align: 'left' },
        scale: true,
        axisLine: { show: true, lineStyle: { color: palette.rule } },
        axisTick: { show: false },
        axisLabel: { color: palette.ink, fontSize: 13, fontFamily, hideOverlap: true, formatter: axisNumber },
        splitLine: { lineStyle: { color: palette.grid } },
      },
      series,
    }, { replaceMerge: ['series'] });
  }, [
    rawNormalized, result, options.baselineOrder, options.invert, options.cropMin, options.cropMax,
    options.fieldUnit, showRaw, showResult, showBaseline, palette, theme, labels, t.field, t.intensity,
    sourcePath, columns.xCol, columns.yCol,
  ]);

  useEffect(() => {
    const instance = chartRef.current;
    if (!instance || (options.cropMin === null && options.cropMax === null)) return;
    const element = instance.getDom();
    function onContextMenu(event: MouseEvent) {
      const bounds = element.getBoundingClientRect();
      const x = event.clientX - bounds.left;
      const y = event.clientY - bounds.top;
      if (!instance!.containPixel({ gridIndex: 0 }, [x, y])) return;
      const edgeValues = [options.cropMin ?? NaN, options.cropMax ?? NaN];
      const edgePixels = edgeValues.map((field) => {
        if (!Number.isFinite(field)) return NaN;
        const px = instance!.convertToPixel({ xAxisIndex: 0 }, field);
        return typeof px === 'number' ? px : NaN;
      });
      const hit = findNearestMarkerIndex(x, edgePixels, 18);
      if (hit === 0) {
        event.preventDefault();
        setOptions((prev) => ({ ...prev, cropMin: null }));
      } else if (hit === 1) {
        event.preventDefault();
        setOptions((prev) => ({ ...prev, cropMax: null }));
      }
    }
    element.addEventListener('contextmenu', onContextMenu);
    return () => { element.removeEventListener('contextmenu', onContextMenu); };
  }, [options.cropMin, options.cropMax]);

  const warningMessages = useMemo(() => {
    const list: string[] = [];
    if (result) {
      if (result.hasNonPositiveField) list.push(labels.warnNonPositiveField);
      if (result.exceedsMaxPoints) list.push(labels.warnTooManyPoints);
      if (result.nonUniformGrid) list.push(labels.warnNonUniformGrid);
      if (options.sgWindow > 0 && result.pointCount < options.sgWindow) {
        list.push(labels.warnSmoothTooLarge);
      }
    }
    if (inspected?.warnings?.length) {
      for (const note of inspected.warnings) {
        if (note && !list.includes(note)) list.push(note);
      }
    }
    return list;
  }, [result, options.sgWindow, inspected?.warnings, labels]);

  const hasInvalidNumeric = Object.values(invalidFields).some(Boolean);
  const filenameMissing = saveMode === 'new' && !newFilename.trim();
  const canSubmit = !loading && !saving && !!inspected && !!result && !result.hasNonPositiveField && !processed.error && !hasInvalidNumeric && !filenameMissing;

  async function pickSourceFile() {
    if (saving) return;
    try {
      const picked = await app().PickFile(labels.pickSourceFile, [
        { displayName: labels.sourceFileFilter, pattern: '*.DTA;*.DSC;*.esr;*.txt;*.csv;*.dat;*.asc' },
        { displayName: '*', pattern: '*' },
      ]);
      if (picked) {
        setColumns({ xCol: -1, yCol: -1 });
        setSourcePath(picked);
      }
    } catch (reason: unknown) {
      setLoadError(reason instanceof Error ? reason.message : String(reason));
    }
  }

  async function submit() {
    if (submittingRef.current || !canSubmit || !inspected) return;
    submittingRef.current = true;
    setSaving(true);
    setSaveError('');
    try {
      const saved = await esrPrepApi().SavePreparedEsr({
        dir,
        namPath,
        task,
        spectrum,
        sourcePath: inspected.path || sourcePath,
        xCol: inspected.xCol,
        yCol: inspected.yCol,
        options,
        freqGHz: 0,
        saveMode,
        newFilename: saveMode === 'new' ? newFilename.trim() : '',
        attachToNam: !!namPath && saveMode === 'new' && attachToNam,
      });
      onSaved(saved);
      onClose();
    } catch (reason: unknown) {
      setSaveError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      submittingRef.current = false;
      setSaving(false);
    }
  }

  const title = mode === 'prepare' ? labels.prepareTitle : labels.importTitle;
  const activeError = loadError || saveError || processed.error || (hasInvalidNumeric ? labels.invalidNumeric : '');
  const columnIndices = inspected && inspected.columnCount > 2
    ? Array.from({ length: inspected.columnCount }, (_, i) => i)
    : null;

  return (
    <dialog
      ref={dialogRef}
      className="settings-dialog esr-prep-dialog"
      data-testid="esr-prep-dialog"
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        if (!submittingRef.current) onClose();
      }}
    >
      <form className="esr-prep-form" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
        <header className="panel-title">
          <h2>{title}</h2>
          <button
            type="button"
            className="icon-btn push-right"
            title={t.close}
            aria-label={t.close}
            disabled={saving}
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </header>

        <div className="esr-prep-body">
          <div className="esr-prep-preview">
            <div className="esr-prep-preview-head">
              <span className="esr-prep-preview-meta mono" data-testid="esr-prep-preview-meta">
                {loading ? t.busy : previewMeta || labels.noFileSelected}
              </span>
              <button
                type="button"
                className="icon-btn"
                title={t.resetZoom}
                aria-label={t.resetZoom}
                disabled={!hasChartData}
                onClick={() => chartRef.current?.dispatchAction({ type: 'dataZoom', start: 0, end: 100 })}
              >
                <RotateCcw size={15} />
              </button>
            </div>

            <div className="esr-prep-chart-wrap">
              {hasChartData ? (
                <div
                  ref={chartNodeRef}
                  className="esr-prep-chart"
                  data-testid="esr-prep-chart"
                  role="img"
                  aria-label={labels.previewAria}
                />
              ) : (
                <div className="chart-empty" role="status">
                  <span>{loading ? t.busy : labels.noFileSelected}</span>
                </div>
              )}
            </div>

            {hasChartData && (
              <div className="esr-prep-legend">
                <label className="curve-toggle">
                  <input type="checkbox" checked={showRaw} onChange={(e) => setShowRaw(e.target.checked)} />
                  <span className="line-key" style={{ borderTopColor: palette.ink, borderTopStyle: 'solid', opacity: 0.78 }} />
                  <span>{labels.curveRaw}</span>
                </label>
                <label className="curve-toggle">
                  <input type="checkbox" checked={showResult} disabled={!result} onChange={(e) => setShowResult(e.target.checked)} />
                  <span className="line-key" style={{ borderTopColor: palette.exp, borderTopStyle: 'solid' }} />
                  <span>{labels.curveResult}</span>
                </label>
                {options.baselineOrder >= 0 && (
                  <label className="curve-toggle">
                    <input type="checkbox" checked={showBaseline} disabled={!result} onChange={(e) => setShowBaseline(e.target.checked)} />
                    <span className="line-key" style={{ borderTopColor: palette.start, borderTopStyle: 'dashed', width: 20 }} />
                    <span>{labels.curveBaseline}</span>
                  </label>
                )}
              </div>
            )}

            {warningMessages.length > 0 && (
              <ul className="notice-list esr-prep-notices" data-testid="esr-prep-warnings">
                {warningMessages.map((msg, i) => <li key={i}>{msg}</li>)}
              </ul>
            )}

            {activeError && (
              <p className="esr-prep-error" role="alert" data-testid="esr-prep-error">
                {activeError}
              </p>
            )}
          </div>

          <fieldset className="esr-prep-controls" disabled={saving}>
            <div className="esr-prep-group">
              <div className="esr-prep-group-head">
                <span className="esr-prep-group-title">{labels.sourceFile}</span>
              </div>
              <div className="esr-prep-source-row">
                <span className="esr-prep-source-path mono" title={sourcePath || labels.noFileSelected}>
                  {sourcePath ? fileBasename(sourcePath) : labels.noFileSelected}
                </span>
                <button
                  type="button"
                  className="button subtle"
                  data-testid="esr-prep-pick-file"
                  disabled={loading || saving}
                  onClick={() => void pickSourceFile()}
                >
                  <FolderOpen size={14} />
                  {t.chooseFile}
                </button>
              </div>
              {columnIndices && inspected && (
                <div className="esr-prep-two-col">
                  <label className="esr-prep-field">
                    <span>{labels.columnX}</span>
                    <select
                      data-testid="esr-prep-col-x"
                      value={inspected.xCol}
                      onChange={(e) => {
                        const nextX = Number(e.target.value);
                        const nextY = nextX === inspected.yCol ? inspected.xCol : inspected.yCol;
                        setColumns({ xCol: nextX, yCol: nextY });
                      }}
                    >
                      {columnIndices.map((idx) => (
                        <option key={idx} value={idx}>
                          {inspected.columnNames?.[idx] || `${labels.columnLabel} ${idx + 1}`}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="esr-prep-field">
                    <span>{labels.columnY}</span>
                    <select
                      data-testid="esr-prep-col-y"
                      value={inspected.yCol}
                      onChange={(e) => {
                        const nextY = Number(e.target.value);
                        const nextX = nextY === inspected.xCol ? inspected.yCol : inspected.xCol;
                        setColumns({ xCol: nextX, yCol: nextY });
                      }}
                    >
                      {columnIndices.map((idx) => (
                        <option key={idx} value={idx}>
                          {inspected.columnNames?.[idx] || `${labels.columnLabel} ${idx + 1}`}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              )}
            </div>

            <div className="esr-prep-group">
              <div className="esr-prep-group-head">
                <span className="esr-prep-group-title">{labels.fieldUnit}</span>
                <div className="segmented" aria-label={labels.fieldUnit}>
                  {([
                    ['G', labels.unitGauss],
                    ['mT', labels.unitMt],
                    ['T', labels.unitTesla],
                  ] as const).map(([unit, unitLabel]) => (
                    <button
                      key={unit}
                      type="button"
                      data-testid={`esr-prep-unit-${unit}`}
                      aria-pressed={options.fieldUnit === unit}
                      disabled={!inspected}
                      onClick={() => setOptions((prev) => ({
                        ...prev,
                        fieldUnit: unit as FieldUnit,
                        cropMin: null,
                        cropMax: null,
                      }))}
                    >
                      {unitLabel}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="esr-prep-group">
              <div className="esr-prep-group-head">
                <span className="esr-prep-group-title">{labels.cropField}</span>
                {(options.cropMin !== null || options.cropMax !== null) && (
                  <button
                    type="button"
                    className="text-button"
                    data-testid="esr-prep-crop-reset"
                    onClick={() => setOptions((prev) => ({ ...prev, cropMin: null, cropMax: null }))}
                  >
                    {labels.cropReset}
                  </button>
                )}
              </div>
              <div className="esr-prep-two-col">
                <label className="esr-prep-field">
                  <span>{labels.cropMin}</span>
                  <NumberInput
                    nullable
                    testId="esr-prep-crop-min"
                    label={labels.cropMin}
                    value={options.cropMin}
                    placeholder={rawMinPlaceholder}
                    disabled={!inspected}
                    t={t}
                    onValidityChange={(valid) => markValidity('cropMin', valid)}
                    onChange={(value) => setOptions((prev) => ({ ...prev, cropMin: value }))}
                  />
                </label>
                <label className="esr-prep-field">
                  <span>{labels.cropMax}</span>
                  <NumberInput
                    nullable
                    testId="esr-prep-crop-max"
                    label={labels.cropMax}
                    value={options.cropMax}
                    placeholder={rawMaxPlaceholder}
                    disabled={!inspected}
                    t={t}
                    onValidityChange={(valid) => markValidity('cropMax', valid)}
                    onChange={(value) => setOptions((prev) => ({ ...prev, cropMax: value }))}
                  />
                </label>
              </div>
            </div>

            <div className="esr-prep-group">
              <label className="esr-prep-check">
                <input
                  type="checkbox"
                  data-testid="esr-prep-invert"
                  checked={options.invert}
                  disabled={!inspected}
                  onChange={(e) => setOptions((prev) => ({ ...prev, invert: e.target.checked }))}
                />
                <span>{labels.invertSign}</span>
              </label>
            </div>

            <div className="esr-prep-group">
              <div className="esr-prep-two-col">
                <label className="esr-prep-field">
                  <span>{labels.baseline}</span>
                  <select
                    data-testid="esr-prep-baseline-order"
                    value={options.baselineOrder}
                    disabled={!inspected}
                    onChange={(e) => setOptions((prev) => ({
                      ...prev,
                      baselineOrder: Number(e.target.value) as BaselineOrder,
                    }))}
                  >
                    {BASELINE_ORDERS.map((order) => (
                      <option key={order} value={order}>
                        {order === -1 ? labels.baselineNone
                          : order === 0 ? labels.baselineOrder0
                          : order === 1 ? labels.baselineOrder1
                          : order === 2 ? labels.baselineOrder2
                          : labels.baselineOrder3}
                      </option>
                    ))}
                  </select>
                </label>

                {options.baselineOrder >= 0 && (
                  <label className="esr-prep-field">
                    <span>{labels.wingsPercent}</span>
                    <NumberInput
                      testId="esr-prep-wings"
                      label={labels.wingsPercent}
                      value={options.wingPercent}
                      min={MIN_WING_PERCENT}
                      max={MAX_WING_PERCENT}
                      disabled={!inspected}
                      t={t}
                      onValidityChange={(valid) => markValidity('wingPercent', valid)}
                      onChange={(value) => setOptions((prev) => ({ ...prev, wingPercent: value }))}
                    />
                  </label>
                )}
              </div>
            </div>

            <div className="esr-prep-group">
              <label className="esr-prep-field">
                <span>{labels.smoothing}</span>
                <select
                  data-testid="esr-prep-smooth"
                  value={options.sgWindow}
                  disabled={!inspected}
                  onChange={(e) => setOptions((prev) => ({
                    ...prev,
                    sgWindow: Number(e.target.value) as SgWindow,
                  }))}
                >
                  {SG_WINDOWS.map((win) => (
                    <option key={win} value={win}>
                      {win === 0 ? labels.smoothingNone : `${win} ${labels.smoothingPoints}`}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="esr-prep-group">
              <span className="esr-prep-group-title">{labels.saveSection}</span>
              <div className="esr-prep-radio-group">
                <label className="esr-prep-radio">
                  <input
                    type="radio"
                    name="esr-save-mode"
                    value="new"
                    data-testid="esr-prep-mode-new"
                    checked={saveMode === 'new'}
                    onChange={() => setSaveMode('new')}
                  />
                  <span>{labels.saveModeNew}</span>
                </label>
                {canReplace && (
                  <label className="esr-prep-radio">
                    <input
                      type="radio"
                      name="esr-save-mode"
                      value="replace"
                      data-testid="esr-prep-mode-replace"
                      checked={saveMode === 'replace'}
                      onChange={() => setSaveMode('replace')}
                    />
                    <span>{labels.saveModeReplace}</span>
                  </label>
                )}
              </div>

              {saveMode === 'new' && (
                <>
                  <label className="esr-prep-field">
                    <span>{labels.filename}</span>
                    <input
                      className="mono"
                      data-testid="esr-prep-filename"
                      value={newFilename}
                      aria-invalid={filenameMissing || undefined}
                      onChange={(e) => setNewFilename(e.target.value)}
                    />
                  </label>
                  {!!namPath && (
                    <label className="esr-prep-check" data-testid="esr-prep-update-nam-wrap">
                      <input
                        type="checkbox"
                        data-testid="esr-prep-update-nam"
                        checked={attachToNam}
                        onChange={(e) => setAttachToNam(e.target.checked)}
                      />
                      <span>{labels.updateNam}</span>
                    </label>
                  )}
                </>
              )}

              {saveMode === 'replace' && (
                <p className="esr-prep-hint">{labels.backupNotice}</p>
              )}
            </div>
          </fieldset>
        </div>

        <footer>
          <button type="button" className="button subtle" disabled={saving} onClick={onClose}>
            {labels.cancel}
          </button>
          <button
            type="submit"
            className="button primary"
            data-testid="esr-prep-save"
            disabled={!canSubmit}
          >
            {saving ? labels.saving : labels.save}
          </button>
        </footer>
      </form>
    </dialog>
  );
}
