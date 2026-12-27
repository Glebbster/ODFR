import { useCallback, useEffect, useRef, useState } from 'react';
import { app, type DraftCache, type NamFile, type OdfFile, type ParFile, type Snapshot, type TaskInputs } from '../api';

export type PendingDraft = DraftCache & {
  staleRevision: boolean;
};

export type DraftRecoveryParams = {
  draft: Snapshot | null;
  saved: Snapshot | null;
  pastCount: number;
  lastEditLabel: string;
  editingLocked: boolean;
  confirmStaleRestore?: (cached: PendingDraft) => Promise<boolean>;
  onRestore(cached: PendingDraft): void;
};

export type DraftRecoveryResult = {
  pendingDraft: PendingDraft | null;
  restoreDraft(): Promise<boolean>;
  discardDraft(): void;
  clearOwnedDraft(): void;
};

const SAVE_DEBOUNCE_MS = 650;

function normalizeNam(nam: NamFile) {
  return { path: nam.path, tasks: nam.tasks };
}

function normalizePar(par: ParFile | null) {
  if (!par) return null;
  const { raw: _raw, source: _source, ...rest } = par;
  return rest;
}

function normalizeOdf(odf: OdfFile | null) {
  if (!odf) return null;
  const { raw: _raw, source: _source, ...rest } = odf;
  return rest;
}

function normalizeTasks(tasks: readonly TaskInputs[]) {
  return tasks.map(({ pars, odf }) => ({
    pars: (pars ?? []).map(normalizePar),
    odf: normalizeOdf(odf ?? null),
  }));
}

function draftDiffersFromSaved(cached: DraftCache, saved: Snapshot): boolean {
  if (!saved.nam || !saved.tasks?.length) return false;
  return (
    JSON.stringify({ nam: normalizeNam(cached.nam), tasks: normalizeTasks(cached.tasks) })
    !== JSON.stringify({ nam: normalizeNam(saved.nam), tasks: normalizeTasks(saved.tasks) })
  );
}

export function isDraftRevisionStale(cached: Pick<DraftCache, 'revision'>, saved: Pick<Snapshot, 'revision'>): boolean {
  return Boolean(cached.revision && saved.revision && cached.revision !== saved.revision);
}

export function useDraftRecovery({
  draft,
  saved,
  pastCount,
  lastEditLabel,
  editingLocked,
  confirmStaleRestore,
  onRestore,
}: DraftRecoveryParams): DraftRecoveryResult {
  const [pendingDraft, setPendingDraft] = useState<PendingDraft | null>(null);
  const [checkedKey, setCheckedKey] = useState('');

  const pendingDraftRef = useRef<PendingDraft | null>(null);
  pendingDraftRef.current = pendingDraft;
  const savedRef = useRef(saved);
  savedRef.current = saved;
  const onRestoreRef = useRef(onRestore);
  onRestoreRef.current = onRestore;
  const confirmStaleRef = useRef(confirmStaleRestore);
  confirmStaleRef.current = confirmStaleRestore;

  const prevDocKeyRef = useRef('');
  // True only when the disk cache corresponds to edits made in this editor
  // session (not an unresolved recovery draft A waiting for user decision).
  const cacheOwnedByEditorRef = useRef(false);
  const cacheQueueRef = useRef<Promise<void>>(Promise.resolve());

  const dir = saved?.dir ?? '';
  const namPath = saved?.nam?.path ?? '';
  const modelId = saved?.activeModelId ?? '';
  const modelingLabel = saved?.activeManaged ? (saved.activeLabel ?? '') : '';
  const revision = saved?.revision ?? '';
  const docKey = dir && namPath ? `${dir}|${namPath}|${modelId}` : '';
  const workspaceKey = docKey ? `${docKey}|${revision}` : '';

  const clearCacheFor = useCallback((d: string, n: string, mId: string) => {
    const api = app();
    if (typeof api.ClearModelingDraftCache === 'function') {
      return api.ClearModelingDraftCache(d, n, mId);
    }
    return api.ClearDraftCache(d, n);
  }, []);

  const loadCacheFor = useCallback((d: string, n: string, mId: string) => {
    const api = app();
    if (typeof api.LoadModelingDraftCache === 'function') {
      return api.LoadModelingDraftCache(d, n, mId);
    }
    return api.LoadDraftCache(d, n);
  }, []);

  const enqueueCacheOp = useCallback((work: () => Promise<void>) => {
    cacheQueueRef.current = cacheQueueRef.current
      .catch(() => {})
      .then(async () => {
        try {
          await work();
        } catch {
          // Cache I/O errors (or missing Wails backend in unit tests) must never disrupt editing.
        }
      });
  }, []);

  // Load any previously cached unsaved draft when a workspace/NAM revision is opened.
  useEffect(() => {
    const docChanged = prevDocKeyRef.current !== docKey;
    prevDocKeyRef.current = docKey;

    if (!workspaceKey) {
      cacheOwnedByEditorRef.current = false;
      pendingDraftRef.current = null;
      setPendingDraft(null);
      setCheckedKey('');
      return;
    }

    if (docChanged) {
      cacheOwnedByEditorRef.current = false;
    }

    // Same workspace transitioned from editor-owned dirty state to clean (after SaveWorkspace
    // or explicitly confirmed discard when no separate pending recovery draft was open):
    // clear our session's cache entry rather than prompting to restore it.
    if (!docChanged && cacheOwnedByEditorRef.current && !pendingDraftRef.current && draft === saved) {
      cacheOwnedByEditorRef.current = false;
      pendingDraftRef.current = null;
      setPendingDraft(null);
      setCheckedKey(workspaceKey);
      enqueueCacheOp(() => clearCacheFor(dir, namPath, modelId));
      return;
    }

    let current = true;
    pendingDraftRef.current = null;
    setPendingDraft(null);

    enqueueCacheOp(async () => {
      try {
        const cached = await loadCacheFor(dir, namPath, modelId);
        if (!current) return;
        const currentSaved = savedRef.current;
        if (
          cached
          && cached.nam
          && cached.tasks?.length
          && currentSaved?.nam
          && currentSaved.tasks?.length
          && (currentSaved.activeModelId ?? '') === modelId
        ) {
          if (draftDiffersFromSaved(cached, currentSaved)) {
            const pending: PendingDraft = {
              ...cached,
              staleRevision: isDraftRevisionStale(cached, currentSaved),
            };
            pendingDraftRef.current = pending;
            setPendingDraft(pending);
          } else {
            await clearCacheFor(dir, namPath, modelId);
          }
        }
      } finally {
        if (current) setCheckedKey(workspaceKey);
      }
    });

    return () => {
      current = false;
    };
  }, [clearCacheFor, dir, docKey, enqueueCacheOp, loadCacheFor, modelId, namPath, workspaceKey]);

  // Debounced background persistence of unsaved edits into Go's config.CacheDir().
  // Paused until initial cache check finishes and while an unresolved recovery banner
  // is open so new edits never clobber or take ownership of an unreviewed cached draft.
  useEffect(() => {
    if (!draft || draft === saved) return;
    if (!workspaceKey || checkedKey !== workspaceKey || pendingDraft || !draft.nam || !draft.tasks?.length) return;
    cacheOwnedByEditorRef.current = true;
    if (editingLocked) return;

    let cancelled = false;
    const payload = {
      dir: draft.dir,
      namPath: draft.nam.path,
      modelId: modelId || undefined,
      modelingLabel: modelingLabel || undefined,
      revision: saved?.revision ?? draft.revision,
      stepCount: Math.max(1, pastCount),
      lastLabel: lastEditLabel,
      nam: draft.nam,
      tasks: draft.tasks.map(({ pars, odf }) => ({ pars, odf })),
    };

    const timer = setTimeout(() => {
      if (cancelled || pendingDraftRef.current) return;
      enqueueCacheOp(async () => {
        if (cancelled || pendingDraftRef.current) return;
        await app().SaveDraftCache(payload);
      });
    }, SAVE_DEBOUNCE_MS);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [checkedKey, draft, editingLocked, enqueueCacheOp, lastEditLabel, modelId, modelingLabel, pastCount, pendingDraft, saved, workspaceKey]);

  // Clear cached draft once the editor returns to the saved state (e.g. undo back to saved
  // or same-revision reload after confirmed discard), never deleting an unreviewed pending draft.
  useEffect(() => {
    if (!workspaceKey || checkedKey !== workspaceKey) return;
    if (draft !== saved || !saved?.nam || pendingDraft || !cacheOwnedByEditorRef.current) return;
    cacheOwnedByEditorRef.current = false;
    enqueueCacheOp(() => clearCacheFor(saved.dir, saved.nam!.path, saved.activeModelId ?? ''));
  }, [checkedKey, clearCacheFor, draft, enqueueCacheOp, pendingDraft, saved, workspaceKey]);

  const restoreDraft = useCallback(async (): Promise<boolean> => {
    const current = pendingDraftRef.current;
    if (!current) return false;
    const currentSaved = savedRef.current;
    const stale = current.staleRevision || (currentSaved ? isDraftRevisionStale(current, currentSaved) : false);
    if (stale) {
      const confirmFn = confirmStaleRef.current;
      if (!confirmFn) return false;
      const confirmed = await confirmFn({ ...current, staleRevision: true });
      if (!confirmed || pendingDraftRef.current !== current) return false;
    }
    pendingDraftRef.current = null;
    cacheOwnedByEditorRef.current = true;
    setPendingDraft(null);
    onRestoreRef.current({ ...current, staleRevision: stale });
    return true;
  }, []);

  // Queue cleanup behind our own pending write. A pending recovery belongs
  // to a previous session, even when a different edit was made on top of it.
  const clearOwnedDraft = useCallback(() => {
    if (!cacheOwnedByEditorRef.current || pendingDraftRef.current || docKey !== prevDocKeyRef.current) return;
    cacheOwnedByEditorRef.current = false;
    enqueueCacheOp(() => clearCacheFor(dir, namPath, modelId));
  }, [clearCacheFor, dir, docKey, enqueueCacheOp, modelId, namPath]);

  const discardDraft = useCallback(() => {
    const current = pendingDraftRef.current;
    pendingDraftRef.current = null;
    cacheOwnedByEditorRef.current = false;
    setPendingDraft(null);
    const targetDir = current?.dir ?? savedRef.current?.dir;
    const targetNam = current?.namPath ?? savedRef.current?.nam?.path;
    const targetModelId = current?.modelId ?? savedRef.current?.activeModelId ?? '';
    if (targetDir && targetNam) {
      enqueueCacheOp(() => clearCacheFor(targetDir, targetNam, targetModelId));
    }
  }, [clearCacheFor, enqueueCacheOp]);

  return {
    pendingDraft,
    restoreDraft,
    discardDraft,
    clearOwnedDraft,
  };
}
