import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { app, type Language, type OdfFile, type ODFDistribution, type ParFile, type Theme } from '../api';
import { uiStrings } from '../i18n/uiStrings';
import { nearestAzimuth, polarSegments, radialPoint } from '../odfPlot';
import { resolveFilePairLabels } from '../spectrum';
import './odfPlot.css';

interface Props {
  inputPar?: ParFile | null; inputOdf?: OdfFile | null;
  resultPar?: ParFile | null; resultOdf?: OdfFile | null;
  sourceFiles?: { inputPath?: string; resultPath?: string };
  resultOdfIssue?: string;
  theme: Theme; language: Language;
  siteIndex?: number; onSiteChange?(site: number): void;
}

const labels = {
  ru: {
    input: 'Входные', final: 'Финал', site: 'Сайт', no: 'Нет данных ODF для выбранного источника.',
    loading: 'Вычисление ODF…', isotropic: 'Изотропная', axial: 'Аксиальная ODF', orthorhombic: 'Орторомбическая ODF',
    nonorthorhombic: 'Неорторомбическая ODF', potential: 'Потенциал', neg: 'Отрицательная часть',
    polar: 'Полярная диаграмма', map: 'Карта распределения', slice: 'Сечение', radius: 'Радиус', zero: 'Отрицательные значения',
    distribution: 'Плотность ориентаций', alpha: 'Азимут сечения'
  },
  en: {
    input: 'Input', final: 'Final', site: 'Site', no: 'No ODF data for this source.', loading: 'Computing ODF…',
    isotropic: 'Isotropic', axial: 'Axial ODF', orthorhombic: 'Orthorhombic ODF', nonorthorhombic: 'Nonorthorhombic ODF',
    potential: 'Potential', neg: 'Negative fraction', polar: 'Polar plot', map: 'Orientation map', slice: 'Section', radius: 'Radius',
    zero: 'Negative values', distribution: 'Orientation density', alpha: 'Section azimuth'
  },
};

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(520);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const update = () => setWidth(Math.max(200, Math.round(node.clientWidth)));
    update();
    const observer = new ResizeObserver(update);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return { ref, width };
}
const tick = (n: number) => Number(n.toPrecision(3)).toString().replace('-', '−');
const angleTicks = [0, 45, 90, 135, 180];
function Polar({ data, language }: { data: ODFDistribution; language: Language }) {
  const { ref, width } = useWidth();
  const t = labels[language], values = data.values[0], limit = Math.max(...values.map(Math.abs));
  const radius = Math.max(55, Math.min(125, (width - 85) / 2));
  const cx = width / 2, cy = radius + 29;
  const pos = (beta: number, v: number): [number, number] => {
    const [x, y] = radialPoint(beta, v, limit || 1, radius);
    return [cx + x, cy + y];
  };
  const path = (beta: number, v: number) => pos(beta, v).map(x => x.toFixed(2)).join(',');
  const segments = polarSegments(data.beta, values, path);
  return <div ref={ref} className="odf-figure">
    <h3>{t.polar} <small>{t.radius} · |P(β)|</small>{values.some(v => v < 0) && <small className="odf-neg-key">P &lt; 0</small>}</h3>
    <svg role="img" aria-label={t.polar + ' P(β)'} width="100%" height={cy + 25} viewBox={'0 0 ' + width + ' ' + (cy + 25)}>
      {[.25, .5, .75, 1].map(f => <path key={f} className="odf-grid" d={'M' + (cx - radius * f) + ',' + cy + 'a' + (radius * f) + ',' + (radius * f) + ' 0 0,1 ' + (radius * 2 * f) + ',0'} />)}
      {angleTicks.map(b => {
        const [x, y] = pos(b, limit || 1);
        const angle = b * Math.PI / 180;
        return <g key={b}><line className="odf-grid" x1={cx} x2={x} y1={cy} y2={y} />
          <text textAnchor="middle" x={x + Math.cos(angle) * 21} y={y - Math.sin(angle) * 12 + 4}>{b}°</text></g>;
      })}
      {[0, .5, 1].map(f => <text key={f} x={cx + f * radius} y={cy + 17} textAnchor="middle">{tick(f * limit)}</text>)}
      {segments.map((seg, i) => <path key={i} className={'odf-line' + (seg.negative ? ' negative' : '')} d={seg.path} />)}
    </svg>
  </div>;
}

function Slice({ data, index, language }: { data: ODFDistribution; index: number; language: Language }) {
  const { ref, width } = useWidth(), clip = 'negative-' + useId().replace(/:/g, '');
  const t = labels[language], line = data.values[index], weighted = line.map((v, i) => v * Math.sin(data.beta[i] * Math.PI / 180));
  const min = Math.min(0, ...line, ...weighted), max = Math.max(0, ...line, ...weighted);
  const left = 54, right = width - 17, top = 17, bottom = 144, span = max - min || 1;
  const x = (b: number) => left + (right - left) * b / 180;
  const y = (v: number) => bottom - (bottom - top) * (v - min) / span;
  const path = (values: number[]) => values.map((v, i) => (i ? 'L' : 'M') + x(data.beta[i]).toFixed(2) + ',' + y(v).toFixed(2)).join('');
  const curve = path(line);
  return <div ref={ref} className="odf-figure">
    <h3>{t.slice}{!data.axial && ' · α = ' + data.alpha[index] + '°'}
      <small><i className="odf-key" />P(β) <i className="odf-key weighted" />P(β) sin β</small></h3>
    <svg role="img" aria-label={t.slice + ' P(β), P(β) sin β'} width="100%" height="187" viewBox={'0 0 ' + width + ' 187'}>
      <defs><clipPath id={clip}><rect x={left} y={y(0)} width={right - left} height={Math.max(0, bottom - y(0))} /></clipPath></defs>
      {(min < 0 && max > 0 ? [min, 0, max] : [min, min + span / 2, min + span]).map(v => {
        return <g key={v}><line className="odf-grid" x1={left} x2={right} y1={y(v)} y2={y(v)} />
          <text textAnchor="end" x={left - 6} y={y(v) + 4}>{tick(v)}</text></g>;
      })}
      <line className="odf-axis" x1={left} x2={right} y1={y(0)} y2={y(0)} />
      {angleTicks.map(b => <text key={b} x={x(b)} y={bottom + 18} textAnchor="middle">{b}°</text>)}
      <text x={(left + right) / 2} y={181} textAnchor="middle">β (°)</text>
      <path d={curve + 'L' + right + ',' + y(0) + 'L' + left + ',' + y(0) + 'Z'} className="odf-negative-fill" clipPath={'url(#' + clip + ')'} />
      <path d={curve} className="odf-line" />
      <path d={curve} className="odf-line negative" clipPath={'url(#' + clip + ')'} />
      <path d={path(weighted)} className="odf-line weighted" />
    </svg>
  </div>;
}

function Heatmap({ data, index, setIndex, language, theme }: { data: ODFDistribution; index: number; setIndex(i: number): void; language: Language; theme: Theme }) {
  const { ref, width } = useWidth(), t = labels[language];
  const left = 45, right = width - 23, top = 10, bottom = 157;
  const raster = useMemo(() => {
    const maximum = Math.max(0, ...data.values.map(row => Math.max(...row)));
    const canvas = document.createElement('canvas');
    canvas.width = data.alpha.length * 2; canvas.height = Math.max(2, 2 * (data.beta.length - 1));
    const ctx = canvas.getContext('2d')!, pixels = ctx.createImageData(canvas.width, canvas.height);
    const low = theme === 'dark' ? [44, 48, 53] : [240, 241, 242];
    const high = theme === 'dark' ? [193, 204, 214] : [41, 54, 65];
    for (let x = 0; x < canvas.width; x++) {
      const row = data.values[nearestAzimuth(data.alpha, (x + .5) / canvas.width * 360)];
      for (let y = 0; y < canvas.height; y++) {
        const v = row[Math.round((1 - (y + .5) / canvas.height) * (row.length - 1))];
        const f = maximum ? Math.max(0, Math.min(1, v / maximum)) : 0;
        const p = 4 * (y * canvas.width + x);
        for (let c = 0; c < 3; c++) pixels.data[p + c] = v < 0 ? [230, 70, 69][c] : low[c] + f * (high[c] - low[c]);
        pixels.data[p + 3] = 255;
      }
    }
    ctx.putImageData(pixels, 0, 0);
    return { image: canvas.toDataURL(), maximum, gradient: 'linear-gradient(90deg, rgb(' + low + '), rgb(' + high + '))' };
  }, [data, theme]);
  const sliceX = left + (right - left) * data.alpha[index] / 360;
  return <div ref={ref} className="odf-figure">
    <h3>{t.map} <small>P(α, β)</small></h3>
    <svg role="img" aria-label={t.distribution + ' P(α, β)'} width="100%" height="197" viewBox={'0 0 ' + width + ' 197'}>
      <image href={raster.image} x={left} y={top} width={right - left} height={bottom - top} preserveAspectRatio="none" style={{ imageRendering: 'pixelated' }} />
      {[0, 90, 180].map(b => <text key={b} textAnchor="end" x={left - 7} y={bottom - (bottom - top) * b / 180 + 4}>{b}°</text>)}
      <text x={7} y={(bottom + top) / 2} textAnchor="middle">β</text>
      {[0, 90, 180, 270, 360].map(a => <text key={a} textAnchor="middle" x={left + (right - left) * a / 360} y={bottom + 18}>{a}°</text>)}
      <text x={(right + left) / 2} y={192} textAnchor="middle">α (°)</text>
      <line stroke="#18222b" strokeWidth="3" x1={sliceX} x2={sliceX} y1={top} y2={bottom} />
      <line stroke="white" strokeWidth="1.5" strokeDasharray="4 3" x1={sliceX} x2={sliceX} y1={top} y2={bottom} />
      <rect x={left} y={top} width={right - left} height={bottom - top} fill="transparent" style={{ cursor: 'crosshair' }}
        onPointerDown={e => { const box = e.currentTarget.getBoundingClientRect(); setIndex(nearestAzimuth(data.alpha, 360 * (e.clientX - box.left) / box.width)); }} />
    </svg>
    <div className="odf-scale"><span>0</span><i style={{ background: raster.gradient }} /><span>{tick(raster.maximum)}</span>
      <span className="odf-neg-key">P &lt; 0</span></div>
    <label className="odf-slider">{t.alpha} <input aria-label={t.alpha} type="range" min="0" max={data.alpha.length - 1}
      value={index} onChange={e => setIndex(Number(e.target.value))} /><output>{data.alpha[index]}°</output></label>
  </div>;
}

export function OdfPlotPanel({ inputPar, inputOdf, resultPar, resultOdf, sourceFiles, resultOdfIssue, language, theme, siteIndex, onSiteChange }: Props) {
  const [source, setSource] = useState<'input' | 'final'>('input'), [site, setSite] = useState(0), [slice, setSlice] = useState(0);
  const [state, setState] = useState<{ data?: ODFDistribution; error?: string }>({});
  const t = labels[language], u = uiStrings[language] ?? uiStrings.en, hasFinal = !!resultPar && !!resultOdf;
  const final = source === 'final' && hasFinal, par = final ? resultPar : inputPar, odf = final ? resultOdf : inputOdf;
  const sourceLabels = useMemo(() => resolveFilePairLabels({
    inputPath: sourceFiles?.inputPath ?? inputOdf?.path ?? inputPar?.path,
    resultPath: sourceFiles?.resultPath ?? resultOdf?.path ?? resultPar?.path,
    fallbackInput: t.input,
    fallbackResult: t.final,
  }), [sourceFiles?.inputPath, sourceFiles?.resultPath, inputOdf?.path, inputPar?.path, resultOdf?.path, resultPar?.path, t.input, t.final]);
  const count = par?.sites.length ?? 0, currentSite = Math.max(0, Math.min(siteIndex ?? site, count - 1));
  useEffect(() => {
    let current = true;
    setState({}); setSlice(0);
    if (par && odf && count) app().EvaluateODF(par, odf, currentSite)
      .then(data => { if (current) setState({ data }); }).catch(error => { if (current) setState({ error: String(error) }); });
    return () => { current = false; };
  }, [par, odf, currentSite, count]);
  const data = state.data, index = Math.min(slice, Math.max(0, (data?.alpha.length ?? 1) - 1));
  const fmt = (v: number) => v.toLocaleString(language, { maximumFractionDigits: 4 });
  return <div className="odf-plot-panel">
    <div className="odf-choices"><div className="segmented par-source-toggle">
      <button type="button" title={sourceLabels.inputTitle} aria-pressed={!final} onClick={() => setSource('input')}>{sourceLabels.input}</button>
      <button type="button" title={sourceLabels.resultTitle} aria-pressed={final} disabled={!hasFinal} onClick={() => setSource('final')}>{sourceLabels.result}</button></div>
      <select aria-label={t.site + ' ODF'} value={currentSite} onChange={e => { const next = Number(e.target.value); setSite(next); onSiteChange?.(next); }}>
        {Array.from({ length: count }, (_, i) => <option key={i} value={i}>{t.site} {i + 1}</option>)}</select>
      {data && <strong>{data.potentialKind === 'local' ? u.localPotential : data.potentialKind === 'dlam' ? u.dlamPotential : t[data.mode]}</strong>}</div>
    {resultOdfIssue && <ul className="notice-list" role="status"><li>{resultOdfIssue}</li></ul>}
    {!data ? <p role="status">{state.error ?? (par && odf && count ? t.loading : t.no)}</p> : <>
      <dl className="odf-metrics"><div><dt title="⟨P₂(cos β)⟩">S₂</dt><dd>{data.momentsDefined === false ? '—' : fmt(data.s2)}</dd></div><div><dt title="⟨P₄(cos β)⟩">S₄</dt><dd>{data.momentsDefined === false ? '—' : fmt(data.s4)}</dd></div>
        <div className={data.negativeFraction > .005 ? 'odf-warning' : ''}><dt>{t.neg}</dt><dd>{data.values.some(row => row.some(v => v !== 0)) ? fmt(100 * data.negativeFraction) + ' %' : '—'}</dd></div></dl>
      {data.axial ? <Polar data={data} language={language} /> :
        <Heatmap data={data} index={index} setIndex={setSlice} theme={theme} language={language} />}
      <Slice data={data} index={index} language={language} />
      <p className="odf-normalization">{data.meanNormalized ? u.sphericalNorm : u.originalCoeffScale}</p>
    </>}
  </div>;
}
