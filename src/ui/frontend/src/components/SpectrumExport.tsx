import { useEffect, useRef, useState, type RefObject } from 'react';
import { Upload } from 'lucide-react';
import type { EChartsType } from 'echarts/core';
import { exportPlot } from '../plotExport';
import { app, type Language } from '../api';
import { formatTable, parameterTable, type ExportModel, type TableFormat } from '../export';
import { uiStrings } from '../i18n/uiStrings';
import './export.css';


type Format = TableFormat | 'png' | 'svg';

export function SpectrumExport({ chart, language, background, plotReady, ...model }: ExportModel & {
  chart: RefObject<EChartsType | null>; language: Language; background: string; plotReady?: boolean;
}) {
  const u = uiStrings[language] ?? uiStrings.ru;
  const [open, setOpen] = useState(false);
  const [format, setFormat] = useState<Format>('png');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const node = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    function outside(e: PointerEvent) { if (!node.current?.contains(e.target as Node)) setOpen(false); }
    function key(e: KeyboardEvent) { if (e.key === 'Escape') { setOpen(false); toggle.current?.focus(); } }
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', key); };
  }, [open]);
  const image = format === 'png' || format === 'svg';
  const hasPlot = plotReady ?? !!model.view;
  async function send(copy: boolean) {
    setBusy(true); setMessage('');
    try {
      let content: string;
      if (format === 'png' || format === 'svg') {
        if (!chart.current) throw new Error(u.plotLoading);
        content = await exportPlot(chart.current, format, background);
      } else {
        content = formatTable(parameterTable(model, language), format);
      }
      if (copy) {
        await navigator.clipboard.writeText(content);
        setMessage(u.copied);
      } else {
        const name = (image ? 'spectrum-' : 'parameters-') + (model.spectrum+1) + '.' + format;
        const path = await app().SaveExportFile(name, format.toUpperCase(), '*.'+format, content, format==='png');
        if (path) setMessage(u.fileSaved);
      }
    } catch (reason) { setMessage(String(reason)); }
    finally { setBusy(false); }
  }
  return <div ref={node} className="spectrum-export">
    <button ref={toggle} type="button" className="button subtle" aria-expanded={open}
      onClick={() => {setMessage(''); setOpen(!open);}}><Upload size={14} />{u.exportBtn}</button>
    {open && <div className="export-menu">
      <label>{u.format} <select value={format} onChange={e => { setFormat(e.target.value as Format); setMessage(''); }}>
        <optgroup label={u.plotGroup}><option value="png">PNG · 2×</option><option value="svg">SVG</option></optgroup>
        <optgroup label={u.tableGroup}><option value="csv">CSV</option>
          <option value="md">Markdown</option><option value="tex">LaTeX</option></optgroup>
      </select></label>
      <div className="export-actions"><button type="button" className="button" disabled={busy || (image && !hasPlot)}
        onClick={() => void send(false)}>{u.saveFile}</button>
        {!image && <button type="button" className="button" disabled={busy} onClick={() => void send(true)}>{u.copy}</button>}
      </div>
      {message && <small role="status">{message}</small>}
    </div>}
  </div>;
}
