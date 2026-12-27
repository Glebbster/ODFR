import { useEffect, useRef, useState } from 'react';
import { Activity, ChevronDown, FolderGit2, FolderPlus, Play, Redo2, Save, Square, Undo2, X } from 'lucide-react';
import type { Language } from '../api';
import type { Text } from '../i18n';
import { modelingStrings } from '../i18n/modelingStrings';
import { uiStrings } from '../i18n/uiStrings';
import { NumberInput } from './Fields';

const MAX_HISTORY_ITEMS = 12;

export type ActionBarProps = {
  tab: 'workspace' | 'workbench' | 'odf' | 'synthesis';
  dirty: boolean;
  editingLocked: boolean;
  weightsSaving: boolean;
  weightsHasUnsaved: boolean;
  weightsPending: boolean;
  needsManualSave: boolean;
  pastCount: number;
  pastLabels: readonly string[];
  futureCount: number;
  futureLabels: readonly string[];
  onUndo(): void;
  onUndoSteps(count: number): void;
  onRedo(): void;
  onSave(): void;
  label: string;
  activeLabel?: string;
  activeManaged?: boolean;
  canCreateModeling?: boolean;
  availableLabels: readonly string[] | null | undefined;
  onLabelChange(value: string): void;
  onLabelCommit(value: string): void;
  onCreateModeling?(): void;
  onReturnToBase?(): void;
  viewingResult?: boolean;
  autoCalc: boolean;
  onAutoCalcChange(enabled: boolean): void;
  lastCalcTime: number | null;
  slowCalc: boolean;
  ranks: number;
  onRanksChange(ranks: number): void;
  calcDisabled: boolean;
  calcHint: string;
  fitDisabled: boolean;
  fitHint: string;
  runActive: boolean;
  stopping: boolean;
  onRun(mode: 'calc' | 'fit'): void;
  onStop(force: boolean): void;
  language: Language;
  t: Text;
};

export function ActionBar({
  tab,
  dirty,
  editingLocked,
  weightsSaving,
  weightsHasUnsaved,
  weightsPending,
  needsManualSave,
  pastCount,
  pastLabels,
  futureCount,
  futureLabels,
  onUndo,
  onUndoSteps,
  onRedo,
  onSave,
  label,
  activeLabel = '',
  activeManaged = false,
  canCreateModeling = false,
  availableLabels,
  onLabelChange,
  onLabelCommit,
  onCreateModeling,
  onReturnToBase,
  viewingResult = false,
  autoCalc,
  onAutoCalcChange,
  lastCalcTime,
  slowCalc,
  ranks,
  onRanksChange,
  calcDisabled,
  calcHint,
  fitDisabled,
  fitHint,
  runActive,
  stopping,
  onRun,
  onStop,
  language,
  t,
}: ActionBarProps) {
  const [historyOpen, setHistoryOpen] = useState(false);
  const historyRef = useRef<HTMLDivElement>(null);
  const u = uiStrings[language] ?? uiStrings.en;
  const m = modelingStrings[language] ?? modelingStrings.en;

  useEffect(() => {
    if (editingLocked || pastCount === 0) {
      setHistoryOpen(false);
    }
  }, [editingLocked, pastCount]);

  useEffect(() => {
    if (!historyOpen) return;
    const onPointerDown = (event: globalThis.PointerEvent) => {
      if (historyRef.current && !historyRef.current.contains(event.target as Node)) {
        setHistoryOpen(false);
      }
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        setHistoryOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [historyOpen]);

  if (tab === 'synthesis' || (tab === 'workspace' && !dirty)) {
    return null;
  }

  const latestPastLabel = pastCount > 0 ? pastLabels.at(-1)?.trim() : '';
  const nextFutureLabel = futureCount > 0 ? futureLabels[0]?.trim() : '';
  const undoTitle = latestPastLabel ? `${t.undo} (Ctrl+Z): ${latestPastLabel}` : `${t.undo} (Ctrl+Z)`;
  const redoTitle = nextFutureLabel ? `${t.redo} (Ctrl+Y): ${nextFutureLabel}` : `${t.redo} (Ctrl+Y)`;
  const lastChange = dirty ? t.dirty : t.saved;

  const visibleHistoryCount = Math.min(MAX_HISTORY_ITEMS, pastCount);
  const historyItems = Array.from({ length: visibleHistoryCount }, (_, index) => {
    const stepLabel = pastLabels[pastCount - 1 - index]?.trim() || u.undoStepFallback;
    return {
      steps: index + 1,
      label: stepLabel,
    };
  });

  return <div className="action-bar">
    <div className="edit-tools">
      <button
        type="button"
        className="icon-btn"
        title={undoTitle}
        aria-label={t.undo}
        disabled={editingLocked || pastCount === 0}
        onClick={onUndo}
      >
        <Undo2 size={17} />
      </button>
      {pastCount > 0 && <div className="undo-history-wrap" ref={historyRef}>
        <button
          type="button"
          className="icon-btn undo-history-toggle"
          data-testid="undo-history-btn"
          aria-haspopup="menu"
          aria-expanded={historyOpen}
          aria-label={u.undoHistory}
          title={u.undoHistory}
          disabled={editingLocked}
          onClick={() => setHistoryOpen((open) => !open)}
        >
          <ChevronDown size={13} />
        </button>
        {historyOpen && <div
          role="menu"
          aria-label={u.undoHistory}
          data-testid="undo-history-menu"
          className="undo-history-menu"
        >
          {historyItems.map((item) => <button
            key={item.steps}
            type="button"
            role="menuitem"
            onClick={() => {
              setHistoryOpen(false);
              onUndoSteps(item.steps);
            }}
          >
            <span className="truncate">{item.label}</span>
            <span className="tabular-nums text-[13px] text-[var(--muted)] shrink-0">−{item.steps}</span>
          </button>)}
        </div>}
      </div>}
      <button
        type="button"
        className="icon-btn"
        title={redoTitle}
        aria-label={t.redo}
        disabled={editingLocked || futureCount === 0}
        onClick={onRedo}
      >
        <Redo2 size={17} />
      </button>
      <button
        type="button"
        className="button"
        data-testid="save-btn"
        title={`${t.save} (Ctrl+S) · ${lastChange}`}
        disabled={editingLocked || weightsSaving || !dirty}
        onClick={onSave}
      >
        <Save size={15} />{t.save}{dirty && <span className="activity-dot" aria-label={t.dirty} />}
      </button>
    </div>
    {tab !== 'workspace' && <>
      <div className="run-label">
        {activeManaged && activeLabel ? (
          <span
            className="modeling-badge"
            data-testid="active-modeling-badge"
            title={m.managedBadgeTitle}
          >
            <FolderGit2 size={13} aria-hidden="true" />
            <span className="mono">runs/{activeLabel}</span>
            {onReturnToBase && <button
              type="button"
              className="modeling-badge-close"
              data-testid="modeling-return-base"
              disabled={editingLocked}
              title={m.returnToBase}
              aria-label={m.returnToBase}
              onClick={onReturnToBase}
            >
              <X size={12} />
            </button>}
          </span>
        ) : <>
          <label htmlFor="run-label" title={t.runLabelHint}>{t.runLabel}</label>
          <input
            id="run-label"
            className="mono"
            value={label}
            list="run-labels"
            placeholder={t.runNameHint}
            title={t.runLabelHint}
            disabled={editingLocked}
            onChange={(e) => onLabelChange(e.target.value)}
            onBlur={(e) => onLabelCommit(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
          />
          <datalist id="run-labels">
            {availableLabels?.filter(Boolean).map((item) => <option key={item} value={item} />)}
          </datalist>
        </>}
        {onCreateModeling && <button
          type="button"
          className="button subtle new-modeling-btn"
          data-testid="new-modeling-btn"
          disabled={editingLocked || !canCreateModeling}
          title={m.newModelingHint}
          onClick={onCreateModeling}
        >
          <FolderPlus size={14} />{m.newModeling}
        </button>}
      </div>
      <div className="run-controls">
        <label
          className="auto-calc"
          title={viewingResult ? m.legacyReadOnly : weightsHasUnsaved ? t.saveWeightsBeforeRun : needsManualSave ? t.autoCalcManualHint : t.autoCalcHint}
        >
          <input
            type="checkbox"
            checked={autoCalc}
            disabled={editingLocked || ((viewingResult || needsManualSave || weightsPending) && !autoCalc)}
            onChange={(e) => onAutoCalcChange(e.target.checked)}
          />
          {t.autoCalcLabel}
        </label>
        {lastCalcTime != null && <span
          className={slowCalc ? 'auto-timing auto-slow' : 'auto-timing'}
          role="status"
          title={slowCalc ? t.autoCalcSlowHint : undefined}
        >
          {slowCalc ? '⚠ ' : ''}{lastCalcTime.toLocaleString(language, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} {t.seconds}
        </span>}
        <select
          aria-label={t.mode}
          title={t.mode}
          disabled={editingLocked}
          value={ranks > 0 ? 'mpi' : 'serial'}
          onChange={(e) => onRanksChange(e.target.value === 'mpi' ? 2 : 0)}
        >
          <option value="serial">Serial</option>
          <option value="mpi">MPI</option>
        </select>
        {ranks > 0 && <NumberInput
          value={ranks}
          label={t.ranks}
          t={t}
          integer
          min={1}
          disabled={editingLocked}
          onChange={onRanksChange}
        />}
        <button
          type="button"
          className="button"
          data-testid="calc-btn"
          disabled={calcDisabled}
          title={calcHint}
          onClick={() => onRun('calc')}
        >
          <Play size={14} />{dirty ? t.saveAndCalc : t.calc}
        </button>
        <button
          type="button"
          className="button primary"
          data-testid="fit-btn"
          disabled={fitDisabled}
          title={fitHint}
          onClick={() => onRun('fit')}
        >
          <Activity size={16} />{dirty ? m.saveAndFit : t.fit}
        </button>
        {runActive ? <>
          <button
            type="button"
            className="button stop"
            data-testid="stop-soft-btn"
            disabled={stopping}
            title={`${t.stopSaveStep} (Esc)`}
            onClick={() => onStop(false)}
          >
            <Square size={13} />{t.stopSaveStep}
          </button>
          <button
            type="button"
            className="button stop"
            data-testid="stop-abort-btn"
            title={t.forceConfirm}
            onClick={() => onStop(true)}
          >
            <X size={14} />{t.abortRun}
          </button>
        </> : <button type="button" className="button stop" data-testid="stop-soft-btn" disabled>
          <Square size={13} />{t.stop}
        </button>}
      </div>
    </>}
  </div>;
}
