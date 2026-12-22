import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { app, type CodedError, type ExternalChangeStatus, type Settings as Config, type Snapshot } from './api';
import { texts } from './i18n';
import { modelingStrings } from './i18n/modelingStrings';
import { uiStrings } from './i18n/uiStrings';
import { requiresManualSave, useEditor } from './store';
import { isRunActive, isRunBusy, statusBarState, useRunMachine, useRunView } from './store/runMachine';
import { DEFAULT_TASK_VIEW, taskViewKey, useViewStore } from './store/viewStore';
import { synthesisInput } from './synthesisInput';
import type { ParameterNavigation } from './fitVariables';
import { formatAppError } from './errorFormat';
import { weightModelGrids } from './weights';
import { deriveWorkbenchState } from './workbenchState';
import { useWeightEditor } from './components/WeightEditorBar';
import { useConfirmDialog } from './components/ConfirmDialog';
import type { GuardActionKind } from './components/ModelingTargetDialog';
import { useWorkspaceData } from './hooks/useWorkspaceData';
import { useDraftRecovery } from './hooks/useDraftRecovery';
import { useExternalChanges } from './hooks/useExternalChanges';
import { useModelingGuard, type EnsureWritableResult } from './hooks/useModelingGuard';
import { useRunController } from './hooks/useRunController';
import { DEFAULT_CONFIG, useWorkspaceActions, type AppTab } from './hooks/useWorkspaceActions';
import { ActionBar } from './components/ActionBar';
import { ActiveJobsPill } from './components/ActiveJobsPill';
import { AppHeader } from './components/AppHeader';
import { WorkspaceBanners } from './components/WorkspaceBanners';
import { ModelingScreen } from './components/ModelingScreen';
import { WorkspaceTab } from './components/WorkspaceTab';
import { SynthesisTab } from './components/SynthesisTab';
import { Settings } from './components/Settings';

export function App() {
  const { draft, saved, past, pastLabels, future, futureLabels, load, syncSaved, change, undo, undoSteps, redo, restoreCachedDraft } = useEditor();
  const dirty = draft !== saved;
  const { phase, terminalPhase, step, logs, liveLoss, lastCalcTime, slowCalc, autoCalc, runSeq, activeJobs } = useRunView();

  const [config, setConfig] = useState<Config>(DEFAULT_CONFIG);
  const configRef = useRef<Config>(DEFAULT_CONFIG);
  const languageRef = useRef(config.language);
  languageRef.current = config.language;
  const [tab, setTab] = useState<AppTab>('workspace');
  const [synthesisDir, setSynthesisDir] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [errorRaw, setErrorRaw] = useState<{ reason: unknown; coded?: CodedError | null } | null>(null);
  const [ioBusy, setIoBusy] = useState(false);
  const [task, setTask] = useState(0);
  const [spectrum, setSpectrum] = useState(0);
  const [odfSite, setOdfSite] = useState(0);
  const [label, setLabel] = useState('');
  const [appliedLabel, setAppliedLabel] = useState('');
  // A fresh output name may be reused by its own Calc → Fit sequence.
  // Choosing a historical result, changing name or reopening ends that grant.
  const [liveOutputName, setLiveOutputName] = useState('');
  const [ranks, setRanks] = useState(0);
  const [compareLabel, setCompareLabel] = useState<string | null>(null);
  const [parameterNavigation, setParameterNavigation] = useState<ParameterNavigation | null>(null);
  const [notice, setNotice] = useState('');
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { confirm, dialog: confirmDialog } = useConfirmDialog(config.language);
  const t = texts[config.language] ?? texts.ru;
  const u = uiStrings[config.language] ?? uiStrings.ru;
  const m = modelingStrings[config.language] ?? modelingStrings.ru;
  const runActive = isRunActive(phase);
  const busy = ioBusy || isRunBusy(phase);
  const editingLocked = busy || runActive;
  const status = statusBarState(phase, terminalPhase);
  const activeEditableLabel = saved?.activeManaged ? (saved.activeLabel ?? '') : '';
  const dir = saved?.dir;
  const namPath = saved?.nam?.path;
  const canShowSeries = (saved?.nam?.tasks[task]?.spectra.length ?? 0) > 1;
  const currentTaskKey = taskViewKey(dir, namPath, task);
  const taskView = useViewStore((s) => (currentTaskKey ? s.tasks[currentTaskKey] : undefined) ?? DEFAULT_TASK_VIEW);
  const activeLeftView = taskView.leftView === 'series' && !canShowSeries ? 'spectrum' : taskView.leftView;

  const report = useCallback((value: unknown, coded?: CodedError | null) => {
    setErrorRaw(!coded && (value === '' || value == null) ? null : { reason: value, coded });
  }, []);
  const clearError = useCallback(() => setErrorRaw(null), []);
  const clearCompare = useCallback(() => setCompareLabel(null), []);

  const showNotice = useCallback((message: string, isError = false) => {
    if (isError) { report(message); return; }
    setNotice(message);
    if (noticeTimer.current !== null) clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => { noticeTimer.current = null; setNotice(''); }, 2600);
  }, [report]);
  useEffect(() => () => { if (noticeTimer.current !== null) clearTimeout(noticeTimer.current); }, []);
  useLayoutEffect(() => { document.documentElement.dataset.theme = config.theme; document.documentElement.lang = config.language; }, [config.language, config.theme]);

  const wsData = useWorkspaceData({
    saved, taskDraft: draft?.tasks?.[task], tab, leftView: activeLeftView, task, spectrum, appliedLabel,
    compareLabel, runActive, runSeq, language: config.language, onError: report, onClearCompare: clearCompare,
  });

  const visibleView = useMemo(() => wsData.view && step?.accepted ? {
    ...wsData.view, start: null, finish: null, residualStart: null, residualFinish: null,
    startFractions: undefined, finishFractions: undefined, resultPar: undefined, resultOdf: undefined,
    resultOdfIssue: undefined, liveFrames: undefined,
  } : wsData.view, [wsData.view, step?.accepted]);

  const selectedRun = step?.accepted || runActive ? null : wsData.storedRun;
  const selectedLoss = liveLoss[task]?.points;
  const archivedLoss = selectedRun?.lossHistory;
  const lossHistory = status === 'failed' || status === 'stopped' || status === 'terminated'
    ? selectedLoss ?? archivedLoss : archivedLoss?.length ? archivedLoss : selectedLoss;

  const parInputsMatch = !!draft?.nam && !!saved?.nam && draft.nam.tasks.every((job, i) =>
    job.odfIn === saved.nam!.tasks[i]?.odfIn && job.spectra.every((row, j) => row.parIn === saved.nam!.tasks[i]?.spectra[j]?.parIn));
  const weightGrids = useMemo(() => weightModelGrids(saved?.tasks?.[task]?.pars ?? []), [saved?.tasks, task]);
  const weights = useWeightEditor({
    identity: dir && namPath ? `${dir}|${namPath}|${task}` : '',
    spectrum, grids: weightGrids, readOnly: editingLocked || !parInputsMatch || !!saved?.activeManaged,
    readOnlyReason: saved?.activeManaged ? m.weightsReadOnlyManaged : undefined,
    load: () => app().LoadWeights(dir!, namPath!, task), save: (values) => app().SaveWeights(dir!, namPath!, task, values),
  });
  const weightsPending = weights.saving || weights.hasUnsaved;
  const hasUnsavedChanges = dirty || weights.hasUnsaved;
  const needsManualSave = requiresManualSave(draft, saved);

  const wb = deriveWorkbenchState({
    draft, saved, task, spectrum, editingLocked, weightsPending, weightsHasUnsaved: weights.hasUnsaved,
    dirty, inspection: wsData.inspection, inspectionBusy: wsData.inspectionBusy, visibleView, selectedRun, language: config.language, t,
  });
  const formattedError = useMemo(() => errorRaw ? formatAppError(errorRaw.reason, config.language, errorRaw.coded) : null, [errorRaw, config.language]);
  const synthesisPar = useMemo(() => synthesisDir === dir ? synthesisInput(wb.par, wb.basePar, wb.inheritance) : null, [synthesisDir, dir, wb.par, wb.basePar, wb.inheritance]);

  const updateFolderPrefsRef = useRef<(folder: string, values: { label?: string; ranks?: number; namPath?: string }) => void>(() => {});
  const reportExternalChangeRef = useRef<(status: ExternalChangeStatus | null) => void>(() => {});
  const ensureWritableRef = useRef<(action: GuardActionKind) => Promise<EnsureWritableResult>>(() => Promise.resolve({ outcome: 'cancel' }));
  const markWritableRef = useRef<(snapshot: Snapshot) => void>(() => {});
  function applyCompare(next: string | null) {
    setCompareLabel(next);
    if (next === null) wsData.clearCompareCaches();
  }
  function applyLabel(value: string) {
    const next = value.trim();
    setLabel(next);
    if (next === compareLabel) applyCompare(null);
    if (next === appliedLabel) return;
    setAppliedLabel(next);
    wsData.setView(null);
    useRunMachine.getState().clearLiveForLabel();
    if (draft) updateFolderPrefsRef.current(draft.dir, { label: next });
  }

  const outputName = label.trim().toLowerCase();
  const viewingResult = !!outputName && outputName !== liveOutputName
    && outputName !== activeEditableLabel.toLowerCase()
    && (!!saved?.labels?.some((item) => item.toLowerCase() === outputName)
      || wsData.runs.some((item) => item.label.toLowerCase() === outputName));
  const calcDisabled = viewingResult || wb.calcDisabled;
  const fitDisabled = viewingResult || wb.fitDisabled;
  const controller = useRunController({
    viewingResult, onOutputStarted: (name) => setLiveOutputName(name.toLowerCase()),
    tab, task, label, ranks, languageRef, t, settingsOpen, editingLocked, dirty, needsManualSave,
    inspectionBusy: wsData.inspectionBusy, errors: wb.hasErrors, allLinksMatch: wb.allLinksMatch,
    runDisabled: wb.runDisabled, canSaveAndCalc: wb.canSaveAndCalc, canSaveAndFit: wb.canSaveAndFit,
    calcDisabled, fitDisabled, weights, weightsPending, confirm, report, clearError,
    applyLabel, setView: wsData.setView, setBusy: setIoBusy,
    ensureWritable: (action) => ensureWritableRef.current(action),
    onExternalChangeDetected: (s) => reportExternalChangeRef.current(s),
  });
  const draftRecovery = useDraftRecovery({
    draft, saved, pastCount: past.length, lastEditLabel: pastLabels.at(-1) ?? '', editingLocked,
    confirmStaleRestore: () => confirm({ title: u.draftStaleTitle, message: u.draftStaleConfirm, confirmLabel: u.draftStaleAction, tone: 'danger' }),
    onRestore: (cached) => { restoreCachedDraft(cached.nam, cached.tasks, u.draftRestored); showNotice(u.draftRestored); },
  });
  const actions = useWorkspaceActions({
    configRef, setConfig, tab, setTab, setSettingsOpen, task, setTask, spectrum, setSpectrum,
    setOdfSite, setLabel: (next) => { setLiveOutputName(''); setLabel(next); }, setAppliedLabel, setRanks, applyCompare, setParameterNavigation, currentTaskKey,
    draft, saved, readyDraft: wb.readyDraft, dirty, hasUnsavedChanges, editingLocked, busy, weightsPending,
    parInputsMatch: wb.parInputsMatch, canPromote: wb.canPromote, selectedRun, visibleView, weights, t,
    setView: wsData.setView, setIoBusy, confirm, report, clearError, showNotice, load, syncSaved, change,
    persist: controller.persist, launch: controller.launch, resetAutoAttempt: controller.resetAutoAttempt,
    onMarkWritable: (snap) => markWritableRef.current(snap),
  });
  const modeling = useModelingGuard({
    language: config.language, t, task, editingLocked, allLinksMatch: wb.allLinksMatch, weights, confirm, report,
    clearError, showNotice, setIoBusy, enterModeling: actions.enterModeling, applyLabel,
    clearOwnedDraft: draftRecovery.clearOwnedDraft,
    saveCurrentForSwitch: () => controller.persist(true),
  });
  ensureWritableRef.current = modeling.ensureWritable;
  markWritableRef.current = modeling.markWritable;
  updateFolderPrefsRef.current = actions.updateFolderPrefs;
  const externalChanges = useExternalChanges({
    saved, editingLocked, runActive, onDetected: modeling.invalidateWritable,
    onReload: actions.reopenActive,
  });
  reportExternalChangeRef.current = externalChanges.reportExternalChange;

  return <div className="app-shell">
    <AppHeader tab={tab} readyDraft={wb.readyDraft} hasDir={!!draft?.dir} nam={wb.nam} task={task}
      t={t} onTab={setTab}
      onOpenSynthesis={() => { if (draft?.dir) { setSynthesisDir(draft.dir); setTab('synthesis'); } }}
      onOpenSettings={() => setSettingsOpen(true)} />
    <WorkspaceBanners formattedError={formattedError} onErrorAction={actions.handleErrorAction} onClearError={clearError}
      pendingDraft={draftRecovery.pendingDraft} onRestoreDraft={() => void draftRecovery.restoreDraft()} onDiscardDraft={draftRecovery.discardDraft}
      externalChange={externalChanges.externalChange} onReloadExternal={() => void externalChanges.reload()} onDismissExternal={externalChanges.dismiss}
      t={t} u={u} />
    <ActionBar tab={tab} dirty={dirty} editingLocked={editingLocked} weightsSaving={weights.saving}
      weightsHasUnsaved={weights.hasUnsaved} weightsPending={weightsPending} needsManualSave={needsManualSave}
      pastCount={past.length} pastLabels={pastLabels} futureCount={future.length} futureLabels={futureLabels}
      onUndo={undo} onUndoSteps={undoSteps} onRedo={redo} onSave={() => void controller.persist()}
      label={label} activeLabel={activeEditableLabel} activeManaged={!!saved?.activeManaged}
      canCreateModeling={wb.readyDraft && wb.allLinksMatch && !weightsPending} availableLabels={draft?.labels}
      onLabelChange={(next) => { setLiveOutputName(''); setLabel(next); }} onLabelCommit={(v) => {
        const hit = wsData.runs.find((r) => r.managed && r.label.toLowerCase() === v.trim().toLowerCase());
        if (hit) void modeling.switchModeling(hit.label); else applyLabel(v);
      }}
      onCreateModeling={() => void modeling.openCreateDialog()} onReturnToBase={() => void modeling.switchModeling('')}
      autoCalc={autoCalc} onAutoCalcChange={(enabled) => void controller.toggleAutoCalc(enabled)}
      lastCalcTime={lastCalcTime} slowCalc={slowCalc} ranks={ranks}
      onRanksChange={(next) => { setRanks(next); if (draft) actions.updateFolderPrefs(draft.dir, { ranks: next }); }}
      viewingResult={viewingResult}
      calcDisabled={calcDisabled} calcHint={viewingResult ? m.legacyReadOnly : wb.calcHint}
      fitDisabled={fitDisabled} fitHint={viewingResult ? m.legacyReadOnly : wb.fitHint}
      runActive={runActive} stopping={phase === 'stopping'} onRun={(m) => void controller.run(m)} onStop={(f) => void controller.stop(f)}
      language={config.language} t={t} />
    {tab === 'workspace' ? <WorkspaceTab theme={config.theme} selection={{ task, spectrum }} onError={report}
      beforePrep={actions.beforePrep} beforeBuilder={actions.beforeBuilder} onSaved={actions.handlePreparedEsr} onNamBuilt={actions.handleNamBuilt} data={draft} recent={config.recentFolders ?? []}
      t={t} language={config.language} busy={editingLocked} createBlank={actions.createBlank} generateStarter={actions.generateStarter}
      openSynthesis={() => { if (draft?.dir) { setSynthesisDir(draft.dir); setTab('synthesis'); } }}
      onOpen={(d, s) => void actions.open(d, s)} pickDirectory={actions.pickDirectory} pickFile={actions.pickFile}
      edit={(fn) => change((v) => { if (v.nam) fn(v.nam); }, { label: t.fileStatus })}
      onModel={(ti, si) => { void actions.openModel(ti, si); }} rescan={actions.rescan} />
    : tab !== 'synthesis' && <ModelingScreen tab={tab} dir={dir} namPath={namPath} nam={wb.nam} canShowSeries={canShowSeries}
      task={task} spectrum={spectrum} odfSite={odfSite} onOdfSiteChange={setOdfSite} appliedLabel={appliedLabel}
      activeEditableLabel={activeEditableLabel} theme={config.theme} language={config.language} t={t} editingLocked={editingLocked}
      busy={busy} spectrumBusy={wsData.spectrumBusy} runActive={runActive} taskDraft={wb.taskDraft} persistedTask={wb.persistedTask}
      visibleView={visibleView} step={step} logs={logs} lossHistory={lossHistory}
      seriesOutput={wsData.seriesOutput} runs={wsData.runs} runListLoading={wsData.runListLoading} selectedRun={selectedRun}
      compareLabel={compareLabel} compareView={wsData.compareView} comparison={wsData.comparison}
      comparisonLoading={wsData.comparisonLoading} comparisonError={wsData.comparisonError}
      inspection={wsData.inspection} inspectionBusy={wsData.inspectionBusy} allLinksMatch={wb.allLinksMatch}
      parInputsMatch={wb.parInputsMatch} fitOutputsReady={wb.fitOutputsReady} canPromote={wb.canPromote} weights={weights}
      parameterNavigation={parameterNavigation} onNavigationComplete={() => setParameterNavigation(null)}
      onNavigateParameter={setParameterNavigation} onOpenTab={setTab} onOpenModel={actions.openModel}
      onSelectRun={(next) => {
        if (wsData.runs.some((r) => r.label === next && r.legacy)) setLiveOutputName('');
        modeling.selectRun(next, wsData.runs);
      }} onCompareRun={applyCompare} onPromote={actions.promoteFinal} onPromoteOdf={actions.promoteOdf}
      onNavigateVariable={actions.navigateVariable} onSetVariableFlag={actions.setVariableFlag}
      onNotice={showNotice} onSliderDraggingChange={controller.onSliderDraggingChange}
      onDisableAutoCalc={() => useRunMachine.getState().setAutoCalc(false)} change={change} />}
    {draft?.dir && synthesisDir === draft.dir && <SynthesisTab key={draft.dir} active={tab === 'synthesis'} dir={draft.dir}
      namPath={namPath ?? ''} task={task} spectrum={spectrum} input={synthesisPar} final={visibleView?.resultPar ?? null}
      language={config.language} theme={config.theme} t={t} exportToModel={actions.exportToModel} />}
    <footer className="status-bar">
      <span className="status-label"><span data-state={status} className="status-dot" />{busy ? t.busy : t[status]}</span>
      <ActiveJobsPill jobs={activeJobs} onStopJob={(id, force) => void controller.stopJob(id, force)} t={t} u={u} />
      <span className="status-file mono" title={draft?.dir}>{draft?.dir ?? 'ODFR5'}</span>
      {wb.nam && <span className="status-file mono" title={wb.nam.path}>{wb.nam.path.split(/[\\/]/).at(-1)}</span>}
      {saved?.activeManaged && saved.activeLabel && <span className="status-modeling mono" data-testid="status-modeling">runs/{saved.activeLabel}</span>}
      {notice && <span className="status-notice">{notice}</span>}
      {dirty && <span className="status-dirty">{t.dirty}</span>}
    </footer>
    {settingsOpen && <Settings value={config} t={t} close={() => setSettingsOpen(false)}
      save={(value) => { actions.updateConfig(value); setSettingsOpen(false); }} pick={() => actions.pickFile(t.chooseFile)} />}
    {confirmDialog}{modeling.dialog}
  </div>;
}
