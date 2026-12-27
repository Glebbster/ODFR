import { useEffect, useMemo, useRef, useState } from 'react';
import { Plus, Save, Trash2 } from 'lucide-react';
import type { Language } from '../api';
import { texts } from '../i18n';
import {
  addWeightBorder, mergedWeightGrid, moveWeightBorder, regionsToWeights, removeWeightBorder,
  unitWeightRegions, weightsToRegions, type WeightFileState, type WeightRegions,
} from '../weights';
import { NumberInput } from './Fields';
import './weightEditor.css';

type WeightScope = 'spectrum' | 'common';
type WeightEditorOptions = {
  identity: string;
  spectrum: number;
  grids: readonly (readonly number[])[];
  load(): Promise<WeightFileState>;
  save(spectra: number[][]): Promise<WeightFileState>;
  readOnly: boolean;
  readOnlyReason?: string;
};

type WeightDocument = {
  file?: WeightFileState;
  profiles?: WeightRegions[];
  common?: WeightRegions;
  dirty?: boolean;
  saving?: boolean;
  error?: string;
};

const noGrid: readonly number[] = [];

function weightDocumentKey(identity: string, grids: WeightEditorOptions['grids']) {
  return JSON.stringify([identity, grids.map((grid) => [grid.length, grid[0], grid.at(-1)])]);
}

function weightDirectory(path: string | undefined) {
  if (!path) return undefined;
  const slashes = path.replaceAll('\\', '/');
  const separator = slashes.lastIndexOf('/');
  if (separator < 0) return undefined;
  const directory = slashes.slice(0, separator);
  return /^([a-z]:|\/\/)/i.test(slashes) ? directory.toLowerCase() : directory;
}

function documentFromFile(file: WeightFileState, grids: WeightEditorOptions['grids']): WeightDocument {
  const metadata = { ...file, spectra: null };
  if (!grids.length || grids.some((grid) => grid.length === 0) ||
      grids.reduce((total, grid) => total + grid.length, 0) !== file.expectedPoints) {
    return { file: metadata, error: 'Weight lengths do not match the saved PAR model grids.' };
  }
  try {
    const profiles = file.valid && file.exists
      ? grids.map((grid, index) => weightsToRegions(grid, file.spectra?.[index] ?? []))
      : grids.map(unitWeightRegions);
    return { file: metadata, profiles };
  } catch (error) {
    return { file: metadata, error: String(error) };
  }
}

export function useWeightEditor({ identity, spectrum, grids, load, save, readOnly, readOnlyReason }: WeightEditorOptions) {
  const [open, setOpen] = useState(false);
  const [scope, setScope] = useState<WeightScope>('spectrum');
  const [border, setBorder] = useState<number | null>(null);
  const [region, setRegion] = useState(0);
  const [documents, setDocuments] = useState<Map<string, WeightDocument>>(() => new Map());
  const loadingKeys = useRef(new Set<string>());
  const reloadGenRef = useRef(0);
  const backend = useRef({ load, save });
  backend.current = { load, save };

  const key = weightDocumentKey(identity, grids);
  const doc = documents.get(key);
  const grid = grids[spectrum] ?? noGrid;
  const commonGrid = useMemo(() => mergedWeightGrid(grids), [grids]);
  const singleGrid = useMemo(() => mergedWeightGrid([grid]), [grid]);
  const editGrid = scope === 'common' ? commonGrid : singleGrid;
  const profile = (scope === 'common' ? doc?.common : undefined) ?? doc?.profiles?.[spectrum] ?? null;
  const selectedBorder = profile && profile.borders.length > 0
    ? Math.max(0, Math.min(border ?? 0, profile.borders.length - 1)) : null;
  const selectedRegion = profile ? Math.max(0, Math.min(region, profile.regionWeights.length - 1)) : 0;
  const loading = open && !!identity && !doc;
  const canEdit = open && !readOnly && !doc?.saving && !!profile && grid.length > 0;
  const commonPending = useMemo(() => {
    if (scope !== 'common' || !doc?.common || !doc.profiles) return false;
    const shared = doc.common;
    return doc.profiles.some((previous, i) => {
      if (previous === shared) return false;
      const currentSamples = regionsToWeights(grids[i], previous.borders, previous.regionWeights);
      const sharedSamples = regionsToWeights(grids[i], shared.borders, shared.regionWeights);
      return currentSamples.some((value, j) => value !== sharedSamples[j]);
    });
  }, [scope, doc?.common, doc?.profiles, grids]);
  const dirty = !!doc?.dirty || commonPending;
  const canSave = canEdit && !!doc?.file && (dirty || !doc.file.exists || !doc.file.valid);
  const hasUnsaved = commonPending || Array.from(documents.values()).some((entry) => entry.dirty);

  useEffect(() => { setScope('spectrum'); }, [identity]);
  useEffect(() => { setBorder(null); setRegion(0); }, [identity, spectrum]);

  useEffect(() => {
    if (!open || !identity || doc || loadingKeys.current.has(key)) return;
    loadingKeys.current.add(key);
    const gen = reloadGenRef.current;
    const loader = backend.current.load;
    void Promise.resolve().then(loader).then(
      (file) => {
        if (gen !== reloadGenRef.current) return;
        setDocuments((previous) => new Map(previous).set(key, documentFromFile(file, grids)));
      },
      (error: unknown) => {
        if (gen !== reloadGenRef.current) return;
        setDocuments((previous) => new Map(previous).set(key, { error: String(error) }));
      },
    ).finally(() => {
      if (gen === reloadGenRef.current) loadingKeys.current.delete(key);
    });
  }, [open, identity, key, doc, grids]);

  function reload() {
    setDocuments((previous) => {
      const next = new Map(previous);
      next.delete(key);
      return next;
    });
    setScope('spectrum');
    setBorder(null);
    setRegion(0);
  }

  function invalidateAll() {
    reloadGenRef.current += 1;
    loadingKeys.current.clear();
    setDocuments(new Map());
    setScope('spectrum');
    setBorder(null);
    setRegion(0);
  }

  function chooseScope(next: WeightScope) {
    if (next === 'common' && doc?.profiles?.[spectrum]) {
      setDocuments((previous) => new Map(previous).set(key, { ...doc, common: doc.profiles![spectrum] }));
    }
    setScope(next);
  }

  function selectBorder(index: number) {
    setBorder(index);
    setRegion(index + 1);
  }

  function applyProfile(next: WeightRegions) {
    if (!canEdit || !doc?.profiles || next === profile) return;
    const profiles = doc.profiles.map((previous, i) => scope === 'common' || i === spectrum ? next : previous);
    setDocuments((previous) => new Map(previous).set(key, {
      ...doc, profiles, dirty: true, error: undefined,
      common: scope === 'common' ? next : undefined,
    }));
  }

  function moveBorder(index: number, field: number) {
    if (!profile || !canEdit) return;
    const moved = moveWeightBorder(profile, editGrid, index, field);
    applyProfile(moved.profile);
    selectBorder(moved.index);
  }

  function addBorder(preferred?: number) {
    if (!canEdit || !profile) return;
    const split = addWeightBorder(profile, editGrid, preferred);
    if (split) {
      applyProfile(split.profile);
      selectBorder(split.index);
    }
  }

  function removeBorder(index?: number) {
    const target = typeof index === 'number' ? index : selectedBorder;
    if (!canEdit || !profile || target === null || target < 0 || target >= profile.borders.length) return;
    applyProfile(removeWeightBorder(profile, target));
    setBorder(Math.max(0, target - 1));
    setRegion(target);
  }

  function setWeight(value: number) {
    if (!canEdit || !profile || !Number.isFinite(value) || profile.regionWeights[selectedRegion] === value) return;
    const regionWeights = [...profile.regionWeights];
    regionWeights[selectedRegion] = value;
    applyProfile({ borders: profile.borders, regionWeights });
  }

  function reset() {
    if (!canEdit) return;
    if (scope === 'common' || profile?.borders.length || profile?.regionWeights[0] !== 1) {
      applyProfile(unitWeightRegions());
    }
    setBorder(null);
    setRegion(0);
  }

  async function saveWeights() {
    if (!canSave || !doc?.profiles) return;
    setDocuments((previous) => new Map(previous).set(key, { ...doc, saving: true, error: undefined }));
    try {
      const shared = scope === 'common' ? doc.common : undefined;
      const profiles = shared ? doc.profiles.map(() => shared) : doc.profiles;
      const values = profiles.map(({ borders, regionWeights }, i) => regionsToWeights(grids[i], borders, regionWeights));
      const result = await backend.current.save(values);
      const loaded = documentFromFile(result, grids);
      // Saving serializes per-point values. Preserve the editable common
      // profile, including boundaries between samples, during this session.
      const next = loaded.profiles && result.valid
        ? { ...loaded, profiles, common: shared } : loaded;
      setDocuments((previous) => {
        const updated = new Map(previous).set(key, next);
        const directory = weightDirectory(result.path);
        // Different tasks and NAMs in one folder share the one solver
        // weight file. Refresh their clean views on the next visit.
        if (directory !== undefined) {
          for (const [otherKey, other] of previous) {
            if (otherKey !== key && !other.dirty && !other.saving && weightDirectory(other.file?.path) === directory) {
              updated.delete(otherKey);
            }
          }
        }
        return updated;
      });
    } catch (error) {
      setDocuments((previous) => new Map(previous).set(key, { ...doc, error: String(error) }));
    }
  }

  return {
    open, setOpen, scope, chooseScope, profile, grid, selectedBorder, selectedRegion,
    selectBorder, selectRegion: setRegion, canEdit, canSave, hasUnsaved,
    matchesGrids: (next: WeightEditorOptions['grids']) => key === weightDocumentKey(identity, next),
    canAddBorder: canEdit && !!profile && editGrid.length > profile.borders.length + 1,
    moveBorder, addBorder, removeBorder, setWeight, reset, saveWeights, reload, invalidateAll,
    file: doc?.file, loading, saving: !!doc?.saving, dirty, error: doc?.error, readOnlyReason,
  };
}

export type WeightEditorController = Omit<ReturnType<typeof useWeightEditor>, 'readOnlyReason'> & {
  readOnlyReason?: string;
};

const labels = {
  ru: {
    title: 'Веса', spectrum: 'По текущему спектру', common: 'Общий на все спектры',
    scope: 'Область применения весов', region: 'Область', weight: 'Вес',
    boundary: 'Граница', add: 'Граница', remove: 'Удалить границу и продолжить вес слева',
    addHint: 'Shift + клик по графику добавляет границу; правая кнопка мыши по границе — удаляет.',
    reset: 'Сбросить всё в 1', save: 'Сохранить weight', saving: 'Сохранение…',
    loading: 'Загрузка весов…', missing: 'Файл весов отсутствует. Используются единицы.',
    invalid: 'Файл весов не подходит к текущей сетке.', retry: 'Повторить',
    discard: 'Отменить правки весов',
    disabled: 'Решатель использует веса только при IWflag = 4 или 5.',
    enable: 'Установить IWflag = 4', dirty: 'Веса изменены', gauss: 'Гс',
  },
  en: {
    title: 'Weights', spectrum: 'Current spectrum', common: 'Common to all spectra',
    scope: 'Weight profile scope', region: 'Region', weight: 'Weight',
    boundary: 'Boundary', add: 'Boundary', remove: 'Remove boundary and extend the weight on its left',
    addHint: 'Shift-click the plot to place a boundary; right-click a boundary to remove it.',
    reset: 'Reset all to 1', save: 'Save weight', saving: 'Saving…',
    loading: 'Loading weights…', missing: 'Weight file missing. Unit weights are in use.',
    invalid: 'The weight file does not match the current grid.', retry: 'Retry',
    discard: 'Discard weight edits',
    disabled: 'The solver uses weights when IWflag is 4 or 5.',
    enable: 'Set IWflag = 4', dirty: 'Unsaved weights', gauss: 'G',
  },
};

export function WeightEditorBar({ editor, language = 'en', iwflag, onSetIwflag }: {
  editor: WeightEditorController;
  language?: Language;
  iwflag?: number;
  onSetIwflag?(): void;
}) {
  const [boundaryRevision, setBoundaryRevision] = useState(0);
  if (!editor.open) return null;
  const l = labels[language];
  const t = texts[language];
  const { profile, file, selectedRegion, selectedBorder, canEdit } = editor;
  const displayField = (field: number) => Number(field.toPrecision(8)).toString();
  return <section className="weight-editor" aria-label={l.title} aria-busy={editor.loading || editor.saving}>
    {editor.readOnlyReason && <div className="weight-notice" data-testid="weight-readonly-notice" role="status">
      <span>{editor.readOnlyReason}</span>
    </div>}
    {iwflag !== undefined && iwflag !== 4 && iwflag !== 5 && <div className="weight-notice">
      <span>{l.disabled}</span>
      {onSetIwflag && <button className="button subtle" type="button" disabled={!canEdit} onClick={onSetIwflag}>
        {l.enable}
      </button>}
    </div>}
    {editor.loading && <p className="weight-status" role="status">{l.loading}</p>}
    {editor.error && <div className="weight-notice" role="alert">
      <span>{editor.error}</span>
      {!profile && <button type="button" className="button subtle" onClick={editor.reload}>{l.retry}</button>}
    </div>}
    {file && (!file.exists || !file.valid) && <div className="weight-notice" role="status">
      <span>{file.exists ? `${l.invalid} ${file.actualPoints}/${file.expectedPoints}.` : l.missing}</span>
      {!!file.issues?.length && <span className="weight-issues">{file.issues.join(' · ')}</span>}
    </div>}
    {profile && <>
      <div className="weight-controls">
        <select aria-label={l.scope} value={editor.scope} disabled={!canEdit}
          onChange={(event) => editor.chooseScope(event.target.value as WeightScope)}>
          <option value="spectrum">{l.spectrum}</option>
          <option value="common">{l.common}</option>
        </select>
        <button type="button" className="button subtle" disabled={!editor.canAddBorder} onClick={() => editor.addBorder()}>
          <Plus size={14} />{l.add}
        </button>
        <button type="button" className="button subtle" disabled={!canEdit} onClick={editor.reset}>{l.reset}</button>
        <button type="button" className="button weight-save" disabled={!editor.canSave} onClick={() => void editor.saveWeights()}
          title={file?.path}>
          <Save size={14} />{editor.saving ? l.saving : l.save}
        </button>
        {editor.dirty && <button type="button" className="button subtle" disabled={!canEdit} onClick={editor.reload}>
          {l.discard}
        </button>}
        {editor.dirty && <span className="weight-dirty" role="status"><i aria-hidden="true" />{l.dirty}</span>}
      </div>
      {editor.canAddBorder && <p className="weight-status">{l.addHint}</p>}
      <div className="weight-controls">
        <label>{l.region}
          <select aria-label={l.region} value={selectedRegion} disabled={!canEdit}
            onChange={(event) => editor.selectRegion(Number(event.target.value))}>
            {profile.regionWeights.map((value, i) => <option value={i} key={i}>
              {i + 1} · {value}
            </option>)}
          </select>
        </label>
        <label>{l.weight}
          <NumberInput value={profile.regionWeights[selectedRegion]} label={l.weight} t={t}
            disabled={!canEdit} onChange={editor.setWeight} />
        </label>
        <div className="segmented" role="group" aria-label={l.weight}>
          {[0, 1, 2, 5].map((value) => <button key={value} type="button" disabled={!canEdit}
            aria-pressed={profile.regionWeights[selectedRegion] === value}
            onClick={() => editor.setWeight(value)}>{value}</button>)}
        </div>
        {selectedBorder !== null && <div className="weight-controls">
          <label>{l.boundary}
            <select aria-label={l.boundary} value={selectedBorder} disabled={!canEdit}
              onChange={(event) => editor.selectBorder(Number(event.target.value))}>
              {profile.borders.map((value, i) => <option key={i} value={i}>
                {i + 1} · {displayField(value)}
              </option>)}
            </select>
          </label>
          <div className="weight-coordinate">
            <label>{l.gauss}
              <NumberInput key={boundaryRevision} value={profile.borders[selectedBorder]} label={`${l.boundary}, ${l.gauss}`} t={t}
                disabled={!canEdit} onChange={(value) => {
                  editor.moveBorder(selectedBorder, value);
                  setBoundaryRevision((revision) => revision + 1);
                }} />
            </label>
            <button type="button" className="icon-btn" title={l.remove} aria-label={l.remove}
              disabled={!canEdit} onClick={() => editor.removeBorder()}><Trash2 size={14} /></button>
          </div>
        </div>}
      </div>
    </>}
  </section>;
}
