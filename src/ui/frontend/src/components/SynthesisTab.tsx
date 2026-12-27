import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, Download, GripVertical, Play, Redo2, RotateCcw, Undo2, Upload } from 'lucide-react';
import {
  app, type Language, type ParFile, type Site, type SynthesisDistortions, type SynthesisExportRequest,
  type SynthesisResult, type SyntheticPreset, type Theme,
} from '../api';
import { spinFractions } from '../eprMath';
import type { Text } from '../i18n';
import { synthesisStrings } from '../i18n/synthesisStrings';
import { appendSite, removeSiteAt } from '../parameters';
import type { ParameterEditOptions } from '../parameterStep';
import { editorShortcut } from '../shortcuts';
import { initialSynthesisDistortions, newSynthesisSeed, synthesisPreset, synthesisSinglet, validSynthesisGrid } from '../synthesisDraft';
import { parseSynthesisSeed, synthesizePreview } from '../synthesisMath';
import { ExportSyntheticDialog } from './ExportSyntheticDialog';
import { ParameterPanel } from './ParameterPanel';
import { SynthesisNumber, SynthesisValidity, SynthesisValue } from './SynthesisFields';
import { SynthesisPlot } from './SynthesisPlot';
import './synthesis.css';

type Props = {
  active: boolean; dir: string; namPath: string; task: number; spectrum: number; input: ParFile | null; final: ParFile | null;
  language: Language; theme: Theme; t: Text;
  exportToModel: (request: SynthesisExportRequest) => Promise<void>;
};
type CleanModel = { par: ParFile };
type HistoryEntry = { model: CleanModel; distortions: SynthesisDistortions };
type Calculation = { model: CleanModel; result: SynthesisResult };
type ExportData = Omit<SynthesisExportRequest, 'targetMode' | 'subdirName' | 'newFilename' | 'starterMode'>;
type MenuItem = { id: string; label: string; select: () => void; disabled?: boolean };
type DistortionNumber = 'baselineC0' | 'baselineC1' | 'baselineC2' | 'noiseSNR' | 'noiseSigma';

const initialModel = (): CleanModel => ({ par: synthesisSinglet() });
const getError = (reason: unknown) => reason instanceof Error ? reason.message : String(reason);
const MAX_HISTORY = 100;

function SynthesisMenu({ id, label, icon, items, disabled }: {
  id: string; label: string; icon: ReactNode; items: MenuItem[]; disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    function dismiss(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [open]);
  return <div className="synth-menu" ref={root} onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOpen(false);
  }} onKeyDown={event => {
    if (event.key === 'Escape' && open) {
      event.stopPropagation();
      setOpen(false);
      trigger.current?.focus();
    }
    if (open && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      const options = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:enabled'));
      if (!options.length) return;
      event.preventDefault();
      const direction = event.key === 'ArrowDown' ? 1 : -1;
      const index = options.indexOf(document.activeElement as HTMLButtonElement);
      const next = index === -1 ? (direction === 1 ? 0 : options.length - 1) : (index + direction + options.length) % options.length;
      options[next].focus();
    }
  }}>
    <button className="button subtle" ref={trigger} type="button" data-testid={id} disabled={disabled}
      aria-haspopup="menu" aria-expanded={open && !disabled} onClick={() => setOpen(previous => !previous)}>
      {icon}{label}<ChevronDown size={13} />
    </button>
    {open && !disabled && <div role="menu" className="synth-popover">
      {items.map(item => <button key={item.id} type="button" role="menuitem" disabled={item.disabled} data-testid={item.id}
        onClick={() => {
          setOpen(false);
          trigger.current?.focus();
          item.select();
        }}>{item.label}</button>)}
    </div>}
  </div>;
}

export function SynthesisTab(props: Props) {
  return <FolderSynthesisTab key={props.dir} {...props} />;
}

function FolderSynthesisTab({ active, dir, namPath, task, spectrum, input, final, language, theme, t, exportToModel }: Props) {
  const labels = synthesisStrings[language];
  const [history, setHistory] = useState<{ past: HistoryEntry[]; current: HistoryEntry; future: HistoryEntry[] }>(() => ({
    past: [],
    current: { model: initialModel(), distortions: initialSynthesisDistortions() },
    future: [],
  }));
  const { model, distortions } = history.current;
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [notice, setNotice] = useState('');
  const [noiseVersion, refreshNoise] = useState(0);
  const [baselineVersion, refreshBaseline] = useState(0);
  const [showDistortions, setShowDistortions] = useState(false);
  const [showComponents, setShowComponents] = useState(false);
  const [auto, setAuto] = useState(false);
  const [typingNumber, setTypingNumber] = useState(false);
  const [sliderDragging, setSliderDragging] = useState(false);
  const sliderDraggingRef = useRef(false);
  const onSliderDraggingChange = useCallback((dragging: boolean) => {
    sliderDraggingRef.current = dragging;
    setSliderDragging(dragging);
  }, []);
  const [pending, setPending] = useState(false);
  const [calculation, setCalculation] = useState<Calculation | null>(null);
  const [failed, setFailed] = useState<{ model: CleanModel; message: string } | null>(null);
  const [exportData, setExportData] = useState<ExportData | null>(null);
  const [invalidDistortions, setInvalidDistortions] = useState<Set<string>>(() => new Set());
  const lastAttempted = useRef<CleanModel | null>(null);
  const inFlight = useRef(false);
  const [split, setSplit] = useState(52);
  const [dragging, setDragging] = useState(false);
  const pane = useRef<HTMLDivElement>(null);

  const commit = useCallback((transform: (entry: HistoryEntry) => HistoryEntry, options?: ParameterEditOptions) => {
    setHistory(previous => {
      const next = transform(previous.current);
      if (next === previous.current) return previous;
      return {
        past: options?.replaceHistory ? previous.past : [...previous.past.slice(-(MAX_HISTORY - 1)), previous.current],
        current: next,
        future: [],
      };
    });
  }, []);

  const undo = useCallback(() => {
    setHistory(previous => {
      if (!previous.past.length) return previous;
      const target = previous.past[previous.past.length - 1];
      return {
        past: previous.past.slice(0, -1),
        current: target,
        future: [previous.current, ...previous.future],
      };
    });
    refreshNoise(v => v + 1);
    refreshBaseline(v => v + 1);
  }, []);

  const redo = useCallback(() => {
    setHistory(previous => {
      if (!previous.future.length) return previous;
      const [target, ...rest] = previous.future;
      return {
        past: [...previous.past, previous.current],
        current: target,
        future: rest,
      };
    });
    refreshNoise(v => v + 1);
    refreshBaseline(v => v + 1);
  }, []);

  useEffect(() => {
    if (!active || exportData) return;
    const keydown = (event: globalThis.KeyboardEvent) => {
      const shortcut = editorShortcut(event);
      if (!shortcut || shortcut === 'save') return;
      if (document.activeElement instanceof HTMLInputElement && document.activeElement.type !== 'checkbox') return;
      event.preventDefault();
      if (shortcut === 'redo') redo(); else undo();
    };
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, [active, exportData, undo, redo]);

  useEffect(() => {
    if (!active || !auto) { setTypingNumber(false); return; }
    function editing(event: Event) {
      if (event.target instanceof HTMLInputElement && event.target.matches('input.number')) {
        setTypingNumber(event.type === 'input');
      }
    }
    document.addEventListener('input', editing);
    document.addEventListener('focusout', editing);
    document.addEventListener('odfr:number-committed', editing);
    return () => {
      document.removeEventListener('input', editing);
      document.removeEventListener('focusout', editing);
      document.removeEventListener('odfr:number-committed', editing);
    };
  }, [active, auto]);

  const markDistortions = useCallback((id: string, invalid: boolean) => {
    setInvalidDistortions(previous => {
      if (previous.has(id) === invalid) return previous;
      const next = new Set(previous);
      if (invalid) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);

  useEffect(() => {
    if (!active || loaded) return;
    let current = true;
    async function load() {
      try {
        const saved = await app().LoadSynthesisState(dir);
        if (!current || !saved) return;
        const { par, meta } = saved;
        setHistory(previous => ({
          past: [],
          future: [],
          current: {
            model: { par },
            distortions: meta ? {
              ...meta.distortions,
              seed: parseSynthesisSeed(meta.distortions.seed) ?? previous.current.distortions.seed,
            } : previous.current.distortions,
          },
        }));
      } catch (reason) {
        if (current) setLoadError(getError(reason));
      } finally {
        if (current) setLoaded(true);
      }
    }
    void load();
    return () => { current = false; };
  }, [active, dir, loaded]);

  const gridValid = validSynthesisGrid(model.par);
  const calculateReady = loaded && gridValid;
  const calculate = useCallback(async (requested: CleanModel) => {
    if (inFlight.current) return;
    if (document.querySelector('.synth-editor input[aria-invalid="true"]:enabled')) return;
    inFlight.current = true;
    lastAttempted.current = requested;
    setPending(true);
    setFailed(null);
    try {
      const result = await app().SynthesizeSpectrum(requested);
      setCalculation({ model: requested, result });
    } catch (reason) {
      setFailed({ model: requested, message: getError(reason) });
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }, []);

  useEffect(() => {
    if (!active || !auto || typingNumber || sliderDragging || !calculateReady || pending || exportData || lastAttempted.current === model) return;
    const timer = window.setTimeout(() => {
      if (!sliderDraggingRef.current) void calculate(model);
    }, 450);
    return () => window.clearTimeout(timer);
  }, [active, auto, typingNumber, sliderDragging, calculate, calculateReady, exportData, model, pending]);

  const previewResult = useMemo(() => {
    if (!calculation) return { value: null, error: '' };
    const { hMod, sModTotal } = calculation.result;
    try {
      return { value: synthesizePreview(hMod, sModTotal, distortions), error: '' };
    } catch (reason) {
      return { value: null, error: getError(reason) };
    }
  }, [calculation, distortions]);

  const fractions = useMemo(() => calculation ? spinFractions({
    ...calculation.result, hExp: null, sExp: null, metadata: null,
  }, calculation.model.par.sites.length) : [], [calculation]);
  const fresh = calculation?.model === model;
  const drift = [distortions.baselineC0, distortions.baselineC1, distortions.baselineC2].some(value => value !== 0);
  const distortionsActive = drift || distortions.noiseMode !== 'none';
  const canExport = calculateReady && fresh && !pending && !!previewResult.value && invalidDistortions.size === 0;
  const error = failed?.model === model ? failed.message : '';
  const bounds = (value: number) => setSplit(Math.max(34, Math.min(72, value)));

  function editPar(fn: (par: ParFile) => void, options?: ParameterEditOptions) {
    commit(entry => {
      const par = structuredClone(entry.model.par);
      fn(par);
      return { ...entry, model: { ...entry.model, par } };
    }, options);
  }
  function importPar(par: ParFile) {
    commit(entry => ({
      ...entry,
      model: { par: structuredClone(par) },
    }));
    setNotice('');
  }
  function reset() {
    commit(() => ({
      model: initialModel(),
      distortions: initialSynthesisDistortions(),
    }));
    setNotice('');
    setCalculation(null);
    setShowDistortions(false);
    setShowComponents(false);
    refreshNoise(v => v + 1);
    refreshBaseline(v => v + 1);
  }
  function addPreset(preset: SyntheticPreset) {
    editPar(par => {
      if (par.sites.length < 4) par.sites.push(synthesisPreset(preset));
    });
  }
  function distort(patch: Partial<SynthesisDistortions>) {
    commit(entry => ({
      ...entry,
      distortions: { ...entry.distortions, ...patch },
    }));
  }
  function distortion(key: DistortionNumber, name: string, id: string, min?: number) {
    return <SynthesisNumber id={id} name={name} value={distortions[key]} change={value => distort({ [key]: value })}
      language={language} t={t} min={min} />;
  }

  const distortionsBar = <SynthesisValidity.Provider value={markDistortions}>
    <div className="synth-distortions-bar" data-testid="synth-distortions-bar">
      <div className="synth-distortions-row">
        <label className="synth-value">{labels.synthNoise}
          <select data-testid="synth-noise-mode" value={distortions.noiseMode}
            onChange={event => distort({ noiseMode: event.target.value as SynthesisDistortions['noiseMode'] })}>
            <option value="none">{labels.synthNoiseNone}</option>
            <option value="snr">{labels.synthSnr}</option>
            <option value="sigma">{labels.synthNoiseSigma}</option>
          </select>
        </label>
        {distortions.noiseMode === 'snr' && <div key={noiseVersion}>{distortion('noiseSNR', labels.synthSnr, 'synth-snr', Number.MIN_VALUE)}</div>}
        {distortions.noiseMode === 'sigma' && distortion('noiseSigma', labels.synthSigma, 'synth-sigma', 0)}
        <div className="synth-quick-snr">
          <span className="synth-quick-label">{labels.synthSnr}</span>
          <div className="segmented">
            {[20, 50, 100, 200].map(snr => <button key={snr} type="button" data-testid={`synth-snr-${snr}`}
              aria-pressed={distortions.noiseMode === 'snr' && distortions.noiseSNR === snr} onClick={() => {
                distort({ noiseMode: 'snr', noiseSNR: snr });
                refreshNoise(previous => previous + 1);
              }}>{snr}</button>)}
          </div>
        </div>
        <SynthesisValue key={`seed-${noiseVersion}`} id="synth-seed" label={labels.synthSeed} value={distortions.seed}
          change={seed => distort({ seed })} parse={parseSynthesisSeed} inputMode="numeric" invalidHint={labels.synthSeedHint} />
        <button type="button" className="button subtle synth-bar-btn" onClick={() => {
          distort({ seed: newSynthesisSeed() });
          refreshNoise(previous => previous + 1);
        }}>{labels.synthNewSeed}</button>
      </div>
      <div className="synth-distortions-row synth-baseline" key={baselineVersion}>
        {distortion('baselineC0', labels.synthC0, 'synth-c0')}
        {distortion('baselineC1', labels.synthC1, 'synth-c1')}
        {distortion('baselineC2', labels.synthC2, 'synth-c2')}
        <button type="button" className="button subtle synth-bar-btn" onClick={() => {
          distort({ baselineC0: 0, baselineC1: 0, baselineC2: 0 });
          refreshBaseline(previous => previous + 1);
        }}>{labels.synthBaselineReset}</button>
      </div>
    </div>
  </SynthesisValidity.Provider>;

  const elapsedSeconds = calculation ? calculation.result.elapsedMs / 1000 : null;

  if (!active) return null;
  return <main className="workbench synth-tab" data-testid="synthesis-tab">
    <div className="action-bar">
      <div className="edit-tools">
        <button className="icon-btn" title={t.undo} aria-label={t.undo} disabled={pending || !history.past.length} onClick={undo}><Undo2 size={17} /></button>
        <button className="icon-btn" title={t.redo} aria-label={t.redo} disabled={pending || !history.future.length} onClick={redo}><Redo2 size={17} /></button>
        <SynthesisMenu id="synth-import" label={labels.synthImport} icon={<Download size={15} />} disabled={!loaded || pending || (!input && !final)}
          items={[
            { id: 'synth-import-input', label: labels.synthInput, disabled: !input, select: () => { if (input) importPar(input); } },
            { id: 'synth-import-final', label: labels.synthFinal, disabled: !final, select: () => { if (final) importPar(final); } },
          ]} />
        <button type="button" className="button subtle" data-testid="synth-reset" title={labels.synthResetHint} disabled={!loaded || pending}
          onClick={reset}><RotateCcw size={14} />{labels.synthReset}</button>
      </div>
      <div className="run-controls">
        <label className="auto-calc">
          <input type="checkbox" data-testid="synth-auto" checked={auto} disabled={!loaded} onChange={event => setAuto(event.target.checked)} />
          {labels.synthAuto}
        </label>
        {elapsedSeconds != null && <span className="auto-timing" role="status">
          {elapsedSeconds.toLocaleString(language, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} {t.seconds}
        </span>}
        <button className="button" type="button" data-testid="synth-calc" disabled={!calculateReady || pending}
          onClick={() => { void calculate(model); }}><Play size={14} />{labels.synthCalculate}</button>
        <button className="button primary" type="button" data-testid="synth-export" title={labels.synthExportHint} disabled={!canExport}
          onClick={() => {
            if (!canExport || !calculation) return;
            const { model: computed, result } = calculation;
            setExportData({ dir, namPath, task, spectrum, ...computed, hMod: result.hMod, sModTotal: result.sModTotal, distortions });
          }}><Upload size={14} />{labels.synthExport}</button>
      </div>
    </div>
    {loadError && <p className="synth-error" role="alert">{labels.synthLoadError} {loadError}</p>}
    {error && <p className="synth-error" role="alert">{error}</p>}
    {previewResult.error && <p className="synth-error" role="alert">{labels.synthPreviewError} {previewResult.error}</p>}
    {notice && <p className="stable-notice" role="status">{notice}</p>}
    {pending && calculation ? <p className="stable-notice" role="status">{labels.synthPending}</p>
      : invalidDistortions.size ? <p className="stable-notice" role="status">{labels.synthInvalidInput}</p>
      : loaded && !gridValid ? <p className="stable-notice" role="status">{labels.synthInvalidGrid}</p>
      : calculation && !fresh ? <p className="stable-notice" role="status">{labels.synthStale}</p> : null}
    <div ref={pane} className={dragging ? 'workbench-pane dragging' : 'workbench-pane'}
      style={{ gridTemplateColumns: `minmax(0, ${split}fr) 8px minmax(0, ${100 - split}fr)` }}>
      <div className="workbench-left">
        <div className="left-view">
          <SynthesisPlot
            par={model.par}
            result={calculation?.result ?? null}
            preview={previewResult.value}
            fractions={fresh ? fractions : []}
            drift={drift}
            distortionsActive={distortionsActive}
            showDistortions={showDistortions}
            onToggleDistortions={() => setShowDistortions(value => !value)}
            showComponents={showComponents}
            onToggleComponents={() => setShowComponents(value => !value)}
            distortionsBar={distortionsBar}
            language={language}
            theme={theme}
            t={t}
            labels={labels}
            empty={!loaded ? labels.synthLoading : pending ? labels.synthPending : labels.synthEmpty}
          />
        </div>
      </div>
      <div className="splitter" role="separator" aria-label={`${t.spectrum} / ${t.parameters}`} aria-orientation="vertical"
        aria-valuenow={split} aria-valuemin={34} aria-valuemax={72} tabIndex={0}
        onKeyDown={event => {
          if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
          event.preventDefault();
          bounds(split + (event.key === 'ArrowLeft' ? -3 : 3));
        }} onPointerDown={event => { event.currentTarget.setPointerCapture(event.pointerId); setDragging(true); }}
        onPointerMove={event => {
          const rect = pane.current?.getBoundingClientRect();
          if (dragging && rect?.width) bounds((event.clientX - rect.x) * 100 / rect.width);
        }} onPointerUp={() => setDragging(false)} onLostPointerCapture={() => setDragging(false)}><GripVertical size={13} /></div>
      <div className="parameter-wrapper synth-editor">
        {loaded && <ParameterPanel
          par={model.par}
          first={null}
          odf={null}
          spectrum={0}
          language={language}
          t={t}
          readOnly={pending}
          theme={theme}
          navigation={null}
          onNavigationComplete={() => {}}
          resultLabel=""
          canPromote={false}
          onPromote={() => {}}
          startFractions={fresh ? fractions : []}
          finishFractions={[]}
          onNotice={(msg, isErr) => { setNotice(isErr ? msg : ''); }}
          onSliderDraggingChange={onSliderDraggingChange}
          editPar={editPar}
          editOdf={() => {}}
          editSites={(duplicate, source) => editPar(par => {
            if (par.sites.length >= 4) return;
            const origin = par.sites[source];
            if (!origin) return;
            par.sites.push(appendSite(origin, duplicate));
          })}
          removeSite={(idx) => editPar(par => {
            par.sites = removeSiteAt(par.sites, idx);
          })}
          pasteSite={(pasted: Site, mode: 'replace' | 'append', targetIndex: number) => editPar(par => {
            if (mode === 'replace') {
              const copy = structuredClone(pasted);
              if (targetIndex === 0) copy.siteType = 0;
              if (targetIndex >= 0 && targetIndex < par.sites.length) par.sites[targetIndex] = copy;
              return;
            }
            if (par.sites.length >= 4) return;
            par.sites.push(structuredClone(pasted));
          })}
          synthesis={{
            addPreset,
            labels,
          }}
        />}
      </div>
    </div>
    {exportData && <ExportSyntheticDialog existing={!!exportData.namPath} labels={labels} t={t}
      close={() => setExportData(null)} save={options => exportToModel({ ...exportData, ...options })} />}
  </main>;
}
