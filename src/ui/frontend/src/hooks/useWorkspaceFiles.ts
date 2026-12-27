import { useEffect, useRef, useState } from 'react';
import { app, type Snapshot } from '../api';

type Checked = { snapshot: Snapshot; files: Snapshot['files'] };

// Keep status outside the editor revision and Undo stack. The effect cleanup
// invalidates both the pending timer and an already running Wails request.
export function checkDraftFiles(
  snapshot: Snapshot | null, apply: (result: Checked) => void, onError: (reason: unknown) => void,
) {
  if (!snapshot?.nam || snapshot.activeManaged) return;
  const { dir, nam } = snapshot;
  let cancelled = false;
  const timer = setTimeout(async () => {
    try {
      const files = await app().CheckWorkspaceFiles(dir, nam);
      if (!cancelled) apply({ snapshot, files });
    } catch (reason) {
      if (!cancelled) {
        apply({ snapshot, files: snapshot.files });
        onError(reason);
      }
    }
  }, 120);
  return () => { cancelled = true; clearTimeout(timer); };
}

export function useWorkspaceFiles(data: Snapshot | null, onError: (reason: unknown) => void) {
  const [refresh, setRefresh] = useState(0);
  const [checked, setChecked] = useState<Checked | null>(null);
  const report = useRef(onError);
  useEffect(() => { report.current = onError; }, [onError]);
  useEffect(() => checkDraftFiles(data, setChecked, reason => report.current(reason)), [data, refresh]);

  // A reload can return the same revision even when the DAT or weights changed.
  const current = checked?.snapshot === data;
  return {
    files: current ? checked.files : data?.files,
    checking: !current && !data?.activeManaged,
    recheck: () => setRefresh(n => n + 1),
  };
}
