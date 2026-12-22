import { useEffect, useRef, type Dispatch, type SetStateAction } from 'react';
import { app, onEvent, type CodedError, type ExternalChangeStatus, type Language, type Snapshot, type View } from '../api';
import type { ConfirmOptions } from '../components/ConfirmDialog';
import type { GuardActionKind } from '../components/ModelingTargetDialog';
import type { WeightEditorController } from '../components/WeightEditorBar';
import { texts, type Text } from '../i18n';
import { odfConversionLosesData, odfForType } from '../odfWorkspace';
import { editorShortcut } from '../shortcuts';
import { useEditor } from '../store';
import { createClientJobId, isRunActive, matchesForegroundEvent, useRunMachine, type RunMode } from '../store/runMachine';
import { weightModelGrids } from '../weights';
import type { EnsureWritableResult } from './useModelingGuard';

export type RunControllerParams = {
  tab: 'workspace' | 'workbench' | 'odf' | 'synthesis';
  task: number;
  label: string;
  viewingResult: boolean;
  onOutputStarted(name: string): void;
  ranks: number;
  languageRef: { current: Language };
  t: Text;
  settingsOpen: boolean;
  editingLocked: boolean;
  dirty: boolean;
  needsManualSave: boolean;
  inspectionBusy: boolean;
  errors: boolean;
  allLinksMatch: boolean;
  runDisabled: boolean;
  canSaveAndCalc: boolean;
  canSaveAndFit: boolean;
  calcDisabled: boolean;
  fitDisabled: boolean;
  weights: WeightEditorController;
  weightsPending: boolean;
  confirm(opts: ConfirmOptions | string): Promise<boolean>;
  report(value: unknown, coded?: CodedError | null): void;
  clearError(): void;
  applyLabel(value: string): void;
  setView: Dispatch<SetStateAction<View | null>>;
  setBusy(value: boolean): void;
  ensureWritable?: (action: GuardActionKind) => Promise<EnsureWritableResult>;
  onExternalChangeDetected?: (status: ExternalChangeStatus) => void;
};

export function useRunController({
  tab, task, label, viewingResult, onOutputStarted, ranks, languageRef, t, settingsOpen, editingLocked, dirty,
  needsManualSave, inspectionBusy, errors, allLinksMatch, runDisabled, canSaveAndCalc, canSaveAndFit,
  calcDisabled, fitDisabled, weights, weightsPending, confirm, report, clearError,
  applyLabel, setView, setBusy, ensureWritable, onExternalChangeDetected,
}: RunControllerParams) {
  const { draft, syncSaved, undo, redo } = useEditor();
  const phase = useRunMachine((s) => s.phase);
  const autoCalc = useRunMachine((s) => s.autoCalc);
  const typingNumber = useRunMachine((s) => s.typingNumber);
  const sliderDragging = useRunMachine((s) => s.sliderDragging);
  const runActive = isRunActive(phase);

  const sliderDraggingRef = useRef(sliderDragging);
  sliderDraggingRef.current = sliderDragging;
  const weightsPendingRef = useRef(weightsPending);
  weightsPendingRef.current = weightsPending;
  const autoAttemptRef = useRef<Snapshot | null>(null);
  const reportRef = useRef(report);
  reportRef.current = report;
  const onExternalChangeRef = useRef(onExternalChangeDetected);
  onExternalChangeRef.current = onExternalChangeDetected;
  const activeJobsSeqRef = useRef(0);

  function onSliderDraggingChange(dragging: boolean) {
    sliderDraggingRef.current = dragging;
    useRunMachine.getState().setSliderDragging(dragging);
  }

  function resetAutoAttempt() {
    autoAttemptRef.current = null;
  }

  async function saveInputs(snapshot: Snapshot, launching = false) {
    const savedSnap = useEditor.getState().saved;
    const revision = savedSnap?.revision ?? snapshot.revision;
    const saveLabel = savedSnap?.activeManaged ? (savedSnap.activeLabel ?? '') : '';
    const tasks = (snapshot.tasks ?? []).map(({ pars, odf }, index) => {
      const firstType = snapshot.nam?.tasks[index]?.spectra[0]?.odfType;
      if (!odf || firstType === undefined) return { pars, odf };
      if (odfConversionLosesData(odf, firstType)) throw new Error(t.odfLossWarning);
      return { pars, odf: odfForType(odf, firstType, pars[0]?.sites.length) };
    });
    const next = await app().SaveWorkspace({
      dir: snapshot.dir,
      label: saveLabel || undefined,
      nam: snapshot.nam!,
      tasks,
      revision,
    });
    syncSaved(next, snapshot);
    if (!launching) useRunMachine.getState().bumpRunSeq();
    return next;
  }

  function weightsNeedReloadFor(snapshot: Snapshot, savedSnap: Snapshot | null): boolean {
    if (!weights.hasUnsaved || !snapshot.nam) return false;
    return (
      snapshot.nam.tasks[task]?.spectra.some((row, i) => row.parIn !== savedSnap?.nam?.tasks[task]?.spectra[i]?.parIn)
      || !weights.matchesGrids(weightModelGrids(snapshot.tasks?.[task]?.pars ?? []))
    );
  }

  async function persist(bypassGuard = false): Promise<boolean> {
    const current = useEditor.getState();
    const snapshot = current.draft;
    if (editingLocked || weights.saving || !snapshot?.nam || current.saved === snapshot) return false;
    if (document.querySelector('input[aria-invalid="true"]:enabled')) { report(t.numeric); return false; }
    if (!bypassGuard && ensureWritable) {
      const guard = await ensureWritable('save');
      if (guard.outcome === 'cancel') return false;
      if (guard.outcome === 'created') return true;
    }
    const latest = useEditor.getState();
    const targetSnap = latest.draft;
    if (!targetSnap?.nam || latest.saved === targetSnap) return true;
    const needReload = weightsNeedReloadFor(targetSnap, latest.saved);
    if (needReload && !(await confirm({ title: t.discardTitle, message: t.discardWeights, confirmLabel: t.discardAction, tone: 'danger' }))) return false;
    useRunMachine.getState().beginSaving();
    setBusy(true);
    let ok = false;
    try {
      clearError();
      await saveInputs(targetSnap, true);
      if (needReload) weights.reload();
      ok = true;
    } catch (reason) {
      report(reason);
    } finally {
      useRunMachine.getState().finishSaving(ok);
      setBusy(false);
    }
    return ok;
  }

  function syncActiveJobs() {
    if (!window.go) return;
    const seq = ++activeJobsSeqRef.current;
    void app().ListActiveJobs()
      .then((jobs) => {
        if (seq === activeJobsSeqRef.current) {
          useRunMachine.getState().setActiveJobs(jobs ?? []);
        }
      })
      .catch(() => {});
  }

  async function launch(mode: RunMode, snapshot: Snapshot, prefs?: { label: string; ranks: number }) {
    if (!snapshot.nam || weightsPendingRef.current || (viewingResult && !prefs)) return;
    const nextLabel = snapshot.activeManaged
      ? (snapshot.activeLabel ?? '')
      : (prefs?.label ?? label).trim();
    const jobId = createClientJobId();
    if (!useRunMachine.getState().beginStarting(mode, nextLabel, undefined, jobId)) return;
    applyLabel(nextLabel);
    clearError();
    setView((current) => current?.liveFrames ? { ...current, liveFrames: undefined } : current);
    try {
      const request = {
        jobId,
        dir: snapshot.dir,
        namPath: snapshot.nam.path,
        label: nextLabel,
        expectedRevision: snapshot.revision,
        ranks: prefs?.ranks ?? ranks,
      };
      await (mode === 'calc' ? app().RunSingleCalc(request) : app().RunFit(request));
      if (!snapshot.activeManaged) onOutputStarted(nextLabel);
      syncActiveJobs();
    } catch (reason) {
      useRunMachine.getState().failLaunch();
      syncActiveJobs();
      report(reason);
    }
  }

  async function saveAndLaunch(mode: RunMode, snapshot: Snapshot, savedSnap: Snapshot | null) {
    const needReload = weightsNeedReloadFor(snapshot, savedSnap);
    if (needReload && !(await confirm({ title: t.discardTitle, message: t.discardWeights, confirmLabel: t.discardAction, tone: 'danger' }))) return;
    useRunMachine.getState().beginSaving();
    setBusy(true);
    let next: Snapshot | null = null;
    try {
      clearError();
      next = await saveInputs(snapshot, true);
      if (needReload) weights.reload();
    } catch (reason) {
      report(reason);
    } finally {
      useRunMachine.getState().finishSaving(false);
      setBusy(false);
    }
    if (next) await launch(mode, next);
  }

  async function run(mode: RunMode) {
    if (viewingResult) return;
    const current = useEditor.getState();
    const snapshot = current.draft;
    if (!snapshot?.nam) return;
    const isDirty = snapshot !== current.saved;
    if (mode === 'fit') {
      if (isDirty) {
        if (!canSaveAndFit) return;
        if (document.querySelector('input[aria-invalid="true"]:enabled')) { report(t.numeric); return; }
      } else if (fitDisabled) {
        return;
      }
      if (ensureWritable) {
        const guard = await ensureWritable('fit');
        if (guard.outcome === 'cancel') return;
        if (guard.outcome === 'created') {
          await launch('fit', guard.snapshot, { label: guard.snapshot.activeLabel ?? '', ranks });
          return;
        }
      }
      const latest = useEditor.getState();
      if (!latest.draft?.nam) return;
      if (latest.draft !== latest.saved) {
        await saveAndLaunch('fit', latest.draft, latest.saved);
      } else {
        await launch('fit', latest.draft);
      }
      return;
    }
    if (isDirty) {
      if (!canSaveAndCalc) return;
      if (document.querySelector('input[aria-invalid="true"]:enabled')) { report(t.numeric); return; }
      if (ensureWritable) {
        const guard = await ensureWritable('calc');
        if (guard.outcome === 'cancel') return;
        if (guard.outcome === 'created') {
          await launch('calc', guard.snapshot, { label: guard.snapshot.activeLabel ?? '', ranks });
          return;
        }
      }
      const latest = useEditor.getState();
      if (!latest.draft?.nam) return;
      await saveAndLaunch('calc', latest.draft, latest.saved);
      return;
    }
    if (runDisabled) return;
    await launch('calc', snapshot);
  }

  useEffect(() => {
    if (viewingResult && autoCalc) useRunMachine.getState().setAutoCalc(false);
  }, [autoCalc, viewingResult]);

  async function toggleAutoCalc(enabled: boolean) {
    if (enabled && viewingResult) return;
    if (!enabled) {
      useRunMachine.getState().setAutoCalc(false);
      resetAutoAttempt();
      return;
    }
    const wasDirty = useEditor.getState().draft !== useEditor.getState().saved;
    if (ensureWritable) {
      const guard = await ensureWritable('autoCalc');
      if (guard.outcome === 'cancel') return;
      useRunMachine.getState().setAutoCalc(true);
      resetAutoAttempt();
      if (guard.outcome === 'created' && wasDirty && allLinksMatch && !errors && !weightsPending) {
        void launch('calc', guard.snapshot, { label: guard.snapshot.activeLabel ?? '', ranks });
      }
      return;
    }
    useRunMachine.getState().setAutoCalc(true);
    resetAutoAttempt();
  }

  async function stop(force = false) {
    const machine = useRunMachine.getState();
    if (!isRunActive(machine.phase)) return;
    if (force && !(await confirm({ title: t.abortConfirmTitle, message: t.forceConfirm, confirmLabel: t.abortAction, tone: 'danger' }))) return;
    clearError();
    try {
      if (machine.activeJobId) await app().StopJob(machine.activeJobId, force);
      else await app().StopRun(force);
      useRunMachine.getState().beginStopping();
      syncActiveJobs();
    } catch (reason) {
      report(reason);
    }
  }

  async function stopJob(jobId: string, force = false) {
    if (force && !(await confirm({ title: t.abortConfirmTitle, message: t.forceConfirm, confirmLabel: t.abortAction, tone: 'danger' }))) return;
    clearError();
    try {
      await app().StopJob(jobId, force);
      const machine = useRunMachine.getState();
      if (machine.activeJobId === jobId) machine.beginStopping();
      syncActiveJobs();
    } catch (reason) {
      report(reason);
    }
  }

  // Subscribe to Wails solver lifecycle events once and filter foreground state by jobId
  useEffect(() => {
    syncActiveJobs();
    const unsubscribers = [
      onEvent('run:started', (event) => {
        syncActiveJobs();
        const machine = useRunMachine.getState();
        if (!matchesForegroundEvent(machine, event.jobId, event.label, 'started')) return;
        machine.onStarted(event.command, event.jobId);
      }),
      onEvent('run:log', (item) => {
        const machine = useRunMachine.getState();
        if (!matchesForegroundEvent(machine, item.jobId, undefined, 'stream')) return;
        machine.onLog({ line: item.line, stream: item.stream });
      }),
      onEvent('run:step', (event) => {
        const machine = useRunMachine.getState();
        if (!matchesForegroundEvent(machine, event.jobId, undefined, 'stream')) return;
        if (event.step) machine.onStep((event.task ?? 1) - 1, event.step);
      }),
      onEvent('run:loss', ({ jobId, task: taskNumber, exact, ...point }) => {
        const machine = useRunMachine.getState();
        if (!matchesForegroundEvent(machine, jobId, undefined, 'stream')) return;
        machine.onLoss(taskNumber - 1, point, exact ?? !point.sampled);
      }),
      onEvent('run:finished', (event) => {
        syncActiveJobs();
        const machine = useRunMachine.getState();
        if (!matchesForegroundEvent(machine, event.jobId, event.label, 'finished')) {
          machine.bumpRunSeq();
          return;
        }
        const { failed, reloadToken } = machine.beginReloading(event);
        if (failed || event.lastStepPath || event.checkpointDir) {
          const ui = texts[languageRef.current] ?? texts.ru;
          const detail = [
            event.error ?? '',
            typeof event.exitCode === 'number' && event.exitCode !== 0 ? `${ui.exitCode} ${event.exitCode}` : '',
            event.lastStepPath ? `${ui.accepted} · ${event.lastStepPath}` : '',
            event.checkpointDir ? `${ui.checkpoint} · ${event.checkpointDir}` : '',
          ].filter(Boolean);
          if (detail.length) {
            if (failed) reportRef.current(detail.join('\n'), event.codedError ?? null);
            for (const line of detail) machine.onLog({ line, stream: failed ? 'stderr' : 'runner' });
          } else if (failed && event.codedError) {
            reportRef.current(event.codedError.message, event.codedError);
          }
        }
        void (async () => {
          const current = useEditor.getState().saved;
          const prevWatchRev = current?.watchRevision || current?.revision || '';
          const activeLabel = current?.activeManaged ? (current.activeLabel ?? '') : '';
          const activeModelId = current?.activeModelId ?? '';
          try {
            if (current?.nam) {
              const api = app();
              const checkExt = prevWatchRev
                ? () => (typeof api.CheckExternalChangesForModeling === 'function'
                  ? api.CheckExternalChangesForModeling(current.dir, current.nam!.path, activeLabel, prevWatchRev)
                  : typeof api.CheckExternalChanges === 'function'
                    ? api.CheckExternalChanges(current.dir, current.nam!.path, prevWatchRev)
                    : Promise.resolve(null)).catch(() => null)
                : null;
              const extBefore = checkExt ? await checkExt() : null;
              if (extBefore?.changed) {
                const latestSaved = useEditor.getState().saved;
                if (latestSaved === current && (latestSaved?.activeModelId ?? '') === activeModelId) {
                  onExternalChangeRef.current?.(extBefore);
                }
              } else {
                const fresh = activeLabel && typeof api.OpenModeling === 'function'
                  ? await api.OpenModeling(current.dir, current.nam.path, activeLabel)
                  : await api.OpenWorkspace(current.dir, current.nam.path);
                const extAfter = checkExt ? await checkExt() : null;
                const latestSaved = useEditor.getState().saved;
                if (latestSaved !== current || (latestSaved?.activeModelId ?? '') !== activeModelId) return;
                if (extAfter?.changed) {
                  onExternalChangeRef.current?.(extAfter);
                } else {
                  syncSaved(fresh, current);
                }
              }
            }
          } catch (reason) {
            reportRef.current(reason);
          } finally {
            useRunMachine.getState().completeReload(reloadToken);
          }
        })();
      }),
    ];
    return () => unsubscribers.forEach((unsubscribe) => unsubscribe?.());
  }, [languageRef, syncSaved]);

  // Global keyboard shortcuts (Ctrl+S, Ctrl+Z/Y, F5, Shift+F5, Esc)
  const shortcutRef = useRef({
    settingsOpen, editingLocked, persist, undo, redo, tab, run, stop, calcDisabled, fitDisabled, runActive, phase,
  });
  shortcutRef.current = {
    settingsOpen, editingLocked, persist, undo, redo, tab, run, stop, calcDisabled, fitDisabled, runActive, phase,
  };
  useEffect(() => {
    const keydown = (event: globalThis.KeyboardEvent) => {
      const state = shortcutRef.current;
      if (state.settingsOpen || state.tab === 'synthesis') return;
      if (document.querySelector('dialog[open]')) return;
      if (event.key === 'F5' && !event.ctrlKey && !event.metaKey && !event.altKey) {
        if (state.tab !== 'workbench' && state.tab !== 'odf') return;
        event.preventDefault();
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        const mode: RunMode = event.shiftKey ? 'fit' : 'calc';
        requestAnimationFrame(() => {
          const latest = shortcutRef.current;
          if (mode === 'fit' ? !latest.fitDisabled : !latest.calcDisabled) {
            void latest.run(mode);
          }
        });
        return;
      }
      if (event.key === 'Escape' && state.runActive && state.phase !== 'stopping') {
        event.preventDefault();
        void state.stop(false);
        return;
      }
      const shortcut = editorShortcut(event);
      if (shortcut === 'save') {
        event.preventDefault();
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        requestAnimationFrame(() => { void shortcutRef.current.persist(); });
      } else if (shortcut && !state.editingLocked) {
        if (document.activeElement instanceof HTMLInputElement && document.activeElement.type !== 'checkbox') return;
        event.preventDefault();
        if (shortcut === 'redo') state.redo(); else state.undo();
      }
    };
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, []);

  // Track active typing in number inputs for Auto-Calc pause
  useEffect(() => {
    if (!autoCalc) { useRunMachine.getState().setTypingNumber(false); return; }
    function editing(event: Event) {
      if (event.target instanceof HTMLInputElement && event.target.matches('input.number')) {
        useRunMachine.getState().setTypingNumber(event.type === 'input');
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
  }, [autoCalc]);

  // Debounced Auto-Calc execution
  useEffect(() => {
    if (viewingResult || !autoCalc || typingNumber || sliderDragging || needsManualSave || !dirty || editingLocked || weightsPending || inspectionBusy || errors
        || !allLinksMatch || !draft?.nam || !draft.tasks?.length || (tab !== 'workbench' && tab !== 'odf') || autoAttemptRef.current === draft) return;
    let cancelled = false;
    const snapshot = draft;
    const timer = setTimeout(async () => {
      if (sliderDraggingRef.current || document.querySelector('input[aria-invalid="true"]:enabled')) return;
      try {
        const jobs = snapshot.tasks ?? [];
        if (jobs.some((job) => !job.odf || !job.pars.length || job.pars.some((p) => !p))) return;
        const inspected = await Promise.all(jobs.map(({ pars, odf }) => app().InspectTask({ pars, odf })));
        if (cancelled || sliderDraggingRef.current || weightsPendingRef.current || snapshot !== useEditor.getState().draft || isRunActive(useRunMachine.getState().phase)) return;
        autoAttemptRef.current = snapshot;
        const problem = inspected.flatMap((job) => job.diagnostics ?? []).find((issue) => issue.severity === 'error');
        if (problem) { report(problem.message); return; }
        useRunMachine.getState().beginSaving();
        setBusy(true);
        let next: Snapshot | null = null;
        try {
          next = await saveInputs(snapshot, true);
        } finally {
          useRunMachine.getState().finishSaving(false);
          setBusy(false);
        }
        if (next) await launch('calc', next);
      } catch (reason) {
        report(reason);
        useRunMachine.getState().setAutoCalc(false);
      }
    }, 450);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [viewingResult, autoCalc, typingNumber, sliderDragging, needsManualSave, dirty, editingLocked, weightsPending, inspectionBusy, errors, allLinksMatch, draft, tab, label, ranks]);

  return { persist, run, launch, stop, stopJob, toggleAutoCalc, onSliderDraggingChange, resetAutoAttempt };
}
