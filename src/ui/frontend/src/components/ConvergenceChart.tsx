import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { init, use, type EChartsType } from 'echarts/core';
import { LineChart } from 'echarts/charts';
import { GridComponent, TooltipComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import type { Language, Theme } from '../api';
import { uiStrings } from '../i18n/uiStrings';
import { formatScientific } from '../runHistory';
import './convergence.css';

use([LineChart, GridComponent, TooltipComponent, CanvasRenderer]);

interface Props {
  id?: string;
  points: { iter: number; sseW: number; sseUnw?: number | null; sampled?: boolean }[];
  language: Language;
  theme: Theme;
  onClose?: () => void;
}

export function ConvergenceChart({ id, points, language, theme, onClose }: Props) {
  const [log, setLog] = useState(false);
  const surface = useRef<HTMLDivElement>(null);
  const chart = useRef<EChartsType | null>(null);
  const u = uiStrings[language] ?? uiStrings.ru;
  const xLabel = points.some(p => p.sampled) ? u.observation : u.iteration;
  const zeroOnLog = log && points.some(({ sseW }) => sseW <= 0);

  useEffect(() => {
    if (!surface.current) return;
    const plot = init(surface.current);
    chart.current = plot;
    const observer = new ResizeObserver(() => plot.resize());
    observer.observe(surface.current);
    return () => { observer.disconnect(); plot.dispose(); chart.current = null; };
  }, []);

  useEffect(() => {
    if (!surface.current || !chart.current) return;
    const style = getComputedStyle(surface.current);
    const color = (name: string) => style.getPropertyValue(name).trim();
    const axisLabel = { color: color('--muted'), fontSize: 13, fontFamily: style.fontFamily, hideOverlap: true };
    const numberLabel = (n: number) => formatScientific(n, 4);
    const label = xLabel;
    chart.current.setOption({
      animation: false,
      textStyle: { fontFamily: style.fontFamily },
      grid: { top: 8, right: 12, bottom: 3, left: 7, containLabel: true },
      tooltip: {
        trigger: 'axis', renderMode: 'richText', confine: true,
        backgroundColor: color('--popover'), textStyle: { color: color('--text') },
        valueFormatter: (v: number) => formatScientific(v, 6),
      },
      xAxis: {
        type: 'value', minInterval: 1, splitNumber: 5, scale: true, axisLabel,
        axisLine: { lineStyle: { color: color('--line') } }, splitLine: { show: false },
        axisPointer: { label: { formatter: ({value}: {value: number}) => label + ' ' + Math.round(value) } },
      },
      yAxis: {
        type: log ? 'log' : 'value', scale: true, splitNumber: 3,
        axisLabel: { ...axisLabel, formatter: numberLabel },
        splitLine: { lineStyle: { color: color('--line') } },
      },
      series: [{
        name: 'Loss weighted', type: 'line', showSymbol: points.length <= 20,
        symbolSize: 5, itemStyle: { color: color('--accent') }, lineStyle: { width: 2.5 },
        data: points.map(({iter, sseW}) => [iter, log && sseW <= 0 ? null : sseW]),
      }],
    }, { notMerge: true });
  }, [points, theme, language, log, xLabel]);

  return <section id={id} className="convergence-chart" aria-label={u.fitConvergence}>
    <header>
      <span>Loss weighted · {xLabel.toLowerCase()}</span>
      <div className="convergence-controls">
        <div role="group" aria-label={u.lossScale}>
          {['Lin', 'Log'].map((name, i) => <button key={name} type="button" aria-pressed={log === (i === 1)}
            onClick={() => setLog(i === 1)}>{name}</button>)}
        </div>
        {onClose && <button
          type="button"
          className="convergence-close"
          data-testid="convergence-close"
          aria-label={u.closeConvergence}
          title={u.closeConvergence}
          onClick={onClose}
        >
          <X size={13} />
        </button>}
      </div>
    </header>
    <div className="convergence-plot" ref={surface} role="img"
      aria-label={'Loss weighted · ' + xLabel} />
    {!points.length && <span className="convergence-note">{u.noIterations}</span>}
    {zeroOnLog && <small>{u.zeroLossLinearHint}</small>}
  </section>;
}
