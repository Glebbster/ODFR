import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type { SynthesisExportRequest } from '../api';
import type { Text } from '../i18n';
import type { SynthesisLabels } from '../i18n/synthesisStrings';

type ExportOptions = Pick<SynthesisExportRequest, 'targetMode' | 'subdirName' | 'newFilename' | 'starterMode'>;

export function ExportSyntheticDialog({
  existing, labels, t, close, save,
}: {
  existing: boolean; labels: SynthesisLabels; t: Text; close: () => void; save: (options: ExportOptions) => Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const submitting = useRef(false);
  const [targetMode, setTargetMode] = useState<ExportOptions['targetMode']>(existing ? 'new' : 'init');
  const [starterMode, setStarterMode] = useState<ExportOptions['starterMode']>('singlet');
  const [subdirName, setSubdirName] = useState('synthetic');
  const [newFilename, setNewFilename] = useState('synthetic.esr');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const valid = targetMode === 'subdir' ? !!subdirName.trim() : targetMode === 'new' ? !!newFilename.trim() : true;

  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => { if (node?.open) node.close(); };
  }, []);

  async function submit() {
    if (submitting.current || !valid) return;
    submitting.current = true;
    setPending(true);
    setError('');
    try {
      await save({
        targetMode, subdirName: subdirName.trim(), newFilename: newFilename.trim(),
        starterMode: existing ? 'singlet' : starterMode,
      });
      close();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      submitting.current = false;
      setPending(false);
    }
  }

  return <dialog ref={dialog} className="settings-dialog synth-export-dialog" data-testid="synth-export-dialog"
    aria-label={labels.synthExportTitle} onCancel={event => {
      event.preventDefault();
      if (!submitting.current) close();
    }}>
    <form onSubmit={event => { event.preventDefault(); void submit(); }}>
      <header className="panel-title">
        <h2>{labels.synthExportTitle}</h2>
        <button type="button" className="icon-btn push-right" aria-label={t.close} onClick={close} disabled={pending}><X size={16} /></button>
      </header>
      <fieldset disabled={pending} className="synth-export-fields">
        <label>{labels.synthTarget}
          <select data-testid="synth-target" value={targetMode} onChange={event => setTargetMode(event.target.value as ExportOptions['targetMode'])}>
            {existing ? <>
              <option value="replace">{labels.synthReplace}</option>
              <option value="new">{labels.synthNew}</option>
            </> : <option value="init">{labels.synthInit}</option>}
            <option value="subdir">{existing ? labels.synthProjectSubdir : labels.synthSubdir}</option>
          </select>
        </label>
        {targetMode === 'subdir' && <label>{labels.synthSubdirName}
          <input required className="mono" data-testid="synth-subdir" value={subdirName} onChange={event => setSubdirName(event.target.value)} />
        </label>}
        {targetMode === 'new' && <label>{labels.synthFilename}
          <input required className="mono" data-testid="synth-filename" value={newFilename} onChange={event => setNewFilename(event.target.value)} />
        </label>}
        {!existing && <label>{labels.synthStarter}
          <select data-testid="synth-starter-mode" value={starterMode} onChange={event => setStarterMode(event.target.value as ExportOptions['starterMode'])}>
            <option value="singlet">{labels.synthStarterSinglet}</option>
            <option value="truth">{labels.synthStarterTruth}</option>
            <option value="perturbed">{labels.synthStarterPerturbed}</option>
          </select>
        </label>}
      </fieldset>
      {error && <p className="synth-error" role="alert">{error}</p>}
      <footer>
        <button type="button" className="button subtle" disabled={pending} onClick={close}>{t.cancelEsr}</button>
        <button type="submit" className="button primary" disabled={pending || !valid} data-testid="synth-save">
          {pending ? labels.synthWriting : labels.synthWrite}
        </button>
      </footer>
    </form>
  </dialog>;
}
