import { Activity, FlaskConical, FolderOpen, Settings } from 'lucide-react';
import type { NamFile } from '../api';
import type { AppTab } from '../hooks/useWorkspaceActions';
import type { Text } from '../i18n';
import { isotropicTask } from '../odfWorkspace';
import { OdfrLogo } from './OdfrLogo';

export type AppHeaderProps = {
  tab: AppTab;
  readyDraft: boolean;
  hasDir: boolean;
  nam: NamFile | null | undefined;
  task: number;
  t: Text;
  onTab(tab: AppTab): void;
  onOpenSynthesis(): void;
  onOpenSettings(): void;
};

export function AppHeader({
  tab,
  readyDraft,
  hasDir,
  nam,
  task,
  t,
  onTab,
  onOpenSynthesis,
  onOpenSettings,
}: AppHeaderProps) {
  return (
    <header className="app-header">
      <div className="product"><span className="product-mark"><OdfrLogo size={31} /></span><strong>ODFR5</strong></div>
      <nav className="nav-tabs" aria-label="ODFR5">
        <button aria-current={tab === 'workspace' ? 'page' : undefined} onClick={() => onTab('workspace')}><FolderOpen size={16} />{t.workspace}</button>
        <button aria-current={tab === 'workbench' ? 'page' : undefined} disabled={!readyDraft} onClick={() => onTab('workbench')}><Activity size={16} />{t.workbench}</button>
        <button aria-current={tab === 'synthesis' ? 'page' : undefined} disabled={!hasDir} onClick={onOpenSynthesis}><FlaskConical size={16} />{t.synthesis}</button>
        <button
          aria-current={tab === 'odf' ? 'page' : undefined}
          disabled={!readyDraft}
          data-isotropic={isotropicTask(nam, task) ? 'true' : undefined}
          onClick={() => onTab('odf')}
        >
          ODF {isotropicTask(nam, task) && <small className="odf-iso-badge">{t.odfIsoBadge}</small>}
        </button>
      </nav>
      <div className="header-actions">
        <button
          type="button"
          className="icon-btn"
          data-testid="open-settings-btn"
          aria-label={t.settings}
          title={t.settings}
          onClick={onOpenSettings}
        >
          <Settings size={19} />
        </button>
      </div>
    </header>
  );
}
