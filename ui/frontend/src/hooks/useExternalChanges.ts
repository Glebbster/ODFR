import { useCallback, useEffect, useRef, useState } from 'react';
import { app, type ExternalChangeStatus, type Snapshot } from '../api';

const IDLE_POLL_MS = 4000;

export type ExternalChangesParams = {
  saved: Snapshot | null;
  editingLocked: boolean;
  runActive: boolean;
  onReload(): void | Promise<boolean | void>;
  onDetected?(saved: Snapshot | null): void;
};

export type ExternalChangesResult = {
  externalChange: ExternalChangeStatus | null;
  checkNow(): Promise<void>;
  reportExternalChange(status: ExternalChangeStatus | null): void;
  reload(): Promise<boolean>;
  dismiss(): void;
};

export function useExternalChanges({
  saved,
  editingLocked,
  runActive,
  onReload,
  onDetected,
}: ExternalChangesParams): ExternalChangesResult {
  const [externalChange, setExternalChange] = useState<ExternalChangeStatus | null>(null);
  const dismissedRevisionRef = useRef('');
  const checkSeqRef = useRef(0);
  const inFlightSeqRef = useRef(0);

  const dir = saved?.dir ?? '';
  const namPath = saved?.nam?.path ?? '';
  const activeLabel = saved?.activeManaged ? (saved.activeLabel ?? '') : '';
  const activeModelId = saved?.activeModelId ?? '';
  const knownRevision = saved?.watchRevision || saved?.revision || '';
  const baselineKey = dir && namPath && knownRevision ? `${dir}|${namPath}|${activeModelId}|${knownRevision}` : '';

  const stateRef = useRef({ saved, dir, namPath, activeLabel, knownRevision, baselineKey, editingLocked, runActive, onDetected });
  stateRef.current = { saved, dir, namPath, activeLabel, knownRevision, baselineKey, editingLocked, runActive, onDetected };

  useEffect(() => {
    checkSeqRef.current += 1;
    inFlightSeqRef.current = 0;
    dismissedRevisionRef.current = '';
    setExternalChange(null);
  }, [baselineKey]);

  useEffect(() => {
    if (runActive) {
      checkSeqRef.current += 1;
    }
  }, [runActive]);

  const checkNow = useCallback(async () => {
    const { saved: curSaved, dir: d, namPath: n, activeLabel: lbl, knownRevision: rev, baselineKey: key, editingLocked: locked, runActive: running } = stateRef.current;
    if (!d || !n || !rev || locked || running || !window.go) return;
    if (inFlightSeqRef.current !== 0 && inFlightSeqRef.current === checkSeqRef.current) return;
    const seq = ++checkSeqRef.current;
    inFlightSeqRef.current = seq;
    try {
      const api = app();
      const status = typeof api.CheckExternalChangesForModeling === 'function'
        ? await api.CheckExternalChangesForModeling(d, n, lbl, rev)
        : await api.CheckExternalChanges(d, n, rev);
      if (seq !== checkSeqRef.current || stateRef.current.baselineKey !== key) return;
      if (status?.changed) {
        stateRef.current.onDetected?.(curSaved);
        if (status.currentRevision && status.currentRevision === dismissedRevisionRef.current) return;
        setExternalChange(status);
      } else {
        setExternalChange(null);
      }
    } catch {
      // Transient filesystem or unavailable backend errors must never disrupt editing.
    } finally {
      if (inFlightSeqRef.current === seq) inFlightSeqRef.current = 0;
    }
  }, []);

  useEffect(() => {
    if (!baselineKey || editingLocked || runActive) return;
    const onFocus = () => { void checkNow(); };
    const onVisibility = () => {
      if (typeof document !== 'undefined' && !document.hidden) void checkNow();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    const interval = setInterval(() => {
      if (typeof document === 'undefined' || !document.hidden) void checkNow();
    }, IDLE_POLL_MS);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
      clearInterval(interval);
    };
  }, [baselineKey, checkNow, editingLocked, runActive]);

  const reportExternalChange = useCallback((status: ExternalChangeStatus | null) => {
    if (!status?.changed) return;
    stateRef.current.onDetected?.(stateRef.current.saved);
    if (status.currentRevision && status.currentRevision === dismissedRevisionRef.current) return;
    // Invalidate any earlier in-flight idle poll so a stale clean reply cannot hide this banner.
    checkSeqRef.current += 1;
    setExternalChange(status);
  }, []);

  const dismiss = useCallback(() => {
    setExternalChange((current) => {
      if (current?.currentRevision) dismissedRevisionRef.current = current.currentRevision;
      return null;
    });
  }, []);

  const reload = useCallback(async (): Promise<boolean> => {
    const result = await onReload();
    if (result !== false) {
      setExternalChange(null);
      return true;
    }
    return false;
  }, [onReload]);

  return { externalChange, checkNow, reportExternalChange, reload, dismiss };
}
