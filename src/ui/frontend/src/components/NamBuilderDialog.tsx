import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown, ArrowUp, Check, Copy, FilePlus2, FolderOpen, Layers, Plus,
  RefreshCw, Trash2, Wrench, X,
} from 'lucide-react';
import {
  app,
  type BuildNamWorkspaceResult,
  type FileRole,
  type InitScan,
  type Language,
  type NamFile,
  type NamSpectrum,
  type NamTask,
  type Snapshot,
  type SyntheticPreset,
} from '../api';
import { formatAppError } from '../errorFormat';
import type { Text } from '../i18n';
import { namBuilderStrings } from '../i18n/namBuilderStrings';
import {
  MAX_NAM_SPECTRA,
  MAX_NAM_TASKS,
  applyOutputLayoutWithSources,
  assignOutputsForNewSpectrum,
  assignOutputsForNewTask,
  buildParSourcesPayload,
  buildPresetWithSources,
  collectUsedParKeys,
  detectInitialMode,
  detectOutputLayout,
  duplicateTaskForBuilder,
  emptySlotSources,
  ensureNamExtension,
  formatNamPreviewFallback,
  matchParForEsr,
  normalizeRelPath,
  pathKey,
  sortNaturally,
  suggestNewParIn,
  suggestOdfIn,
  validateBuilderState,
  type BuilderMode,
  type OutputLayout,
  type ParSourceMode,
  type SlotParSources,
} from '../namBuilder';
import { localPath } from './WorkspaceTab';
import './namBuilder.css';

export type NamBuilderDialogProps = {
  dir: string;
  currentNam: NamFile | null;
  currentFiles?: Snapshot['files'];
  initialScan: InitScan | null;
  initialMode?: BuilderMode;
  language: Language;
  t: Text;
  pickFile(title: string, role?: FileRole): Promise<string>;
  onClose(): void;
  onBuilt(result: BuildNamWorkspaceResult): void;
};

function odfTypeOptionLabel(value: number, t: Text): string {
  switch (value) {
    case 0: return t.odfType0;
    case 1: return t.odfType1;
    case 2: return t.odfType2;
    case 3: return t.odfType3;
    default: return String(value);
  }
}

function emptySpectrum(odfType = 0): NamSpectrum {
  return { parIn: '', parOut: '', specIn: '', specOut: '', odfType };
}

export function NamBuilderDialog({
  dir,
  currentNam,
  currentFiles,
  initialScan,
  initialMode,
  language,
  t,
  pickFile,
  onClose,
  onBuilt,
}: NamBuilderDialogProps) {
  const s = namBuilderStrings[language] ?? namBuilderStrings.ru;
  const dialogRef = useRef<HTMLDialogElement>(null);

  const [scan, setScan] = useState<InitScan | null>(initialScan);
  const [scanLoading, setScanLoading] = useState(false);

  const hasExistingNam = Boolean(currentNam?.path);
  const existingNamName = currentNam?.path ? localPath(dir, currentNam.path) : 'namODFR.nam';

  const [mode, setMode] = useState<BuilderMode>(() => initialMode ?? detectInitialMode(currentNam, initialScan));
  const [layout, setLayout] = useState<OutputLayout>(() => detectOutputLayout(currentNam));
  const [namTarget, setNamTarget] = useState<'update' | 'new'>(() => (hasExistingNam ? 'update' : 'new'));
  const [namFilename, setNamFilename] = useState<string>(() => (hasExistingNam ? existingNamName : 'namODFR.nam'));
  const [createBackup, setCreateBackup] = useState(true);

  const initialBuilt = useMemo(() => {
    if (currentNam?.tasks?.length && (!initialMode || initialMode === 'manual')) {
      const cloned = structuredClone(currentNam.tasks);
      return { tasks: cloned, slotSources: emptySlotSources(cloned) };
    }
    const targetMode = initialMode && initialMode !== 'manual'
      ? initialMode
      : detectInitialMode(currentNam, initialScan);
    if (currentNam?.tasks?.length && !initialMode) {
      const cloned = structuredClone(currentNam.tasks);
      return { tasks: cloned, slotSources: emptySlotSources(cloned) };
    }
    return buildPresetWithSources(targetMode === 'manual' ? 'single' : targetMode, initialScan, [], detectOutputLayout(currentNam), 0);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const [tasks, setTasks] = useState<NamTask[]>(() => initialBuilt.tasks);
  const [slotSources, setSlotSources] = useState<SlotParSources>(() => initialBuilt.slotSources);

  const [activeTaskIndex, setActiveTaskIndex] = useState(0);
  const [parSourceMode, setParSourceMode] = useState<ParSourceMode>(() => {
    const hasPars = (initialScan?.pars?.length ?? 0) > 0 || Boolean(currentNam?.tasks?.some((tk) => tk.spectra.some((sp) => sp.parIn)));
    return hasPars ? 'template' : 'preset';
  });
  const [parPreset, setParPreset] = useState<SyntheticPreset>('singlet');
  const [parTemplatePath, setParTemplatePath] = useState('');
  const [odfTemplatePath, setOdfTemplatePath] = useState('');
  const [showOutputs, setShowOutputs] = useState(false);
  const [folderPickerOpen, setFolderPickerOpen] = useState(false);
  const [pickedEsr, setPickedEsr] = useState<Record<string, boolean>>({});
  const [extraExisting, setExtraExisting] = useState<string[]>([]);
  const [presetFewEsrNotice, setPresetFewEsrNotice] = useState<'series' | 'multi' | null>(null);
  const [previewText, setPreviewText] = useState('');
  const [saving, setSaving] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const loadScan = useCallback(async (applyIfEmpty = false) => {
    setScanLoading(true);
    try {
      const fresh = await app().ScanFolderForInit(dir);
      setScan(fresh);
      const esrs = sortNaturally(fresh?.spectra ?? []);
      setPickedEsr((prev) => {
        if (Object.keys(prev).length > 0) return prev;
        return Object.fromEntries(esrs.map((p) => [p, true]));
      });
      if (applyIfEmpty && !currentNam?.tasks?.length) {
        const initMode = initialMode && initialMode !== 'manual'
          ? initialMode
          : detectInitialMode(null, fresh);
        setMode(initMode);
        const built = buildPresetWithSources(initMode === 'manual' ? 'single' : initMode, fresh, esrs, layout, 0);
        setTasks(built.tasks);
        setSlotSources(built.slotSources);
        const freshPars = sortNaturally(fresh?.pars ?? []);
        if (freshPars.length > 0) {
          setParSourceMode('template');
          const freshParSet = new Set(freshPars.map(pathKey));
          const hasExistingInBuilt = built.tasks.some((tk) => tk.spectra.some((sp) => sp.parIn.trim() && freshParSet.has(pathKey(sp.parIn))));
          const hasUnsourcedMissing = built.tasks.some((tk, ti) => tk.spectra.some((sp, si) => {
            const k = pathKey(sp.parIn);
            if (!sp.parIn.trim() || freshParSet.has(k)) return false;
            const src = built.slotSources[ti]?.[si]?.trim();
            return !(src && freshParSet.has(pathKey(src)));
          }));
          if (!hasExistingInBuilt && hasUnsourcedMissing) {
            setParTemplatePath((prev) => (prev.trim() ? prev : freshPars[0]));
          }
        } else {
          setParSourceMode('preset');
        }
      }
    } catch {
      // Folder scan failure shouldn't crash the dialog; user can still browse files manually.
    } finally {
      setScanLoading(false);
    }
  }, [currentNam, dir, initialMode, layout]);

  useEffect(() => {
    const el = dialogRef.current;
    if (el && !el.open) el.showModal();
  }, []);

  useEffect(() => {
    void loadScan(!initialScan);
  }, [dir]); // eslint-disable-line react-hooks/exhaustive-deps

  const existingPaths = useMemo(() => {
    const set = new Set<string>();
    for (const p of scan?.spectra ?? []) set.add(pathKey(p));
    for (const p of scan?.pars ?? []) set.add(pathKey(p));
    for (const p of scan?.odfs ?? []) set.add(pathKey(p));
    for (const f of currentFiles ?? []) {
      if (f.exists && f.path) set.add(pathKey(f.path));
    }
    for (const p of extraExisting) set.add(pathKey(p));
    return set;
  }, [scan, currentFiles, extraExisting]);

  const effectiveNamFilename = namTarget === 'update' && hasExistingNam ? existingNamName : namFilename;
  const activeTask = tasks[Math.min(activeTaskIndex, Math.max(0, tasks.length - 1))];
  const safeTaskIndex = Math.min(activeTaskIndex, Math.max(0, tasks.length - 1));

  const validation = useMemo(() => validateBuilderState({
    tasks,
    namFilename: effectiveNamFilename,
    existingPaths,
    parSourceMode,
    parTemplatePath,
    slotSources,
    strings: s,
  }), [tasks, effectiveNamFilename, existingPaths, parSourceMode, parTemplatePath, slotSources, s]);

  const fallbackPreview = useMemo(() => formatNamPreviewFallback(tasks), [tasks]);

  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      if (!window.go || typeof app().PreviewNamText !== 'function') {
        setPreviewText(fallbackPreview);
        return;
      }
      app()
        .PreviewNamText({ path: ensureNamExtension(effectiveNamFilename), tasks })
        .then((text) => { if (active) setPreviewText(text.trimEnd()); })
        .catch(() => { if (active) setPreviewText(fallbackPreview); });
    }, 100);
    return () => { active = false; clearTimeout(timer); };
  }, [effectiveNamFilename, fallbackPreview, tasks]);

  const folderEsrs = useMemo(() => sortNaturally(scan?.spectra ?? []), [scan]);
  const folderPars = useMemo(() => sortNaturally(scan?.pars ?? []), [scan]);

  function pickFallbackTemplatePar(): string {
    for (const tk of currentNam?.tasks ?? []) {
      for (const sp of tk.spectra) {
        if (sp.parIn.trim() && existingPaths.has(pathKey(sp.parIn))) {
          return sp.parIn;
        }
      }
    }
    return folderPars[0] ?? '';
  }

  function ensureTemplateIfAllNew(
    nextTasks: readonly NamTask[],
    nextSlotSources: readonly (readonly string[])[] = slotSources,
    nextSourceMode: ParSourceMode = parSourceMode,
  ) {
    if (nextSourceMode !== 'template' || parTemplatePath.trim()) return;
    let hasExistingInTasks = false;
    let hasUnsourcedMissing = false;
    nextTasks.forEach((tk, ti) => {
      const basePar = tk.spectra[0]?.parIn.trim() ?? '';
      const baseKey = basePar ? pathKey(basePar) : '';
      const baseSrc = nextSlotSources[ti]?.[0]?.trim() ?? '';
      const baseIsConflict = Boolean(baseKey && existingPaths.has(baseKey) && baseSrc && pathKey(baseSrc) !== baseKey);
      const taskHasOwnBase = Boolean(
        baseKey && !baseIsConflict && (
          existingPaths.has(baseKey)
          || (Boolean(baseSrc) && existingPaths.has(pathKey(baseSrc)))
        ),
      );
      tk.spectra.forEach((sp, si) => {
        const trimmed = sp.parIn.trim();
        if (!trimmed) return;
        const k = pathKey(trimmed);
        const src = nextSlotSources[ti]?.[si]?.trim() ?? '';
        if (existingPaths.has(k)) {
          if (!(src && pathKey(src) !== k)) {
            hasExistingInTasks = true;
          }
        } else {
          const hasValidSource = Boolean(src && existingPaths.has(pathKey(src)));
          if (!hasValidSource && !(si > 0 && taskHasOwnBase)) {
            hasUnsourcedMissing = true;
          }
        }
      });
    });
    if (hasExistingInTasks || !hasUnsourcedMissing) return;
    const fallback = pickFallbackTemplatePar();
    if (fallback) setParTemplatePath(fallback);
  }

  function resolveAddedPar(
    specIn: string,
    taskIndex: number,
    totalTasks: number,
    taskSpectraCount: number,
    specIndex: number,
    usedPars: Set<string>,
  ): string {
    if (specIn.trim()) {
      const probe = new Set(usedPars);
      const matched = matchParForEsr(specIn, folderPars, totalTasks === 1 && taskSpectraCount === 1, probe, folderEsrs);
      if (existingPaths.has(pathKey(matched))) {
        usedPars.add(pathKey(matched));
        return matched;
      }
    }
    const reservedForNew = new Set<string>([...usedPars, ...existingPaths]);
    const picked = suggestNewParIn({
      layout,
      taskIndex,
      totalTasks,
      taskSpectraCount,
      specIndex,
      specIn,
      usedKeys: reservedForNew,
    });
    usedPars.add(pathKey(picked));
    return picked;
  }

  function applyModePreset(nextMode: BuilderMode) {
    setMode(nextMode);
    setSubmitError(null);
    if (nextMode === 'manual') {
      setPresetFewEsrNotice(null);
      if (currentNam?.tasks?.length) {
        const cloned = structuredClone(currentNam.tasks);
        setTasks(cloned);
        setSlotSources(emptySlotSources(cloned));
        setActiveTaskIndex(0);
      }
      return;
    }
    const chosen = folderEsrs.filter((p) => pickedEsr[p] !== false);
    const baseOdfType = activeTask?.spectra[0]?.odfType ?? 0;
    const built = buildPresetWithSources(nextMode, scan, chosen, layout, baseOdfType);
    setTasks(built.tasks);
    setSlotSources(built.slotSources);
    setPresetFewEsrNotice(folderEsrs.length < 2 && (nextMode === 'series' || nextMode === 'multi') ? nextMode : null);
    ensureTemplateIfAllNew(built.tasks, built.slotSources);
    setActiveTaskIndex(0);
  }

  function applyLayoutToAll(nextLayout: OutputLayout) {
    setLayout(nextLayout);
    const res = applyOutputLayoutWithSources(tasks, nextLayout, existingPaths, {}, parSourceMode !== 'none', slotSources);
    setTasks(res.tasks);
    setSlotSources(res.slotSources);
    ensureTemplateIfAllNew(res.tasks, res.slotSources);
  }

  function mutateTask(ti: number, fn: (task: NamTask) => void) {
    setTasks((prev) => {
      const next = structuredClone(prev);
      if (next[ti]) fn(next[ti]);
      return next;
    });
  }

  function updateSpectrumParIn(taskIndex: number, specIndex: number, nextPar: string, explicitExistingPick = false) {
    const prevPar = tasks[taskIndex]?.spectra[specIndex]?.parIn ?? '';
    const prevKey = prevPar.trim() ? pathKey(prevPar) : '';
    const nextKey = nextPar.trim() ? pathKey(nextPar) : '';
    mutateTask(taskIndex, (tk) => { tk.spectra[specIndex].parIn = nextPar; });
    const currentSrc = slotSources[taskIndex]?.[specIndex]?.trim() ?? '';
    if (!currentSrc) return;
    // Preserve slot source across clearing ("") and typing a new filename (N1b);
    // clear only when the user explicitly selects an existing file or restores the origin itself.
    const pointsBackToOrigin = Boolean(nextKey && pathKey(currentSrc) === nextKey);
    const explicitlyPickedExisting = explicitExistingPick || Boolean(nextKey && nextKey !== prevKey && existingPaths.has(nextKey));
    if (pointsBackToOrigin || explicitlyPickedExisting) {
      setSlotSources((prev) => prev.map((row, ti) =>
        ti === taskIndex ? row.map((src, si) => (si === specIndex ? '' : src)) : row,
      ));
    }
  }

  function addTask() {
    if (tasks.length >= MAX_NAM_TASKS) return;
    const nextIdx = tasks.length;
    const odfIn = suggestOdfIn(scan);
    const odfType = activeTask?.spectra[0]?.odfType ?? 0;
    const usedEsrs = new Set(tasks.flatMap((tk) => tk.spectra.map((sp) => pathKey(sp.specIn))));
    const usedPars = collectUsedParKeys(tasks);
    const nextEsr = folderEsrs.find((p) => !usedEsrs.has(pathKey(p))) ?? '';
    const nextPar = resolveAddedPar(nextEsr, nextIdx, nextIdx + 1, 1, 0, usedPars);
    const added: NamTask = {
      index: nextIdx + 1,
      odfIn,
      odfOut: '',
      spectra: [{ parIn: nextPar, parOut: '', specIn: nextEsr, specOut: '', odfType }],
    };
    const next = [...tasks, assignOutputsForNewTask(tasks, added, layout)];
    const nextSlots = [...slotSources, ['']];
    setTasks(next);
    setSlotSources(nextSlots);
    setPresetFewEsrNotice(null);
    ensureTemplateIfAllNew(next, nextSlots);
    setActiveTaskIndex(nextIdx);
    setMode('multi');
  }

  function duplicateActiveTask() {
    if (!activeTask || tasks.length >= MAX_NAM_TASKS) return;
    const nextIdx = tasks.length;
    const res = duplicateTaskForBuilder({
      tasks,
      activeTaskIndex: safeTaskIndex,
      layout,
      existingPaths,
      parSources: {},
      slotSources,
      parSourceMode,
    });
    setTasks(res.tasks);
    setSlotSources(res.slotSources);
    setPresetFewEsrNotice(null);
    ensureTemplateIfAllNew(res.tasks, res.slotSources);
    setActiveTaskIndex(nextIdx);
    setMode('multi');
  }

  function removeTask(ti: number) {
    if (tasks.length <= 1) return;
    setTasks((prev) => prev.filter((_, idx) => idx !== ti).map((tk, idx) => ({ ...tk, index: idx + 1 })));
    setSlotSources((prev) => prev.filter((_, idx) => idx !== ti));
    setActiveTaskIndex((idx) => Math.max(0, Math.min(idx, tasks.length - 2)));
  }

  function addSpectrumRow() {
    if (!activeTask || activeTask.spectra.length >= MAX_NAM_SPECTRA) return;
    const odfType = activeTask.spectra[0]?.odfType ?? 0;
    const usedEsrs = new Set(activeTask.spectra.map((sp) => pathKey(sp.specIn)));
    const nextEsr = folderEsrs.find((p) => !usedEsrs.has(pathKey(p))) ?? '';
    const next = structuredClone(tasks);
    const usedPars = collectUsedParKeys(next);
    const targetTask = next[safeTaskIndex];
    const nextPar = resolveAddedPar(
      nextEsr,
      safeTaskIndex,
      next.length,
      targetTask.spectra.length + 1,
      targetTask.spectra.length,
      usedPars,
    );
    const addedSpec = assignOutputsForNewSpectrum(
      next,
      safeTaskIndex,
      { ...emptySpectrum(odfType), specIn: nextEsr, parIn: nextPar },
      layout,
    );
    targetTask.spectra.push(addedSpec);
    const nextSlots = slotSources.map((row, ti) => (ti === safeTaskIndex ? [...row, ''] : row));
    setTasks(next);
    setSlotSources(nextSlots);
    ensureTemplateIfAllNew(next, nextSlots);
  }

  function moveSpectrum(si: number, delta: -1 | 1) {
    const target = si + delta;
    if (!activeTask || target < 0 || target >= activeTask.spectra.length) return;
    mutateTask(safeTaskIndex, (task) => {
      const [item] = task.spectra.splice(si, 1);
      task.spectra.splice(target, 0, item);
    });
    setSlotSources((prev) => prev.map((row, ti) => {
      if (ti !== safeTaskIndex) return row;
      const copy = [...row];
      const [moved] = copy.splice(si, 1);
      copy.splice(target, 0, moved ?? '');
      return copy;
    }));
  }

  function removeSpectrum(si: number) {
    if (!activeTask || activeTask.spectra.length <= 1) return;
    setTasks((prev) => {
      const next = structuredClone(prev);
      next[safeTaskIndex].spectra.splice(si, 1);
      return next;
    });
    setSlotSources((prev) => prev.map((row, ti) => (ti === safeTaskIndex ? row.filter((_, idx) => idx !== si) : row)));
  }

  async function browseInto(role: FileRole, onPicked: (relPath: string) => void) {
    const chosen = await pickFile(t.chooseFile, role);
    if (!chosen) return;
    const rel = localPath(dir, chosen);
    setExtraExisting((prev) => (prev.includes(rel) ? prev : [...prev, rel]));
    onPicked(rel);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!validation.valid || saving) return;
    setSaving(true);
    setSubmitError(null);
    try {
      const targetName = ensureNamExtension(effectiveNamFilename);
      const overwriteNam = namTarget === 'update' && hasExistingNam;
      const result = await app().BuildNamWorkspace({
        dir,
        namFilename: targetName,
        overwriteNam,
        createBackup: overwriteNam && createBackup,
        nam: { path: targetName, tasks },
        parSourceMode,
        parPreset,
        parTemplatePath: parSourceMode === 'template' ? parTemplatePath.trim() : '',
        parSources: buildParSourcesPayload(tasks, slotSources, parSourceMode),
        odfTemplatePath: odfTemplatePath.trim(),
      });
      onBuilt(result);
      onClose();
    } catch (reason) {
      setSubmitError(formatAppError(reason, language).message);
    } finally {
      setSaving(false);
    }
  }

  function statusFor(rawPath: string, canAutoCreate: boolean): { state: 'found' | 'create' | 'missing' | 'conflict'; label: string } {
    if (!rawPath.trim()) return { state: 'missing', label: s.statusMissing };
    if (existingPaths.has(pathKey(rawPath))) return { state: 'found', label: s.statusFound };
    if (canAutoCreate) return { state: 'create', label: s.statusWillCreate };
    return { state: 'missing', label: s.statusMissing };
  }

  function parStatusFor(rawPath: string, ti: number, si: number): { state: 'found' | 'create' | 'missing' | 'conflict'; label: string } {
    if (!rawPath.trim()) return { state: 'missing', label: s.statusMissing };
    const k = pathKey(rawPath);
    const slotSrc = parSourceMode === 'template' ? (slotSources[ti]?.[si]?.trim() ?? '') : '';
    if (existingPaths.has(k)) {
      if (slotSrc && pathKey(slotSrc) !== k) {
        return { state: 'conflict', label: s.statusConflict };
      }
      return { state: 'found', label: s.statusFound };
    }
    if (parSourceMode !== 'none') return { state: 'create', label: s.statusWillCreate };
    return { state: 'missing', label: s.statusMissing };
  }

  const chosenFolderEsrs = folderEsrs.filter((p) => pickedEsr[p] !== false);
  const taskOdfType = activeTask?.spectra[0]?.odfType ?? 0;

  return <dialog
    ref={dialogRef}
    className="settings-dialog nam-builder-dialog"
    data-testid="nam-builder-dialog"
    aria-labelledby="nam-builder-title"
    onCancel={(event) => {
      event.preventDefault();
      if (!saving) onClose();
    }}
  >
    <form className="nam-builder-form" onSubmit={(e) => void handleSubmit(e)}>
      <header className="nam-builder-head">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <Wrench size={18} />
          <div>
            <h2 id="nam-builder-title">{s.dialogTitle}</h2>
            <p className="muted" style={{ margin: 0, fontSize: 12 }}>
              {hasExistingNam ? s.dialogSubtitleEdit : s.dialogSubtitleCreate}
            </p>
          </div>
        </div>
        <button type="button" className="icon-btn" aria-label={t.close} disabled={saving} onClick={onClose}>
          <X size={17} />
        </button>
      </header>

      <div className="nam-builder-toolbar">
        <div className="nam-builder-preset-row">
          <span className="nam-builder-preset-label">{s.presetLabel}</span>
          <div className="segmented" role="group" aria-label={s.presetLabel}>
            <button type="button" data-testid="nam-mode-single" aria-pressed={mode === 'single'} title={s.modeSingleHint}
              onClick={() => applyModePreset('single')}>{s.modeSingle}</button>
            <button type="button" data-testid="nam-mode-series" aria-pressed={mode === 'series'} title={s.modeSeriesHint}
              onClick={() => applyModePreset('series')}>
              {folderEsrs.length >= 2 ? `${s.modeSeries} (${Math.min(folderEsrs.length, MAX_NAM_SPECTRA)})` : s.modeSeries}
            </button>
            <button type="button" data-testid="nam-mode-multi" aria-pressed={mode === 'multi'} title={s.modeMultiHint}
              onClick={() => applyModePreset('multi')}>
              {folderEsrs.length >= 2 ? `${s.modeMulti} (${Math.min(folderEsrs.length, MAX_NAM_TASKS)})` : s.modeMulti}
            </button>
            {hasExistingNam && <button type="button" data-testid="nam-mode-manual" aria-pressed={mode === 'manual'} title={s.modeManualHint}
              onClick={() => applyModePreset('manual')}>{s.modeManual}</button>}
          </div>
        </div>
        <div className="nam-builder-toolbar-meta">
          <span className="nam-esr-count-badge mono" data-testid="nam-folder-esr-count">{folderEsrs.length} .esr</span>
          <button type="button" className="button subtle nam-builder-btn" disabled={scanLoading || saving} onClick={() => void loadScan(false)}>
            <RefreshCw size={14} />{s.rescanFolder}
          </button>
        </div>
      </div>
      {presetFewEsrNotice && folderEsrs.length < 2 && (
        <div className="nam-preset-hint" data-testid="nam-preset-hint">
          {presetFewEsrNotice === 'series' ? s.presetSeriesFewEsrHint : s.presetMultiFewEsrHint}
        </div>
      )}

      <div className="nam-builder-body">
        {/* Left pane: Tasks & Spectra */}
        <div className="nam-builder-main">
          <div className="nam-builder-section">
            <div className="nam-builder-section-head">
              <span className="nam-builder-section-title">{s.tasksTitle} ({tasks.length}/{MAX_NAM_TASKS})</span>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <button type="button" className="button subtle nam-builder-btn" data-testid="nam-add-task"
                  disabled={tasks.length >= MAX_NAM_TASKS || saving} onClick={addTask}>
                  <Plus size={14} />{s.addTask}
                </button>
                <button type="button" className="button subtle nam-builder-btn" data-testid="nam-dup-task"
                  disabled={tasks.length >= MAX_NAM_TASKS || saving} onClick={duplicateActiveTask}>
                  <Copy size={14} />{s.duplicateTask}
                </button>
                {tasks.length > 1 && <button type="button" className="button subtle nam-builder-btn"
                  disabled={saving} onClick={() => removeTask(safeTaskIndex)}>
                  <Trash2 size={14} />{s.removeTask}
                </button>}
              </div>
            </div>
            <div className="nam-task-strip" role="tablist" aria-label={s.tasksTitle}>
              {tasks.map((task, ti) => <button
                key={ti}
                type="button"
                role="tab"
                className="nam-task-tab"
                data-testid={`nam-task-tab-${ti}`}
                aria-selected={ti === safeTaskIndex}
                onClick={() => setActiveTaskIndex(ti)}
              >
                {s.taskLabel} {ti + 1}
                <small>({task.spectra.length})</small>
              </button>)}
            </div>
          </div>

          {activeTask && <>
            <div className="nam-builder-section">
              <div className="nam-builder-section-head">
                <span className="nam-builder-section-title">{s.odfSectionTitle}</span>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--muted)' }}>
                  {s.taskOdfType}
                  <select className="odf-type-select" data-testid="nam-task-odftype" value={taskOdfType} disabled={saving}
                    onChange={(e) => {
                      const nextType = Number(e.target.value);
                      mutateTask(safeTaskIndex, (task) => {
                        task.spectra.forEach((sp) => { sp.odfType = nextType; });
                      });
                    }}>
                    {[0, 1, 2, 3].map((v) => <option key={v} value={v}>{odfTypeOptionLabel(v, t)}</option>)}
                  </select>
                </label>
              </div>
              <div className="nam-odf-grid">
                <label className="nam-field">
                  <span>
                    {t.odfIn}
                    {(() => {
                      const st = statusFor(activeTask.odfIn, true);
                      return <em className="nam-status-chip" data-state={st.state}>{st.label}</em>;
                    })()}
                  </span>
                  <div className="nam-input-row">
                    <input className="mono" value={activeTask.odfIn} disabled={saving}
                      onChange={(e) => mutateTask(safeTaskIndex, (tk) => { tk.odfIn = e.target.value; })} />
                    <button type="button" className="icon-btn" title={t.chooseFile} aria-label={`${t.chooseFile} · ${t.odfIn}`}
                      onClick={() => void browseInto('odfIn', (rel) => mutateTask(safeTaskIndex, (tk) => { tk.odfIn = rel; }))}>
                      <FolderOpen size={14} />
                    </button>
                  </div>
                </label>
                <label className="nam-field">
                  <span>{t.odfOut}</span>
                  <input className="mono" value={activeTask.odfOut} disabled={saving}
                    onChange={(e) => mutateTask(safeTaskIndex, (tk) => { tk.odfOut = e.target.value; })} />
                </label>
              </div>
            </div>

            <div className="nam-builder-section">
              <div className="nam-builder-section-head">
                <span className="nam-builder-section-title">
                  {s.spectraTitle} ({activeTask.spectra.length}/{MAX_NAM_SPECTRA})
                </span>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <button type="button" className="button subtle nam-builder-btn" data-testid="nam-pick-folder-esr"
                    disabled={saving} onClick={() => setFolderPickerOpen((v) => !v)}>
                    <Layers size={14} />{s.pickFromFolder} ({folderEsrs.length})
                  </button>
                  <button type="button" className="button subtle nam-builder-btn" data-testid="nam-add-spectrum"
                    disabled={activeTask.spectra.length >= MAX_NAM_SPECTRA || saving} onClick={addSpectrumRow}>
                    <Plus size={14} />{s.addSpectrum}
                  </button>
                  <button type="button" className="button subtle nam-builder-btn" onClick={() => setShowOutputs((v) => !v)}>
                    {showOutputs ? s.hideOutputs : s.showOutputs}
                  </button>
                </div>
              </div>

              {folderPickerOpen && <div className="nam-picker-drawer" data-testid="nam-folder-esr-drawer">
                {folderEsrs.length === 0
                  ? <p className="muted" style={{ margin: 0, fontSize: 12 }}>{s.noEsrFoundInFolder}</p>
                  : <>
                    <div className="nam-picker-list">
                      {folderEsrs.map((file) => <label key={file} className="nam-picker-item">
                        <input type="checkbox" checked={pickedEsr[file] !== false}
                          onChange={(e) => setPickedEsr((prev) => ({ ...prev, [file]: e.target.checked }))} />
                        <code title={file}>{file}</code>
                      </label>)}
                    </div>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'space-between' }}>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button type="button" className="button subtle nam-builder-btn"
                          onClick={() => setPickedEsr(Object.fromEntries(folderEsrs.map((p) => [p, true])))}>{s.pickFolderAll}</button>
                        <button type="button" className="button subtle nam-builder-btn"
                          onClick={() => setPickedEsr(Object.fromEntries(folderEsrs.map((p) => [p, false])))}>{s.pickFolderNone}</button>
                      </div>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button type="button" className="button subtle nam-builder-btn" data-testid="nam-apply-as-series"
                          disabled={chosenFolderEsrs.length === 0}
                          onClick={() => {
                            const built = buildPresetWithSources('series', scan, chosenFolderEsrs, layout, taskOdfType);
                            setMode('series');
                            setTasks(built.tasks);
                            setSlotSources(built.slotSources);
                            setPresetFewEsrNotice(null);
                            ensureTemplateIfAllNew(built.tasks, built.slotSources);
                            setActiveTaskIndex(0);
                            setFolderPickerOpen(false);
                          }}>{s.applyAsSeries}</button>
                        <button type="button" className="button subtle nam-builder-btn" data-testid="nam-apply-as-tasks"
                          disabled={chosenFolderEsrs.length === 0}
                          onClick={() => {
                            const built = buildPresetWithSources('multi', scan, chosenFolderEsrs, layout, taskOdfType);
                            setMode('multi');
                            setTasks(built.tasks);
                            setSlotSources(built.slotSources);
                            setPresetFewEsrNotice(null);
                            ensureTemplateIfAllNew(built.tasks, built.slotSources);
                            setActiveTaskIndex(0);
                            setFolderPickerOpen(false);
                          }}>{s.applyAsTasks}</button>
                      </div>
                    </div>
                  </>}
              </div>}

              <div className="nam-spectra-list">
                {activeTask.spectra.map((sp, si) => {
                  const specStatus = statusFor(sp.specIn, false);
                  const parStatus = parStatusFor(sp.parIn, safeTaskIndex, si);
                  return <div className="nam-spectrum-card" key={si} data-testid={`nam-spectrum-row-${si}`}>
                    <div className="nam-spectrum-head">
                      <span className="nam-spectrum-title">
                        {t.spectrum} {si + 1}
                        {si === 0 && activeTask.spectra.length > 1 && <span className="nam-base-badge">{s.baseBadge}</span>}
                      </span>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                        {activeTask.spectra.length > 1 && <>
                          <button type="button" className="icon-btn" title={s.moveUp} aria-label={s.moveUp}
                            disabled={si === 0 || saving} onClick={() => moveSpectrum(si, -1)}><ArrowUp size={13} /></button>
                          <button type="button" className="icon-btn" title={s.moveDown} aria-label={s.moveDown}
                            disabled={si === activeTask.spectra.length - 1 || saving} onClick={() => moveSpectrum(si, 1)}><ArrowDown size={13} /></button>
                        </>}
                        <button type="button" className="icon-btn" title={t.remove} aria-label={t.remove}
                          disabled={activeTask.spectra.length <= 1 || saving} onClick={() => removeSpectrum(si)}>
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                    <div className="nam-spectrum-fields">
                      <label className="nam-field">
                        <span>
                          {t.specIn}
                          <em className="nam-status-chip" data-state={specStatus.state}>{specStatus.label}</em>
                        </span>
                        <div className="nam-input-row">
                          <input className="mono" aria-label={`${t.specIn} ${si + 1}`} value={sp.specIn} disabled={saving}
                            list="nam-builder-esr-options"
                            onChange={(e) => {
                              const nextVal = e.target.value;
                              setTasks((prev) => {
                                const next = structuredClone(prev);
                                const tk = next[safeTaskIndex];
                                if (!tk) return prev;
                                tk.spectra[si].specIn = nextVal;
                                if (!tk.spectra[si].parIn.trim() && nextVal.trim()) {
                                  tk.spectra[si].parIn = resolveAddedPar(nextVal, safeTaskIndex, next.length, tk.spectra.length, si, collectUsedParKeys(next));
                                }
                                return next;
                              });
                            }} />
                          <button type="button" className="icon-btn" title={t.chooseFile} aria-label={`${t.chooseFile} · ${t.specIn}`}
                            onClick={() => void browseInto('specIn', (rel) => setTasks((prev) => {
                              const next = structuredClone(prev);
                              const tk = next[safeTaskIndex];
                              if (!tk) return prev;
                              tk.spectra[si].specIn = rel;
                              if (!tk.spectra[si].parIn.trim()) {
                                tk.spectra[si].parIn = resolveAddedPar(rel, safeTaskIndex, next.length, tk.spectra.length, si, collectUsedParKeys(next));
                              }
                              return next;
                            }))}>
                            <FolderOpen size={14} />
                          </button>
                        </div>
                      </label>
                      <label className="nam-field">
                        <span>
                          {t.parIn}
                          <em className="nam-status-chip" data-state={parStatus.state}>{parStatus.label}</em>
                        </span>
                        <div className="nam-input-row">
                          <input className="mono" aria-label={`${t.parIn} ${si + 1}`} value={sp.parIn} disabled={saving}
                            list="nam-builder-par-options"
                            onChange={(e) => updateSpectrumParIn(safeTaskIndex, si, e.target.value)} />
                          <button type="button" className="icon-btn" title={t.chooseFile} aria-label={`${t.chooseFile} · ${t.parIn}`}
                            onClick={() => void browseInto('parIn', (rel) => updateSpectrumParIn(safeTaskIndex, si, rel, true))}>
                            <FolderOpen size={14} />
                          </button>
                        </div>
                      </label>
                    </div>
                    {showOutputs && <div className="nam-spectrum-fields">
                      <label className="nam-field">
                        <span>{t.parOut}</span>
                        <input className="mono" value={sp.parOut} disabled={saving}
                          onChange={(e) => mutateTask(safeTaskIndex, (tk) => { tk.spectra[si].parOut = e.target.value; })} />
                      </label>
                      <label className="nam-field">
                        <span>{t.specOut}</span>
                        <input className="mono" value={sp.specOut} disabled={saving}
                          onChange={(e) => mutateTask(safeTaskIndex, (tk) => { tk.spectra[si].specOut = e.target.value; })} />
                      </label>
                    </div>}
                  </div>;
                })}
              </div>
              <datalist id="nam-builder-esr-options">{folderEsrs.map((f) => <option key={f} value={f} />)}</datalist>
              <datalist id="nam-builder-par-options">{folderPars.map((f) => <option key={f} value={f} />)}</datalist>
            </div>
          </>}
        </div>

        {/* Right pane: Target NAM, Output Layout, Missing PAR Generation, Validation & Live Preview */}
        <aside className="nam-builder-side">
          <div className="nam-builder-section">
            <span className="nam-builder-section-title">{s.namTargetTitle}</span>
            {hasExistingNam && <div className="segmented" role="group" aria-label={s.namTargetTitle}>
              <button type="button" data-testid="nam-target-update" aria-pressed={namTarget === 'update'}
                onClick={() => { setNamTarget('update'); setNamFilename(existingNamName); }}>{s.namUpdateCurrent}</button>
              <button type="button" data-testid="nam-target-new" aria-pressed={namTarget === 'new'}
                onClick={() => {
                  setNamTarget('new');
                  if (pathKey(namFilename) === pathKey(existingNamName)) {
                    setNamFilename('nam_custom.nam');
                  }
                }}>{s.namSaveAsNew}</button>
            </div>}
            <label className="nam-field">
              <span>{s.namFilename}</span>
              <input className="mono" data-testid="nam-filename-input"
                value={effectiveNamFilename}
                disabled={saving || (namTarget === 'update' && hasExistingNam)}
                onChange={(e) => setNamFilename(e.target.value)} />
            </label>
            {namTarget === 'update' && hasExistingNam && <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
              <input type="checkbox" checked={createBackup} disabled={saving}
                onChange={(e) => setCreateBackup(e.target.checked)} />
              <span>{s.createBackup}</span>
            </label>}
          </div>

          <div className="nam-builder-section">
            <div className="nam-builder-section-head">
              <span className="nam-builder-section-title">{s.outputLayoutTitle}</span>
              <button type="button" className="button subtle nam-builder-btn" data-testid="nam-apply-layout"
                onClick={() => applyLayoutToAll(layout)}>{s.applyLayout}</button>
            </div>
            <div className="segmented" role="group" aria-label={s.outputLayoutTitle}>
              <button type="button" data-testid="nam-layout-flat" aria-pressed={layout === 'flat'}
                onClick={() => applyLayoutToAll('flat')}>{s.outputFlat}</button>
              <button type="button" data-testid="nam-layout-subfolders" aria-pressed={layout === 'subfolders'}
                onClick={() => applyLayoutToAll('subfolders')}>{s.outputSubfolders}</button>
            </div>
          </div>

          <div className="nam-builder-section">
            <span className="nam-builder-section-title">{s.parGenTitle}</span>
            <div className="segmented" role="group" aria-label={s.parGenTitle}>
              <button type="button" data-testid="nam-par-mode-template" aria-pressed={parSourceMode === 'template'}
                onClick={() => { setParSourceMode('template'); ensureTemplateIfAllNew(tasks, slotSources, 'template'); }}>{s.parModeTemplate}</button>
              <button type="button" data-testid="nam-par-mode-preset" aria-pressed={parSourceMode === 'preset'}
                onClick={() => setParSourceMode('preset')}>{s.parModePreset}</button>
              <button type="button" data-testid="nam-par-mode-none" aria-pressed={parSourceMode === 'none'}
                onClick={() => setParSourceMode('none')}>{s.parModeNone}</button>
            </div>
            {parSourceMode === 'template' && <label className="nam-field">
              <span>{s.parTemplateLabel}</span>
              <div className="nam-input-row">
                <input className="mono" data-testid="nam-par-template-input"
                  aria-label={s.parTemplateLabel}
                  aria-describedby={!parTemplatePath.trim() ? 'nam-par-auto' : undefined}
                  value={parTemplatePath}
                  list="nam-builder-par-options"
                  disabled={saving}
                  onChange={(e) => setParTemplatePath(e.target.value)} />
                <button type="button" className="icon-btn" title={t.chooseFile} aria-label={s.parTemplateLabel}
                  onClick={() => void pickFile(s.parTemplateLabel, 'parIn').then((p) => { if (p) setParTemplatePath(localPath(dir, p)); })}>
                  <FolderOpen size={14} />
                </button>
              </div>
              {!parTemplatePath.trim() && <small id="nam-par-auto">{s.parTemplateAuto}</small>}
            </label>}
            {parSourceMode === 'preset' && <label className="nam-field">
              <span>{s.parPresetLabel}</span>
              <select data-testid="nam-par-preset-select" value={parPreset} disabled={saving}
                onChange={(e) => setParPreset(e.target.value as SyntheticPreset)}>
                <option value="singlet">{s.presetSinglet}</option>
                <option value="nitroxide">{s.presetNitroxide}</option>
                <option value="doublet">{s.presetDoublet}</option>
              </select>
            </label>}
            {validation.missingOdfCount > 0 && <label className="nam-field">
              <span>{s.odfTemplateLabel}</span>
              <div className="nam-input-row">
                <input className="mono" aria-label={s.odfTemplateLabel} value={odfTemplatePath} disabled={saving}
                  aria-describedby={!odfTemplatePath.trim() ? 'nam-odf-auto' : undefined}
                  onChange={(e) => setOdfTemplatePath(e.target.value)} />
                <button type="button" className="icon-btn" title={t.chooseFile} aria-label={s.odfTemplateLabel}
                  onClick={() => void pickFile(s.odfTemplateLabel, 'odfIn').then((p) => { if (p) setOdfTemplatePath(localPath(dir, p)); })}>
                  <FolderOpen size={14} />
                </button>
              </div>
              {!odfTemplatePath.trim() && <small id="nam-odf-auto">{s.odfTemplateAuto}</small>}
            </label>}
          </div>

          <div className="nam-builder-section">
            <span className="nam-builder-section-title">{s.summaryTitle}</span>
            {submitError && <p className="nam-error-list" role="alert" style={{ paddingLeft: 0 }}>{submitError}</p>}
            {validation.errors.length > 0 ? (
              <ul className="nam-error-list" data-testid="nam-builder-errors">
                {validation.errors.map((err, idx) => <li key={idx}>{err}</li>)}
              </ul>
            ) : (
              <div style={{ display: 'grid', gap: 5, fontSize: 12 }}>
                <span style={{ color: 'var(--accent)', display: 'inline-flex', alignItems: 'center', gap: 5, fontWeight: 600 }}>
                  <Check size={14} />{s.summaryReady}
                </span>
                {validation.plannedCreates.length > 0 ? <>
                  <span className="muted">{s.summaryWillCreate}</span>
                  <div className="nam-create-list" data-testid="nam-planned-creates">
                    {validation.plannedCreates.map((item) => (
                      <code
                        key={item.path}
                        className="nam-create-pill"
                        title={item.sourcePar ? `${normalizeRelPath(item.path)} ← ${normalizeRelPath(item.sourcePar)}` : normalizeRelPath(item.path)}
                      >
                        {normalizeRelPath(item.path)}
                        {item.sourcePar ? <span className="muted"> ← {normalizeRelPath(item.sourcePar)}</span> : null}
                      </code>
                    ))}
                  </div>
                </> : <span className="muted">{s.summaryNoNewInputs}</span>}
                <span className="muted">{s.summaryExistingProtected}</span>
              </div>
            )}
          </div>

          <div className="nam-builder-section">
            <span className="nam-builder-section-title">{s.previewTitle}</span>
            <pre className="nam-preview mono" data-testid="nam-builder-preview">{previewText || fallbackPreview}</pre>
          </div>
        </aside>
      </div>

      <footer className="nam-builder-footer">
        <span className="muted mono" style={{ fontSize: 12 }}>
          {ensureNamExtension(effectiveNamFilename)} · {s.tasksCountLabel} {tasks.length}
        </span>
        <div className="nam-builder-footer-actions">
          <button type="button" className="button subtle" disabled={saving} onClick={onClose}>{s.cancelAction}</button>
          <button type="submit" className="button primary" data-testid="nam-builder-submit"
            disabled={!validation.valid || saving}>
            <FilePlus2 size={15} />
            {saving ? s.savingAction : (hasExistingNam && namTarget === 'update' ? s.saveAction : s.createAction)}
          </button>
        </div>
      </footer>
    </form>
  </dialog>;
}
