import type { Language, OdfFile, Param, ParFile, Site } from './api';

type ChangeHit = {
  group: string;
  label: string;
};

function fmtNumber(value: number): string {
  if (!Number.isFinite(value)) return String(value);
  if (value === 0) return '0';
  const abs = Math.abs(value);
  if (abs >= 1e5 || abs < 1e-3) {
    return value.toExponential(3).replace(/\.?0+e/, 'e').replace('e+', 'e');
  }
  return Number(value.toPrecision(4)).toString();
}

function compareParam(
  prefix: string,
  group: string,
  name: string,
  prev: Param | undefined,
  next: Param | undefined,
  flagWord: string,
  hits: ChangeHit[],
) {
  if (!prev || !next) return;
  const valChanged = prev.value !== next.value;
  const flagChanged = prev.flag !== next.flag;
  if (!valChanged && !flagChanged) return;
  if (valChanged && !flagChanged) {
    hits.push({ group, label: `${prefix}${name}: ${fmtNumber(prev.value)} → ${fmtNumber(next.value)}` });
  } else if (flagChanged && !valChanged) {
    hits.push({ group, label: `${prefix}${name} (${flagWord} ${prev.flag} → ${next.flag})` });
  } else {
    hits.push({ group, label: `${prefix}${name}: ${fmtNumber(prev.value)} → ${fmtNumber(next.value)}` });
  }
}

function compareParamVec(
  prefix: string,
  group: string,
  names: readonly string[],
  prev: readonly Param[] | undefined,
  next: readonly Param[] | undefined,
  flagWord: string,
  hits: ChangeHit[],
) {
  const count = Math.max(prev?.length ?? 0, next?.length ?? 0);
  for (let i = 0; i < count; i++) {
    const itemName = names[i] ?? `${group}[${i + 1}]`;
    compareParam(prefix, group, itemName, prev?.[i], next?.[i], flagWord, hits);
  }
}

const PAR_SCALARS: readonly [keyof ParFile, string][] = [
  ['b0', 'B0'],
  ['fieldI', 'Fieldi'],
  ['fieldF', 'Fieldf'],
  ['nfld', 'NFLD'],
  ['kcontrol', 'Kcontrol'],
  ['iwflag', 'IWflag'],
  ['keyIparm', 'KeyIparm'],
  ['keyCov', 'KeyCov'],
  ['naver', 'NAVER'],
  ['keySpExp', 'KeySpExp'],
  ['keySpCalc', 'KeySpCalc'],
  ['shiftExp', 'ShiftExp'],
  ['rmsn', 'RMSN'],
  ['xtol', 'XTOL'],
  ['ftol', 'FTOL'],
  ['gtol', 'GTOL'],
];

const SITE_SCALARS: readonly [keyof Site, string][] = [
  ['siteType', 'SiteType'],
  ['in2', '2I'],
  ['gamman', 'GammaN'],
  ['nort', 'NORT'],
  ['nstep', 'NSTEP'],
  ['itw', 'ITW'],
  ['keyLib', 'KeyLib'],
  ['ipdf', 'IPDF'],
  ['ipt', 'IPT'],
  ['ist', 'IST'],
  ['cgtol', 'CGTOL'],
];

const SITE_SINGLE_PARAMS: readonly [keyof Site, string][] = [
  ['shift', 'Shift'],
  ['phase', 'Phase'],
  ['content', 'Content'],
  ['gib0', 'Gib0'],
  ['gib2', 'Gib2'],
  ['gibX', 'GibX'],
  ['lbg', 'Lbg'],
  ['lbl', 'Lbl'],
];

const SITE_VEC_PARAMS: readonly [keyof Site, string, readonly string[]][] = [
  ['w', 'W', ['Wxx', 'Wyy', 'Wzz']],
  ['g', 'g', ['gxx', 'gyy', 'gzz']],
  ['a', 'A', ['Axx', 'Ayy', 'Azz']],
  ['d', 'D', ['Dx', 'Dy', 'Dz']],
  ['magTilt', 'MagTilt', ['αM', 'βM', 'γM']],
  ['diffTilt', 'DiffTilt', ['αD', 'βD', 'γD']],
  ['pm', 'PML', ['pm1', 'pm2', 'pm3']],
  ['jumps', 'Jumps', ['Jump1', 'Jump2', 'Jump3']],
  ['pot1', 'Pot1', ['c20', 'c22', 'c40', 'c42', 'c44']],
  ['pot2', 'Pot2', ['c20₂', 'c22₂', 'c40₂', 'c42₂', 'c44₂']],
  ['lib1', 'Lib1', ['Lib1₁', 'Lib1₂', 'Lib1₃']],
  ['lib2', 'Lib2', ['Lib2₁', 'Lib2₂', 'Lib2₃']],
  ['angles', 'Angles', ['θ', 'ψ', 'φ']],
];

function summarizeHits(hits: readonly ChangeHit[], fallback: string): string {
  if (hits.length === 0) return fallback;
  if (hits.length === 1) return hits[0].label;
  const firstGroup = hits[0].group;
  if (firstGroup && hits.every((hit) => hit.group === firstGroup)) {
    return `${firstGroup} (${hits.length})`;
  }
  return `${hits[0].label} +${hits.length - 1}`;
}

export function describeParEdit(
  before: ParFile | null | undefined,
  after: ParFile | null | undefined,
  language: Language,
  fallback: string,
): string {
  if (!before || !after) return fallback;
  const siteWord = language === 'en' ? 'Site' : 'Сайт';
  const flagWord = language === 'en' ? 'flag' : 'флаг';
  const basisWord = language === 'en' ? 'Basis' : 'Базис';
  const nucleiWord = language === 'en' ? 'Nuclei' : 'Ядра';
  const hits: ChangeHit[] = [];

  for (const [key, label] of PAR_SCALARS) {
    const prev = before[key];
    const next = after[key];
    if (typeof prev === 'number' && typeof next === 'number' && prev !== next) {
      hits.push({ group: label, label: `${label}: ${fmtNumber(prev)} → ${fmtNumber(next)}` });
    }
  }

  const siteCount = Math.min(before.sites.length, after.sites.length);
  for (let i = 0; i < siteCount; i++) {
    const prevSite = before.sites[i];
    const nextSite = after.sites[i];
    const prefix = `${siteWord} ${i + 1} · `;

    for (const [key, label] of SITE_SCALARS) {
      const prev = prevSite[key];
      const next = nextSite[key];
      if (typeof prev === 'number' && typeof next === 'number' && prev !== next) {
        hits.push({ group: `${prefix}${label}`, label: `${prefix}${label}: ${fmtNumber(prev)} → ${fmtNumber(next)}` });
      }
    }

    if (JSON.stringify(prevSite.basis) !== JSON.stringify(nextSite.basis)) {
      hits.push({ group: `${prefix}${basisWord}`, label: `${prefix}${basisWord}: ${nextSite.basis.join('/')}` });
    }
    if (JSON.stringify(prevSite.nonBrownian) !== JSON.stringify(nextSite.nonBrownian)) {
      hits.push({ group: `${prefix}Non-Brownian`, label: `${prefix}Non-Brownian` });
    }

    for (const [key, label] of SITE_SINGLE_PARAMS) {
      compareParam(
        prefix,
        `${prefix}${label}`,
        label,
        prevSite[key] as Param | undefined,
        nextSite[key] as Param | undefined,
        flagWord,
        hits,
      );
    }

    for (const [key, groupName, names] of SITE_VEC_PARAMS) {
      compareParamVec(
        prefix,
        `${prefix}${groupName}`,
        names,
        prevSite[key] as readonly Param[] | undefined,
        nextSite[key] as readonly Param[] | undefined,
        flagWord,
        hits,
      );
    }

    if (JSON.stringify(prevSite.addNuclei) !== JSON.stringify(nextSite.addNuclei)) {
      hits.push({ group: `${prefix}${nucleiWord}`, label: `${prefix}${nucleiWord}` });
    }
  }

  return summarizeHits(hits, fallback);
}

export function describeOdfEdit(
  before: OdfFile | null | undefined,
  after: OdfFile | null | undefined,
  language: Language,
  fallback = 'ODF.par',
): string {
  if (!before || !after) return fallback;
  const siteWord = language === 'en' ? 'Site' : 'Сайт';
  const flagWord = language === 'en' ? 'flag' : 'флаг';
  const hits: ChangeHit[] = [];

  for (const [key, label] of [
    ['control', 'Control'],
    ['penFlg', 'PenFlg'],
    ['penLev', 'PenLev'],
    ['knet', 'KNET'],
  ] as const) {
    if (before[key] !== after[key]) {
      hits.push({ group: `ODF · ${label}`, label: `ODF · ${label}: ${fmtNumber(before[key])} → ${fmtNumber(after[key])}` });
    }
  }

  const count = Math.min(before.sites.length, after.sites.length);
  for (let i = 0; i < count; i++) {
    const prevSite = before.sites[i];
    const nextSite = after.sites[i];
    const prefix = `ODF · ${siteWord} ${i + 1} · `;
    if (prevSite.jmx !== nextSite.jmx) {
      hits.push({ group: `${prefix}JMX`, label: `${prefix}JMX: ${prevSite.jmx} → ${nextSite.jmx}` });
    }
    if (prevSite.keyOdf !== nextSite.keyOdf) {
      hits.push({ group: `${prefix}KeyODF`, label: `${prefix}KeyODF: ${prevSite.keyOdf} → ${nextSite.keyOdf}` });
    }
    const prevRows = prevSite.rows ?? [];
    const nextRows = nextSite.rows ?? [];
    const rowCount = Math.min(prevRows.length, nextRows.length);
    for (let r = 0; r < rowCount; r++) {
      const pRow = prevRows[r];
      const nRow = nextRows[r];
      const coeffCount = Math.min(pRow.coefficients.length, nRow.coefficients.length);
      for (let c = 0; c < coeffCount; c++) {
        compareParam(
          prefix,
          `${prefix}L=${nRow.rank}`,
          `c(${nRow.rank},${c})`,
          pRow.coefficients[c],
          nRow.coefficients[c],
          flagWord,
          hits,
        );
      }
    }
  }

  return summarizeHits(hits, fallback);
}
