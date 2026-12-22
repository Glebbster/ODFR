import { RefreshCw, X } from 'lucide-react';
import type { ExternalChangeStatus } from '../api';
import type { ErrorActionKind, FormattedError } from '../errorFormat';
import type { PendingDraft } from '../hooks/useDraftRecovery';
import type { Text } from '../i18n';
import type { UiStrings } from '../i18n/uiStrings';

export type WorkspaceBannersProps = {
  formattedError: FormattedError | null;
  onErrorAction(kind: ErrorActionKind): void;
  onClearError(): void;
  pendingDraft: PendingDraft | null;
  onRestoreDraft(): void;
  onDiscardDraft(): void;
  externalChange: ExternalChangeStatus | null;
  onReloadExternal(): void;
  onDismissExternal(): void;
  t: Text;
  u: UiStrings;
};

function formatChangedFiles(files: readonly string[] | undefined, moreWord: string): string {
  if (!files?.length) return '';
  if (files.length <= 3) return files.join(', ');
  return `${files.slice(0, 3).join(', ')} (+${files.length - 3} ${moreWord})`;
}

export function WorkspaceBanners({
  formattedError,
  onErrorAction,
  onClearError,
  pendingDraft,
  onRestoreDraft,
  onDiscardDraft,
  externalChange,
  onReloadExternal,
  onDismissExternal,
  t,
  u,
}: WorkspaceBannersProps) {
  const changedSummary = formatChangedFiles(externalChange?.changedFiles, u.externalMore);

  return <>
    {formattedError?.message && <div className="error-banner" role="alert" data-testid="error-banner">
      <span>{formattedError.message}</span>
      <div className="error-banner-actions">
        {formattedError.action && <button type="button" className="button subtle error-banner-action" data-testid="error-action-btn"
          onClick={() => onErrorAction(formattedError.action!.kind)}>{formattedError.action.label}</button>}
        <button aria-label={t.close} title={t.close} className="icon-btn" onClick={onClearError}><X size={16} /></button>
      </div>
    </div>}
    {pendingDraft && <div className="draft-banner" role="status" data-testid="draft-recovery-banner" data-stale={pendingDraft.staleRevision ? 'true' : undefined}>
      <span>{pendingDraft.staleRevision ? u.draftStaleFound : u.draftFound} ({pendingDraft.stepCount} {u.draftSteps}{pendingDraft.lastLabel ? ` · ${pendingDraft.lastLabel}` : ''})</span>
      <div className="draft-banner-actions">
        <button type="button" className="button primary" data-testid="draft-restore-btn" onClick={onRestoreDraft}>{u.restoreDraft}</button>
        <button type="button" className="button subtle" data-testid="draft-discard-btn" onClick={onDiscardDraft}>{u.discardDraft}</button>
      </div>
    </div>}
    {externalChange?.changed && <div className="external-banner" role="status" data-testid="external-change-banner">
      <span>
        {u.externalChanged}
        {changedSummary && <>: <code className="mono">{changedSummary}</code></>}
      </span>
      <div className="draft-banner-actions">
        <button type="button" className="button primary" data-testid="external-reload-btn" onClick={onReloadExternal}>
          <RefreshCw size={13} />{u.reloadFiles}
        </button>
        <button type="button" className="button subtle" data-testid="external-dismiss-btn" onClick={onDismissExternal}>
          {u.dismiss}
        </button>
      </div>
    </div>}
  </>;
}
