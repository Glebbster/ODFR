import { useEffect, useState, type ReactNode } from 'react';
import {
  ArrowRight, Check, FilePlus2, FileText, FolderOpen, History, Layers,
  Download, ScanLine, SlidersHorizontal, Wrench,
} from 'lucide-react';
import {
  app,
  type BuildNamWorkspaceResult,
  type FileRole,
  type InitScan,
  type Language,
  type NamFile,
  type SavePreparedEsrResult,
  type Snapshot,
  type SyntheticPreset,
  type Theme,
} from '../api';
import type { Text } from '../i18n';
import { useWorkspaceFiles } from '../hooks/useWorkspaceFiles';
import { modelingStrings } from '../i18n/modelingStrings';
import { namBuilderStrings } from '../i18n/namBuilderStrings';
import type { BuilderMode } from '../namBuilder';
import { fillMissingOutputPaths, hasAllOutputPaths } from '../parameters';
import { EsrPrepDialog } from './EsrPrepDialog';
import { NamBuilderDialog } from './NamBuilderDialog';
import { BlankProjectCard } from './SyntheticWorkspace';

export function localPath(dir: string, selected: string) {
  const root = dir.replaceAll('\\', '/').replace(/\/$/, '');
  const path = selected.replaceAll('\\', '/');
  const inside = (/^[a-z]:/i.test(root) || root.startsWith('//')) ? path.toLowerCase().startsWith(root.toLowerCase() + '/') : path.startsWith(root + '/');
  return inside ? path.slice(root.length + 1) : selected;
}

function odfTypeLabel(value: number, t: Text): string {
  switch (value) {
    case 0: return t.odfType0;
    case 1: return t.odfType1;
    case 2: return t.odfType2;
    case 3: return t.odfType3;
    default: return String(value);
  }
}

type PrepSession = {
  mode: 'import' | 'prepare';
  sourcePath: string;
  targetEsrPath?: string;
  task: number;
  spectrum: number;
};

type BuilderSession = {
  initialMode?: BuilderMode;
};

export function WorkspaceTab({
  data, recent, t, language, theme, selection, beforePrep, beforeBuilder, onSaved, onNamBuilt, onError, busy,
  onOpen, pickDirectory, pickFile, edit, createBlank, openSynthesis, generateStarter, rescan, onModel,
}: {
  data: Snapshot | null; recent: string[]; t: Text; language: Language; theme: Theme; busy: boolean;
  selection: { task: number; spectrum: number };
  beforePrep(): Promise<boolean>;
  beforeBuilder(): Promise<boolean>;
  onSaved(result: SavePreparedEsrResult): void;
  onNamBuilt(result: BuildNamWorkspaceResult): void;
  onError(reason: unknown): void;
  createBlank(b0: number, preset?: SyntheticPreset): void;
  openSynthesis(): void;
  generateStarter(): void;
  onOpen(dir: string, nam?: string): void;
  pickDirectory(): void;
  pickFile(label: string, role?: FileRole): Promise<string>;
  edit(fn: (nam: NamFile) => void): void;
  rescan(): void;
  onModel(task: number, spectrum: number): void;
}) {
  const s = namBuilderStrings[language] ?? namBuilderStrings.en;
  const [path, setPath] = useState('');
  const [prep, setPrep] = useState<PrepSession | null>(null);
  const [builder, setBuilder] = useState<BuilderSession | null>(null);
  useEffect(() => setPath(data?.dir ?? ''), [data?.dir]);
  useEffect(() => { setPrep(null); setBuilder(null); }, [data?.dir]);

  async function openPrep(mode: 'import' | 'prepare', taskIndex: number, spectrumIndex: number, existingPath = '') {
    try {
      if (!data || busy) return;
      let sourcePath = existingPath;
      if (mode === 'import') {
        sourcePath = await app().PickFile(t.importSpectrum, [
          { displayName: t.spectrumFiles, pattern: '*.DTA;*.DSC;*.XGF;*.esr;*.txt;*.csv;*.asc;*.dat' },
          { displayName: '*', pattern: '*' },
        ]);
      }
      if (!sourcePath) return;
      if (!(await beforePrep())) return;
      setPrep({
        mode,
        sourcePath,
        targetEsrPath: mode === 'prepare' ? sourcePath : undefined,
        task: taskIndex,
        spectrum: spectrumIndex,
      });
    } catch (reason) {
      onError(reason);
    }
  }

  async function openNamBuilder(initialMode?: BuilderMode) {
    try {
      if (!data || busy) return;
      if (!(await beforeBuilder())) return;
      setBuilder({ initialMode });
    } catch (reason) {
      onError(reason);
    }
  }

  const importButton = (testId = 'workspace-import-esr') => (
    <button
      type="button"
      className="button subtle"
      data-testid={testId}
      title={t.importSpectrumHint}
      disabled={busy}
      onClick={() => void openPrep('import', selection.task, selection.spectrum)}
    >
      <Download size={15} />
      {t.importSpectrum}
    </button>
  );

  const status = useWorkspaceFiles(data, onError);
  const blank = !data?.scan?.spectra?.length && !data?.scan?.pars?.length;
  return <main className="workspace-scroll">
    <div className="workspace-content">
      <header className="workspace-title">
        <span className="workspace-icon"><FolderOpen size={24} strokeWidth={1.7} /></span>
        <div><h1>{t.folder}</h1><p>{t.folderHint}</p></div>
      </header>
      <form className="folder-path" onSubmit={(e) => { e.preventDefault(); if (path.trim()) onOpen(path.trim()); }}>
        <input aria-label={t.folder} className="path-input" placeholder={t.pathHint} value={path}
          onChange={(e) => setPath(e.target.value)} disabled={busy} />
        {path.trim() && path.trim() !== data?.dir && <button className="button" disabled={busy}>{t.open}</button>}
        <button className="button primary" type="button" onClick={pickDirectory} disabled={busy}><FolderOpen size={16} />{t.chooseFolder}</button>
      </form>
      {recent.length > 0 && <div className="recent-row"><History size={15} /><label htmlFor="recent">{t.recent}</label>
        <select id="recent" value="" disabled={busy} onChange={(e) => { if (e.target.value) onOpen(e.target.value); }}>
          <option value="">{t.none}</option>
          {recent.map((dir) => <option key={dir} value={dir}>{dir}</option>)}
        </select>
      </div>}
      {data && !!data.issues?.length && <ul className="notice-list">{data.issues.map((issue, i) => <li key={i}>{issue}</li>)}</ul>}
      {data?.nam && <article className="workspace-card">
        <header className="workspace-card-title">
          <div><FileText size={17} /><h2>{t.fileStatus}</h2></div>
          <div className="workspace-file-actions">
            {importButton()}
            <label>{t.nam} <select className="mono" data-testid="workspace-nam-select" aria-label={t.nam} value={data.nam.path} disabled={busy}
              onChange={(e) => onOpen(data.dir, e.target.value)}>
              {[data.nam.path, ...(data.namFiles ?? []).filter((nam) => localPath(data.dir, nam) !== localPath(data.dir, data.nam!.path))]
                .map((nam) => <option key={nam} value={nam}>{localPath(data.dir, nam)}</option>)}
            </select></label>
            <button
              type="button"
              className="button subtle workspace-prep-btn"
              data-testid="workspace-nam-builder"
              title={s.buttonHint}
              disabled={busy || data.activeManaged}
              onClick={() => void openNamBuilder('manual')}
            >
              <Wrench size={14} /><span>{s.buttonLabel}</span>
            </button>
          </div>
        </header>
        {data.activeManaged && <p className="muted">{modelingStrings[language].sharedNam}</p>}
        <div className="job-list">
          {!!status.files?.some((file) => file.role === 'weight') && <p className="weights-row"><strong>{t.scanWeights}</strong>{status.files.filter((file) => file.role === 'weight').map((file) => <code key={file.path}>{file.path}</code>)}</p>}
          {data.nam.tasks.map((task, taskIndex) => {
            const files = status.files?.filter((file) => file.task === taskIndex + 1) ?? [];
            const fileLabel = (role: FileRole) => t[role];
            function row(role: FileRole, pathValue: string, apply: (next: NamFile, value: string) => void, spectrum = 0) {
              const listed = files.find((file) => file.role === role && file.spectrum === spectrum);
              if (data!.activeManaged && listed) pathValue = localPath(data!.dir, listed.path);
              const same = listed && localPath(data!.dir, listed.path) === localPath(data!.dir, pathValue);
              const exists = same && listed.exists;
              const checking = status.checking && !same && !exists && !!pathValue.trim();
              const output = role.endsWith('Out');
              const missingOutput = output && !pathValue.trim();
              const canChoose = role !== 'weight' && !data!.activeManaged;
              return <tr key={role}>
                <th scope="row">{fileLabel(role)}</th>
                <td>{canChoose ? <input className="inline-path mono" aria-label={`${t.task} ${taskIndex + 1} · ${spectrum || ''} ${fileLabel(role)}`}
                  value={pathValue} disabled={busy} onChange={(e) => edit((draft) => apply(draft, e.target.value))} /> : <code>{pathValue}</code>}</td>
                <td><span className="file-status" data-status={checking ? 'checking' : exists ? 'found' : output && !missingOutput ? 'pending' : 'missing'}>
                  {checking ? t.checkingFile : exists ? <><Check size={12} />{t.found}</> : missingOutput ? t.emptyOutput : output ? t.pendingOutput : t.missing}</span></td>
                <td><div className="workspace-row-actions">
                  {canChoose && <button className="icon-btn" aria-label={`${t.chooseFile} · ${fileLabel(role)}`} title={t.chooseFile} disabled={busy}
                    onClick={() => void pickFile(t.chooseFile, role).then((value) => {
                      if (!value) return;
                      const next = localPath(data!.dir, value);
                      if (next === pathValue) status.recheck();
                      else edit((draft) => apply(draft, next));
                    })}>
                    <FolderOpen size={15} /></button>}
                  {role === 'specIn' && exists && <button type="button" className="button subtle workspace-prep-btn"
                    title={t.prepareEsrHint} aria-label={t.prepareEsr}
                    data-testid={`workspace-prep-esr-${taskIndex}-${spectrum - 1}`} disabled={busy}
                    onClick={() => void openPrep('prepare', taskIndex, spectrum - 1, pathValue)}>
                    <SlidersHorizontal size={14} /><span>{t.prepareEsrShort}</span></button>}
                </div></td>
              </tr>;
            }
            return <section className="job" key={taskIndex}>
              <h3>{t.task} {taskIndex + 1}{task.spectra.length > 1 && <span className="muted"> · {t.seriesView} ({task.spectra.length})</span>}</h3>
              <div className="workspace-table-scroll"><table className="workspace-table">
                <thead><tr><th scope="col">{t.file}</th><th scope="col">{t.path}</th><th scope="col">{t.status}</th><th scope="col" /></tr></thead>
                <tbody>
                  {row('odfIn', task.odfIn, (nam, val) => { nam.tasks[taskIndex].odfIn = val; })}
                  {row('odfOut', task.odfOut, (nam, val) => { nam.tasks[taskIndex].odfOut = val; })}
                </tbody>
                {task.spectra.map((sp, i) => <tbody key={i}>
                  <tr className="spectrum-group"><th colSpan={2} scope="rowgroup">
                    <button className="text-button" disabled={busy} onClick={() => onModel(taskIndex, i)}>{t.spectrum} {i + 1}<ArrowRight size={13} /></button>
                  </th><td colSpan={2}><label>{t.odfType} <select className="odf-type-select" value={sp.odfType} disabled={busy || data!.activeManaged}
                    onChange={(e) => edit((nam) => { nam.tasks[taskIndex].spectra[i].odfType = Number(e.target.value); })}>
                    {Array.from(new Set([0, 1, 2, 3, sp.odfType])).map((value) => <option value={value} key={value}>{odfTypeLabel(value, t)}</option>)}
                  </select></label></td></tr>
                  {(['parIn', 'parOut', 'specIn', 'specOut'] as const).map((role) => row(role, sp[role], (nam, val) => {
                    nam.tasks[taskIndex].spectra[i][role] = val;
                  }, i + 1))}
                </tbody>)}
              </table></div>
            </section>;
          })}
        </div>
        <footer>
          {!data.activeManaged && !hasAllOutputPaths(data.nam) && <button className="button subtle" disabled={busy}
            onClick={() => edit((nam) => fillMissingOutputPaths(nam, data.dir))}>{t.fillOutputs}</button>}
          <button className="button primary" disabled={busy} onClick={() => onModel(0, 0)}>{t.model}<ArrowRight size={16} /></button>
        </footer>
      </article>}
      {data?.scan && !data.nam && <div className="workspace-content" key={data.dir}>
        {blank ? (
          <BlankProjectCard
            importButton={importButton()}
            t={t}
            language={language}
            busy={busy}
            create={createBlank}
            openSynthesis={openSynthesis}
            openBuilder={() => void openNamBuilder('single')}
          />
        ) : (
          <FolderReadyCard
            scan={data.scan}
            t={t}
            language={language}
            busy={busy}
            importButton={importButton()}
            rescan={rescan}
            generateStarter={generateStarter}
            openBuilder={(mode) => void openNamBuilder(mode)}
          />
        )}
      </div>}
    </div>
    {data && prep && <EsrPrepDialog
      mode={prep.mode}
      dir={data.dir}
      namPath={data.nam?.path ?? ''}
      task={prep.task}
      spectrum={prep.spectrum}
      initialSourcePath={prep.sourcePath}
      targetEsrPath={prep.targetEsrPath}
      language={language}
      theme={theme}
      t={t}
      onClose={() => setPrep(null)}
      onSaved={onSaved}
    />}
    {data && builder && <NamBuilderDialog
      dir={data.dir}
      currentNam={data.nam}
      currentFiles={data.files}
      initialScan={data.scan}
      initialMode={builder.initialMode}
      language={language}
      t={t}
      pickFile={pickFile}
      onClose={() => setBuilder(null)}
      onBuilt={onNamBuilt}
    />}
  </main>;
}

function FolderReadyCard({ scan, t, language, busy, importButton, rescan, generateStarter, openBuilder }: {
  scan: InitScan;
  t: Text;
  language: Language;
  busy: boolean;
  importButton: ReactNode;
  rescan(): void;
  generateStarter(): void;
  openBuilder(mode?: BuilderMode): void;
}) {
  const s = namBuilderStrings[language] ?? namBuilderStrings.en;
  const specCount = scan.spectra?.length ?? 0;
  const parCount = scan.pars?.length ?? 0;
  const odfCount = scan.odfs?.length ?? 0;
  const weightCount = scan.weights?.length ?? 0;

  return <article className="workspace-card" data-testid="folder-ready-card">
    <header className="workspace-card-title">
      <div>
        <FilePlus2 size={17} />
        <div>
          <h2>{s.folderReadyTitle}</h2>
          <p className="muted" style={{ margin: '2px 0 0', fontSize: 12.5 }}>{s.folderReadySubtitle}</p>
        </div>
      </div>
      <div className="workspace-file-actions">
        {importButton}
        <button type="button" className="button subtle" disabled={busy} onClick={rescan}>
          <ScanLine size={15} />{t.rescan}
        </button>
      </div>
    </header>
    <div className="folder-ready-body">
      <div className="folder-ready-badges">
        <span className="folder-ready-badge"><span>{t.scanSpectra}</span><strong>{specCount}</strong></span>
        <span className="folder-ready-badge"><span>{t.scanPars}</span><strong>{parCount}</strong></span>
        {odfCount > 0 && <span className="folder-ready-badge"><span>{t.scanOdfs}</span><strong>{odfCount}</strong></span>}
        {weightCount > 0 && <span className="folder-ready-badge"><span>{t.scanWeights}</span><strong>{weightCount}</strong></span>}
      </div>
      <div className="folder-ready-actions">
        <button type="button" className="button primary" data-testid="folder-open-builder" disabled={busy}
          onClick={() => openBuilder(specCount > 1 ? 'series' : 'single')}>
          <Wrench size={15} />{s.openBuilder}
        </button>
        <button type="button" className="button subtle" data-testid="folder-quick-single" disabled={busy}
          onClick={() => openBuilder('single')}>
          {s.quickSingle}
        </button>
        {specCount > 1 && <>
          <button type="button" className="button subtle" data-testid="folder-quick-series" disabled={busy}
            onClick={() => openBuilder('series')}>
            <Layers size={15} />{s.quickSeries} ({specCount})
          </button>
          <button type="button" className="button subtle" data-testid="folder-quick-multi" disabled={busy}
            onClick={() => openBuilder('multi')}>
            {s.quickMulti} ({Math.min(specCount, 10)})
          </button>
        </>}
        {specCount > 0 && parCount === 0 && <button type="button" className="button subtle" disabled={busy} onClick={generateStarter}>
          {t.createSingletPar}
        </button>}
      </div>
    </div>
  </article>;
}
