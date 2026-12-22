import type { InitScan, NamFile, NamSpectrum, NamTask } from './api';
import type { NamBuilderStrings } from './i18n/namBuilderStrings';

export const MAX_NAM_TASKS = 10;
export const MAX_NAM_SPECTRA = 20;

export type OutputLayout = 'flat' | 'subfolders';
export type BuilderMode = 'single' | 'series' | 'multi' | 'manual';
export type ParSourceMode = 'none' | 'preset' | 'template';
export type ParSourceMap = Record<string, string>;
export type SlotParSources = string[][];

export function emptySlotSources(tasks: readonly NamTask[]): SlotParSources {
  return tasks.map((tk) => tk.spectra.map(() => ''));
}

export function buildParSourcesPayload(
  tasks: readonly NamTask[],
  slotSources: readonly (readonly string[])[],
  parSourceMode: ParSourceMode,
): ParSourceMap | undefined {
  if (parSourceMode !== 'template') return undefined;
  const result: ParSourceMap = {};
  tasks.forEach((tk, ti) => {
    tk.spectra.forEach((sp, si) => {
      const trimmed = sp.parIn.trim();
      const src = slotSources[ti]?.[si]?.trim() ?? '';
      if (!trimmed || !src) return;
      if (pathKey(src) === pathKey(trimmed)) return;
      // Do NOT filter out targets present in existingPaths (N2b): if a foreign file appeared on disk
      // after planning, keep the source mapping so Go rejects the collision instead of hijacking it.
      result[normalizeRelPath(trimmed)] = src;
    });
  });
  return Object.keys(result).length > 0 ? result : undefined;
}

const naturalCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

export function naturalCompare(a: string, b: string): number {
  return naturalCollator.compare(a, b);
}

export function sortNaturally(paths: readonly string[]): string[] {
  return [...paths].sort(naturalCompare);
}

export function normalizeRelPath(raw: string): string {
  return raw.trim().replaceAll('\\', '/').replace(/^\.\//, '');
}

export function pathKey(raw: string): string {
  return normalizeRelPath(raw).toLowerCase();
}

export function fileStem(raw: string): string {
  const norm = normalizeRelPath(raw);
  const base = norm.split('/').at(-1) ?? norm;
  const dot = base.lastIndexOf('.');
  return (dot > 0 ? base.slice(0, dot) : base) || 'spec';
}

export function parentDir(raw: string): string {
  const norm = normalizeRelPath(raw);
  const slash = norm.lastIndexOf('/');
  return slash > 0 ? norm.slice(0, slash) : '';
}

export function claimUniquePath(candidate: string, usedKeys: Set<string>, fallbackExt: string): string {
  let current = candidate;
  let suffix = 2;
  while (usedKeys.has(pathKey(current))) {
    const dot = candidate.lastIndexOf('.');
    const slash = candidate.lastIndexOf('/');
    const hasExt = dot > slash + 1;
    const stem = hasExt ? candidate.slice(0, dot) : candidate;
    const ext = hasExt ? candidate.slice(dot) : fallbackExt;
    current = `${stem}_${suffix}${ext}`;
    suffix += 1;
  }
  usedKeys.add(pathKey(current));
  return current;
}

export function ensureNamExtension(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return 'namODFR.nam';
  return trimmed.toLowerCase().endsWith('.nam') ? trimmed : `${trimmed}.nam`;
}

export function suggestOdfIn(scan: InitScan | null): string {
  const odfs = scan?.odfs ?? [];
  const exact = odfs.find((p) => pathKey(p) === 'odf.par');
  if (exact) return exact;
  if (odfs.length > 0) return sortNaturally(odfs)[0];
  return 'ODF.par';
}

function dirStemKey(raw: string): string {
  return `${parentDir(raw).toLowerCase()}\0${fileStem(raw).toLowerCase()}`;
}

export function matchParsForEsrList(
  esrPaths: readonly string[],
  pars: readonly string[],
  allFolderEsrs: readonly string[] = esrPaths,
  usedParKeys?: Set<string>,
): string[] {
  const used = usedParKeys ?? new Set<string>();
  const singleSpectrum = esrPaths.length === 1;
  const knownEsrDirStems = new Set<string>();
  for (const e of allFolderEsrs) {
    if (e.trim()) knownEsrDirStems.add(dirStemKey(e));
  }
  for (const e of esrPaths) {
    if (e.trim()) knownEsrDirStems.add(dirStemKey(e));
  }
  const isLocallyOwnedByOtherEsr = (parPath: string, currentEsrDirLower: string): boolean => {
    const pDir = parentDir(parPath).toLowerCase();
    if (pDir === currentEsrDirLower) return false;
    return knownEsrDirStems.has(dirStemKey(parPath));
  };

  const results: Array<string | null> = esrPaths.map(() => null);

  // Pass 1: bind every exact same-directory + same-stem PAR first so an earlier
  // ESR with a missing PAR can never steal another ESR's own local PAR.
  for (let i = 0; i < esrPaths.length; i += 1) {
    const esrPath = esrPaths[i];
    const esrDirLower = parentDir(esrPath).toLowerCase();
    const targetStem = fileStem(esrPath).toLowerCase();
    const sameDir = sortNaturally(
      pars.filter((p) => parentDir(p).toLowerCase() === esrDirLower && fileStem(p).toLowerCase() === targetStem),
    ).find((p) => !used.has(pathKey(p)));
    if (sameDir) {
      used.add(pathKey(sameDir));
      results[i] = sameDir;
    }
  }

  // Pass 2: assign unambiguous unowned cross-directory matches (e.g. data/000.esr <-> params/000.par)
  // or generate unique directory-preserving PAR paths for remaining ESRs.
  const unmatchedStemCounts = new Map<string, number>();
  for (let i = 0; i < esrPaths.length; i += 1) {
    if (results[i] !== null) continue;
    const stem = fileStem(esrPaths[i]).toLowerCase();
    unmatchedStemCounts.set(stem, (unmatchedStemCounts.get(stem) ?? 0) + 1);
  }

  for (let i = 0; i < esrPaths.length; i += 1) {
    if (results[i] !== null) continue;
    const esrPath = esrPaths[i];
    const esrDir = parentDir(esrPath);
    const esrDirLower = esrDir.toLowerCase();
    const targetStem = fileStem(esrPath).toLowerCase();

    const unownedExact = sortNaturally(
      pars.filter(
        (p) => fileStem(p).toLowerCase() === targetStem
          && !used.has(pathKey(p))
          && !isLocallyOwnedByOtherEsr(p, esrDirLower),
      ),
    );
    if (unownedExact.length === 1 && unmatchedStemCounts.get(targetStem) === 1) {
      used.add(pathKey(unownedExact[0]));
      results[i] = unownedExact[0];
      continue;
    }

    if (
      singleSpectrum
      && pars.length === 1
      && !used.has(pathKey(pars[0]))
      && !isLocallyOwnedByOtherEsr(pars[0], esrDirLower)
    ) {
      used.add(pathKey(pars[0]));
      results[i] = pars[0];
      continue;
    }

    const existingParKeys = new Set(pars.map(pathKey));
    const baseCandidate = singleSpectrum && !esrDir && !existingParKeys.has('start.par')
      ? 'start.par'
      : (esrDir ? `${esrDir}/${fileStem(esrPath)}.par` : `${fileStem(esrPath)}.par`);
    const usedForNew = new Set<string>([...used, ...existingParKeys]);
    const picked = claimUniquePath(baseCandidate, usedForNew, '.par');
    used.add(pathKey(picked));
    results[i] = picked;
  }

  return results.map((p) => p ?? 'start.par');
}

export function matchParForEsr(
  esrPath: string,
  pars: readonly string[],
  singleSpectrum: boolean,
  usedParKeys?: Set<string>,
  allFolderEsrs: readonly string[] = [esrPath],
): string {
  if (singleSpectrum) {
    return matchParsForEsrList([esrPath], pars, allFolderEsrs, usedParKeys)[0];
  }
  const used = usedParKeys ?? new Set<string>();
  const esrDir = parentDir(esrPath);
  const esrDirLower = esrDir.toLowerCase();
  const targetStem = fileStem(esrPath).toLowerCase();
  const knownEsrDirStems = new Set<string>();
  for (const e of allFolderEsrs) {
    if (e.trim()) knownEsrDirStems.add(dirStemKey(e));
  }
  knownEsrDirStems.add(dirStemKey(esrPath));

  const isLocallyOwnedByOtherEsr = (parPath: string): boolean => {
    const pDir = parentDir(parPath).toLowerCase();
    if (pDir === esrDirLower) return false;
    return knownEsrDirStems.has(dirStemKey(parPath));
  };

  const sameDir = sortNaturally(
    pars.filter((p) => parentDir(p).toLowerCase() === esrDirLower && fileStem(p).toLowerCase() === targetStem),
  ).find((p) => !used.has(pathKey(p)));
  if (sameDir) {
    used.add(pathKey(sameDir));
    return sameDir;
  }

  const sameStemFolderCount = allFolderEsrs.filter((e) => fileStem(e).toLowerCase() === targetStem).length;
  const unownedExact = sortNaturally(
    pars.filter(
      (p) => fileStem(p).toLowerCase() === targetStem
        && !used.has(pathKey(p))
        && !isLocallyOwnedByOtherEsr(p),
    ),
  );
  if (unownedExact.length === 1 && sameStemFolderCount <= 1) {
    used.add(pathKey(unownedExact[0]));
    return unownedExact[0];
  }

  const baseCandidate = esrDir ? `${esrDir}/${fileStem(esrPath)}.par` : `${fileStem(esrPath)}.par`;
  const usedForNew = new Set<string>([...used, ...pars.map(pathKey)]);
  const picked = claimUniquePath(baseCandidate, usedForNew, '.par');
  used.add(pathKey(picked));
  return picked;
}

export function collectUsedParKeys(tasks: readonly NamTask[]): Set<string> {
  const used = new Set<string>();
  for (const task of tasks) {
    for (const sp of task.spectra) {
      if (sp.parIn.trim()) used.add(pathKey(sp.parIn));
    }
  }
  return used;
}

export function collectUsedOutputKeys(tasks: readonly NamTask[]): Set<string> {
  const used = new Set<string>();
  for (const task of tasks) {
    if (task.odfIn.trim()) used.add(pathKey(task.odfIn));
    if (task.odfOut.trim()) used.add(pathKey(task.odfOut));
    for (const sp of task.spectra) {
      if (sp.parIn.trim()) used.add(pathKey(sp.parIn));
      if (sp.specIn.trim()) used.add(pathKey(sp.specIn));
      if (sp.parOut.trim()) used.add(pathKey(sp.parOut));
      if (sp.specOut.trim()) used.add(pathKey(sp.specOut));
    }
  }
  return used;
}

const GENERATED_SUBFOLDER_PAR_RE = /^(?:task\d+\/start(?:_\d+)?\.par|(?:task\d+\/)?params\/spec_\d+(?:_\d+)?\.par)$/i;

function buildOdfOutput(layout: OutputLayout, taskIndex: number, totalTasks: number, usedKeys: Set<string>): string {
  if (layout === 'subfolders') {
    const raw = totalTasks > 1
      ? `task${taskIndex + 1}/ODFres.par`
      : 'Result_ODF/ODFres.par';
    return claimUniquePath(raw, usedKeys, '.par');
  }
  const taskTag = totalTasks > 1 ? `_t${taskIndex + 1}` : '';
  return claimUniquePath(`ODFres${taskTag}.par`, usedKeys, '.par');
}

function buildSpectrumOutputs(
  sp: Pick<NamSpectrum, 'specIn' | 'parIn'>,
  layout: OutputLayout,
  taskIndex: number,
  totalTasks: number,
  taskSpectraCount: number,
  totalSpectra: number,
  specIndex: number,
  usedKeys: Set<string>,
): { parOut: string; specOut: string } {
  const taskTag = totalTasks > 1 ? `_t${taskIndex + 1}` : '';
  const stem = fileStem(sp.specIn || sp.parIn || `spec_${specIndex + 1}`);
  let parOutRaw: string;
  let specOutRaw: string;
  if (layout === 'subfolders') {
    if (totalTasks > 1) {
      const dir = `task${taskIndex + 1}`;
      if (taskSpectraCount === 1) {
        parOutRaw = `${dir}/result.par`;
        specOutRaw = `${dir}/result.dat`;
      } else {
        parOutRaw = `${dir}/Result_params/spec_${specIndex + 1}.par`;
        specOutRaw = `${dir}/Result_data/spec_${specIndex + 1}.dat`;
      }
    } else {
      parOutRaw = `Result_params/spec_${specIndex + 1}.par`;
      specOutRaw = `Result_data/spec_${specIndex + 1}.dat`;
    }
  } else if (totalTasks === 1 && totalSpectra === 1) {
    parOutRaw = 'res.par';
    specOutRaw = 'res.dat';
  } else {
    parOutRaw = `${stem}${taskTag}_res.par`;
    specOutRaw = `${stem}${taskTag}_res.dat`;
  }
  return {
    parOut: claimUniquePath(parOutRaw, usedKeys, '.par'),
    specOut: claimUniquePath(specOutRaw, usedKeys, '.dat'),
  };
}

export function suggestNewParIn(params: {
  layout: OutputLayout;
  taskIndex: number;
  totalTasks: number;
  taskSpectraCount: number;
  specIndex: number;
  specIn: string;
  usedKeys: Set<string>;
}): string {
  const { layout, taskIndex, totalTasks, taskSpectraCount, specIndex, specIn, usedKeys } = params;
  let raw: string;
  if (layout === 'subfolders') {
    if (totalTasks > 1) {
      raw = taskSpectraCount === 1
        ? `task${taskIndex + 1}/start.par`
        : `task${taskIndex + 1}/params/spec_${specIndex + 1}.par`;
    } else {
      raw = `params/spec_${specIndex + 1}.par`;
    }
  } else if (totalTasks === 1 && taskSpectraCount === 1) {
    raw = 'start.par';
  } else if (specIn.trim()) {
    const dir = parentDir(specIn);
    raw = dir ? `${dir}/${fileStem(specIn)}.par` : `${fileStem(specIn)}.par`;
  } else if (totalTasks > 1 && taskSpectraCount === 1) {
    raw = `task${taskIndex + 1}.par`;
  } else {
    raw = `spec_${specIndex + 1}.par`;
  }
  return claimUniquePath(raw, usedKeys, '.par');
}

export function assignOutputsForNewTask(
  existingTasks: readonly NamTask[],
  newTask: NamTask,
  layout: OutputLayout,
): NamTask {
  const usedKeys = collectUsedOutputKeys(existingTasks);
  if (newTask.odfIn.trim()) usedKeys.add(pathKey(newTask.odfIn));
  for (const sp of newTask.spectra) {
    if (sp.parIn.trim()) usedKeys.add(pathKey(sp.parIn));
    if (sp.specIn.trim()) usedKeys.add(pathKey(sp.specIn));
  }
  const taskIndex = existingTasks.length;
  const totalTasks = existingTasks.length + 1;
  const totalSpectra = existingTasks.reduce((sum, tk) => sum + tk.spectra.length, 0) + newTask.spectra.length;
  const odfOut = buildOdfOutput(layout, taskIndex, totalTasks, usedKeys);
  const spectra = newTask.spectra.map((sp, si) => ({
    ...sp,
    ...buildSpectrumOutputs(sp, layout, taskIndex, totalTasks, newTask.spectra.length, totalSpectra, si, usedKeys),
  }));
  return {
    ...newTask,
    index: taskIndex + 1,
    odfOut,
    spectra,
  };
}

export function assignOutputsForNewSpectrum(
  allTasks: readonly NamTask[],
  taskIndex: number,
  newSpectrum: NamSpectrum,
  layout: OutputLayout,
): NamSpectrum {
  const usedKeys = collectUsedOutputKeys(allTasks);
  if (newSpectrum.parIn.trim()) usedKeys.add(pathKey(newSpectrum.parIn));
  if (newSpectrum.specIn.trim()) usedKeys.add(pathKey(newSpectrum.specIn));
  const totalTasks = allTasks.length;
  const currentTaskSpectra = allTasks[taskIndex]?.spectra.length ?? 0;
  const totalSpectra = allTasks.reduce((sum, tk) => sum + tk.spectra.length, 0) + 1;
  const specIndex = currentTaskSpectra;
  return {
    ...newSpectrum,
    ...buildSpectrumOutputs(newSpectrum, layout, taskIndex, totalTasks, currentTaskSpectra + 1, totalSpectra, specIndex, usedKeys),
  };
}

export function applyOutputLayoutWithSources(
  tasks: readonly NamTask[],
  layout: OutputLayout,
  existingPaths?: ReadonlySet<string>,
  prevParSources: Readonly<ParSourceMap> = {},
  allowRehomeExisting = true,
  prevSlotSources?: readonly (readonly string[])[],
): { tasks: NamTask[]; parSources: ParSourceMap; slotSources: SlotParSources } {
  const totalTasks = tasks.length;
  const totalSpectra = tasks.reduce((sum, t) => sum + t.spectra.length, 0);

  const specInCounts = new Map<string, number>();
  const parInCounts = new Map<string, number>();
  for (const task of tasks) {
    for (const sp of task.spectra) {
      if (sp.specIn.trim()) {
        const k = pathKey(sp.specIn);
        specInCounts.set(k, (specInCounts.get(k) ?? 0) + 1);
      }
      if (sp.parIn.trim()) {
        const k = pathKey(sp.parIn);
        parInCounts.set(k, (parInCounts.get(k) ?? 0) + 1);
      }
    }
  }

  // First determine input parIn paths: re-home planned/shared PARs cleanly for subfolder/flat styles
  // while preserving each spectrum's original PAR model source (N1/N1b) and never hijacking unrelated
  // existing files on disk when generating new PAR paths (N2/N2b).
  const knowsExisting = existingPaths !== undefined;
  const usedParKeys = new Set<string>();
  const reservedForNew = new Set<string>(existingPaths ?? []);
  const nextParSources: ParSourceMap = {};
  const nextSlotSources: SlotParSources = tasks.map((task) => task.spectra.map(() => ''));
  const resolvedParIns: string[][] = tasks.map((task) => task.spectra.map(() => ''));
  const rehomeOrigins: string[][] = tasks.map((task) => task.spectra.map(() => ''));

  for (let ti = 0; ti < tasks.length; ti += 1) {
    const task = tasks[ti];
    for (let si = 0; si < task.spectra.length; si += 1) {
      const sp = task.spectra[si];
      const trimmedPar = sp.parIn.trim();
      const parKey = trimmedPar ? pathKey(trimmedPar) : '';
      const rawParExists = trimmedPar !== '' && (knowsExisting ? existingPaths.has(parKey) : true);
      const trackedSource = (prevSlotSources?.[ti]?.[si] ?? (parKey ? prevParSources[parKey] : ''))?.trim() ?? '';
      const isPlannedDiskConflict = Boolean(trackedSource && rawParExists && parKey && pathKey(trackedSource) !== parKey);
      const parExists = rawParExists && !isPlannedDiskConflict;
      const sharedSpec = sp.specIn.trim() !== '' && (specInCounts.get(pathKey(sp.specIn)) ?? 0) > 1;
      const sharedPar = trimmedPar !== '' && (parInCounts.get(parKey) ?? 0) > 1;
      const alreadyAtTaskStart = parKey === pathKey(`task${ti + 1}/start.par`);
      const rehomeMultiSingle = layout === 'subfolders'
        && totalTasks > 1
        && task.spectra.length === 1
        && (
          !parExists
          || (allowRehomeExisting && (!alreadyAtTaskStart || sharedPar) && (sharedSpec || sharedPar))
        );
      const rehomeSubfolderPlanned = layout === 'subfolders' && !parExists;
      const rehomeFlatGenerated = layout === 'flat' && !parExists && (isPlannedDiskConflict || GENERATED_SUBFOLDER_PAR_RE.test(normalizeRelPath(trimmedPar)));

      if (!rehomeMultiSingle && !rehomeSubfolderPlanned && !rehomeFlatGenerated && trimmedPar) {
        resolvedParIns[ti][si] = sp.parIn;
        usedParKeys.add(parKey);
        reservedForNew.add(parKey);
        if (!parExists && trackedSource) {
          nextSlotSources[ti][si] = trackedSource;
          nextParSources[parKey] = trackedSource;
        }
      } else if (parExists && knowsExisting && trimmedPar) {
        rehomeOrigins[ti][si] = sp.parIn;
      } else if (trackedSource) {
        rehomeOrigins[ti][si] = trackedSource;
      }
    }
  }

  for (let ti = 0; ti < tasks.length; ti += 1) {
    const task = tasks[ti];
    for (let si = 0; si < task.spectra.length; si += 1) {
      if (resolvedParIns[ti][si]) continue;
      const sp = task.spectra[si];
      const origin = rehomeOrigins[ti][si];
      if (
        layout === 'flat'
        && origin
        && knowsExisting
        && existingPaths.has(pathKey(origin))
        && !usedParKeys.has(pathKey(origin))
      ) {
        resolvedParIns[ti][si] = origin;
        usedParKeys.add(pathKey(origin));
        reservedForNew.add(pathKey(origin));
        continue;
      }
      const generatedPar = suggestNewParIn({
        layout,
        taskIndex: ti,
        totalTasks,
        taskSpectraCount: task.spectra.length,
        specIndex: si,
        specIn: sp.specIn,
        usedKeys: reservedForNew,
      });
      resolvedParIns[ti][si] = generatedPar;
      usedParKeys.add(pathKey(generatedPar));
      if (origin) {
        nextSlotSources[ti][si] = origin;
        nextParSources[pathKey(generatedPar)] = origin;
      }
    }
  }

  const usedKeys = new Set<string>();
  for (let ti = 0; ti < tasks.length; ti += 1) {
    const task = tasks[ti];
    if (task.odfIn.trim()) usedKeys.add(pathKey(task.odfIn));
    for (let si = 0; si < task.spectra.length; si += 1) {
      const sp = task.spectra[si];
      if (resolvedParIns[ti][si].trim()) usedKeys.add(pathKey(resolvedParIns[ti][si]));
      if (sp.specIn.trim()) usedKeys.add(pathKey(sp.specIn));
    }
  }

  const nextTasks = tasks.map((task, ti) => {
    const odfOut = buildOdfOutput(layout, ti, totalTasks, usedKeys);
    const spectra: NamSpectrum[] = task.spectra.map((sp, si) => {
      const parIn = resolvedParIns[ti][si];
      return {
        ...sp,
        parIn,
        ...buildSpectrumOutputs({ specIn: sp.specIn, parIn }, layout, ti, totalTasks, task.spectra.length, totalSpectra, si, usedKeys),
      };
    });
    return {
      ...task,
      index: ti + 1,
      odfOut,
      spectra,
    };
  });

  return { tasks: nextTasks, parSources: nextParSources, slotSources: nextSlotSources };
}

export function applyOutputLayout(
  tasks: readonly NamTask[],
  layout: OutputLayout,
  existingPaths?: ReadonlySet<string>,
): NamTask[] {
  return applyOutputLayoutWithSources(tasks, layout, existingPaths).tasks;
}

export function duplicateTaskForBuilder(params: {
  tasks: readonly NamTask[];
  activeTaskIndex: number;
  layout: OutputLayout;
  existingPaths: ReadonlySet<string>;
  parSources: Readonly<ParSourceMap>;
  slotSources?: readonly (readonly string[])[];
  parSourceMode: ParSourceMode;
}): { tasks: NamTask[]; parSources: ParSourceMap; slotSources: SlotParSources } {
  const { tasks, activeTaskIndex, layout, existingPaths, parSources, slotSources, parSourceMode } = params;
  const baseSlotSources: SlotParSources = tasks.map((tk, ti) =>
    tk.spectra.map((sp, si) => {
      const explicit = slotSources?.[ti]?.[si]?.trim();
      if (explicit) return explicit;
      const k = sp.parIn.trim() ? pathKey(sp.parIn) : '';
      return k ? (parSources[k] ?? '') : '';
    }),
  );
  const activeTask = tasks[activeTaskIndex];
  if (!activeTask || tasks.length >= MAX_NAM_TASKS) {
    return { tasks: structuredClone([...tasks]), parSources: { ...parSources }, slotSources: baseSlotSources };
  }
  const copy = structuredClone(activeTask);
  const usedForNew = new Set<string>([...collectUsedParKeys(tasks), ...existingPaths]);
  const nextParSources: ParSourceMap = { ...parSources };
  const dupRowSources: string[] = copy.spectra.map(() => '');
  const nextIdx = tasks.length;
  const totalTasks = tasks.length + 1;

  copy.spectra.forEach((sp, si) => {
    const trimmedPar = sp.parIn.trim();
    const parKey = trimmedPar ? pathKey(trimmedPar) : '';
    const rawParExists = trimmedPar !== '' && existingPaths.has(parKey);
    const trackedSource = baseSlotSources[activeTaskIndex]?.[si]?.trim() ?? '';
    const isConflict = Boolean(trackedSource && rawParExists && parKey && pathKey(trackedSource) !== parKey);
    const parExists = rawParExists && !isConflict;
    const originSource = parExists ? trimmedPar : trackedSource;

    if (!parExists) {
      if (layout === 'subfolders') {
        sp.parIn = suggestNewParIn({
          layout: 'subfolders',
          taskIndex: nextIdx,
          totalTasks,
          taskSpectraCount: copy.spectra.length,
          specIndex: si,
          specIn: sp.specIn,
          usedKeys: usedForNew,
        });
      } else {
        sp.parIn = claimUniquePath(trimmedPar || `task${nextIdx + 1}.par`, usedForNew, '.par');
      }
      if (originSource) {
        dupRowSources[si] = originSource;
        nextParSources[pathKey(sp.parIn)] = originSource;
      }
    } else if (layout === 'subfolders' && copy.spectra.length === 1 && parSourceMode !== 'none') {
      sp.parIn = suggestNewParIn({
        layout: 'subfolders',
        taskIndex: nextIdx,
        totalTasks,
        taskSpectraCount: 1,
        specIndex: si,
        specIn: sp.specIn,
        usedKeys: usedForNew,
      });
      if (originSource) {
        dupRowSources[si] = originSource;
        nextParSources[pathKey(sp.parIn)] = originSource;
      }
    }
  });

  const nextTasks = [...tasks, assignOutputsForNewTask(tasks, copy, layout)];
  return { tasks: nextTasks, parSources: nextParSources, slotSources: [...baseSlotSources, dupRowSources] };
}

export function detectOutputLayout(nam: NamFile | null): OutputLayout {
  if (!nam?.tasks?.length) return 'flat';
  const hasSubfolder = nam.tasks.some((t) =>
    normalizeRelPath(t.odfOut).includes('/')
    || t.spectra.some((s) => normalizeRelPath(s.parOut).includes('/') || normalizeRelPath(s.specOut).includes('/')),
  );
  return hasSubfolder ? 'subfolders' : 'flat';
}

export function detectInitialMode(nam: NamFile | null, scan: InitScan | null): BuilderMode {
  if (nam?.tasks?.length) {
    if (nam.tasks.length > 1) return 'multi';
    if ((nam.tasks[0]?.spectra?.length ?? 0) > 1) return 'series';
    return 'single';
  }
  const spectraCount = scan?.spectra?.length ?? 0;
  if (spectraCount > 1) return 'series';
  return 'single';
}

export function buildPresetWithSources(
  mode: 'single' | 'series' | 'multi',
  scan: InitScan | null,
  selectedEsr: readonly string[],
  layout: OutputLayout,
  odfType = 0,
): { tasks: NamTask[]; parSources: ParSourceMap; slotSources: SlotParSources } {
  const esrList = sortNaturally(selectedEsr.length ? selectedEsr : (scan?.spectra ?? []));
  const pars = sortNaturally(scan?.pars ?? []);
  const existingDisk = new Set<string>([
    ...(scan?.spectra ?? []),
    ...(scan?.pars ?? []),
    ...(scan?.odfs ?? []),
  ].map(pathKey));
  const odfIn = suggestOdfIn(scan);
  const allFolderEsrs = sortNaturally(scan?.spectra ?? []);

  if (mode === 'single') {
    const specIn = esrList[0] ?? '';
    const parIn = specIn
      ? matchParsForEsrList([specIn], pars, allFolderEsrs)[0]
      : (pars[0] ?? claimUniquePath('start.par', new Set(existingDisk), '.par'));
    return applyOutputLayoutWithSources([{
      index: 1,
      odfIn,
      odfOut: 'ODFres.par',
      spectra: [{ parIn, parOut: 'res.par', specIn, specOut: 'res.dat', odfType }],
    }], layout, existingDisk);
  }

  if (mode === 'series') {
    const chosen = esrList.slice(0, MAX_NAM_SPECTRA);
    let spectra: NamSpectrum[];
    if (chosen.length >= 2) {
      const matchedPars = matchParsForEsrList(chosen, pars, allFolderEsrs);
      spectra = chosen.map((specIn, i) => ({
        parIn: matchedPars[i],
        parOut: '',
        specIn,
        specOut: '',
        odfType,
      }));
    } else if (chosen.length === 1) {
      const used = new Set<string>();
      const firstPar = matchParsForEsrList([chosen[0]], pars, allFolderEsrs, used)[0];
      const usedForNew = new Set<string>([...used, ...existingDisk]);
      const secondPar = claimUniquePath('spec_2.par', usedForNew, '.par');
      spectra = [
        { parIn: firstPar, parOut: '', specIn: chosen[0], specOut: '', odfType },
        { parIn: secondPar, parOut: '', specIn: '', specOut: '', odfType },
      ];
    } else {
      const usedForNew = new Set<string>(existingDisk);
      const firstPar = pars[0] ?? claimUniquePath('spec_1.par', usedForNew, '.par');
      usedForNew.add(pathKey(firstPar));
      const secondPar = claimUniquePath('spec_2.par', usedForNew, '.par');
      spectra = [
        { parIn: firstPar, parOut: '', specIn: '', specOut: '', odfType },
        { parIn: secondPar, parOut: '', specIn: '', specOut: '', odfType },
      ];
    }
    return applyOutputLayoutWithSources([{
      index: 1,
      odfIn,
      odfOut: '',
      spectra,
    }], layout, existingDisk);
  }

  // mode === 'multi': each selected ESR becomes its own task (up to MAX_NAM_TASKS).
  // When only 0 or 1 ESR exists in the folder, create 2 distinct tasks so the preset is immediately useful.
  const chosen = esrList.slice(0, MAX_NAM_TASKS);
  let tasks: NamTask[];
  if (chosen.length >= 2) {
    const matchedPars = matchParsForEsrList(chosen, pars, allFolderEsrs);
    tasks = chosen.map((specIn, ti) => ({
      index: ti + 1,
      odfIn,
      odfOut: '',
      spectra: [{
        parIn: matchedPars[ti],
        parOut: '',
        specIn,
        specOut: '',
        odfType,
      }],
    }));
  } else if (chosen.length === 1) {
    const used = new Set<string>();
    const firstPar = matchParsForEsrList([chosen[0]], pars, allFolderEsrs, used)[0];
    const usedForNew = new Set<string>([...used, ...existingDisk]);
    const secondPar = claimUniquePath('task2.par', usedForNew, '.par');
    tasks = [
      {
        index: 1,
        odfIn,
        odfOut: '',
        spectra: [{ parIn: firstPar, parOut: '', specIn: chosen[0], specOut: '', odfType }],
      },
      {
        index: 2,
        odfIn,
        odfOut: '',
        spectra: [{ parIn: secondPar, parOut: '', specIn: chosen[0], specOut: '', odfType }],
      },
    ];
  } else {
    const usedForNew = new Set<string>(existingDisk);
    const firstPar = pars[0] ?? claimUniquePath('task1.par', usedForNew, '.par');
    usedForNew.add(pathKey(firstPar));
    const secondPar = claimUniquePath('task2.par', usedForNew, '.par');
    tasks = [
      {
        index: 1,
        odfIn,
        odfOut: '',
        spectra: [{ parIn: firstPar, parOut: '', specIn: '', specOut: '', odfType }],
      },
      {
        index: 2,
        odfIn,
        odfOut: '',
        spectra: [{ parIn: secondPar, parOut: '', specIn: '', specOut: '', odfType }],
      },
    ];
  }
  return applyOutputLayoutWithSources(tasks, layout, existingDisk);
}

export function buildPresetTasks(
  mode: 'single' | 'series' | 'multi',
  scan: InitScan | null,
  selectedEsr: readonly string[],
  layout: OutputLayout,
  odfType = 0,
): NamTask[] {
  return buildPresetWithSources(mode, scan, selectedEsr, layout, odfType).tasks;
}

export type PlannedCreation = {
  path: string;
  kind: 'par' | 'odf';
  sourcePar?: string;
};

export type BuilderValidation = {
  valid: boolean;
  errors: string[];
  plannedCreates: PlannedCreation[];
  missingParCount: number;
  unsourcedMissingParCount: number;
  missingOdfCount: number;
};

export function validateBuilderState(params: {
  tasks: readonly NamTask[];
  namFilename: string;
  existingPaths: ReadonlySet<string>;
  parSourceMode: ParSourceMode;
  parTemplatePath: string;
  parSources?: Readonly<ParSourceMap>;
  slotSources?: readonly (readonly string[])[];
  strings: NamBuilderStrings;
}): BuilderValidation {
  const { tasks, namFilename, existingPaths, parSourceMode, parTemplatePath, parSources, slotSources, strings } = params;
  const errors: string[] = [];
  const plannedMap = new Map<string, PlannedCreation>();
  const addError = (msg: string) => {
    if (!errors.includes(msg)) errors.push(msg);
  };

  const trimmedNam = namFilename.trim();
  if (!trimmedNam || /[/\\]|\.\./.test(trimmedNam)) {
    addError(strings.errNamFilename);
  }
  const normalizedNam = ensureNamExtension(trimmedNam);

  if (tasks.length === 0) {
    addError(strings.errNeedTask);
  } else if (tasks.length > MAX_NAM_TASKS) {
    addError(strings.errMaxTasks);
  }

  const slotMappedSource = (ti: number, si: number, parKey: string): string => {
    if (parSourceMode !== 'template') return '';
    const bySlot = slotSources?.[ti]?.[si]?.trim();
    if (bySlot) return bySlot;
    return parKey ? (parSources?.[parKey]?.trim() ?? '') : '';
  };

  const outputKeys = new Set<string>();
  const inputKeys = new Set<string>([pathKey(normalizedNam)]);
  let hasAnyExistingParInTasks = false;
  let missingParCount = 0;
  let unsourcedMissingParCount = 0;
  let missingOdfCount = 0;

  tasks.forEach((task, ti) => {
    task.spectra.forEach((sp, si) => {
      const k = sp.parIn.trim() ? pathKey(sp.parIn) : '';
      if (!k || !existingPaths.has(k)) return;
      const mapped = slotMappedSource(ti, si, k);
      if (mapped && pathKey(mapped) !== k) return; // conflicted planned PAR is NOT a valid existing PAR
      hasAnyExistingParInTasks = true;
    });
  });

  for (let ti = 0; ti < tasks.length; ti += 1) {
    const task = tasks[ti];
    if (!task.odfIn.trim() || !task.odfOut.trim()) {
      addError(strings.errEmptyPath);
    }
    if (task.spectra.length === 0) {
      addError(strings.errNeedSpectrum);
    } else if (task.spectra.length > MAX_NAM_SPECTRA) {
      addError(strings.errMaxSpectra);
    }

    if (task.odfIn.trim()) {
      const k = pathKey(task.odfIn);
      inputKeys.add(k);
      if (!existingPaths.has(k)) {
        const prev = plannedMap.get(k);
        if (prev && prev.kind !== 'odf') {
          addError(`${strings.errDuplicateNewPar} ${task.odfIn}`);
        } else if (!prev) {
          plannedMap.set(k, { path: normalizeRelPath(task.odfIn), kind: 'odf' });
          missingOdfCount += 1;
        }
      }
    }
    if (task.odfOut.trim()) {
      const k = pathKey(task.odfOut);
      if (outputKeys.has(k)) addError(`${strings.errDuplicateOutput} ${task.odfOut}`);
      outputKeys.add(k);
    }

    const baseParIn = task.spectra[0]?.parIn.trim() ?? '';
    const baseParKey = baseParIn ? pathKey(baseParIn) : '';
    const baseMapped = slotMappedSource(ti, 0, baseParKey);
    const baseIsConflict = Boolean(baseParKey && existingPaths.has(baseParKey) && baseMapped && pathKey(baseMapped) !== baseParKey);
    const taskHasOwnBase = Boolean(
      baseParKey && !baseIsConflict && (
        existingPaths.has(baseParKey)
        || (Boolean(baseMapped) && existingPaths.has(pathKey(baseMapped)))
      ),
    );

    for (let si = 0; si < task.spectra.length; si += 1) {
      const sp = task.spectra[si];
      if (!sp.parIn.trim() || !sp.specIn.trim() || !sp.parOut.trim() || !sp.specOut.trim()) {
        addError(strings.errEmptyPath);
      }
      if (sp.specIn.trim()) {
        const k = pathKey(sp.specIn);
        inputKeys.add(k);
        if (!existingPaths.has(k)) {
          addError(`${strings.errMissingSpec} ${sp.specIn}`);
        }
      }
      if (sp.parIn.trim()) {
        const k = pathKey(sp.parIn);
        inputKeys.add(k);
        const mappedSrc = slotMappedSource(ti, si, k);
        if (existingPaths.has(k)) {
          if (mappedSrc && pathKey(mappedSrc) !== k) {
            addError(`${strings.errPlannedParExists} ${sp.parIn}`);
          }
        } else if (parSourceMode === 'none') {
          addError(`${strings.errMissingPar} ${sp.parIn}`);
        } else if (plannedMap.has(k)) {
          addError(`${strings.errDuplicateNewPar} ${sp.parIn}`);
        } else {
          const hasValidSource = Boolean(mappedSrc && existingPaths.has(pathKey(mappedSrc)));
          plannedMap.set(k, {
            path: normalizeRelPath(sp.parIn),
            kind: 'par',
            sourcePar: hasValidSource ? mappedSrc : undefined,
          });
          missingParCount += 1;
          if (!hasValidSource && !(si > 0 && taskHasOwnBase)) {
            unsourcedMissingParCount += 1;
          }
        }
      }
      for (const out of [sp.parOut, sp.specOut]) {
        if (!out.trim()) continue;
        const k = pathKey(out);
        if (outputKeys.has(k)) addError(`${strings.errDuplicateOutput} ${out}`);
        outputKeys.add(k);
      }
    }
  }

  for (const outKey of outputKeys) {
    if (inputKeys.has(outKey)) {
      addError(`${strings.errOutputOverwritesInput} ${outKey}`);
    }
  }

  if (unsourcedMissingParCount > 0 && parSourceMode === 'template' && !parTemplatePath.trim() && !hasAnyExistingParInTasks) {
    addError(strings.errNeedTemplate);
  }

  return {
    valid: errors.length === 0,
    errors,
    plannedCreates: Array.from(plannedMap.values()),
    missingParCount,
    unsourcedMissingParCount,
    missingOdfCount,
  };
}

export function formatNamPreviewFallback(tasks: readonly NamTask[]): string {
  const quote = (value: string) => `'${value.replaceAll("'", "''")}'`;
  const lines: string[] = [];
  tasks.forEach((task, index) => {
    lines.push(String(index + 1));
    lines.push(`${quote(task.odfIn)}, ${quote(task.odfOut)}, ${task.spectra.length}`);
    for (const sp of task.spectra) {
      lines.push(`${quote(sp.parIn)}, ${quote(sp.parOut)}, ${quote(sp.specIn)}, ${quote(sp.specOut)}, ${sp.odfType}`);
    }
  });
  lines.push('end');
  return lines.join('\n');
}
