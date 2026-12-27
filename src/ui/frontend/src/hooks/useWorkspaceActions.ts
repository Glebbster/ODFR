import { useEffect, useRef, type Dispatch, type SetStateAction } from 'react';
import {
  app,
  type ActiveVariable,
  type BuildNamWorkspaceResult,
  type CodedError,
  type FileRole,
  type NamFile,
  type RunResult,
  type Settings as Config,
  type Snapshot,
  type SynthesisExportRequest,
  type SyntheticPreset,
  type View,
} from '../api';
import type { ConfirmOptions } from '../components/ConfirmDialog';
import type { WeightEditorController } from '../components/WeightEditorBar';
import { localPath } from '../components/WorkspaceTab';
import { parseCodedErrorMessage, type ErrorActionKind } from '../errorFormat';
import { taskParameter, variableNavigation, type ParameterNavigation } from '../fitVariables';
import type { Text } from '../i18n';
import { fillMissingOutputPaths, promoteResultValues } from '../parameters';
import { useEditor, type ChangeOptions } from '../store';
import { useRunMachine, type RunMode } from '../store/runMachine';
import { useViewStore } from '../store/viewStore';

export const DEFAULT_CONFIG: Config = {
  serial: '',
  mpi: '',
  mpiExec: '',
  language: 'en',
  theme: 'light',
  recentFolders: [],
  workspaces: {},
};

export type AppTab = 'workspace' | 'workbench' | 'odf' | 'synthesis';

export type WorkspaceActionsParams = {
  configRef: { current: Config };
  setConfig: Dispatch<SetStateAction<Config>>;
  tab: AppTab;
  setTab: Dispatch<SetStateAction<AppTab>>;
  setSettingsOpen: Dispatch<SetStateAction<boolean>>;
  task: number;
  setTask: Dispatch<SetStateAction<number>>;
  spectrum: number;
  setSpectrum: Dispatch<SetStateAction<number>>;
  setOdfSite: Dispatch<SetStateAction<number>>;
  setLabel: Dispatch<SetStateAction<string>>;
  setAppliedLabel: Dispatch<SetStateAction<string>>;
  setRanks: Dispatch<SetStateAction<number>>;
  applyCompare(next: string | null): void;
  setParameterNavigation: Dispatch<SetStateAction<ParameterNavigation | null>>;
  currentTaskKey: string;
  draft: Snapshot | null;
  saved: Snapshot | null;
  readyDraft: boolean;
  dirty: boolean;
  hasUnsavedChanges: boolean;
  editingLocked: boolean;
  busy: boolean;
  weightsPending: boolean;
  parInputsMatch: boolean;
  canPromote: boolean;
  selectedRun: RunResult | null;
  visibleView: View | null;
  weights: WeightEditorController;
  t: Text;
  setView: Dispatch<SetStateAction<View | null>>;
  setIoBusy: Dispatch<SetStateAction<boolean>>;
  confirm(opts: ConfirmOptions | string): Promise<boolean>;
  report(value: unknown, coded?: CodedError | null): void;
  clearError(): void;
  showNotice(message: string, isError?: boolean): void;
  load(snapshot: Snapshot): void;
  syncSaved(snapshot: Snapshot, expected: Snapshot): void;
  change(edit: (draft: Snapshot) => void, options?: ChangeOptions): void;
  persist(bypassGuard?: boolean): Promise<boolean>;
  launch(mode: RunMode, snapshot: Snapshot, prefs?: { label: string; ranks: number }): Promise<void>;
  resetAutoAttempt(): void;
  onMarkWritable?: (snapshot: Snapshot) => void;
};

export function useWorkspaceActions({
  configRef,
  setConfig,
  tab,
  setTab,
  setSettingsOpen,
  task,
  setTask,
  spectrum,
  setSpectrum,
  setOdfSite,
  setLabel,
  setAppliedLabel,
  setRanks,
  applyCompare,
  setParameterNavigation,
  currentTaskKey,
  draft,
  saved,
  readyDraft,
  dirty,
  hasUnsavedChanges,
  editingLocked,
  busy,
  weightsPending,
  parInputsMatch,
  canPromote,
  selectedRun,
  visibleView,
  weights,
  t,
  setView,
  setIoBusy,
  confirm,
  report,
  clearError,
  showNotice,
  load,
  syncSaved,
  change,
  persist,
  launch,
  resetAutoAttempt,
  onMarkWritable,
}: WorkspaceActionsParams) {
  const closeDirtyQueue = useRef<Promise<void>>(Promise.resolve());
  const saveConfigQueue = useRef<Promise<void>>(Promise.resolve());

  function updateConfig(value: Config) {
    configRef.current = value;
    setConfig(value);
    saveConfigQueue.current = saveConfigQueue.current.catch(() => {}).then(() => app().SaveSettings(value));
    void saveConfigQueue.current.catch(report);
  }

  function updateFolderPrefs(folder: string, values: { label?: string; ranks?: number; namPath?: string }) {
    const cur = configRef.current;
    updateConfig({
      ...cur,
      recentFolders: [folder, ...(cur.recentFolders ?? []).filter((p) => p !== folder)].slice(0, 12),
      workspaces: { ...cur.workspaces, [folder]: { ...cur.workspaces?.[folder], ...values } },
    });
  }

  function enterSnapshot(data: Snapshot, savePref: boolean, keepPosition = false) {
    const prefs = configRef.current.workspaces?.[data.dir];
    const nextLabel = data.activeManaged ? (data.activeLabel ?? '') : (keepPosition ? '' : (prefs?.label ?? ''));
    setLabel(nextLabel);
    setAppliedLabel(nextLabel);
    applyCompare(null);
    if (!keepPosition) {
      setRanks(prefs?.ranks ?? 0);
      setTask(0);
      setSpectrum(0);
      setOdfSite(0);
    }
    setParameterNavigation(null);
    setView(null);
    resetAutoAttempt();
    useRunMachine.getState().resetForWorkspace();
    useRunMachine.getState().bumpRunSeq();
    load(data);
    if (savePref) updateFolderPrefs(data.dir, { namPath: data.nam?.path ?? '' });
  }

  function enterModeling(data: Snapshot, opts?: { keepPosition?: boolean; markWritable?: boolean }) {
    if (opts?.markWritable) onMarkWritable?.(data);
    enterSnapshot(data, false, opts?.keepPosition ?? true);
  }

  async function replaceWorkspace(read: () => Promise<Snapshot>, initial = false, keepPosition = false): Promise<boolean> {
    if (!initial) {
      if (editingLocked || weights.saving) return false;
      const cur = useEditor.getState();
      const unsaved = cur.draft !== cur.saved;
      const msg = weights.hasUnsaved
        ? (unsaved ? t.discardInputsAndWeights : t.discardWeights)
        : unsaved ? t.discard : undefined;
      if (msg && !(await confirm({ title: t.discardTitle, message: msg, confirmLabel: t.discardAction, tone: 'danger' }))) {
        return false;
      }
    }
    setIoBusy(true);
    clearError();
    try {
      const next = await read();
      weights.invalidateAll();
      enterSnapshot(next, !keepPosition, keepPosition);
      return true;
    } catch (reason) {
      report(reason);
      return false;
    } finally {
      setIoBusy(false);
    }
  }

  const open = (folder: string, selected = '', initial = false) =>
    replaceWorkspace(() => app().OpenWorkspace(folder, selected), initial);
  function reopenActive(): Promise<boolean> {
    const current = useEditor.getState().saved;
    if (!current?.nam) return Promise.resolve(false);
    const { dir, nam, activeManaged, activeLabel } = current;
    return replaceWorkspace(async () => {
      if (activeManaged && activeLabel) {
        try {
          return await app().OpenModeling(dir, nam.path, activeLabel);
        } catch (reason) {
          // A deleted model can fall back to the base. Other I/O errors must
          // leave the current draft and the external-change banner intact.
          const message = reason instanceof Error ? reason.message : String(reason);
          if (parseCodedErrorMessage(message).coded?.code !== 'modeling_not_found') throw reason;
        }
      }
      return app().OpenWorkspace(dir, nam.path);
    }, false, true);
  }
  const openRef = useRef(open);
  openRef.current = open;

  useEffect(() => {
    void (async () => {
      try {
        const [settings, initial] = await Promise.all([app().GetSettings(), app().GetInitialWorkdir()]);
        const configured = { ...DEFAULT_CONFIG, ...settings };
        configRef.current = configured;
        setConfig(configured);
        if (initial) await openRef.current(initial, '', true);
      } catch (reason) {
        report(reason);
      }
    })();
  }, [configRef, report, setConfig]);

  useEffect(() => {
    if (window.go) {
      closeDirtyQueue.current = closeDirtyQueue.current
        .then(() => app().SetDirty(hasUnsavedChanges))
        .catch(report);
    }
  }, [hasUnsavedChanges, report]);

  async function openModel(targetTask: number, targetSpectrum: number): Promise<boolean> {
    if (task !== targetTask || spectrum !== targetSpectrum) {
      if (weights.saving || (weights.hasUnsaved && (busy || !(await confirm({
        title: t.discardTitle,
        message: t.discardWeights,
        confirmLabel: t.discardAction,
        tone: 'danger',
      }))))) {
        return false;
      }
      if (weights.hasUnsaved) weights.reload();
      setView(null);
      setOdfSite(0);
    }
    if (task !== targetTask) {
      applyCompare(null);
      setParameterNavigation(null);
    }
    if (tab === 'workspace' && currentTaskKey) {
      useViewStore.getState().patchTaskView(currentTaskKey, { leftView: 'spectrum' });
    }
    setTask(targetTask);
    setSpectrum(targetSpectrum);
    setTab(tab === 'odf' ? 'odf' : 'workbench');
    return true;
  }

  function handleErrorAction(kind: ErrorActionKind) {
    clearError();
    if (kind === 'openWorkspace') {
      setTab('workspace');
    } else if (kind === 'fillOutputs' && !useEditor.getState().draft?.activeManaged) {
      change((s) => { if (s.nam && !s.activeManaged) fillMissingOutputPaths(s.nam, s.dir); }, { manualSave: true, label: t.fillOutputs });
      setTab('workspace');
    } else if (kind === 'reloadWorkspace' && saved?.dir) {
      void open(saved.dir, saved.nam?.path ?? '');
    } else if (kind === 'openSettings') {
      setSettingsOpen(true);
    } else if (kind === 'focusLabel') {
      if (tab === 'workspace' && readyDraft) setTab('workbench');
      requestAnimationFrame(() => {
        const el = document.getElementById('run-label') as HTMLInputElement | null;
        el?.focus();
        el?.select();
      });
    }
  }

  async function pickFile(title: string, role?: FileRole) {
    try {
      const ext = role?.startsWith('par') || role?.startsWith('odf')
        ? '*.par' : role === 'specIn' ? '*.esr' : role === 'specOut' ? '*.dat' : '*';
      return await app().PickFile(title, [
        { displayName: role ? ext : 'ODFR / MPI', pattern: ext },
        { displayName: '*', pattern: '*' },
      ]);
    } catch (reason) {
      report(reason);
      return '';
    }
  }

  function pickDirectory() {
    void app().PickDirectory()
      .then((selectedPath) => { if (selectedPath) return openRef.current(selectedPath); })
      .catch(report);
  }

  function createBlank(b0: number, preset: SyntheticPreset = 'singlet') {
    if (!draft || editingLocked || weightsPending) return;
    setIoBusy(true);
    void app().CreateBlankWorkspace({ dir: draft.dir, preset, b0 })
      .then((next) => {
        const prefs = configRef.current.workspaces?.[draft.dir];
        onMarkWritable?.(next);
        enterSnapshot(next, true);
        setTab('workbench');
        return launch('calc', next, { label: prefs?.label ?? '', ranks: prefs?.ranks ?? 0 });
      })
      .catch(report)
      .finally(() => setIoBusy(false));
  }

  function generateStarter() {
    if (!draft || editingLocked || weightsPending) return;
    setIoBusy(true);
    void app().GenerateStarterPar({ dir: draft.dir, preset: 'singlet' })
      .then((next) => {
        onMarkWritable?.(next);
        enterSnapshot(next, true);
        setTab('workbench');
      })
      .catch(report)
      .finally(() => setIoBusy(false));
  }

  function createNam(namDraft: NamFile) {
    if (draft) void replaceWorkspace(() => app().CreateNamFromSelection({ dir: draft.dir, nam: namDraft }));
  }

  function rescan() {
    if (!draft) return;
    setIoBusy(true);
    void app().ScanFolderForInit(draft.dir)
      .then((scan) => syncSaved({ ...draft, scan }, draft))
      .catch(report)
      .finally(() => setIoBusy(false));
  }

  async function beforePrep(): Promise<boolean> {
    const cur = useEditor.getState();
    if (cur.draft === cur.saved) return true;
    const confirmed = await confirm({
      title: t.saveBeforePrepTitle,
      message: t.saveBeforePrep,
      confirmLabel: t.saveAndContinue,
      tone: 'primary',
    });
    if (!confirmed) return false;
    await persist();
    const after = useEditor.getState();
    // Saving can switch into a new modeling, whose shared NAM may still
    // point to a different ESR. Reopen preparation in that context explicitly.
    return !!after.saved && after.draft === after.saved &&
      after.saved.dir === cur.draft?.dir && after.saved.nam?.path === cur.draft.nam?.path &&
      after.saved.activeModelId === cur.draft.activeModelId;
  }

  async function beforeBuilder(): Promise<boolean> {
    if (editingLocked || weights.saving) return false;
    const cur = useEditor.getState();
    if (cur.draft !== cur.saved && !(await beforePrep())) return false;
    if (weights.hasUnsaved) {
      const confirmed = await confirm({
        title: t.discardTitle,
        message: t.discardWeights,
        confirmLabel: t.discardAction,
        tone: 'danger',
      });
      if (!confirmed) return false;
    }
    return true;
  }

  function handlePreparedEsr(res: { workspace: Snapshot; filename: string; backup?: string }) {
    const cur = useEditor.getState();
    if (cur.saved) syncSaved(res.workspace, cur.saved);
    else load(res.workspace);
    useRunMachine.getState().bumpRunSeq();
    const fn = localPath(res.workspace.dir, res.filename);
    const bak = res.backup ? localPath(res.workspace.dir, res.backup) : '';
    showNotice(bak ? `${t.esrPreparedNotice} ${fn} · ${t.esrBackupCreated} ${bak}` : `${t.esrPreparedNotice} ${fn}`);
  }

  function handleNamBuilt(res: BuildNamWorkspaceResult) {
    weights.invalidateAll();
    onMarkWritable?.(res.workspace);
    enterSnapshot(res.workspace, true);
    const namRel = localPath(res.workspace.dir, res.namPath);
    const parts = [namRel];
    if (res.createdFiles?.length) parts.push(`+${res.createdFiles.length}`);
    if (res.backup) parts.push(`.bak: ${localPath(res.workspace.dir, res.backup)}`);
    showNotice(parts.join(' · '));
  }

  async function exportToModel(req: SynthesisExportRequest) {
    if (req.dir !== draft?.dir || editingLocked || weights.saving) throw new Error(t.busy);
    const msg = weights.hasUnsaved
      ? (dirty ? t.discardInputsAndWeights : t.discardWeights)
      : dirty ? t.discard : '';
    if (msg && !(await confirm({ title: t.discardTitle, message: msg, confirmLabel: t.discardAction, tone: 'danger' }))) {
      throw new Error(t.cancelEsr);
    }
    setIoBusy(true);
    try {
      const res = await app().ExportSyntheticEsr(req);
      weights.invalidateAll();
      onMarkWritable?.(res.workspace);
      enterSnapshot(res.workspace, true);
      if (req.targetMode === 'replace' || req.targetMode === 'new') {
        setTask(req.task);
        setSpectrum(req.spectrum);
      }
      setTab('workbench');
      useRunMachine.getState().bumpRunSeq();
      showNotice([res.filename, res.backup && `${t.esrBackup}: ${res.backup}`, `Seed ${res.seed}`].filter(Boolean).join(' · '));
    } finally {
      setIoBusy(false);
    }
  }

  function promoteFinal() {
    if (!canPromote || editingLocked || !selectedRun) return;
    const before = useEditor.getState().draft;
    change((s) => {
      const current = s.tasks?.[task];
      if (current) s.tasks![task] = promoteResultValues(current, selectedRun.resultPars, selectedRun.resultOdf);
    }, { manualSave: true, label: t.useFinal });
    if (before !== useEditor.getState().draft) {
      useRunMachine.getState().setAutoCalc(false);
      showNotice(t.finalPromoted);
    }
  }

  function promoteOdf() {
    const resultOdf = visibleView?.resultOdf;
    if (!resultOdf || editingLocked) return;
    change((s) => {
      const current = s.tasks?.[task];
      if (current?.odf && current.odf.odfType === resultOdf.odfType) {
        current.odf = promoteResultValues(current, null, resultOdf).odf;
      }
    }, { manualSave: true, label: t.useFinal });
    useRunMachine.getState().setAutoCalc(false);
    showNotice(t.finalPromoted);
  }

  function navigateVariable(variable: ActiveVariable) {
    const nav = variableNavigation(variable.path);
    if (!nav) return;
    void (async () => {
      if (nav.mode === 'par') {
        if (!(await openModel(task, nav.spectrum))) return;
        if (currentTaskKey) useViewStore.getState().patchTaskView(currentTaskKey, { leftView: 'spectrum' });
        setTab('workbench');
      } else {
        const idx = draft?.nam?.tasks[task]?.spectra.findIndex((row) => row.odfType >= 2) ?? -1;
        if (idx >= 0 && !(await openModel(task, idx))) return;
        setOdfSite(nav.site);
        setTab('odf');
      }
      setParameterNavigation(nav);
    })();
  }

  function setVariableFlag(variable: ActiveVariable, prev: number, flag: number) {
    if (editingLocked || !parInputsMatch) return;
    change((s) => {
      const target = taskParameter(s.tasks?.[task], variable.path);
      if (target?.flag === prev) target.flag = flag;
    }, { label: `${t.flag}: ${variable.label}` });
  }

  return {
    updateConfig,
    updateFolderPrefs,
    open,
    reopenActive,
    enterModeling,
    openModel,
    handleErrorAction,
    pickFile,
    pickDirectory,
    createBlank,
    generateStarter,
    createNam,
    rescan,
    beforePrep,
    beforeBuilder,
    handlePreparedEsr,
    handleNamBuilt,
    exportToModel,
    promoteFinal,
    promoteOdf,
    navigateVariable,
    setVariableFlag,
  };
}
