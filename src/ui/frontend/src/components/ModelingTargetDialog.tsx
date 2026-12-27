import { useEffect, useMemo, useRef, useState } from 'react';
import { FolderGit2, FolderPlus, X } from 'lucide-react';
import type { Language } from '../api';
import { modelingStrings, type ModelingStrings } from '../i18n/modelingStrings';

export type GuardActionKind = 'autoCalc' | 'fit' | 'calc' | 'save';

export type ModelingDialogMode = 'guard' | 'create' | 'switch';

export type ModelingDialogDecision =
  | { kind: 'modify' }
  | { kind: 'create'; name: string }
  | { kind: 'saveAndSwitch' }
  | { kind: 'forkAndSwitch'; name: string }
  | { kind: 'discardAndSwitch' }
  | { kind: 'cancel' };

const INVALID_NAME_RE = /[/\\:*?"<>|\x00-\x1f]/;

export function validateModelingName(
  raw: string,
  existingNames: readonly string[],
  m: ModelingStrings,
): string | null {
  const name = raw.trim();
  if (!name) return m.nameRequired;
  if (name === '.' || name === '..' || name.startsWith('.') || INVALID_NAME_RE.test(name)) {
    return m.nameInvalid;
  }
  if (Array.from(name).length > 80) return m.nameTooLong;
  const lower = name.toLowerCase();
  if (existingNames.some((item) => item.trim().toLowerCase() === lower)) {
    return m.nameExists;
  }
  return null;
}

export function suggestModelingName(activeLabel: string, existingNames: readonly string[]): string {
  const taken = new Set(existingNames.map((n) => n.trim().toLowerCase()).filter(Boolean));
  const base = activeLabel.trim();
  const match = base.match(/^(.*?)(\d+)$/);
  const stem = match ? match[1] : (base ? `${base}_` : 'run_');
  const start = match ? Number(match[2]) + 1 : 2;
  for (let n = start; n < start + 1000; n += 1) {
    const candidate = `${stem}${n}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
  return `${stem}${Date.now()}`;
}

export type ModelingTargetDialogProps = {
  mode: ModelingDialogMode;
  action?: GuardActionKind;
  activeLabel: string;
  activeManaged: boolean;
  targetLabel?: string;
  existingNames: readonly string[];
  canSaveCurrent?: boolean;
  canCreate?: boolean;
  busy?: boolean;
  submitError?: string | null;
  language: Language;
  onDecision(decision: ModelingDialogDecision): void;
};

export function ModelingTargetDialog({
  mode,
  action = 'calc',
  activeLabel,
  activeManaged,
  targetLabel = '',
  existingNames,
  canSaveCurrent = true,
  canCreate = true,
  busy = false,
  submitError = null,
  language,
  onDecision,
}: ModelingTargetDialogProps) {
  const m = modelingStrings[language] ?? modelingStrings.en;
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [naming, setNaming] = useState(mode === 'create');
  const [name, setName] = useState(() => suggestModelingName(activeLabel, existingNames));
  const [touched, setTouched] = useState(false);

  const validationError = useMemo(
    () => validateModelingName(name, existingNames, m),
    [existingNames, m, name],
  );
  const visibleError = submitError || (touched ? validationError : null);
  const trimmedName = name.trim();

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (!el.open) el.showModal?.();
    return () => {
      if (el.open) el.close?.();
    };
  }, []);

  useEffect(() => {
    if (!naming) return;
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
  }, [naming]);

  const title = mode === 'create'
    ? m.newModelingTitle
    : mode === 'switch'
      ? m.switchTitle
      : m.guardTitle;

  const activeDisplay = activeManaged && activeLabel
    ? `${m.modelingPrefix} «${activeLabel}» (runs/${activeLabel}/)`
    : m.baseModeling;

  const targetDisplay = targetLabel ? `${m.modelingPrefix} «${targetLabel}»` : m.baseModeling;

  const actionNote = action === 'autoCalc'
    ? m.guardActionAutoCalc
    : action === 'fit'
      ? m.guardActionFit
      : action === 'save'
        ? m.guardActionSave
        : m.guardActionCalc;

  function submitName() {
    setTouched(true);
    if (validationError || busy) return;
    if (mode === 'switch') {
      onDecision({ kind: 'forkAndSwitch', name: trimmedName });
    } else {
      onDecision({ kind: 'create', name: trimmedName });
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="settings-dialog confirm-dialog modeling-dialog"
      data-testid="modeling-target-dialog"
      aria-modal="true"
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onDecision({ kind: 'cancel' });
      }}
    >
      <header className="panel-title">
        <h2>{title}</h2>
        <button
          type="button"
          className="icon-btn push-right"
          title={m.close}
          aria-label={m.close}
          disabled={busy}
          onClick={() => onDecision({ kind: 'cancel' })}
        >
          <X size={18} />
        </button>
      </header>
      <div className="settings-body modeling-dialog-body">
        <div className="modeling-target-pill">
          <FolderGit2 size={14} aria-hidden="true" />
          <span>{activeDisplay}</span>
        </div>
        {mode === 'guard' && <>
          <p className="confirm-message">{activeManaged ? m.guardBodyManaged : m.guardBodyBase}</p>
          <p className="modeling-dialog-note">{actionNote}</p>
        </>}
        {mode === 'create' && (
          <p className="confirm-message">{m.newModelingHint}</p>
        )}
        {mode === 'switch' && (
          <p className="confirm-message">{m.switchBody} → <strong>{targetDisplay}</strong></p>
        )}
        {naming && <div className="modeling-name-box">
          <label htmlFor="modeling-name-input">{m.nameLabel}</label>
          <input
            ref={inputRef}
            id="modeling-name-input"
            data-testid="modeling-name-input"
            className="mono"
            type="text"
            value={name}
            placeholder={m.namePlaceholder}
            disabled={busy}
            aria-invalid={Boolean(visibleError)}
            onChange={(e) => {
              setName(e.target.value);
              setTouched(true);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                submitName();
              }
            }}
          />
          <div className="modeling-path-preview mono">
            {m.pathPreview}: <strong>runs/{trimmedName || '…'}/</strong>
          </div>
          {visibleError && <p className="modeling-name-error" role="alert">{visibleError}</p>}
        </div>}
      </div>
      <footer className="modeling-dialog-footer">
        <button
          type="button"
          className="button subtle"
          data-testid="modeling-cancel"
          disabled={busy}
          onClick={() => onDecision({ kind: 'cancel' })}
        >
          {m.cancel}
        </button>
        {naming ? (
          <button
            type="button"
            className="button primary"
            data-testid="modeling-create-submit"
            disabled={busy || Boolean(validationError)}
            onClick={submitName}
          >
            <FolderPlus size={15} />
            {mode === 'create' ? m.createAction : m.createAndContinue}
          </button>
        ) : mode === 'guard' ? <>
          <button
            type="button"
            className="button subtle"
            data-testid="modeling-modify-current"
            disabled={busy}
            onClick={() => onDecision({ kind: 'modify' })}
          >
            {m.modifyCurrent}
          </button>
          <button
            type="button"
            className="button primary"
            data-testid="modeling-choose-new"
            disabled={busy || !canCreate}
            autoFocus
            onClick={() => setNaming(true)}
          >
            <FolderPlus size={15} />
            {m.createNew}
          </button>
        </> : <>
          <button
            type="button"
            className="button stop"
            data-testid="modeling-switch-discard"
            disabled={busy}
            onClick={() => onDecision({ kind: 'discardAndSwitch' })}
          >
            {m.discardAndSwitch}
          </button>
          {canSaveCurrent && <button
            type="button"
            className="button subtle"
            data-testid="modeling-switch-save"
            disabled={busy}
            onClick={() => onDecision({ kind: 'saveAndSwitch' })}
          >
            {m.saveAndSwitch}
          </button>}
          <button
            type="button"
            className="button primary"
            data-testid="modeling-switch-fork"
            disabled={busy || !canCreate}
            autoFocus
            onClick={() => setNaming(true)}
          >
            <FolderPlus size={15} />
            {m.forkAndSwitch}
          </button>
        </>}
      </footer>
    </dialog>
  );
}
