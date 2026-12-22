import { useEffect, useRef, useState } from 'react';
import { Check, Copy, FolderOpen, X } from 'lucide-react';
import { app, type BinaryInfo, type BuildInfo, type Settings as Config } from '../api';
import type { Text } from '../i18n';

function shortHash(hash?: string): string {
  if (!hash) return '—';
  return hash.length > 16 ? `${hash.slice(0, 12)}…${hash.slice(-4)}` : hash;
}

export function formatBuildDiagnostics(info: BuildInfo): string {
  const commit = info.commit ? `${info.commit}${info.commitDirty ? '-dirty' : ''}` : 'unknown';
  const lines = [
    `ODFR5-UI v${info.version} (${commit})`,
    info.buildDate ? `BuildDate: ${info.buildDate}` : '',
    `Go: ${info.goVersion}`,
    `App: ${info.app.path || '—'} [SHA-256: ${info.app.sha256 || '—'}]`,
    `ODFR5_serial: ${info.serial.exists ? info.serial.path : 'not found'} [SHA-256: ${info.serial.sha256 || '—'}]`,
    `ODFR5_mpi: ${info.mpi.exists ? info.mpi.path : 'not found'} [SHA-256: ${info.mpi.sha256 || '—'}]`,
  ];
  return lines.filter(Boolean).join('\n');
}

function BinaryRow({ label, bin, t }: { label: string; bin: BinaryInfo; t: Text }) {
  return <div className="about-row">
    <span className="about-key">{label}</span>
    <span className="about-val mono" title={bin.exists ? `${bin.path}\nSHA-256: ${bin.sha256 ?? ''}` : (bin.error || t.notFound)}>
      {bin.exists
        ? <><span className="about-hash">{shortHash(bin.sha256)}</span> <span className="muted about-path">{bin.path.split(/[\\/]/).at(-1)}</span></>
        : <span className="muted">{t.notFound}</span>}
    </span>
  </div>;
}

export function Settings({ value, t, save, close, pick, loadBuildInfo }: {
  value: Config; t: Text; save(value: Config): void; close(): void; pick(): Promise<string>;
  loadBuildInfo?: () => Promise<BuildInfo>;
}) {
  const [settings, setSettings] = useState(value);
  const [buildInfo, setBuildInfo] = useState<BuildInfo | null>(null);
  const [copied, setCopied] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal?.(); }, []);
  useEffect(() => {
    let alive = true;
    const loader = loadBuildInfo ?? (() => app().GetBuildInfo());
    Promise.resolve().then(loader).then((info) => {
      if (alive && info) setBuildInfo(info);
    }).catch(() => {});
    return () => { alive = false; };
  }, [loadBuildInfo]);

  const copyInfo = () => {
    if (!buildInfo || !navigator.clipboard?.writeText) return;
    void navigator.clipboard.writeText(formatBuildDiagnostics(buildInfo)).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }).catch(() => {});
  };

  return <dialog ref={dialog} onCancel={(event) => { event.preventDefault(); close(); }} className="settings-dialog" aria-label={t.settings}>
    <form onSubmit={(e) => { e.preventDefault(); save(settings); }}>
      <header className="panel-title"><h2>{t.settings}</h2><button className="icon-btn push-right" title={t.close} aria-label={t.close}
        type="button" onClick={close}><X size={18} /></button></header>
      <div className="settings-body">
        <h3>{t.appearance}</h3>
        <div className="setting-split">
          <div className="setting-control">
            <span className="muted">{t.theme}</span>
            <div className="segmented" role="group" aria-label={t.theme}>
              <button type="button" data-testid="settings-theme-light" aria-pressed={settings.theme === 'light'}
                onClick={() => setSettings({ ...settings, theme: 'light' })}>{t.light}</button>
              <button type="button" data-testid="settings-theme-dark" aria-pressed={settings.theme === 'dark'}
                onClick={() => setSettings({ ...settings, theme: 'dark' })}>{t.dark}</button>
            </div>
          </div>
          <div className="setting-control">
            <span className="muted">{t.language}</span>
            <div className="segmented" role="group" aria-label={t.language}>
              <button type="button" data-testid="settings-lang-ru" aria-pressed={settings.language === 'ru'}
                onClick={() => setSettings({ ...settings, language: 'ru' })}>Русский</button>
              <button type="button" data-testid="settings-lang-en" aria-pressed={settings.language === 'en'}
                onClick={() => setSettings({ ...settings, language: 'en' })}>English</button>
            </div>
          </div>
        </div>
        <h3>{t.binaryPaths}</h3>
        <p className="muted">{t.binariesHint}</p>
        {([['serial', 'ODFR5_serial'], ['mpi', 'ODFR5_mpi'], ['mpiExec', 'mpiexec']] as const).map(([field, label]) => <div className="setting-entry" key={field}>
          <label htmlFor={field}>{label}</label>
          <div className="pair-field"><input id={field} className="mono" value={settings[field]} onChange={(e) => setSettings({ ...settings, [field]: e.target.value })} />
            <button type="button" className="icon-btn" title={t.browse} aria-label={`${t.browse} · ${label}`}
              onClick={() => void pick().then((path) => { if (path) setSettings((state) => ({ ...state, [field]: path })); })}><FolderOpen size={16} /></button></div>
        </div>)}
        {buildInfo && <section className="about-section" data-testid="about-section">
          <div className="about-header">
            <h3>{t.about}</h3>
            <button type="button" className="button subtle about-copy" onClick={copyInfo}>
              {copied ? <Check size={13} /> : <Copy size={13} />}
              {copied ? t.copiedDiagnostics : t.copyDiagnostics}
            </button>
          </div>
          <div className="about-grid">
            <div className="about-row">
              <span className="about-key">{t.appVersion}</span>
              <span className="about-val mono" data-testid="about-version">
                v{buildInfo.version}{buildInfo.commit ? ` · ${buildInfo.commit}${buildInfo.commitDirty ? '*' : ''}` : ''}
                {buildInfo.buildDate ? <span className="muted"> ({buildInfo.buildDate.slice(0, 10)})</span> : null}
              </span>
            </div>
            <BinaryRow label={t.executable} bin={buildInfo.app} t={t} />
            <BinaryRow label="ODFR5_serial" bin={buildInfo.serial} t={t} />
            <BinaryRow label="ODFR5_mpi" bin={buildInfo.mpi} t={t} />
          </div>
        </section>}
      </div>
      <footer><button className="button primary">{t.saveSettings}</button></footer>
    </form>
  </dialog>;
}
