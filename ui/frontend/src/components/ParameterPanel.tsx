import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { changedLines } from '../diff';
import { ArrowDownToLine, ChevronDown, ClipboardPaste, Code, Copy, CopyPlus, Link2, Plus, SlidersHorizontal, Trash2 } from 'lucide-react';
import { app, type Diagnostic, type Inheritance, type Language, type OdfFile, type Param, type ParFile, type Site, type SyntheticPreset, type Theme } from '../api';
import type { Text } from '../i18n';
import { parameterSliderStrings } from '../i18n/parameterSliderStrings';
import type { SynthesisLabels } from '../i18n/synthesisStrings';
import type { ParameterNavigation } from '../fitVariables';
import { independent, inheritedValue, tensorSymmetry, updateSpin, type TensorKey } from '../parameters';
import { parameterKind, stepParameter, type ParameterBounds, type ParameterEditOptions } from '../parameterStep';
import { formatParamRow, formatSiteLocal, parseParamRowPaste, parseParSnippet } from '../parClipboard';
import { getParameterTooltip } from '../tooltips';
import { InfoTooltip } from './InfoTooltip';
import { NumberInput, ParamLineRow, ScalarField, Section, type ParamLineCell, type SliderInput } from './Fields';
import { OdfEditor } from './OdfEditor';
import { ParameterSlider, type ActiveSliderField } from './ParameterSlider';
import { chartPalettes } from './SpectrumPanel';
import { resolveFilePairLabels } from '../spectrum';

type NumericKey<T> = { [K in keyof T]-?: T[K] extends number ? K : never }[keyof T];
type ParamArrayKey<T> = { [K in keyof T]-?: T[K] extends Param[] ? K : never }[keyof T];

const none: Inheritance = {};
const essentialFields = [
  ['kcontrol', 'Kcontrol', true],
  ['b0', 'B0', false],
  ['fieldI', 'Fieldi', false],
  ['fieldF', 'Fieldf', false],
  ['nfld', 'NFLD', true],
  ['iwflag', 'IWflag', true],
] as const;
const extraFields = [
  ['shiftExp', 'ShiftExp', false],
  ['naver', 'Naver', true],
  ['keySpExp', 'KeySpExp', true],
  ['keySpCalc', 'KeySpCalc', true],
  ['rmsn', 'RMSN', false],
  ['keyIparm', 'KeyIparm', true],
  ['keyCov', 'KeyCov', true],
] as const;
const basisNames = ['LEMX', 'LOMX', 'KMX', 'MMX', 'IPNMX'];
const activeParameters = (values: Param[]) => values.some((param) => param.value !== 0 || param.flag > 0);

export function Diagnostics({ entries }: { entries: Diagnostic[] | null | undefined }) {
  if (!entries?.length) return null;
  return <ul className="diagnostics">{entries.map((entry, index) => <li key={index} data-severity={entry.severity}>
    {entry.path && <code>{entry.path}</code>} {entry.message}
  </li>)}</ul>;
}

export type SynthesisPanelConfig = {
  addPreset(preset: SyntheticPreset): void;
  labels: SynthesisLabels;
};

export function ParameterPanel({
  par, first, odf, inheritance = none, spectrum, language = 'ru', t, diagnostics, count, odfCount, variableCount, readOnly,
  editPar, editOdf, editSites, removeSite, pasteSite, onNotice, onSliderDraggingChange, resultPar, resultOdf,
  theme, navigation, onNavigationComplete, variablesPanel, runsPanel, resultLabel, canPromote, onPromote, startFractions, finishFractions, isotropic, synthesis, sourceFiles,
}: {
  par: ParFile | null; first: ParFile | null; odf: OdfFile | null; inheritance?: Inheritance;
  spectrum: number; language?: Language; t: Text; diagnostics?: Diagnostic[] | null; count?: number; odfCount?: number; variableCount?: number; readOnly: boolean;
  editPar(fn: (par: ParFile) => void, options?: ParameterEditOptions): void; editOdf(fn: (odf: OdfFile) => void): void;
  editSites(duplicate: boolean, source: number): void;
  removeSite?(index: number): void;
  pasteSite?(site: Site, mode: 'replace' | 'append', targetIndex: number): void;
  onNotice?(message: string, isError?: boolean): void;
  onSliderDraggingChange?(dragging: boolean): void;
  resultPar?: ParFile; resultOdf?: OdfFile;
  theme: Theme; navigation: ParameterNavigation | null; variablesPanel?: ReactNode; runsPanel?: ReactNode;
  onNavigationComplete(): void;
  resultLabel: string; canPromote: boolean; onPromote(): void;
  startFractions: readonly number[]; finishFractions: readonly number[]; isotropic?: boolean;
  synthesis?: SynthesisPanelConfig;
  sourceFiles?: { parIn?: string; parOut?: string; odfIn?: string; odfOut?: string };
}) {
  const [panel, setPanel] = useState<'par' | 'variables' | 'odf' | 'runs'>('par');
  const odfMode = !synthesis && panel === 'odf';
  const parTab = !!synthesis || panel === 'par';
  const editorTab = parTab || odfMode;
  const hideFlags = !!synthesis;
  const panelScroll = useRef<HTMLDivElement>(null);
  const [resultMode, setResultMode] = useState(false);
  const [siteIndex, setSite] = useState(0);
  const [sliderOpen, setSliderOpen] = useState(false);
  const [selectedSlider, setSelectedSlider] = useState<{ id: string; context: string } | null>(null);
  const [raw, setRaw] = useState(false);
  const [pasteMenuOpen, setPasteMenuOpen] = useState(false);
  const pasteMenuRef = useRef<HTMLDivElement>(null);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const addMenuRef = useRef<HTMLDivElement>(null);

  const shownPar = resultMode ? resultPar ?? null : par;
  const shownOdf = resultMode ? resultOdf ?? null : odf;
  const locked = readOnly || resultMode;
  const sourceLabels = useMemo(() => resolveFilePairLabels({
    inputPath: odfMode ? (sourceFiles?.odfIn ?? odf?.path) : (sourceFiles?.parIn ?? par?.path),
    resultPath: odfMode ? (sourceFiles?.odfOut ?? resultOdf?.path) : (sourceFiles?.parOut ?? resultPar?.path),
    fallbackInput: t.input,
    fallbackResult: t.finish,
  }), [odfMode, sourceFiles?.odfIn, sourceFiles?.odfOut, sourceFiles?.parIn, sourceFiles?.parOut, odf?.path, par?.path, resultOdf?.path, resultPar?.path, t.input, t.finish]);
  const useFinalFractions = resultMode || !startFractions.length;
  const fractions = useFinalFractions ? finishFractions : startFractions;
  const fractionSource = useFinalFractions ? sourceLabels.result : sourceLabels.input;
  const percent = useMemo(() => new Intl.NumberFormat(language, { maximumFractionDigits: 1 }), [language]);

  useEffect(() => {
    if (odfMode ? !resultOdf : !resultPar) setResultMode(false);
  }, [odfMode, resultPar, resultOdf]);

  useEffect(() => {
    if (!navigation) return;
    setPanel(navigation.mode);
    setResultMode(false);
    setSite(navigation.site);
  }, [navigation]);
  useEffect(() => {
    setPasteMenuOpen(false);
    setAddMenuOpen(false);
  }, [spectrum, siteIndex, odfMode, resultMode]);

  useEffect(() => {
    if (!pasteMenuOpen && !addMenuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (pasteMenuRef.current && !pasteMenuRef.current.contains(event.target as Node)) {
        setPasteMenuOpen(false);
      }
      if (addMenuRef.current && !addMenuRef.current.contains(event.target as Node)) {
        setAddMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setPasteMenuOpen(false); setAddMenuOpen(false); }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [pasteMenuOpen, addMenuOpen]);

  const maxIndex = Math.max(0, (shownPar?.sites.length ?? 1) - 1);
  const index = Math.min(siteIndex, maxIndex);
  const sliderContext = JSON.stringify([par?.path, spectrum, index, panel, resultMode]);
  const selectedSliderId = selectedSlider?.context === sliderContext ? selectedSlider.id : null;
  useLayoutEffect(() => {
    setSelectedSlider((prev) => (prev?.context === sliderContext ? prev : null));
  }, [sliderContext]);

  const sliderFields = new Map<string, ActiveSliderField>();
  function bindSliderField(spec: {
    id: string;
    label: string;
    siteLabel?: string;
    value: number;
    integer?: boolean;
    bounds?: ParameterBounds;
    inherited?: boolean;
    disabled?: boolean;
    apply(value: number, options?: ParameterEditOptions): void;
  }): SliderInput {
    const kind = parameterKind(spec.id, spec.integer);
    const descriptor: ActiveSliderField = {
      id: spec.id,
      label: spec.label,
      siteLabel: spec.siteLabel,
      kind,
      value: spec.value,
      bounds: spec.bounds,
      inherited: spec.inherited,
      disabled: spec.disabled,
      apply: spec.apply,
    };
    sliderFields.set(descriptor.id, descriptor);
    return {
      active: sliderOpen && parTab && selectedSliderId === descriptor.id,
      onFocus: () => setSelectedSlider((prev) => (prev?.context === sliderContext && prev.id === descriptor.id
        ? prev
        : { id: descriptor.id, context: sliderContext })),
      onStep: (direction, mode, currentValue) => {
        if (descriptor.disabled || descriptor.inherited) return;
        const next = stepParameter(descriptor.kind, currentValue, direction, mode, descriptor.bounds);
        if (next !== descriptor.value) descriptor.apply(next);
      },
    };
  }

  const requested = navigation && navigation.mode === panel && !resultMode &&
    (navigation.mode === 'odf' || (navigation.spectrum === spectrum && navigation.site === index)) ? navigation : null;
  const reveal = (...fields: (keyof Site)[]) => requested?.mode === 'par' && fields.some((field) => field === requested.field);
  useLayoutEffect(() => {
    if (!requested) return;
    const target = panelScroll.current?.querySelector<HTMLElement>(`[data-parameter-path="${CSS.escape(requested.path)}"]`);
    if (target) {
      target.scrollIntoView({ block: 'center', inline: 'nearest' });
      const field = target.querySelector<HTMLInputElement>('input:enabled') ?? target;
      field.focus({ preventScroll: true });
    }
    onNavigationComplete();
  }, [requested, onNavigationComplete]);

  const site = shownPar?.sites[index];
  const firstSite = spectrum > 0 ? first?.sites[index] : undefined;
  const map = resultMode ? none : inheritance;
  const root = `sites.${index}`;
  const siteLabel = `${t.site} ${index + 1}`;

  function editSite(fn: (target: Site) => void, options?: ParameterEditOptions) {
    editPar((target) => {
      if (target.sites[index]) fn(target.sites[index]);
    }, options);
  }

  const tip = (key: string) => getParameterTooltip(key, language);

  function parNumber(key: NumericKey<ParFile>, label: string, integer = true, options?: { min?: number; max?: number; testId?: string }) {
    if (!shownPar) return null;
    const inherited = !!map[key];
    const value = inheritedValue(key, shownPar[key], first?.[key], map);
    const min = options?.min ?? (key === 'b0' ? Number.MIN_VALUE : key === 'nfld' ? 2 : undefined);
    const max = options?.max;
    const apply = (next: number, editOptions?: ParameterEditOptions) => editPar((target) => { target[key] = next; }, editOptions);
    return <ScalarField key={key} label={label} value={value}
      t={t} integer={integer} formatKind={parameterKind(key, integer)} inherited={inherited} disabled={locked} tooltip={tip(key)}
      min={min} max={max} testId={options?.testId}
      slider={bindSliderField({ id: key, label, value, integer, bounds: { min, max }, inherited, disabled: locked, apply })}
      onChange={apply} />;
  }

  function siteNumber(key: NumericKey<Site>, label: string, integer = true, choices?: readonly number[]) {
    if (!site) return null;
    const path = `${root}.${key}`;
    const inherited = !!map[path];
    const value = inheritedValue(path, site[key], firstSite?.[key], map);
    const apply = (next: number, editOptions?: ParameterEditOptions) => editSite((target) => {
      if (key === 'in2') updateSpin(target, next);
      else target[key] = next;
    }, editOptions);
    return <ScalarField key={key} label={label} value={value}
      t={t} choices={choices} integer={integer} formatKind={parameterKind(path, integer)} inherited={inherited} disabled={locked} tooltip={tip(path)}
      slider={choices ? undefined : bindSliderField({ id: path, label, siteLabel, value, integer, inherited, disabled: locked, apply })}
      onChange={apply} />;
  }

  function inlineSiteScalar(
    key: NumericKey<Site>,
    label: string,
    integer = true,
    choices?: readonly number[],
    min?: number,
    max?: number,
  ) {
    if (!site) return null;
    const path = `${root}.${key}`;
    const inherited = !!map[path];
    const value = inheritedValue(path, site[key], firstSite?.[key], map);
    const isDisabled = locked || inherited;
    const options = choices && (choices.includes(value) ? choices : [...choices, value]);
    const entry = tip(path);
    const handleChange = (next: number, editOptions?: ParameterEditOptions) => editSite((target) => {
      if (key === 'in2') updateSpin(target, next);
      else target[key] = next;
    }, editOptions);
    const slider = options ? undefined : bindSliderField({
      id: path, label, siteLabel, value, integer, bounds: { min, max }, inherited, disabled: locked, apply: handleChange,
    });
    return <label className="inline-scalar inline-flex items-center gap-1" key={key}
      data-slider-active={slider?.active || undefined}>
      {entry ? <InfoTooltip entry={entry} focusable={false} openDelayMs={160}><span>{label}</span></InfoTooltip> : <span>{label}</span>}
      {options ? <select aria-label={label}
        className="number w-[46px]"
        value={value} disabled={isDisabled} onChange={(e) => handleChange(Number(e.target.value))}>
        {options.map((choice) => <option key={choice} value={choice}>{choice}</option>)}
      </select> : <NumberInput
        className={integer ? 'w-[56px]' : 'w-[96px]'}
        testId={synthesis && key === 'in2' ? 'synth-site-in2' : undefined}
        label={label} value={value} onChange={handleChange} t={t} integer={integer} formatKind={parameterKind(path, integer)} min={min} max={max} disabled={isDisabled}
        onFocus={slider?.onFocus} onStep={slider?.onStep} />}
      {inherited && <span className="text-[var(--accent)]" title={t.inherited}><Link2 size={10} /></span>}
    </label>;
  }

  function makeCell(
    path: string,
    label: string,
    ariaLabel: string,
    param: Param,
    firstParam: Param | undefined,
    change: (value: Param, options?: ParameterEditOptions) => void,
  ): ParamLineCell {
    const inherited = !!(map[path] || map[`${path}.value`]);
    const shown = inherited && firstParam
      ? { value: firstParam.value, flag: map[`${path}.flag`] ? firstParam.flag : param.flag }
      : param;
    const slider = bindSliderField({
      id: path,
      label,
      siteLabel,
      value: shown.value,
      inherited,
      disabled: locked,
      apply: (next, options) => change({ ...shown, value: next }, options),
    });
    return {
      key: path,
      parameterPath: `pars.${spectrum}.${path}.value`,
      label,
      ariaLabel,
      value: shown,
      formatKind: parameterKind(path),
      inherited,
      tooltip: tip(path),
      slider,
      onChange: (next) => change(next),
      onDetach: !locked && inherited && param.flag >= 0 && param.flag <= 5
        ? () => change(independent(param, firstParam))
        : undefined,
    };
  }

  async function copyRowText(params: Param[], comment: string) {
    try {
      await navigator.clipboard.writeText(formatParamRow(params, comment));
      onNotice?.(t.copied);
    } catch {
      onNotice?.(t.pasteFailed, true);
    }
  }

  function applyRowPaste(
    text: string,
    current: Param[],
    apply: (next: Param[]) => void,
    allowPrefixCount?: number,
  ): boolean {
    const parsed = parseParamRowPaste(text, current.length, current);
    if (parsed) {
      apply(parsed);
      onNotice?.(t.pastedRow);
      return true;
    }
    if (allowPrefixCount && allowPrefixCount < current.length) {
      const partial = parseParamRowPaste(text, allowPrefixCount, current.slice(0, allowPrefixCount));
      if (partial) {
        apply([...partial, ...current.slice(allowPrefixCount)]);
        onNotice?.(t.pastedRow);
        return true;
      }
    }
    return false;
  }

  async function pasteRowFromClipboard(current: Param[], apply: (next: Param[]) => void, allowPrefixCount?: number) {
    try {
      const text = await navigator.clipboard.readText();
      if (!applyRowPaste(text, current, apply, allowPrefixCount)) {
        onNotice?.(t.pasteFailed, true);
      }
    } catch {
      onNotice?.(t.pasteFailed, true);
    }
  }

  async function handleCopySite() {
    if (!site) return;
    let text = '';
    try {
      text = window.go?.main?.App
        ? await app().FormatSitePar(site, index > 0)
        : formatSiteLocal(site, index > 0);
    } catch {
      text = formatSiteLocal(site, index > 0);
    }
    try {
      await navigator.clipboard.writeText(text);
      onNotice?.(t.copied);
    } catch {
      onNotice?.(t.pasteFailed, true);
    }
  }

  async function handlePasteSite(mode: 'replace' | 'append') {
    setPasteMenuOpen(false);
    if (locked || !shownPar) return;
    if (mode === 'append' && shownPar.sites.length >= 4) return;
    try {
      const text = await navigator.clipboard.readText();
      if (!text.trim()) {
        onNotice?.(t.pasteFailed, true);
        return;
      }
      const parsed = await app().ParseSitePar(text);
      pasteSite?.(parsed, mode, index);
      if (mode === 'append') setSite(shownPar.sites.length);
      onNotice?.(t.pastedSite);
    } catch {
      onNotice?.(t.pasteFailed, true);
    }
  }

  async function handlePasteSnippet() {
    setPasteMenuOpen(false);
    if (locked || !site) return;
    try {
      const text = await navigator.clipboard.readText();
      const result = text.trim() ? parseParSnippet(text, site) : null;
      if (!result) {
        onNotice?.(t.pasteFailed, true);
        return;
      }
      editPar((target) => {
        if (target.sites[index]) target.sites[index] = result.next;
      });
      onNotice?.(`${t.pastedSnippet} ${result.matched.join(', ')}`);
    } catch {
      onNotice?.(t.pasteFailed, true);
    }
  }

  function symmetryButtons(key: TensorKey, hasInheritance: boolean) {
    return <div className="segmented">
      {(['iso', 'axial', 'rhombic'] as const).map((mode) => (
        <button key={mode} type="button" disabled={locked || hasInheritance}
          onClick={() => editSite((target) => { target[key] = tensorSymmetry(key, mode, target[key]); })}>
          {t[mode]}
        </button>
      ))}
    </div>;
  }

  function paramArrayRow(
    key: ParamArrayKey<Site>,
    title: string,
    labels: readonly string[],
    comment: string,
    options?: { symmetry?: TensorKey; extras?: ReactNode },
  ) {
    if (!site) return null;
    const cells = site[key].map((param, i) => makeCell(
      `${root}.${key}.${i}`,
      labels[i],
      `${title} · ${labels[i]}`,
      param,
      firstSite?.[key][i],
      (value, editOptions) => editSite((target) => { target[key][i] = value; }, editOptions),
    ));
    const hasInheritance = cells.some((cell) => cell.inherited);
    const apply = (next: Param[]) => editSite((target) => { target[key] = next; });
    const extras = (options?.extras || options?.symmetry) ? <>
      {options.extras}
      {options.symmetry && symmetryButtons(options.symmetry, hasInheritance)}
    </> : undefined;
    return <ParamLineRow
      key={key}
      title={title}
      titleTooltip={tip(key)}
      cells={cells}
      t={t}
      extras={extras}
      disabled={locked}
      hideFlags={hideFlags}
      pasteDisabled={hasInheritance}
      onCopyRow={() => void copyRowText(cells.map((c) => c.value), comment)}
      onPasteRow={() => void pasteRowFromClipboard(site[key], apply)}
      onRawPaste={(text) => applyRowPaste(text, site[key], apply)}
    />;
  }

  function numericArray(key: 'basis' | 'nonBrownian', names: string[]) {
    return site?.[key].map((value, i) => {
      const path = `${root}.${key}.${i}`;
      const inherited = !!(map[path] || map[`${root}.${key}`]);
      const current = inherited ? firstSite?.[key][i] ?? value : value;
      const apply = (next: number, editOptions?: ParameterEditOptions) => editSite((target) => { target[key][i] = next; }, editOptions);
      return <ScalarField key={path} label={names[i]} value={current} t={t}
        inherited={inherited} disabled={locked} tooltip={tip(path)}
        slider={bindSliderField({ id: path, label: names[i], siteLabel, value: current, integer: true, inherited, disabled: locked, apply })}
        onChange={apply} />;
    });
  }

  const in2 = site ? inheritedValue(`${root}.in2`, site.in2, firstSite?.in2, map) : 0;
  const showFix = !!site && !!in2 && !locked && (!site.basis[4] || !site.nstep)
    && !map[`${root}.basis.4`] && !map[`${root}.basis`] && !map[`${root}.nstep`];
  const basisSummary = site ? (() => {
    const dims = site.basis.map((v, i) => (map[`${root}.basis.${i}`] || map[`${root}.basis`]) ? (firstSite?.basis[i] ?? v) : v);
    const nstep = inheritedValue(`${root}.nstep`, site.nstep, firstSite?.nstep, map);
    const nort = inheritedValue(`${root}.nort`, site.nort, firstSite?.nort, map);
    return `${dims.join('/')} · NSTEP ${nstep} · NORT ${nort}`;
  })() : undefined;

  const nonBrownianNames = [t.paramMl, t.paramMxy, t.paramMzz];

  const shiftCells = site ? [
    makeCell(`${root}.shift`, t.paramShift, t.paramShift, site.shift, firstSite?.shift, (v, opt) => editSite((target) => { target.shift = v; }, opt)),
    makeCell(`${root}.phase`, t.paramPhase, t.paramPhase, site.phase, firstSite?.phase, (v, opt) => editSite((target) => { target.phase = v; }, opt)),
    makeCell(`${root}.content`, t.paramContent, t.paramContent, site.content, firstSite?.content, (v, opt) => editSite((target) => { target.content = v; }, opt)),
  ] : [];
  const shiftInherited = shiftCells.some((c) => c.inherited);

  const gaussCells = site ? [
    makeCell(`${root}.gib0`, t.paramGib0, t.paramGib0, site.gib0, firstSite?.gib0, (v, opt) => editSite((target) => { target.gib0 = v; }, opt)),
    makeCell(`${root}.gib2`, t.paramGib2, t.paramGib2, site.gib2, firstSite?.gib2, (v, opt) => editSite((target) => { target.gib2 = v; }, opt)),
    makeCell(`${root}.gibX`, t.paramGibX, t.paramGibX, site.gibX, firstSite?.gibX, (v, opt) => editSite((target) => { target.gibX = v; }, opt)),
    makeCell(`${root}.lbg`, t.paramLbg, t.paramLbg, site.lbg, firstSite?.lbg, (v, opt) => editSite((target) => { target.lbg = v; }, opt)),
  ] : [];
  const gaussInherited = gaussCells.some((c) => c.inherited);

  const wCells = site ? [
    makeCell(`${root}.w.0`, 'Wₓₓ', 'Wₓₓ', site.w[0], firstSite?.w[0], (v, opt) => editSite((target) => { target.w[0] = v; }, opt)),
    makeCell(`${root}.w.1`, 'Wᵧᵧ', 'Wᵧᵧ', site.w[1], firstSite?.w[1], (v, opt) => editSite((target) => { target.w[1] = v; }, opt)),
    makeCell(`${root}.w.2`, 'W𝑧𝑧', 'W𝑧𝑧', site.w[2], firstSite?.w[2], (v, opt) => editSite((target) => { target.w[2] = v; }, opt)),
    makeCell(`${root}.lbl`, t.paramLbl, t.paramLbl, site.lbl, firstSite?.lbl, (v, opt) => editSite((target) => { target.lbl = v; }, opt)),
  ] : [];
  const wTensorInherited = wCells.slice(0, 3).some((c) => c.inherited);
  const wRowInherited = wCells.some((c) => c.inherited);

  const siteBar = !odfMode && editorTab && shownPar && site && <div className="site-bar" data-testid="site-bar">
    <div className="segmented" aria-label={t.site}>
      {shownPar.sites.map((_, i) => {
        const fraction = shownPar.sites.length === fractions.length ? fractions[i] : undefined;
        return <button key={i} type="button" data-testid={synthesis ? `synth-site-${i + 1}` : undefined} aria-label={`${t.site} ${i + 1}`} aria-pressed={i === index} onClick={() => setSite(i)}>
          <span className="site-dot" aria-hidden="true"
            style={{ backgroundColor: chartPalettes[theme].sites[i % chartPalettes[theme].sites.length] }} />
          {t.site} {i + 1}
          {fraction !== undefined && <span className="spin-fraction"
            title={`${fractionSource} · ${t.spinFraction} ${fraction.toPrecision(6)}% · ${t.spinFractionHint}`}>{percent.format(fraction)}%</span>}
        </button>;
      })}
    </div>
    <div className="site-actions">
      {synthesis ? <div className="site-paste relative" ref={addMenuRef}>
        <button type="button" className="icon-btn" data-testid="synth-add" title={t.addSite} aria-label={t.addSite}
          aria-haspopup="menu" aria-expanded={addMenuOpen}
          disabled={locked || shownPar.sites.length >= 4}
          onClick={() => setAddMenuOpen((open) => !open)}>
          <Plus size={16} />
        </button>
        {addMenuOpen && <div role="menu"
          className="site-paste-menu absolute right-0 top-full mt-1 z-30 min-w-[180px] p-1 rounded-md border border-[var(--line)] bg-[var(--popover)] shadow-lg grid gap-0.5">
          {([
            ['singlet', synthesis.labels.synthSinglet],
            ['nitroxide', synthesis.labels.synthNitroxide],
            ['doublet', synthesis.labels.synthDoublet],
          ] as const).map(([preset, label]) => <button key={preset} type="button" role="menuitem" data-testid={`synth-add-${preset}`}
            className="text-left px-2.5 py-1.5 rounded text-[13px] text-[var(--text)] hover:bg-[var(--hover)]"
            onClick={() => {
              setAddMenuOpen(false);
              synthesis.addPreset(preset);
              setSite(shownPar.sites.length);
            }}>{label}</button>)}
        </div>}
      </div> : <button type="button" className="icon-btn" title={t.addSite} aria-label={t.addSite}
        disabled={locked || shownPar.sites.length >= 4}
        onClick={() => { editSites(false, index); setSite(shownPar.sites.length); }}>
        <Plus size={16} />
      </button>}
      <button type="button" className="icon-btn" data-testid={synthesis ? 'synth-add-duplicate' : undefined} title={t.duplicateSite} aria-label={t.duplicateSite}
        disabled={locked || shownPar.sites.length >= 4}
        onClick={() => { editSites(true, index); setSite(shownPar.sites.length); }}>
        <CopyPlus size={16} />
      </button>
      <button type="button" className="icon-btn" title={t.deleteSite} aria-label={t.deleteSite}
        disabled={locked || shownPar.sites.length <= 1}
        onClick={() => {
          removeSite?.(index);
          if (index >= shownPar.sites.length - 1) setSite(Math.max(0, index - 1));
        }}>
        <Trash2 size={15} />
      </button>
      <span className="w-px h-4 bg-[var(--line)] mx-0.5 shrink-0" aria-hidden="true" />
      <button type="button" className="icon-btn" title={t.copySite} aria-label={t.copySite}
        onClick={() => void handleCopySite()}>
        <Copy size={15} />
      </button>
      <div className="site-paste relative" ref={pasteMenuRef}>
        <button type="button" className="button subtle"
          title={t.pasteSite} aria-label={t.pasteSite} aria-haspopup="menu" aria-expanded={pasteMenuOpen}
          disabled={locked} onClick={() => setPasteMenuOpen((open) => !open)}>
          <ClipboardPaste size={14} />
          <span>{t.pasteSite}</span>
          <ChevronDown size={13} />
        </button>
        {pasteMenuOpen && <div role="menu"
          className="site-paste-menu absolute right-0 top-full mt-1 z-30 min-w-[210px] p-1 rounded-md border border-[var(--line)] bg-[var(--popover)] shadow-lg grid gap-0.5">
          <button type="button" role="menuitem"
            className="text-left px-2.5 py-1.5 rounded text-[13px] text-[var(--text)] hover:bg-[var(--hover)]"
            onClick={() => void handlePasteSite('replace')}>
            {t.pasteReplaceSite}
          </button>
          <button type="button" role="menuitem"
            className="text-left px-2.5 py-1.5 rounded text-[13px] text-[var(--text)] hover:bg-[var(--hover)]"
            disabled={shownPar.sites.length >= 4}
            onClick={() => void handlePasteSite('append')}>
            {t.pasteAddSite}
          </button>
          <div className="h-px bg-[var(--line)] my-0.5" role="separator" />
          <button type="button" role="menuitem"
            className="text-left px-2.5 py-1.5 rounded text-[13px] text-[var(--text)] hover:bg-[var(--hover)]"
            onClick={() => void handlePasteSnippet()}>
            {t.pasteSnippet}
          </button>
        </div>}
      </div>
    </div>
  </div>;

  const panelBody = <div className="panel-scroll" ref={panelScroll}>
      {!synthesis && <div hidden={panel !== 'runs'}>{runsPanel}</div>}
      {!synthesis && <div hidden={panel !== 'variables'}>{variablesPanel}</div>}
      {editorTab && <>
      {!synthesis && resultMode && <div className="fit-result-banner">
        <span>{t.finalPreview} <strong>{resultLabel || t.runNameHint}</strong></span>
        <button type="button" className="button subtle" disabled={readOnly || !canPromote}
          title={t.useFinalHint} onClick={onPromote}><ArrowDownToLine size={14} />{t.useFinal}</button>
      </div>}
      {!synthesis && !resultMode && <>
        <div className="panel-title parameter-overview">
          <h2>{t.parameters}</h2>
          <div className="count-strip">
            <span><InfoTooltip entry={tip('fileNprm')!} focusable={false} openDelayMs={160}>{t.fileNprm}</InfoTooltip> <b>{count ?? par?.fileNprm ?? t.none}</b></span>
            {!(isotropic && odfCount === 0) && <span><InfoTooltip entry={tip('varyingOdf')!} focusable={false} openDelayMs={160}>{t.varyingOdf}</InfoTooltip> <b>{odfCount ?? t.none}</b></span>}
            <span><InfoTooltip entry={tip('jvar')!} focusable={false} openDelayMs={160}>{t.jvar}</InfoTooltip> <b>{variableCount ?? t.none}</b></span>
          </div>
        </div>
        <Diagnostics entries={diagnostics} />
      </>}

      {!odfMode && shownPar && <div className="parameter-groups field-summary">
        <Section title={t.fieldMode} expanded>
          <div className="field-summary-grid">
            {synthesis ? <>
              {parNumber('b0', 'B0', false, { testId: 'synth-b0' })}
              {parNumber('fieldI', 'Fieldi', false, { testId: 'synth-fieldI' })}
              {parNumber('fieldF', 'Fieldf', false, { testId: 'synth-fieldF' })}
              {parNumber('nfld', 'NFLD', true, { min: 2, max: 4096, testId: 'synth-nfld' })}
            </> : essentialFields.map(([key, label, integer]) => parNumber(key, label, integer))}
          </div>
          {!synthesis && <details className="more-fields">
            <summary className="hover:text-[var(--text)]">{t.moreFieldOptions}</summary>
            <div className="scalar-grid pt-1.5">
              {extraFields.map(([key, label, integer]) => parNumber(key, label, integer))}
            </div>
          </details>}
        </Section>
      </div>}

      {odfMode ? (
        <fieldset disabled={locked} className="edit-fieldset">
          {shownOdf ? <OdfEditor odf={shownOdf} t={t} language={language} change={editOdf} navigationSite={requested?.site} /> : <p className="muted empty-inline">{t.noOdf}</p>}
        </fieldset>
      ) : (
        <div className="edit-fieldset" data-disabled={locked || undefined}>
          {shownPar && site ? <div key={`${spectrum}.${index}.${resultMode}`} className="parameter-groups">
            <Section title={t.base} expanded>
              <div className="param-line grid gap-1 min-w-0">
                <div className="param-line-head flex items-center gap-2 flex-wrap min-h-[24px]">
                  <strong className="param-line-title mr-auto">
                    <InfoTooltip entry={tip('spin')!} focusable={false} openDelayMs={160}>{t.spin}</InfoTooltip>
                  </strong>
                  {inlineSiteScalar('in2', '2I (in2)', true, undefined, 0, 99)}
                  {inlineSiteScalar('gamman', 'GammaN', false)}
                  {showFix && <button type="button" className="button subtle px-2!"
                    onClick={() => editSite((target) => updateSpin(target, target.in2))}>{t.fixes}</button>}
                </div>
              </div>

              <ParamLineRow
                title={t.signal}
                titleTooltip={tip('signal')}
                cells={shiftCells}
                t={t}
                disabled={locked}
                hideFlags={hideFlags}
                pasteDisabled={shiftInherited}
                onCopyRow={() => void copyRowText(shiftCells.map((c) => c.value), 'Shift, phase, content')}
                onPasteRow={() => void pasteRowFromClipboard(
                  [site.shift, site.phase, site.content],
                  (next) => editSite((target) => { [target.shift, target.phase, target.content] = next; }),
                )}
                onRawPaste={(text) => applyRowPaste(
                  text,
                  [site.shift, site.phase, site.content],
                  (next) => editSite((target) => { [target.shift, target.phase, target.content] = next; }),
                )}
              />

              <ParamLineRow
                title={t.paramGauss}
                titleTooltip={tip('gauss')}
                cells={gaussCells}
                t={t}
                disabled={locked}
                hideFlags={hideFlags}
                pasteDisabled={gaussInherited}
                onCopyRow={() => void copyRowText(gaussCells.map((c) => c.value), 'gib0, gib2, gibX, Gaussian width')}
                onPasteRow={() => void pasteRowFromClipboard(
                  [site.gib0, site.gib2, site.gibX, site.lbg],
                  (next) => editSite((target) => { [target.gib0, target.gib2, target.gibX, target.lbg] = next; }),
                  3,
                )}
                onRawPaste={(text) => applyRowPaste(
                  text,
                  [site.gib0, site.gib2, site.gibX, site.lbg],
                  (next) => editSite((target) => { [target.gib0, target.gib2, target.gibX, target.lbg] = next; }),
                  3,
                )}
              />

              <ParamLineRow
                title={t.paramLorentz}
                titleTooltip={tip('w')}
                cells={wCells}
                t={t}
                disabled={locked}
                hideFlags={hideFlags}
                pasteDisabled={wRowInherited}
                extras={<>
                  {inlineSiteScalar('itw', 'ITW', true, [0, 1, 2])}
                  {symmetryButtons('w', wTensorInherited)}
                </>}
                onCopyRow={() => void copyRowText(wCells.map((c) => c.value), 'Wxx, Wyy, Wzz, Lorentz width')}
                onPasteRow={() => void pasteRowFromClipboard(
                  [...site.w, site.lbl],
                  (next) => editSite((target) => { target.w = next.slice(0, 3); target.lbl = next[3]; }),
                  3,
                )}
                onRawPaste={(text) => applyRowPaste(
                  text,
                  [...site.w, site.lbl],
                  (next) => editSite((target) => { target.w = next.slice(0, 3); target.lbl = next[3]; }),
                  3,
                )}
              />

              {paramArrayRow('g', t.paramGFactor, ['gₓₓ', 'gᵧᵧ', 'g𝑧𝑧'], 'g-values', { symmetry: 'g' })}

              {in2 > 0 ? (
                paramArrayRow('a', t.paramATensor, ['Aₓₓ', 'Aᵧᵧ', 'A𝑧𝑧'], 'A-values', { symmetry: 'a' })
              ) : (
                <Section title={t.paramATensor} expanded={reveal('a')}>
                  {paramArrayRow('a', t.paramATensor, ['Aₓₓ', 'Aᵧᵧ', 'A𝑧𝑧'], 'A-values', { symmetry: 'a' })}
                </Section>
              )}

              {paramArrayRow('d', `D · ${t.diff}`, ['Dₓ', 'Dᵧ', 'D𝑧'], 'Dx, Dy, Dz', { symmetry: 'd' })}
            </Section>

            <Section title={t.basis} hint={basisSummary}>
              <div className="scalar-grid">
                {numericArray('basis', basisNames)}
                {siteNumber('cgtol', 'CGtol', false)}
                {siteNumber('nstep', 'NSTEP')}
                {siteNumber('nort', 'NORT')}
                {index > 0 && siteNumber('siteType', 'IItypeSite')}
                {!synthesis && parNumber('xtol', 'Xtol', false)}
                {!synthesis && parNumber('ftol', 'Ftol', false)}
                {!synthesis && parNumber('gtol', 'Gtol', false)}
              </div>
            </Section>

            <Section title={t.tilts} expanded={reveal('magTilt', 'diffTilt')} active={activeParameters([...site.magTilt, ...site.diffTilt])}>
              {paramArrayRow('magTilt', t.paramMagTilt, ['α (alm)', 'β (bem)', 'γ (gam)'], 'alm, bem, gam')}
              {paramArrayRow('diffTilt', t.paramDiffTilt, ['α (ald)', 'β (bed)', 'γ (gad)'], 'ald, bed, gad')}
            </Section>

            <Section title={t.jumps} expanded={reveal('pm', 'jumps')}
              active={site.ist !== 0 || site.nonBrownian.some((v) => v !== 0) || activeParameters([...site.pm, ...site.jumps])}>
              <div className="scalar-grid">{siteNumber('ist', 'IST')}{numericArray('nonBrownian', nonBrownianNames)}</div>
              {paramArrayRow('pm', t.paramResidence, [t.paramPml, t.paramPmxy, t.paramPmzz], 'pml, pmxy, pmzz')}
              {paramArrayRow('jumps', t.paramJumps, [t.paramDjf, t.paramDjfprp, t.paramOss], 'djf, djfprp, oss')}
            </Section>

            <Section title={t.potential} expanded={reveal('pot1', 'pot2', 'angles')}
              active={site.ipt !== 0 || activeParameters([...site.pot1, ...site.pot2, ...site.angles])}>
              {paramArrayRow('pot1', t.paramPot1, ['c20', 'c22', 'c40'], 'c20, c22, c40')}
              {paramArrayRow('pot2', t.paramPot2, ['c42', 'c44', 'dlam'], 'c42, c44, dlam')}
              <div className="scalar-grid">{siteNumber('ipdf', 'IPDF')}{siteNumber('ipt', 'IPT')}</div>
              {paramArrayRow('angles', t.paramAngles, ['φ (angfi)', 'ψ (psi)', 'ξ (angksi)'], 'angfi, psi, angksi')}
            </Section>

            <Section title={t.libration} expanded={reveal('lib1', 'lib2')} active={site.keyLib !== 0 || activeParameters([...site.lib1, ...site.lib2])}>
              <div className="scalar-grid">{siteNumber('keyLib', 'KeyLib')}</div>
              {paramArrayRow('lib1', t.paramLibAmp, ['Lₓ', 'Lᵧ', 'L𝑧'], 'librations')}
              {paramArrayRow('lib2', t.paramLibAxes, ['α', 'β', 'γ'], 'librations')}
            </Section>

            <Section title={t.nuclei} expanded={reveal('addNuclei')} active={!!site.addNuclei?.length}>
              {(site.addNuclei ?? []).map((nucleus, i) => {
                const fields = `${root}.addNuclei.${i}`;
                const firstNucleus = firstSite?.addNuclei?.[i];
                const nucleusCells = [
                  makeCell(`${fields}.aPar`, 'A∥', `#${i + 1} A∥`, nucleus.aPar, firstNucleus?.aPar,
                    (value, opt) => editSite((target) => { target.addNuclei![i].aPar = value; }, opt)),
                  makeCell(`${fields}.aPerp`, 'A⊥', `#${i + 1} A⊥`, nucleus.aPerp, firstNucleus?.aPerp,
                    (value, opt) => editSite((target) => { target.addNuclei![i].aPerp = value; }, opt)),
                ];
                const nucleusInherited = nucleusCells.some((c) => c.inherited);
                const applyNucleus = (next: Param[]) => editSite((target) => {
                  target.addNuclei![i].aPar = next[0];
                  target.addNuclei![i].aPerp = next[1];
                });
                return <div className="nucleus" key={i}>
                  <div className="scalar-grid">
                    {(['in2', 'eq'] as const).map((key) => {
                      const nucPath = `${fields}.${key}`;
                      const nucInherited = !!map[nucPath];
                      const nucVal = inheritedValue(nucPath, nucleus[key], firstNucleus?.[key], map);
                      const nucLabel = key === 'eq' ? 'IEQs' : '2I';
                      const applyNucScalar = (value: number, opt?: ParameterEditOptions) => editSite((target) => { target.addNuclei![i][key] = value; }, opt);
                      return <ScalarField key={key} label={nucLabel} t={t}
                        value={nucVal}
                        inherited={nucInherited} disabled={locked}
                        choices={key === 'in2' ? [1, 2] : undefined}
                        tooltip={tip(`addNucleus.${key}`)}
                        slider={key === 'in2' ? undefined : bindSliderField({
                          id: nucPath, label: `#${i + 1} ${nucLabel}`, siteLabel, value: nucVal,
                          integer: true, inherited: nucInherited, disabled: locked, apply: applyNucScalar,
                        })}
                        onChange={applyNucScalar} />;
                    })}
                    <button type="button" className="icon-btn" aria-label={t.remove} title={t.remove} disabled={locked}
                      onClick={() => editSite((target) => { target.addNuclei!.splice(i, 1); })}><Trash2 size={15} /></button>
                  </div>
                  <ParamLineRow
                    title={`${t.paramAddNucleus} #${i + 1}`}
                    cells={nucleusCells}
                    t={t}
                    disabled={locked}
                    hideFlags={hideFlags}
                    pasteDisabled={nucleusInherited}
                    onCopyRow={() => void copyRowText(nucleusCells.map((c) => c.value), 'A parallel, A perpendicular')}
                    onPasteRow={() => void pasteRowFromClipboard([nucleus.aPar, nucleus.aPerp], applyNucleus)}
                    onRawPaste={(text) => applyRowPaste(text, [nucleus.aPar, nucleus.aPerp], applyNucleus)}
                  />
                </div>;
              })}
              <button type="button" className="button subtle" disabled={locked} onClick={() => editSite((target) => {
                (target.addNuclei ??= []).push({ in2: 1, eq: 0, aPerp: { value: 0, flag: 0 }, aPar: { value: 0, flag: 0 } });
              })}><Plus size={14} />{t.addNucleus}</button>
            </Section>
          </div> : <p className="muted empty-inline">{t.noPar}</p>}
        </div>
      )}

      {!synthesis && (odfMode ? shownOdf : shownPar) && <div className="raw-toolbar">
        <button type="button" className="button subtle" onClick={() => setRaw(!raw)} aria-expanded={raw}><Code size={16} />{t.raw}</button>
      </div>}
      {!synthesis && raw && (odfMode ? <pre className="raw-text">{shownOdf?.raw || t.rawEmpty}</pre> : shownPar && <RawPar key={shownPar.path} par={shownPar} t={t} />)}
      </>}
    </div>;

  const sliderLabels = parameterSliderStrings[language];
  const activeSliderField = parTab && selectedSliderId ? sliderFields.get(selectedSliderId) ?? null : null;

  return <section className="parameter-panel" aria-label={t.parameters}>
    <header className="panel-title parameter-toolbar">
      {synthesis ? <h2>{t.parameters}</h2> : (
        <div className="segmented parameter-views">
          <button type="button" aria-pressed={panel === 'par'} onClick={() => setPanel('par')}>.par</button>
          <button type="button" aria-pressed={panel === 'variables'} onClick={() => setPanel('variables')}>{t.variables}</button>
          <button type="button" aria-pressed={panel === 'runs'} onClick={() => setPanel('runs')}>{t.runs}</button>
        </div>
      )}
      {editorTab && <div className="parameter-tools">
        {!synthesis && <div className="segmented par-source-toggle">
          <button type="button" data-testid="par-source-input" title={sourceLabels.inputTitle} aria-pressed={!resultMode} onClick={() => setResultMode(false)}>{sourceLabels.input}</button>
          <button type="button" data-testid="par-source-result" title={sourceLabels.resultTitle} aria-pressed={resultMode} disabled={odfMode ? !resultOdf : !resultPar} onClick={() => setResultMode(true)}>{sourceLabels.result}</button>
        </div>}
        {parTab && <button
          type="button"
          className="icon-btn par-slider-toggle"
          data-testid="par-slider-toggle"
          aria-label={sliderLabels.sliderTitle}
          title={`${sliderLabels.sliderTitle} — ${sliderLabels.sliderHint}`}
          aria-pressed={sliderOpen}
          onClick={() => setSliderOpen((open) => !open)}
        >
          <SlidersHorizontal size={15} />
        </button>}
      </div>}
    </header>
    {siteBar}
    {sliderOpen && parTab && (
      <ParameterSlider
        field={activeSliderField}
        language={language}
        locked={locked}
        onDraggingChange={onSliderDraggingChange}
      />
    )}
    {panelBody}
  </section>;
}

function RawPar({ par, t }: { par: ParFile; t: Text }) {
  const [preview, setPreview] = useState('');
  useEffect(() => {
    let current = true;
    const timeout = window.setTimeout(() => {
      app().PreviewParText(par).then((text) => { if (current) setPreview(text); })
        .catch((error: unknown) => { if (current) setPreview(String(error)); });
    }, 100);
    return () => { current = false; clearTimeout(timeout); };
  }, [par]);
  const before = useMemo(() => par.raw?.split(/\r?\n/) ?? [], [par.raw]);
  const after = useMemo(() => preview.split(/\r?\n/), [preview]);
  const changes = useMemo(() => preview && before.length ? changedLines(before, after) : null, [before, after, preview]);
  return <div className="raw-compare">
    <div><h3>{t.original}</h3><pre className="raw-text">{before.length ? before.map((line, index) => <span key={index}
      data-change={changes?.before[index] ? 'before' : undefined}>{line}{'\n'}</span>) : t.rawEmpty}</pre></div>
    <div><h3>{t.preview}</h3><pre className="raw-text">{preview ? after.map((line, index) => <span key={index}
      data-change={changes?.after[index] ? 'after' : undefined}>{line}{'\n'}</span>) : t.busy}</pre></div>
  </div>;
}
