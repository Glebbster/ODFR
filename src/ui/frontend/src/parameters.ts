import type { Inheritance, NamFile, OdfFile, Param, ParFile, Site, TaskInputs } from './api';
import { normalizePower10Input } from './parameterFormat';

export const FLAGS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15, 91, 92, 93, 94, 95];
export type TensorKey = 'g' | 'a' | 'd' | 'w';
export type Symmetry = 'iso' | 'axial' | 'rhombic';

export function tensorSymmetry(kind: TensorKey, mode: Symmetry, values: Param[]): Param[] {
  const x = values[0];
  const base = x.flag;
  const relative = base >= 10 && base <= 15;
  const independent = [3, 4, 5, 13, 14, 15].includes(base) ? (relative ? 10 : 0) : base;
  if (mode === 'rhombic') {
    return values.map((value) => [3, 4, 5, 13, 14, 15].includes(value.flag)
      ? { ...value, flag: independent } : value);
  }
  const link = relative ? 10 : 0;
  const z = values[2];
  return [
    { ...x, flag: independent },
    { value: x.value, flag: (mode === 'iso' || kind === 'w' ? 5 : 4) + link },
    mode === 'iso' ? { value: x.value, flag: 5 + link }
      : { ...z, flag: [3, 4, 5, 13, 14, 15].includes(z.flag) ? independent : z.flag },
  ];
}

export function inheritedValue<T>(path: string, value: T, firstValue: T | undefined, inheritance: Inheritance): T {
  return inheritance[path] ? firstValue ?? value : value;
}

export function independent(value: Param, firstValue?: Param): Param {
  if (value.flag < 0 || value.flag > 5) return value;
  return { value: firstValue?.value ?? value.value, flag: value.flag + 10 };
}

export function updateSpin(site: Site, in2: number) {
  site.in2 = in2;
  if (in2 > 0) {
    if (site.basis[4] === 0) site.basis[4] = in2;
    if (site.nstep === 0) site.nstep = 1000;
  }
}

export function parseNumericDraft(text: string, integer = false, min?: number, max?: number): number | undefined {
  const normalized = normalizePower10Input(text).replace(/[dD]/, 'e');
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(normalized)) return undefined;
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed) || (integer && !Number.isInteger(parsed))) return undefined;
  if ((min !== undefined && parsed < min) || (max !== undefined && parsed > max)) return undefined;
  return parsed;
}

export function appendSite(prototype: Site, duplicate: boolean): Site {
  const site = structuredClone(prototype);
  site.siteType = 0;
  site.content = { value: 0, flag: 0 };
  if (!duplicate) {
    site.in2 = 0;
    site.addNuclei = [];
    site.a = site.a.map(() => ({ value: 0, flag: 0 }));
    site.shift = { value: 0, flag: 0 };
    site.phase = { value: 0, flag: 0 };
  }
  return site;
}

const SINGLE_PARAM_KEYS = ['shift', 'phase', 'content', 'gib0', 'gib2', 'gibX', 'lbg', 'lbl'] as const;
const ARRAY_PARAM_KEYS = [
  'w', 'g', 'a', 'magTilt', 'd', 'diffTilt', 'pm', 'jumps', 'pot1', 'pot2', 'lib1', 'lib2', 'angles',
] as const;

function withResultValue(current: Param, result: Param | undefined): Param {
  if (!result || !Number.isFinite(result.value) || result.value === current.value) return current;
  return { ...current, value: result.value };
}

export function effectiveOdfInput(
  par: ParFile | null, first: ParFile | null | undefined, inheritance: Inheritance | undefined, odfType?: number,
): ParFile | null {
  if (!par || !first || par === first || !inheritance || odfType === undefined || odfType > 1) return par;
  const sites = par.sites.map((site, index) => {
    const source = first.sites[index];
    if (!source) return site;
    const prefix = `sites.${index}.`;
    const potential = (key: 'pot1' | 'pot2') => site[key].map((param, i) => (
      param.flag < 10 && inheritance[`${prefix}${key}.${i}.value`]
        ? withResultValue(param, source[key][i])
        : param
    ));
    const pot1 = potential('pot1');
    const pot2 = potential('pot2');
    const siteType = par.keyIparm === 0 && inheritance[`${prefix}siteType`] ? source.siteType : site.siteType;
    if (siteType === site.siteType && pot1.every((param, i) => param === site.pot1[i]) &&
        pot2.every((param, i) => param === site.pot2[i])) return site;
    return { ...site, siteType, pot1, pot2 };
  });
  return sites.some((site, i) => site !== par.sites[i]) ? { ...par, sites } : par;
}

export function odfCoefficientOrder(odf: OdfFile): 1 | 2 {
  return odf.odfType >= 2 && (odf.control === 4 || (odf.odfType === 3 && odf.control !== 3)) ? 1 : 2;
}

export function promoteResultValues<T extends TaskInputs>(
  taskDraft: T, resultPars: readonly (ParFile | null)[] | null | undefined, resultOdf?: OdfFile | null,
): T {
  const pars = taskDraft.pars.map((par, spectrumIndex) => {
    const result = resultPars?.[spectrumIndex];
    if (!par || !result) return par;
    return { ...par, sites: par.sites.map((site, siteIndex) => {
      const match = result.sites[siteIndex];
      if (!match) return site;
      const next = { ...site };
      for (const key of SINGLE_PARAM_KEYS) next[key] = withResultValue(site[key], match[key]);
      for (const key of ARRAY_PARAM_KEYS) {
        next[key] = site[key].map((param, index) => withResultValue(param, match[key][index]));
      }
      next.addNuclei = site.addNuclei?.map((nucleus, index) => ({
        ...nucleus,
        aPerp: withResultValue(nucleus.aPerp, match.addNuclei?.[index]?.aPerp),
        aPar: withResultValue(nucleus.aPar, match.addNuclei?.[index]?.aPar),
      })) ?? site.addNuclei;
      return next;
    }) };
  });
  const startOdf = taskDraft.odf;
  const odf = startOdf && resultOdf?.odfType === startOdf.odfType
    ? { ...startOdf, sites: startOdf.sites.map((site, index) => {
      const byRank = new Map(resultOdf.sites[index]?.rows?.map((row) => [row.rank, row.coefficients]));
      return { ...site, rows: site.rows?.map((row) => ({
        ...row,
        coefficients: row.coefficients.map((coefficient, j) => withResultValue(
          coefficient, byRank.get(row.rank)?.[j * odfCoefficientOrder(startOdf) / odfCoefficientOrder(resultOdf)],
        )),
      })) ?? site.rows };
    }) }
    : startOdf;
  return { ...taskDraft, pars, odf };
}

function remapSiteParams(site: Site, fn: (param: Param) => void) {
  for (const key of SINGLE_PARAM_KEYS) fn(site[key]);
  for (const key of ARRAY_PARAM_KEYS) {
    for (const param of site[key]) fn(param);
  }
  for (const nucleus of site.addNuclei ?? []) {
    fn(nucleus.aPerp);
    fn(nucleus.aPar);
  }
}

export function removeSiteAt(sites: Site[], index: number): Site[] {
  if (sites.length <= 1 || index < 0 || index >= sites.length) return sites;
  const removedSiteNumber = index + 1;
  const next = sites
    .filter((_, i) => i !== index)
    .map((site) => structuredClone(site));
  next.forEach((site, newIndex) => {
    if (newIndex === 0) {
      site.siteType = 0;
    } else if (site.siteType > 0) {
      if (site.siteType === removedSiteNumber) {
        site.siteType = 0;
      } else if (site.siteType > removedSiteNumber) {
        site.siteType -= 1;
      }
      if (site.siteType > next.length || site.siteType === newIndex + 1) {
        site.siteType = 0;
      }
    }
    remapSiteParams(site, (param) => {
      if (param.flag < 91 || param.flag > 95) return;
      const target = param.flag - 91;
      if (target === index) {
        param.flag = 0;
      } else if (target > index) {
        param.flag -= 1;
      }
      if (param.flag >= 91 && param.flag - 91 >= next.length) {
        param.flag = 0;
      }
    });
  });
  return next;
}

export function hasFitOutputs(nam: NamFile | null | undefined): boolean {
  if (!nam?.tasks.length) return false;
  return nam.tasks.every((task) => {
    if (!task.spectra.length) return false;
    const needOdfOut = task.spectra.some((sp) => sp.odfType >= 2);
    if (needOdfOut && !task.odfOut.trim()) return false;
    return task.spectra.every((sp) => sp.parOut.trim() !== '' && sp.specOut.trim() !== '');
  });
}

export function hasAllOutputPaths(nam: NamFile | null | undefined): boolean {
  if (!nam?.tasks.length) return false;
  return nam.tasks.every((task) => task.odfOut.trim() !== '' && task.spectra.every((sp) => sp.parOut.trim() !== '' && sp.specOut.trim() !== ''));
}

function fileStem(path: string): string {
  const base = path.trim().split(/[\\/]/).at(-1) ?? '';
  return base.replace(/\.[^.]+$/, '').trim();
}

const windowsVolume = /^(?:[a-z]:\/|\/\/[^/]+\/[^/]+(?:\/|$))/i;

function normalizedSlashes(path: string) {
  return path.replaceAll('\\', '/').replace(/^\/\/[?.]\/UNC\//i, '//').replace(/^\/\/[?.]\/(?=[a-z]:\/)/i, '');
}

function outputPathKey(path: string, dir: string): string {
  const value = normalizedSlashes(path.trim());
  if (!value) return '';
  const base = normalizedSlashes(dir);
  // Match workspace.Resolve: a Windows path needs a volume to be absolute.
  const volume = windowsVolume.test(base || value) ? windowsVolume : /^\//;
  const joined = !base || volume.test(value) ? value : `${base.replace(/\/+$/, '')}/${value.replace(/^\/+/, '')}`;
  const root = joined.match(volume)?.[0] ?? '';
  const parts: string[] = [];
  for (const part of joined.slice(root.length).split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (parts.length && parts.at(-1) !== '..') parts.pop();
      else if (!root) parts.push(part);
    } else {
      parts.push(part);
    }
  }
  return (root + parts.join('/')).toLowerCase();
}

export function fillMissingOutputPaths(nam: NamFile, dir = ''): void {
  const occupied = new Set<string>();
  const norm = (value: string) => outputPathKey(value, dir);
  const mark = (value: string) => {
    const key = norm(value);
    if (key) occupied.add(key);
  };
  for (const task of nam.tasks) {
    mark(task.odfIn);
    mark(task.odfOut);
    for (const sp of task.spectra) {
      mark(sp.parIn);
      mark(sp.parOut);
      mark(sp.specIn);
      mark(sp.specOut);
    }
  }
  const pickUnique = (base: string, ext: string): string => {
    let candidate = `${base}${ext}`;
    for (let suffix = 2; occupied.has(norm(candidate)); suffix += 1) {
      candidate = `${base}_${suffix}${ext}`;
    }
    mark(candidate);
    return candidate;
  };
  const totalSpectra = nam.tasks.reduce((sum, task) => sum + task.spectra.length, 0);
  const multiTask = nam.tasks.length > 1;
  nam.tasks.forEach((task, taskIndex) => {
    if (!task.odfOut.trim()) {
      task.odfOut = pickUnique(multiTask ? `ODFres_task${taskIndex + 1}` : 'ODFres', '.par');
    }
    task.spectra.forEach((sp, specIndex) => {
      const stem = fileStem(sp.specIn) || fileStem(sp.parIn);
      const base = totalSpectra === 1
        ? 'res'
        : stem
          ? `${stem}_res`
          : multiTask
            ? `task${taskIndex + 1}_res_${specIndex + 1}`
            : `res_${specIndex + 1}`;
      if (!sp.parOut.trim()) sp.parOut = pickUnique(base, '.par');
      if (!sp.specOut.trim()) sp.specOut = pickUnique(base, '.dat');
    });
  });
}
