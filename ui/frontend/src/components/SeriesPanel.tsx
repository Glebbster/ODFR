import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { init, use, type EChartsType } from 'echarts/core';
import { LineChart, type LineSeriesOption } from 'echarts/charts';
import { DataZoomComponent, GridComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import type { Language, SeriesSpectrum, SeriesView, Theme } from '../api';
import type { Text } from '../i18n';
import { formatScientific } from '../runHistory';
import {
  highLossIndices, normalizedSeriesPoints, prepareSeries, seriesRowSpacing, seriesSources, stackBaseline,
  type PreparedSpectrum, type SeriesLayout, type SeriesPoint, type SeriesSource, type SeriesVisibility,
} from '../series';
import { chartPalettes, curveStyle } from './SpectrumPanel';
import './series.css';

use([LineChart, DataZoomComponent, GridComponent, CanvasRenderer]);

const NO_SPECTRA: SeriesSpectrum[] = [];
const defaultVisibility: SeriesVisibility = { experiment: true, start: true, finish: true };
const sources = (t: Text): Record<SeriesSource, string> => ({ experiment: t.exp, start: t.start, finish: t.finish });

function angleTitle(row: SeriesSpectrum, language: Language) {
  const angle = row.psi == null || !Number.isFinite(row.psi) ? '—'
    : new Intl.NumberFormat(language, { maximumFractionDigits: 2 }).format(row.psi).replace('-', '−') + '°';
  return `${row.index + 1} · ψ=${angle}`;
}

function lineStyle(source: SeriesSource, theme: Theme) {
  return curveStyle(source, theme);
}

export function SeriesPanel({ data, loading, issue, layout, onLayout, activeSpectrum, onSelect, theme, language, t }: {
  data: SeriesView | null; loading: boolean; issue?: string; layout: SeriesLayout;
  onLayout(layout: SeriesLayout): void; activeSpectrum: number; onSelect(index: number): void;
  theme: Theme; language: Language; t: Text;
}) {
  const [visible, setVisible] = useState(defaultVisibility);
  const stackRef = useRef<EChartsType | null>(null);
  const spectra = data?.spectra ?? NO_SPECTRA;
  const { rows, fieldBounds, absoluteYMax, hasPoints } = useMemo(() => prepareSeries(spectra), [spectra]);
  const worst = useMemo(() => highLossIndices(spectra), [spectra]);
  const labels = sources(t);
  const availableSources = seriesSources.filter((source) => rows.some((row) => row.curves[source].length));
  const anyShown = rows.some((row) => seriesSources.some((source) => visible[source] && row.curves[source].length));
  const viewIssues = [...(data?.issues ?? []), ...(issue ? [issue] : [])];

  return <section className="series-panel" aria-label={t.seriesView} aria-busy={loading}>
    <header className="panel-title series-tools">
      <div className="segmented" aria-label={t.seriesView}>
        <button type="button" aria-pressed={layout === 'stack'} onClick={() => onLayout('stack')}>{t.stack}</button>
        <button type="button" aria-pressed={layout === 'tiles'} onClick={() => onLayout('tiles')}>{t.tiles}</button>
      </div>
      <div className="series-sources">
        {seriesSources.map((source) => {
          const line = lineStyle(source, theme);
          const exists = availableSources.includes(source);
          return <label className="curve-toggle" key={source}>
            <input type="checkbox" checked={visible[source] && exists} disabled={!exists}
              onChange={() => setVisible((previous) => ({ ...previous, [source]: !previous[source] }))} />
            <svg className="series-key" viewBox="0 0 18 6" aria-hidden="true">
              <path d="M0 3H18" stroke={line.tone} strokeWidth={line.width}
                strokeDasharray={Array.isArray(line.line) ? line.line.join(' ') : undefined} />
            </svg>
            {labels[source]}
          </label>;
        })}
      </div>
      {layout === 'stack' && <button className="icon-btn push-right" type="button" aria-label={t.resetZoom} title={t.resetZoom}
        disabled={!hasPoints} onClick={() => stackRef.current?.dispatchAction({ type: 'dataZoom', start: 0, end: 100 })}>
        <RotateCcw size={15} />
      </button>}
    </header>
    <div className="series-body">
      {!!viewIssues.length && <ul className="notice-list">{viewIssues.map((entry, index) => <li key={index}>{entry}</li>)}</ul>}
      {!rows.length || !hasPoints ? <p className="empty-inline muted">{loading ? t.busy : t.seriesNoData}</p>
      : !anyShown ? <p className="empty-inline muted">{t.noCurvesSelected}</p>
      : layout === 'stack' ? <>
        <p className="series-units" title={t.stackAmplitudeHint}>{t.stackAmplitude}</p>
        <SeriesStack chart={stackRef} rows={rows} fields={fieldBounds} visible={visible} t={t} theme={theme} language={language} />
      </> : <>
        <p className="series-units" title={t.tileAmplitudeHint}>{t.intensity} · {t.field}</p>
        <div className="series-tiles">{rows.map((row) => {
          const entry = row.entry;
          const details = [
            entry.parIn, entry.specIn,
            entry.psi != null && Number.isFinite(entry.psi) ? `ψ=${entry.psi}°` : '',
            entry.sseUnw != null ? `${t.loss} ${formatScientific(entry.sseUnw)}` : '',
            entry.deltaSseW != null ? `${t.deltaLossWeighted} ${formatScientific(entry.deltaSseW)}` : '',
            worst.has(entry.index) ? t.highSeriesLoss : '',
            ...(entry.issues ?? []),
          ].filter(Boolean).join('\n');
          return <button type="button" className="series-tile" key={entry.index} aria-pressed={entry.index === activeSpectrum}
            title={details} onClick={() => onSelect(entry.index)}>
            <span className="series-tile-heading">{angleTitle(entry, language)}</span>
            <span className="series-loss-badge" data-high={worst.has(entry.index) || undefined}>
              {t.lossWeighted} <strong className="mono">{formatScientific(entry.sseW, 5)}</strong>
            </span>
            <MiniPlot row={row} bound={absoluteYMax} fields={fieldBounds} visible={visible} t={t} theme={theme} />
          </button>;
        })}</div>
      </>}
    </div>
  </section>;
}

function SeriesStack({ chart, rows, fields, visible, t, theme, language }: {
  chart: { current: EChartsType | null }; rows: PreparedSpectrum[]; fields: [number, number];
  visible: SeriesVisibility; t: Text; theme: Theme; language: Language;
}) {
  const surface = useRef<HTMLDivElement>(null);
  const colors = chartPalettes[theme];
  const minimumHeight = Math.max(260, 64 + (rows.length + 1) * 28);
  useEffect(() => {
    const node = surface.current;
    const container = node?.parentElement;
    if (!node || !container) return;
    const fitHeight = () => {
      const height = Math.max(minimumHeight, container.clientHeight - node.offsetTop);
      if (node.style.height !== `${height}px`) node.style.height = `${height}px`;
    };
    fitHeight();
    const instance = init(node, undefined, { renderer: 'canvas' });
    chart.current = instance;
    const observer = new ResizeObserver(() => { fitHeight(); instance.resize(); });
    observer.observe(container);
    if (node.previousElementSibling) observer.observe(node.previousElementSibling);
    return () => { observer.disconnect(); instance.dispose(); chart.current = null; };
  }, [chart, minimumHeight]);
  useEffect(() => {
    const names = sources(t);
    const labels = rows.map(({ entry }) => angleTitle(entry, language)).reverse();
    const series: LineSeriesOption[] = rows.flatMap((row, i) => seriesSources.flatMap((source) => {
      if (!visible[source] || !row.curves[source].length) return [];
      const line = lineStyle(source, theme);
      return [{
        id: `${row.entry.index}.${source}`,
        name: names[source],
        type: 'line', silent: true, showSymbol: false, clip: true,
        lineStyle: { color: line.tone, type: line.line, width: line.width, opacity: line.opacity },
        data: normalizedSeriesPoints(row, source, stackBaseline(i, rows.length)),
      }];
    }));
    chart.current?.setOption({
      animation: false,
      textStyle: { fontFamily: getComputedStyle(chart.current.getDom()).fontFamily },
      grid: { top: 8, right: 22, bottom: 56, left: 108 },
      xAxis: {
        type: 'value', min: fields[0], max: fields[1], splitNumber: 5, name: t.field,
        nameLocation: 'middle', nameGap: 32, nameTextStyle: { color: colors.ink, fontSize: 13.5 },
        axisLabel: { color: colors.ink, fontSize: 13, hideOverlap: true, formatter: (field: number) => formatScientific(field) },
        axisLine: { lineStyle: { color: colors.rule }, onZero: false }, splitLine: { show: false },
      },
      yAxis: {
        type: 'value', min: -seriesRowSpacing, max: rows.length * seriesRowSpacing,
        interval: seriesRowSpacing, axisTick: { show: false }, axisLine: { show: false },
        axisLabel: { color: colors.ink, fontSize: 13, width: 100, overflow: 'truncate',
          formatter: (value: number) => labels[Math.round(value / seriesRowSpacing)] ?? '' },
        splitLine: { lineStyle: { color: colors.grid } },
      },
      dataZoom: [{ type: 'inside', xAxisIndex: 0, filterMode: 'none', zoomOnMouseWheel: 'ctrl' }],
      series,
    }, { replaceMerge: ['series'] });
  }, [chart, rows, fields, visible, t, theme, language, colors]);
  return <div ref={surface} className="series-stack" role="img" title={t.stackZoom} aria-label={`${t.stack}, ${t.stackAmplitude}, ${t.field}`}
    style={{ height: minimumHeight }} />;
}

function plotPath(points: SeriesPoint[], bound: number, [minimum, maximum]: [number, number]) {
  const width = maximum - minimum;
  return points.map(([field, value], i) => {
    const x = ((field - minimum) / width * 300).toFixed(2);
    const y = (55 - (value / bound) * 50).toFixed(2);
    return `${i === 0 ? 'M' : 'L'}${x} ${y}`;
  }).join(' ');
}

const MiniPlot = memo(function MiniPlot({ row, bound, fields, visible, theme, t }: {
  row: PreparedSpectrum; bound: number; fields: [number, number]; visible: SeriesVisibility; theme: Theme; t: Text;
}) {
  const hasCurves = seriesSources.some((source) => visible[source] && row.curves[source].length);
  return <span className="series-mini">
    {hasCurves ? <>
      <span className="series-mini-y mono"><span>{formatScientific(bound, 3)}</span><span>0</span><span>{formatScientific(-bound, 3)}</span></span>
      <svg viewBox="0 0 300 110" preserveAspectRatio="none" aria-hidden="true">
        <path className="series-mini-grid" d="M0 5H300 M0 55H300 M0 105H300" vectorEffect="non-scaling-stroke" />
        <path className="series-mini-axis" d="M0 5V105H300" vectorEffect="non-scaling-stroke" />
        {seriesSources.filter((source) => visible[source]).map((source) => {
          const line = lineStyle(source, theme);
          return <path key={source} d={plotPath(row.curves[source], bound, fields)} fill="none"
            stroke={line.tone} strokeWidth={Math.min(1.5, line.width)} vectorEffect="non-scaling-stroke"
            strokeDasharray={Array.isArray(line.line) ? line.line.join(' ') : undefined} />;
        })}
      </svg>
      <span className="series-mini-x mono"><span>{formatScientific(fields[0])}</span><span>{formatScientific(fields[1])}</span></span>
    </> : <span className="series-mini-empty muted">{seriesSources.some((source) => row.curves[source].length) ? t.noCurvesSelected : t.noSpectrum}</span>}
  </span>;
});
