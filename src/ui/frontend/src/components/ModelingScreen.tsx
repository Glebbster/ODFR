import { useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { GripVertical } from 'lucide-react';
import type {
  ActiveVariable,
  Inspection,
  Language,
  LossPoint,
  NamFile,
  RunComparison,
  RunResult,
  RunSummary,
  Site,
  Snapshot,
  Task,
  Theme,
  View,
} from '../api';
import type { ParameterNavigation } from '../fitVariables';
import type { SeriesOutput } from '../hooks/useWorkspaceData';
import type { Text } from '../i18n';
import { isotropicTask, odfForType, showSpectrumPicker } from '../odfWorkspace';
import { appendSite, effectiveOdfInput, fillMissingOutputPaths, removeSiteAt } from '../parameters';
import { describeOdfEdit, describeParEdit } from '../undoDescribe';
import { resolveSpectrumSources } from '../spectrum';
import type { SeriesLayout } from '../series';
import type { ChangeOptions } from '../store';
import type { ActiveStep, LogLine } from '../store/runMachine';
import { DEFAULT_TASK_VIEW, spectrumZoomKey, taskViewKey, useViewStore } from '../store/viewStore';
import { OdfPlotPanel } from './OdfPlotPanel';
import { OdfWorkspacePanel } from './OdfWorkspacePanel';
import { ParameterPanel } from './ParameterPanel';
import { RunHistoryPanel } from './RunHistoryPanel';
import { SeriesPanel } from './SeriesPanel';
import { SpectrumPanel } from './SpectrumPanel';
import { VariablesPanel } from './VariablesPanel';
import type { WeightEditorController } from './WeightEditorBar';

const NO_VARIABLES: readonly ActiveVariable[] = [];
const NO_FRACTIONS: readonly number[] = [];

export type ModelingScreenProps = {
  tab: 'workbench' | 'odf';
  dir?: string;
  namPath?: string;
  nam: NamFile | null | undefined;
  canShowSeries: boolean;
  task: number;
  spectrum: number;
  odfSite: number;
  onOdfSiteChange(site: number): void;
  appliedLabel: string;
  activeEditableLabel?: string;
  theme: Theme;
  language: Language;
  t: Text;
  editingLocked: boolean;
  busy: boolean;
  spectrumBusy: boolean;
  runActive: boolean;
  taskDraft: Task | undefined;
  persistedTask: Task | undefined;
  visibleView: View | null;
  step: ActiveStep | null;
  logs: LogLine[];
  lossHistory?: LossPoint[] | null;
  seriesOutput: SeriesOutput | null;
  runs: RunSummary[];
  runListLoading: boolean;
  selectedRun: RunResult | null;
  compareLabel: string | null;
  compareView: View | null;
  comparison: RunComparison | null;
  comparisonLoading: boolean;
  comparisonError?: string;
  inspection: Inspection | null;
  inspectionBusy: boolean;
  allLinksMatch: boolean;
  parInputsMatch: boolean;
  fitOutputsReady: boolean;
  canPromote: boolean;
  weights: WeightEditorController;
  parameterNavigation: ParameterNavigation | null;
  onNavigationComplete(): void;
  onNavigateParameter(navigation: ParameterNavigation): void;
  onOpenTab(tab: 'workbench' | 'odf'): void;
  onOpenModel(targetTask: number, targetSpectrum: number): Promise<boolean>;
  onSelectRun(label: string): void;
  onCompareRun(label: string | null): void;
  onPromote(): void;
  onPromoteOdf(): void;
  onNavigateVariable(variable: ActiveVariable): void;
  onSetVariableFlag(variable: ActiveVariable, previousFlag: number, flag: number): void;
  onNotice(message: string, isError?: boolean): void;
  onSliderDraggingChange(dragging: boolean): void;
  onDisableAutoCalc(): void;
  change(edit: (draft: Snapshot) => void, options?: ChangeOptions): void;
};

export function ModelingScreen({
  tab,
  dir,
  namPath,
  nam,
  canShowSeries,
  task,
  spectrum,
  odfSite,
  onOdfSiteChange,
  appliedLabel,
  activeEditableLabel,
  theme,
  language,
  t,
  editingLocked,
  busy,
  spectrumBusy,
  runActive,
  taskDraft,
  persistedTask,
  visibleView,
  step,
  logs,
  lossHistory,
  seriesOutput,
  runs,
  runListLoading,
  selectedRun,
  compareLabel,
  compareView,
  comparison,
  comparisonLoading,
  comparisonError,
  inspection,
  inspectionBusy,
  allLinksMatch,
  parInputsMatch,
  fitOutputsReady,
  canPromote,
  weights,
  parameterNavigation,
  onNavigationComplete,
  onNavigateParameter,
  onOpenTab,
  onOpenModel,
  onSelectRun,
  onCompareRun,
  onPromote,
  onPromoteOdf,
  onNavigateVariable,
  onSetVariableFlag,
  onNotice,
  onSliderDraggingChange,
  onDisableAutoCalc,
  change,
}: ModelingScreenProps) {
  const [dragging, setDragging] = useState(false);
  const pane = useRef<HTMLDivElement>(null);

  const taskKey = taskViewKey(dir, namPath, task);
  const zoomKey = spectrumZoomKey(dir, namPath, task, spectrum);
  const taskView = useViewStore((s) => (taskKey ? s.tasks[taskKey] : undefined) ?? DEFAULT_TASK_VIEW);
  const patchTaskView = useViewStore((s) => s.patchTaskView);
  const split = useViewStore((s) => s.split);
  const setSplit = useViewStore((s) => s.setSplit);

  const leftView = taskView.leftView;
  const seriesLayout = taskView.seriesLayout;
  const activeLeftView = leftView === 'series' && !canShowSeries ? 'spectrum' : leftView;

  function setLeftView(next: 'spectrum' | 'series') {
    if (taskKey) patchTaskView(taskKey, { leftView: next });
  }

  function setSeriesLayout(next: SeriesLayout) {
    if (taskKey) patchTaskView(taskKey, { seriesLayout: next });
  }

  const par = taskDraft?.pars[spectrum] ?? null;
  const basePar = taskDraft?.pars[0] ?? null;
  const odf = taskDraft?.odf ?? null;
  const inheritance = inspection?.inheritance?.[spectrum] ?? taskDraft?.inheritance?.[spectrum];
  const diagnostics = inspection?.diagnostics ?? taskDraft?.diagnostics;
  const draftVariables = inspection?.variables ?? taskDraft?.variables ?? NO_VARIABLES;
  const selectedOdfType = nam?.tasks[task]?.spectra[spectrum]?.odfType ?? 0;
  const odfInput = useMemo(
    () => effectiveOdfInput(par, basePar, inheritance, selectedOdfType),
    [par, basePar, inheritance, selectedOdfType],
  );
  const startFractions = visibleView?.startFractions ?? NO_FRACTIONS;
  const finishFractions = visibleView?.finishFractions ?? NO_FRACTIONS;
  const seriesCount = nam?.tasks[task]?.spectra.length ?? 1;
  const psiAngle = par?.sites[0]?.angles?.[1]?.value;
  const relWorkspacePath = (filePath: string | undefined, fallback: string | undefined) => {
    if (filePath && dir && filePath.toLowerCase().startsWith(dir.toLowerCase())) {
      return filePath.slice(dir.length).replace(/^[\\/]+/, '');
    }
    return filePath || fallback;
  };
  const activeSpectrumRow = nam?.tasks[task]?.spectra[spectrum];
  const activeTaskRow = nam?.tasks[task];
  const resolvedParOut = relWorkspacePath(visibleView?.resultPar?.path, activeSpectrumRow?.parOut);
  const resolvedOdfOut = relWorkspacePath(visibleView?.resultOdf?.path, activeTaskRow?.odfOut);
  const inputPath = activeEditableLabel ? par?.path ?? activeSpectrumRow?.parIn : activeSpectrumRow?.parIn;
  const spectrumFiles = {
    specIn: visibleView?.experiment?.path || activeSpectrumRow?.specIn,
    ...resolveSpectrumSources({
      dir, parIn: inputPath, parOut: resolvedParOut,
      start: visibleView?.start, finish: visibleView?.finish,
    }),
  };
  const odfFiles = activeTaskRow
    ? {
      odfIn: activeTaskRow.odfIn,
      odfOut: resolvedOdfOut,
    }
    : undefined;
  const parSourceFiles = {
    parIn: inputPath ?? par?.path,
    parOut: resolvedParOut,
    odfIn: activeTaskRow?.odfIn ?? odf?.path,
    odfOut: resolvedOdfOut,
  };
  const odfPlotSourceFiles = selectedOdfType === 1
    ? { inputPath: parSourceFiles.parIn, resultPath: parSourceFiles.parOut }
    : { inputPath: parSourceFiles.odfIn, resultPath: parSourceFiles.odfOut };

  function jumpSplit(newSplit: number) {
    setSplit(Math.max(34, Math.min(72, newSplit)));
  }

  function drag(event: PointerEvent<HTMLDivElement>) {
    if (!dragging || !pane.current) return;
    const rect = pane.current.getBoundingClientRect();
    if (rect.width <= 0) return;
    jumpSplit(((event.clientX - rect.x) * 100) / rect.width);
  }

  function keyboardSplit(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      jumpSplit(split + (event.key === 'ArrowLeft' ? -3 : 3));
    }
  }

  return <main className="workbench">
    {showSpectrumPicker(nam, task) && <div className="spectrum-picker">
      {(nam?.tasks.length ?? 0) > 1 && <label>
        {t.task}
        <select value={task} onChange={(e) => { void onOpenModel(Number(e.target.value), 0); }}>
          {nam?.tasks.map((_, i) => <option key={i} value={i}>{t.task} {i + 1}</option>)}
        </select>
      </label>}
      {(nam?.tasks[task]?.spectra.length ?? 0) > 1 && <label>
        {t.spectrum}
        <select className="mono" value={spectrum} onChange={(e) => { void onOpenModel(task, Number(e.target.value)); }}>
          {nam?.tasks[task]?.spectra.map((sp, i) => <option key={i} value={i}>{i + 1}. {sp.parIn} · {sp.specIn}</option>)}
        </select>
      </label>}
      {tab === 'workbench' && canShowSeries && <div className="segmented picker-view-switch">
        <button type="button" aria-pressed={activeLeftView === 'spectrum'} onClick={() => setLeftView('spectrum')}>{t.spectrum}</button>
        <button type="button" aria-pressed={activeLeftView === 'series'} onClick={() => setLeftView('series')}>{t.seriesView} ({nam?.tasks[task]?.spectra.length})</button>
      </div>}
    </div>}
    <div
      className={dragging ? 'workbench-pane dragging' : 'workbench-pane'}
      ref={pane}
      style={{ gridTemplateColumns: `minmax(0, ${split}fr) 8px minmax(0, ${100 - split}fr)` }}
    >
      <div className="workbench-left">
        <div className="left-view">
          {tab === 'odf' ? (
            <OdfPlotPanel
              key={`${dir}|${namPath}|${task}|${spectrum}|${appliedLabel}`}
              inputPar={odfInput}
              inputOdf={odf ? odfForType(odf, selectedOdfType, par?.sites.length) : null}
              resultPar={visibleView?.resultPar}
              resultOdf={visibleView?.resultOdf}
              sourceFiles={odfPlotSourceFiles}
              resultOdfIssue={visibleView?.resultOdfIssue}
              theme={theme}
              language={language}
              siteIndex={odfSite}
              onSiteChange={onOdfSiteChange}
            />
          ) : activeLeftView === 'series' ? (
            <SeriesPanel
              data={seriesOutput?.data ?? null}
              issue={seriesOutput?.issue}
              loading={!seriesOutput}
              layout={seriesLayout}
              onLayout={setSeriesLayout}
              activeSpectrum={spectrum}
              onSelect={(index) => {
                void onOpenModel(task, index).then((ok) => {
                  if (ok) setLeftView('spectrum');
                });
              }}
              theme={theme}
              language={language}
              t={t}
            />
          ) : (
            <SpectrumPanel
              data={visibleView}
              step={step?.task === task ? step.step : null}
              accepted={step?.task === task && !!step.accepted}
              spectrum={spectrum}
              seriesCount={seriesCount}
              psiAngle={psiAngle}
              theme={theme}
              language={language}
              t={t}
              busy={spectrumBusy || busy}
              logs={logs}
              identity={`${dir}|${namPath}|${task}|${spectrum}|${appliedLabel}`}
              taskKey={taskKey}
              zoomKey={zoomKey}
              showLog={runActive}
              lossHistory={lossHistory}
              startFractions={startFractions}
              finishFractions={finishFractions}
              inputs={persistedTask}
              result={selectedRun}
              spectrumFiles={spectrumFiles}
              compareView={compareView}
              compareLabel={compareLabel}
              onClearCompare={() => onCompareRun(null)}
              weights={weights}
              iwflag={basePar?.iwflag}
              onSetIwflag={() => {
                if (editingLocked || !parInputsMatch || !basePar) return;
                change(
                  (snapshot) => {
                    const first = snapshot.tasks?.[task]?.pars[0];
                    if (first) first.iwflag = 4;
                  },
                  { manualSave: true, label: `${t.weights} · IWflag = 4` },
                );
                onDisableAutoCalc();
              }}
            />
          )}
        </div>
      </div>
      <div
        className="splitter"
        role="separator"
        aria-label={`${t.spectrum} / ${t.parameters}`}
        aria-orientation="vertical"
        aria-valuenow={split}
        aria-valuemin={32}
        aria-valuemax={70}
        tabIndex={0}
        onKeyDown={keyboardSplit}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          setDragging(true);
        }}
        onPointerMove={drag}
        onPointerUp={() => setDragging(false)}
        onLostPointerCapture={() => setDragging(false)}
      >
        <GripVertical size={13} />
      </div>
      <div className="parameter-wrapper">
        {tab !== 'odf' && !allLinksMatch && <p className="stable-notice">{t.saveLinks}</p>}
        {!fitOutputsReady && !activeEditableLabel && <div className="stable-notice notice-action">
          <span>{t.emptyOutputsNotice}</span>
          <button
            type="button"
            className="button subtle"
            disabled={editingLocked}
            onClick={() => change(
              (snapshot) => {
                if (snapshot.nam && !snapshot.activeManaged) fillMissingOutputPaths(snapshot.nam, snapshot.dir);
              },
              { manualSave: true, label: t.fillOutputs },
            )}
          >
            {t.fillOutputs}
          </button>
        </div>}
        {tab === 'odf' ? (
          <OdfWorkspacePanel
            key={`${dir}|${namPath}|${task}|${spectrum}`}
            type={selectedOdfType}
            par={par}
            storageType={nam?.tasks[task]?.spectra[0]?.odfType ?? selectedOdfType}
            site={odfSite}
            odf={odf}
            savedOdf={persistedTask?.odf}
            resultOdf={visibleView?.resultOdf}
            odfFiles={odfFiles}
            language={language}
            t={t}
            readOnly={editingLocked}
            linksMatch={allLinksMatch}
            navigation={parameterNavigation}
            onNavigationComplete={onNavigationComplete}
            onType={(value) => change(
              (snapshot) => {
                const row = snapshot.nam?.tasks[task]?.spectra[spectrum];
                if (row) row.odfType = value;
              },
              { manualSave: true, label: `${t.odfType} · ${t.spectrum} ${spectrum + 1}` },
            )}
            editOdf={(fn) => change(
              (snapshot) => {
                const current = snapshot.tasks?.[task]?.odf;
                if (current) fn(current);
              },
              { label: (before, after) => describeOdfEdit(before.tasks?.[task]?.odf, after.tasks?.[task]?.odf, language) },
            )}
            onPromote={onPromoteOdf}
            onOpenPotentialInPar={(targetSite) => {
              onOpenTab('workbench');
              setLeftView('spectrum');
              onNavigateParameter({
                mode: 'par',
                spectrum,
                site: targetSite,
                field: 'pot1',
                path: `pars.${spectrum}.sites.${targetSite}.pot1.0.value`,
              });
            }}
          />
        ) : (
          <ParameterPanel
            key={`${dir}|${namPath}|${task}`}
            theme={theme}
            navigation={parameterNavigation}
            onNavigationComplete={onNavigationComplete}
            resultLabel={appliedLabel}
            canPromote={canPromote}
            onPromote={onPromote}
            startFractions={spectrumFiles.differentStart ? NO_FRACTIONS : startFractions}
            finishFractions={spectrumFiles.differentResult ? NO_FRACTIONS : finishFractions}
            runsPanel={
              <RunHistoryPanel
                runs={runs}
                active={appliedLabel}
                activeEditableLabel={activeEditableLabel}
                language={language}
                t={t}
                loading={!editingLocked && runListLoading}
                readOnly={editingLocked}
                onSelect={onSelectRun}
                canPromote={canPromote}
                onPromote={onPromote}
                issues={selectedRun?.issues}
                compareLabel={compareLabel}
                onCompare={onCompareRun}
                comparison={comparison}
                comparisonLoading={comparisonLoading}
                comparisonError={comparisonError}
              />
            }
            variablesPanel={
              <VariablesPanel
                t={t}
                task={taskDraft}
                variables={draftVariables}
                result={selectedRun}
                readOnly={editingLocked || !parInputsMatch}
                loading={inspectionBusy}
                onNavigate={onNavigateVariable}
                onFlag={onSetVariableFlag}
              />
            }
            par={par}
            odf={odf}
            first={basePar}
            spectrum={spectrum}
            language={language}
            t={t}
            inheritance={inheritance}
            diagnostics={diagnostics}
            count={inspection?.counts.fileNprm[spectrum]}
            odfCount={inspection?.counts.nprm4}
            variableCount={inspection?.counts.jVar}
            readOnly={editingLocked || !parInputsMatch}
            isotropic={isotropicTask(nam, task)}
            resultPar={visibleView?.resultPar}
            resultOdf={visibleView?.resultOdf}
            sourceFiles={parSourceFiles}
            onNotice={onNotice}
            onSliderDraggingChange={onSliderDraggingChange}
            editPar={(fn, options) => change(
              (snapshot) => {
                const current = snapshot.tasks?.[task]?.pars[spectrum];
                if (current) fn(current);
              },
              {
                ...options,
                label: (before, after) => describeParEdit(
                  before.tasks?.[task]?.pars[spectrum],
                  after.tasks?.[task]?.pars[spectrum],
                  language,
                  `${t.parameters} · ${t.spectrum} ${spectrum + 1}`,
                ),
              },
            )}
            editOdf={(fn) => change(
              (snapshot) => {
                const current = snapshot.tasks?.[task]?.odf;
                if (current) fn(current);
              },
              { label: (before, after) => describeOdfEdit(before.tasks?.[task]?.odf, after.tasks?.[task]?.odf, language) },
            )}
            editSites={(duplicate, source) => change(
              (snapshot) => {
                const current = snapshot.tasks?.[task];
                if (!current) return;
                const origin = current.pars[spectrum]?.sites[source];
                if (!origin) return;
                const count = current.pars[spectrum]!.sites.length;
                if (count >= 4) return;
                for (const candidate of current.pars) {
                  if (!candidate || candidate.sites.length !== count) continue;
                  candidate.sites.push(appendSite(candidate.sites[source] ?? origin, duplicate));
                }
                if (current.odf && current.odf.sites.length === count) {
                  current.odf.sites.push({ jmx: 0, keyOdf: 0, rows: [{ rank: 0, coefficients: [{ value: 1, flag: 0 }] }] });
                }
              },
              { label: duplicate ? t.duplicateSite : t.addSite },
            )}
            removeSite={(siteIndex) => change(
              (snapshot) => {
                const current = snapshot.tasks?.[task];
                if (!current) return;
                const count = current.pars[spectrum]?.sites.length ?? 0;
                if (count <= 1) return;
                for (const candidate of current.pars) {
                  if (!candidate || candidate.sites.length !== count) continue;
                  candidate.sites = removeSiteAt(candidate.sites, siteIndex);
                }
                if (current.odf && current.odf.sites.length === count) {
                  current.odf.sites.splice(siteIndex, 1);
                }
              },
              { label: `${t.deleteSite} ${siteIndex + 1}` },
            )}
            pasteSite={(pasted: Site, mode: 'replace' | 'append', targetIndex: number) => change(
              (snapshot) => {
                const current = snapshot.tasks?.[task];
                if (!current) return;
                const activePar = current.pars[spectrum];
                if (!activePar) return;
                if (mode === 'replace') {
                  const copy = structuredClone(pasted);
                  if (targetIndex === 0) copy.siteType = 0;
                  if (targetIndex >= 0 && targetIndex < activePar.sites.length) {
                    activePar.sites[targetIndex] = copy;
                  }
                  return;
                }
                const count = activePar.sites.length;
                if (count >= 4) return;
                for (const candidate of current.pars) {
                  if (!candidate || candidate.sites.length !== count) continue;
                  candidate.sites.push(structuredClone(pasted));
                }
                if (current.odf && current.odf.sites.length === count) {
                  current.odf.sites.push({ jmx: 0, keyOdf: 0, rows: [{ rank: 0, coefficients: [{ value: 1, flag: 0 }] }] });
                }
              },
              { label: t.pasteSite },
            )}
          />
        )}
      </div>
    </div>
  </main>;
}
