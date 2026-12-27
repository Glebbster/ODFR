import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { app, type Language, type OdfFile, type ParFile } from '../api';
import { changedLines } from '../diff';
import type { Text } from '../i18n';
import type { ParameterNavigation } from '../fitVariables';
import { odfConversionLosesData, odfForType } from '../odfWorkspace';
import { resolveFilePairLabels } from '../spectrum';
import { OdfEditor } from './OdfEditor';

export function OdfWorkspacePanel({ type, storageType, par, odf, savedOdf, resultOdf, odfFiles, site,
  language, t, readOnly, linksMatch, navigation, onNavigationComplete, onType, editOdf, onPromote, onOpenPotentialInPar }: {
  type: number; storageType: number; par: ParFile | null; odf: OdfFile | null; savedOdf?: OdfFile | null;
  resultOdf?: OdfFile | null; odfFiles?: { odfIn?: string; odfOut?: string }; language: Language; t: Text;
  site: number;
  readOnly: boolean; linksMatch: boolean; navigation: ParameterNavigation | null; onNavigationComplete(): void;
  onType(value: number): void; editOdf(fn: (odf: OdfFile) => void): void;
  onPromote(): void; onOpenPotentialInPar(site: number): void;
}) {
  const [final, setFinal] = useState(false), [raw, setRaw] = useState(false);
  const scroll = useRef<HTMLDivElement>(null);
  const usesOdfFile = type >= 2;
  const isFinal = final && usesOdfFile && !!resultOdf;
  const sourceLabels = useMemo(() => resolveFilePairLabels({
    inputPath: odfFiles?.odfIn ?? odf?.path,
    resultPath: odfFiles?.odfOut ?? resultOdf?.path,
    fallbackInput: t.input,
    fallbackResult: t.finish,
  }), [odfFiles?.odfIn, odfFiles?.odfOut, odf?.path, resultOdf?.path, t.input, t.finish]);
  const selected = Math.min(site, Math.max(0, (par?.sites.length ?? 1) - 1));
  const conversionLosesData = !!odf && odfConversionLosesData(odf, storageType);
  const shown = isFinal ? resultOdf : odf ? odfForType(odf, storageType, par?.sites.length) : null;
  const locked = readOnly || isFinal || conversionLosesData;
  useLayoutEffect(() => {
    if (!navigation || navigation.mode !== 'odf') return;
    const target = scroll.current?.querySelector<HTMLElement>(`[data-parameter-path="${CSS.escape(navigation.path)}"]`);
    if (!target) return;
    target.scrollIntoView({ block: 'center', inline: 'nearest' });
    (target.querySelector<HTMLInputElement>('input:enabled') ?? target).focus({ preventScroll: true });
    onNavigationComplete();
  }, [navigation, shown, onNavigationComplete]);
  const editor = shown && <OdfEditor odf={shown} t={t} language={language} readOnly={locked}
    navigationSite={navigation?.mode === 'odf' ? navigation.site : undefined} change={fn => editOdf(target => {
      const converted = odfForType(target, storageType, par?.sites.length);
      Object.assign(target, converted);
      fn(target);
    })} />;
  return <section className="parameter-panel odf-workspace" aria-label="ODF">
    <header className="panel-title"><h2>ODF</h2><div className="segmented par-source-toggle">
      <button type="button" data-testid="odf-source-input" title={sourceLabels.inputTitle} aria-pressed={!isFinal} onClick={() => setFinal(false)}>{sourceLabels.input}</button>
      <button type="button" data-testid="odf-source-result" title={sourceLabels.resultTitle} aria-pressed={isFinal} disabled={!usesOdfFile || !resultOdf} onClick={() => setFinal(true)}>{sourceLabels.result}</button>
    </div></header>
    <div className="panel-scroll" ref={scroll}>
      <div className="odf-type-row"><label>{t.odfType} <select aria-label={t.odfType} value={type} disabled={readOnly}
        onChange={event => { setFinal(false); onType(Number(event.target.value)); }}>
        {[t.odfType0, t.odfType1, t.odfType2, t.odfType3].map((label, value) => <option value={value} key={value}>{label}</option>)}
      </select></label></div>
      {!linksMatch && <p className="stable-notice">{t.saveLinks}</p>}
      {conversionLosesData && <p className="stable-notice" role="alert">{t.odfLossWarning}</p>}
      {usesOdfFile && resultOdf && <div className="odf-actions"><button type="button" className="button subtle" disabled={readOnly || !odf || odf.odfType !== resultOdf.odfType}
        onClick={onPromote}>{t.odfAccept}</button></div>}
      {type === 0 && <div className="odf-isotropic"><p>{t.odfIsotropicHint}</p><div className="odf-actions">
        {[1, 2, 3].map(value => <button key={value} type="button" className="button subtle" disabled={readOnly}
          onClick={() => { setFinal(false); onType(value); }}>{[t.odfType0, t.odfType1, t.odfType2, t.odfType3][value]}</button>)}
      </div><details><summary>{t.odfShowFile}</summary>{editor}</details></div>}
      {type === 1 && <div className="odf-isotropic">
        <p>{t.odfPotentialInParHint}</p>
        <div className="odf-actions">
          <button type="button" className="button primary" disabled={!par}
            onClick={() => onOpenPotentialInPar(selected)}>{t.odfOpenPotentialInPar}</button>
        </div>
      </div>}
      {usesOdfFile && (editor ?? <p className="muted">{t.odfNoFile}</p>)}
      {usesOdfFile && shown && <div className="raw-toolbar"><button type="button" className="button subtle" aria-expanded={raw} onClick={() => setRaw(!raw)}>{t.raw}</button></div>}
      {usesOdfFile && raw && shown && <RawOdf odf={shown} original={isFinal ? shown.raw : savedOdf?.raw ?? shown.raw} t={t} />}
    </div>
  </section>;
}

function RawOdf({ odf, original, t }: { odf: OdfFile; original?: string; t: Text }) {
  const [preview, setPreview] = useState('');
  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      app().PreviewOdfText(odf).then(value => { if (active) setPreview(value); })
        .catch((error: unknown) => { if (active) setPreview(String(error)); });
    }, 100);
    return () => { active = false; clearTimeout(timer); };
  }, [odf]);
  const before = useMemo(() => original?.split(/\r?\n/) ?? [], [original]);
  const after = useMemo(() => preview.split(/\r?\n/), [preview]);
  const changes = useMemo(() => preview && before.length ? changedLines(before, after) : null, [before, after, preview]);
  return <div className="raw-compare">
    <div><h3>{t.original}</h3><pre className="raw-text">{before.length ? before.map((line, index) => <span key={index}
      data-change={changes?.before[index] ? 'before' : undefined}>{line}{'\n'}</span>) : t.rawEmpty}</pre></div>
    <div><h3>{t.preview}</h3><pre className="raw-text">{preview ? after.map((line, index) => <span key={index}
      data-change={changes?.after[index] ? 'after' : undefined}>{line}{'\n'}</span>) : t.busy}</pre></div>
  </div>;
}
