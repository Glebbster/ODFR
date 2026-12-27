import { useState, type ReactNode } from 'react';
import { Download, FlaskConical, Play, Wrench } from 'lucide-react';
import type { Language, SyntheticPreset } from '../api';
import type { Text } from '../i18n';
import { namBuilderStrings } from '../i18n/namBuilderStrings';
import { DEFAULT_CENTER_FIELD } from '../synthetic';
import './synthetic.css';

export function BlankProjectCard({ t, busy, create, openSynthesis, openBuilder, importButton, language }: {
  t: Text;
  busy: boolean;
  language: Language;
  create(b0: number, preset: SyntheticPreset): void;
  openSynthesis(): void;
  openBuilder(): void;
  importButton?: ReactNode;
}) {
  const s = namBuilderStrings[language] ?? namBuilderStrings.ru;
  const [b0Text, setB0Text] = useState(String(DEFAULT_CENTER_FIELD));
  const [preset, setPreset] = useState<SyntheticPreset>('singlet');
  const b0Value = Number(b0Text);
  const b0Valid = Number.isFinite(b0Value) && b0Value > 0;

  return <article className="workspace-card blank-project" data-testid="empty-workspace-hub">
    <header className="workspace-card-title">
      <div>
        <h2>{s.emptyTitle}</h2>
        <p className="muted" style={{ margin: '2px 0 0', fontSize: 12.5 }}>{s.emptySubtitle}</p>
      </div>
    </header>
    <div className="empty-workflows-grid">
      <section className="empty-workflow-tile">
        <div>
          <h3><Download size={15} />{s.emptyImportTitle}</h3>
          <p>{s.emptyImportDesc}</p>
        </div>
        <div>{importButton}</div>
      </section>

      <section className="empty-workflow-tile">
        <div>
          <h3><Play size={15} />{s.emptyStarterTitle}</h3>
          <p>{s.emptyStarterDesc}</p>
        </div>
        <form onSubmit={(event) => { event.preventDefault(); if (b0Valid) create(b0Value, preset); }}
          style={{ display: 'grid', gap: 8 }}>
          <div className="empty-starter-controls">
            <label>{s.emptyStarterPreset}
              <select aria-label={s.emptyStarterPreset} value={preset} disabled={busy}
                onChange={(e) => setPreset(e.target.value as SyntheticPreset)}>
                <option value="singlet">{s.presetSinglet}</option>
                <option value="nitroxide">{s.presetNitroxide}</option>
                <option value="doublet">{s.presetDoublet}</option>
              </select>
            </label>
            <label>{t.centerField} (B₀, {t.gauss})
              <input type="number" step="any" min="0" required value={b0Text} disabled={busy}
                data-testid="empty-starter-b0"
                onChange={(event) => setB0Text(event.target.value)} />
            </label>
          </div>
          <div>
            <button className="button primary" data-testid="empty-create-starter" disabled={busy || !b0Valid}>
              <Play size={14} />{s.createStarterAction}
            </button>
          </div>
        </form>
      </section>

      <section className="empty-workflow-tile">
        <div>
          <h3><FlaskConical size={15} />{s.emptyNumericalTitle}</h3>
          <p>{s.emptyNumericalDesc}</p>
        </div>
        <div>
          <button type="button" className="button subtle" disabled={busy} onClick={openSynthesis}>
            <FlaskConical size={15} />{t.openSynthesis}
          </button>
        </div>
      </section>

      <section className="empty-workflow-tile">
        <div>
          <h3><Wrench size={15} />{s.emptyBuilderTitle}</h3>
          <p>{s.emptyBuilderDesc}</p>
        </div>
        <div>
          <button type="button" className="button subtle" data-testid="empty-open-builder" disabled={busy} onClick={openBuilder}>
            <Wrench size={15} />{s.openBuilder}
          </button>
        </div>
      </section>
    </div>
  </article>;
}
