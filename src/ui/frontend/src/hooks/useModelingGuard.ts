import { createElement, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { app, type CodedError, type Language, type RunSummary, type Snapshot } from '../api';
import {
  ModelingTargetDialog,
  type GuardActionKind,
  type ModelingDialogDecision,
  type ModelingDialogMode,
} from '../components/ModelingTargetDialog';
import type { ConfirmOptions } from '../components/ConfirmDialog';
import type { WeightEditorController } from '../components/WeightEditorBar';
import { formatAppError } from '../errorFormat';
import type { Text } from '../i18n';
import { modelingStrings } from '../i18n/modelingStrings';
import { odfConversionLosesData, odfForType } from '../odfWorkspace';
import { useEditor } from '../store';

export function modelingTargetKey(snapshot: Pick<Snapshot, 'dir' | 'nam' | 'activeModelId'> | null | undefined): string {
  if (!snapshot?.dir || !snapshot.nam?.path) return '';
  return `${snapshot.dir}|${snapshot.nam.path}|${snapshot.activeModelId || 'base'}`;
}

export type EnsureWritableResult =
  | { outcome: 'proceed'; snapshot: Snapshot }
  | { outcome: 'created'; snapshot: Snapshot }
  | { outcome: 'cancel' };

type ActiveDialog = {
  id: number;
  mode: ModelingDialogMode;
  action?: GuardActionKind;
  activeLabel: string;
  activeManaged: boolean;
  targetLabel?: string;
  existingNames: string[];
  canSaveCurrent: boolean;
};

export type ModelingGuardParams = {
  language: Language;
  t: Text;
  task: number;
  editingLocked: boolean;
  allLinksMatch: boolean;
  weights: WeightEditorController;
  confirm(opts: ConfirmOptions | string): Promise<boolean>;
  report(value: unknown, coded?: CodedError | null): void;
  clearError(): void;
  showNotice(message: string, isError?: boolean): void;
  setIoBusy(value: boolean): void;
  enterModeling(snapshot: Snapshot, opts?: { keepPosition?: boolean; markWritable?: boolean }): void;
  applyLabel(value: string): void;
  clearOwnedDraft(): void;
  saveCurrentForSwitch(): Promise<boolean>;
};

export function useModelingGuard({
  language,
  t,
  task,
  editingLocked,
  allLinksMatch,
  weights,
  confirm,
  report,
  clearError,
  showNotice,
  setIoBusy,
  enterModeling,
  applyLabel,
  clearOwnedDraft,
  saveCurrentForSwitch,
}: ModelingGuardParams) {
  const writableTargetsRef = useRef<Set<string>>(new Set());
  const [activeDialog, setActiveDialog] = useState<ActiveDialog | null>(null);
  const [dialogBusy, setDialogBusy] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const resolverRef = useRef<((decision: ModelingDialogDecision) => void) | null>(null);
  const nextIdRef = useRef(0);

  const m = modelingStrings[language] ?? modelingStrings.en;

  const markWritable = useCallback((snapshot: Snapshot | null | undefined) => {
    const key = modelingTargetKey(snapshot);
    if (key) writableTargetsRef.current.add(key);
  }, []);

  const invalidateWritable = useCallback((snapshot: Snapshot | null | undefined) => {
    const key = modelingTargetKey(snapshot);
    if (key) writableTargetsRef.current.delete(key);
  }, []);

  const isWritable = useCallback((snapshot: Snapshot | null | undefined) => {
    const key = modelingTargetKey(snapshot);
    return key !== '' && writableTargetsRef.current.has(key);
  }, []);

  const closeDialog = useCallback(() => {
    setActiveDialog(null);
    setDialogBusy(false);
    setSubmitError(null);
  }, []);

  useEffect(() => () => {
    if (resolverRef.current) {
      const resolve = resolverRef.current;
      resolverRef.current = null;
      resolve({ kind: 'cancel' });
    }
  }, []);

  const promptDialog = useCallback((
    opts: Omit<ActiveDialog, 'id'>,
    onSubmit?: (decision: ModelingDialogDecision) => Promise<boolean>,
  ): Promise<ModelingDialogDecision> => {
    if (resolverRef.current) {
      const prev = resolverRef.current;
      resolverRef.current = null;
      prev({ kind: 'cancel' });
    }
    nextIdRef.current += 1;
    const id = nextIdRef.current;
    setSubmitError(null);
    setDialogBusy(false);
    setActiveDialog({ id, ...opts });

    return new Promise<ModelingDialogDecision>((resolve) => {
      const handle = (decision: ModelingDialogDecision) => {
        if (!onSubmit || decision.kind === 'cancel') {
          resolverRef.current = null;
          closeDialog();
          resolve(decision);
          return;
        }
        setDialogBusy(true);
        setSubmitError(null);
        void onSubmit(decision)
          .then((accepted) => {
            if (accepted) {
              resolverRef.current = null;
              closeDialog();
              resolve(decision);
            } else {
              setDialogBusy(false);
            }
          })
          .catch((reason: unknown) => {
            setDialogBusy(false);
            setSubmitError(formatAppError(reason, language).message || String(reason));
          });
      };
      resolverRef.current = handle;
    });
  }, [closeDialog, language]);

  const createModelingFromDraft = useCallback(async (
    name: string,
    originKind = 'draft',
    enterCreated = true,
  ): Promise<Snapshot> => {
    const { draft, saved } = useEditor.getState();
    if (!draft?.nam || !saved?.nam) throw new Error('Workspace is not open');
    if (document.querySelector('input[aria-invalid="true"]:enabled')) {
      throw new Error(t.numeric);
    }
    const tasks = (draft.tasks ?? []).map(({ pars, odf }, index) => {
      const firstType = draft.nam?.tasks[index]?.spectra[0]?.odfType;
      if (!odf || firstType === undefined) return { pars, odf };
      if (odfConversionLosesData(odf, firstType)) throw new Error(t.odfLossWarning);
      return { pars, odf: odfForType(odf, firstType, pars[0]?.sites.length) };
    });
    setIoBusy(true);
    clearError();
    try {
      const created = await app().CreateModeling({
        dir: saved.dir,
        namPath: saved.nam.path,
        name: name.trim(),
        sourceLabel: saved.activeManaged ? (saved.activeLabel ?? '') : '',
        sourceTask: task,
        originKind,
        revision: saved.revision,
        tasks,
      });
      if (enterCreated) clearOwnedDraft();
      markWritable(created);
      if (enterCreated) {
        enterModeling(created, { keepPosition: true, markWritable: true });
        showNotice(`${m.createdNotice} «${created.activeLabel || name.trim()}»`);
      }
      return created;
    } finally {
      setIoBusy(false);
    }
  }, [clearError, clearOwnedDraft, enterModeling, m.createdNotice, markWritable, setIoBusy, showNotice, t.numeric, t.odfLossWarning, task]);

  const ensureWritable = useCallback(async (action: GuardActionKind): Promise<EnsureWritableResult> => {
    const saved = useEditor.getState().saved;
    if (!saved?.nam) return { outcome: 'cancel' };
    if (isWritable(saved)) return { outcome: 'proceed', snapshot: saved };

    let createdSnap: Snapshot | null = null;
    const decision = await promptDialog(
      {
        mode: 'guard',
        action,
        activeLabel: saved.activeLabel ?? '',
        activeManaged: Boolean(saved.activeManaged),
        existingNames: (saved.labels ?? []).filter(Boolean),
        canSaveCurrent: true,
      },
      async (choice) => {
        if (choice.kind === 'modify') {
          markWritable(saved);
          return true;
        }
        if (choice.kind === 'create') {
          createdSnap = await createModelingFromDraft(choice.name, 'draft', true);
          return true;
        }
        return true;
      },
    );
    if (decision.kind === 'modify') {
      return { outcome: 'proceed', snapshot: useEditor.getState().saved ?? saved };
    }
    if (decision.kind === 'create' && createdSnap) {
      return { outcome: 'created', snapshot: createdSnap };
    }
    return { outcome: 'cancel' };
  }, [createModelingFromDraft, isWritable, markWritable, promptDialog]);

  const openCreateDialog = useCallback(async (): Promise<Snapshot | null> => {
    const saved = useEditor.getState().saved;
    if (!saved?.nam || editingLocked || !allLinksMatch) return null;
    let createdSnap: Snapshot | null = null;
    await promptDialog(
      {
        mode: 'create',
        activeLabel: saved.activeLabel ?? '',
        activeManaged: Boolean(saved.activeManaged),
        existingNames: (saved.labels ?? []).filter(Boolean),
        canSaveCurrent: true,
      },
      async (choice) => {
        if (choice.kind === 'create') {
          createdSnap = await createModelingFromDraft(choice.name, 'draft', true);
          return true;
        }
        return true;
      },
    );
    return createdSnap;
  }, [allLinksMatch, createModelingFromDraft, editingLocked, promptDialog]);

  const openTargetDirect = useCallback(async (targetLabel: string, silent = false): Promise<boolean> => {
    const saved = useEditor.getState().saved;
    if (!saved?.nam) return false;
    setIoBusy(true);
    clearError();
    try {
      const next = await app().OpenModeling(saved.dir, saved.nam.path, targetLabel);
      clearOwnedDraft();
      weights.invalidateAll();
      enterModeling(next, { keepPosition: true });
      if (!silent) {
        const display = next.activeManaged && next.activeLabel ? `«${next.activeLabel}»` : m.baseShort;
        showNotice(`${m.switchedNotice}: ${display}`);
      }
      return true;
    } catch (reason) {
      report(reason);
      return false;
    } finally {
      setIoBusy(false);
    }
  }, [clearError, clearOwnedDraft, enterModeling, m.baseShort, m.switchedNotice, report, setIoBusy, showNotice, weights]);

  const switchModeling = useCallback(async (targetLabel: string): Promise<boolean> => {
    const { draft, saved } = useEditor.getState();
    if (!saved?.nam || editingLocked || weights.saving) return false;
    const currentEditable = saved.activeManaged ? (saved.activeLabel ?? '') : '';
    if (targetLabel === currentEditable) {
      applyLabel(targetLabel);
      return true;
    }
    const isDirty = draft !== saved;
    if (!isDirty && !weights.hasUnsaved) {
      return openTargetDirect(targetLabel);
    }
    if (weights.hasUnsaved) {
      const ok = await confirm({
        title: t.discardTitle,
        message: t.discardWeights,
        confirmLabel: t.discardAction,
        tone: 'danger',
      });
      if (!ok) return false;
      // Do not discard anything yet. The user can still cancel the PAR
      // decision or the destination may fail to open.
      if (!isDirty) return openTargetDirect(targetLabel);
    }
    // Draft has unsaved parameter edits: ask Save & switch / Fork as new / Discard & switch / Cancel.
    let forkedName = '';
    const decision = await promptDialog(
      {
        mode: 'switch',
        activeLabel: saved.activeLabel ?? '',
        activeManaged: Boolean(saved.activeManaged),
        targetLabel,
        existingNames: (saved.labels ?? []).filter(Boolean),
        canSaveCurrent: allLinksMatch,
      },
      async (choice) => {
        if (choice.kind === 'forkAndSwitch') {
          const created = await createModelingFromDraft(choice.name, 'draft', false);
          forkedName = created.activeLabel || choice.name;
          return true;
        }
        return true;
      },
    );
    if (decision.kind === 'cancel') return false;
    if (decision.kind === 'saveAndSwitch') {
      markWritable(saved);
      const savedOk = await saveCurrentForSwitch();
      if (!savedOk) return false;
      return openTargetDirect(targetLabel);
    }
    if (decision.kind === 'forkAndSwitch') {
      const ok = await openTargetDirect(targetLabel, true);
      if (ok && forkedName) {
        const display = targetLabel ? `«${targetLabel}»` : m.baseShort;
        showNotice(`${m.createdNotice} «${forkedName}» · ${m.switchedNotice}: ${display}`);
      }
      return ok;
    }
    if (decision.kind === 'discardAndSwitch') {
      return openTargetDirect(targetLabel);
    }
    return false;
  }, [
    allLinksMatch,
    applyLabel,
    confirm,
    createModelingFromDraft,
    editingLocked,
    m.baseShort,
    m.createdNotice,
    m.switchedNotice,
    markWritable,
    openTargetDirect,
    promptDialog,
    saveCurrentForSwitch,
    showNotice,
    t.discardAction,
    t.discardTitle,
    t.discardWeights,
    weights,
  ]);

  const selectRun = useCallback((runLabel: string, runs: readonly RunSummary[]) => {
    const match = runs.find((r) => r.label === runLabel);
    if (runLabel === '' || match?.managed) {
      void switchModeling(runLabel);
      return;
    }
    applyLabel(runLabel);
  }, [applyLabel, switchModeling]);

  const dialog: ReactNode = activeDialog
    ? createElement(ModelingTargetDialog, {
      key: activeDialog.id,
      mode: activeDialog.mode,
      action: activeDialog.action,
      activeLabel: activeDialog.activeLabel,
      activeManaged: activeDialog.activeManaged,
      targetLabel: activeDialog.targetLabel,
      existingNames: activeDialog.existingNames,
      canSaveCurrent: activeDialog.canSaveCurrent,
      canCreate: allLinksMatch && (activeDialog.mode === 'switch' || !weights.hasUnsaved),
      busy: dialogBusy,
      submitError,
      language,
      onDecision: (decision: ModelingDialogDecision) => resolverRef.current?.(decision),
    })
    : null;

  return {
    dialog,
    markWritable,
    invalidateWritable,
    isWritable,
    ensureWritable,
    openCreateDialog,
    switchModeling,
    selectRun,
  };
}
