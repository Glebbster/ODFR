import type { Param, Site } from './api';
import { normalizePower10Input } from './parameterFormat';
import { FLAGS } from './parameters';

const FLAG_SET = new Set(FLAGS);
const OMITTED_EXP = /^([+-]?(?:\d+\.?\d*|\.\d+))([+-]\d+)$/;
const NUM_RE = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
const REPEAT_RE = /^(\d+)\*(.+)$/;
const SPACED_POWER10_RE = /([+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+))\s*([*×·xX])\s*(10\^[+-]?\d+)/g;

function formatNumber(value: number): string {
  if (!Number.isFinite(value) || value === 0) return '0';
  const abs = Math.abs(value);
  if (abs >= 1e5 || abs < 1e-4) return value.toExponential();
  return String(value);
}

export function formatParamRow(params: Param[], comment: string): string {
  const fields = params.map((p) => `${formatNumber(p.value)}  ${p.flag}`).join('  ');
  return comment ? `${fields}  ${comment}` : fields;
}

function parseSingleNumber(raw: string): number | undefined {
  let s = normalizePower10Input(raw);
  if (!s) return undefined;
  s = s.replace(/[dDqQ]/g, 'e');
  if (OMITTED_EXP.test(s)) {
    s = s.replace(OMITTED_EXP, '$1e$2');
  }
  if (!NUM_RE.test(s)) return undefined;
  const parsed = Number(s);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function parseTokenValues(token: string): number[] | undefined {
  // Recognize scientific power-of-10 (e.g. `6*10^7`) before Fortran repeat syntax (`3*0`).
  const direct = parseSingleNumber(token);
  if (direct !== undefined) return [direct];
  const repeat = REPEAT_RE.exec(token);
  if (repeat) {
    const count = Number(repeat[1]);
    if (!Number.isInteger(count) || count < 1 || count > 16) return undefined;
    const value = parseSingleNumber(repeat[2]);
    if (value === undefined) return undefined;
    return Array.from({ length: count }, () => value);
  }
  return undefined;
}

function extractLeadingNumbers(text: string): { numbers: number[]; rest: string } {
  const normalizedText = text.replace(SPACED_POWER10_RE, '$1$2$3');
  const numbers: number[] = [];
  const chunkRe = /[^\s;]+/g;
  let match: RegExpExecArray | null;
  let stopIndex = normalizedText.length;

  while ((match = chunkRe.exec(normalizedText)) !== null) {
    const rawChunk = match[0];
    const trimmed = rawChunk.replace(/,+$/, '');
    if (!trimmed) continue;

    const commaCount = (trimmed.match(/,/g) ?? []).length;
    const splitByComma = commaCount > 1 || (commaCount === 1 && trimmed.includes('.'));
    if (!splitByComma) {
      const vals = parseTokenValues(trimmed);
      if (!vals) {
        stopIndex = match.index;
        break;
      }
      numbers.push(...vals);
      continue;
    }

    let offset = 0;
    let stopped = false;
    for (const part of trimmed.split(',')) {
      const partStart = offset;
      offset += part.length + 1;
      if (!part) continue;
      const vals = parseTokenValues(part);
      if (!vals) {
        stopIndex = match.index + partStart;
        stopped = true;
        break;
      }
      numbers.push(...vals);
    }
    if (stopped) break;
  }

  return { numbers, rest: normalizedText.slice(stopIndex).trim() };
}

export function parseParamRowPaste(text: string, expectedCount: number, current: Param[]): Param[] | null {
  if (expectedCount < 1) return null;
  const { numbers } = extractLeadingNumbers(text);
  if (numbers.length <= 1) return null;
  if (numbers.length === expectedCount) {
    return numbers.map((value, i) => ({ value, flag: current[i]?.flag ?? 0 }));
  }
  if (numbers.length === expectedCount * 2) {
    const next: Param[] = [];
    for (let i = 0; i < expectedCount; i++) {
      const value = numbers[i * 2];
      const flag = numbers[i * 2 + 1];
      if (!Number.isInteger(flag) || !FLAG_SET.has(flag)) return null;
      next.push({ value, flag });
    }
    return next;
  }
  return null;
}

export function parseParSnippet(text: string, site: Site): { next: Site; matched: string[] } | null {
  const next = structuredClone(site);
  const matched: string[] = [];
  let libSeen = 0;
  const record = (label: string) => {
    if (!matched.includes(label)) matched.push(label);
  };

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const { numbers, rest } = extractLeadingNumbers(line);
    if (!rest || numbers.length < 3) continue;

    if (/\bshift\b|\bcontent\b|\bphase\b/i.test(rest)) {
      const parsed = parseParamRowPaste(line, 3, [next.shift, next.phase, next.content]);
      if (parsed) {
        [next.shift, next.phase, next.content] = parsed;
        record('Shift/Phase/Content');
      }
    } else if (/\bgib0\b|\bgib2\b|\bgibx\b|\bgaussian\b|\blbg\b/i.test(rest)) {
      const p4 = parseParamRowPaste(line, 4, [next.gib0, next.gib2, next.gibX, next.lbg]);
      if (p4) {
        [next.gib0, next.gib2, next.gibX, next.lbg] = p4;
        record('Gauss');
      } else {
        const p3 = parseParamRowPaste(line, 3, [next.gib0, next.gib2, next.gibX]);
        if (p3) {
          [next.gib0, next.gib2, next.gibX] = p3;
          record('Gauss');
        }
      }
    } else if (/(?:\blorentz\b(?!\s+frame))|\bwxx\b|\blbl\b/i.test(rest)) {
      const p4 = parseParamRowPaste(line, 4, [...next.w, next.lbl]);
      if (p4) {
        next.w = p4.slice(0, 3);
        next.lbl = p4[3];
        record('W');
      } else {
        const p3 = parseParamRowPaste(line, 3, next.w);
        if (p3) {
          next.w = p3;
          record('W');
        }
      }
    } else if (/\bg[\s-]*(?:values?|tensor)\b|\bgxx\b/i.test(rest)) {
      const parsed = parseParamRowPaste(line, 3, next.g);
      if (parsed) {
        next.g = parsed;
        record('g');
      }
    } else if (/\ba[\s-]*(?:values?|tensor)\b|\baxx\b/i.test(rest)) {
      const parsed = parseParamRowPaste(line, 3, next.a);
      if (parsed) {
        next.a = parsed;
        record('A');
      }
    } else if (/magnetic\s*tilt|\balm\b/i.test(rest)) {
      const parsed = parseParamRowPaste(line, 3, next.magTilt);
      if (parsed) {
        next.magTilt = parsed;
        record('MagTilt');
      }
    } else if (/diffusion\s*tilt|\bald\b/i.test(rest)) {
      const parsed = parseParamRowPaste(line, 3, next.diffTilt);
      if (parsed) {
        next.diffTilt = parsed;
        record('DiffTilt');
      }
    } else if (/diffusion\s*tensor|\bdx\b/i.test(rest)) {
      const parsed = parseParamRowPaste(line, 3, next.d);
      if (parsed) {
        next.d = parsed;
        record('D');
      }
    } else if (/\bpml\b|\bresidence\b/i.test(rest)) {
      const parsed = parseParamRowPaste(line, 3, next.pm);
      if (parsed) {
        next.pm = parsed;
        record('Pm');
      }
    } else if (/(?:\bjumps?\b(?!\s+sites))|\bdjf\b/i.test(rest)) {
      const parsed = parseParamRowPaste(line, 3, next.jumps);
      if (parsed) {
        next.jumps = parsed;
        record('Jumps');
      }
    } else if (/\(\s*2\s*,\s*0\s*\)|potential\s*1|\bc20\b/i.test(rest)) {
      const parsed = parseParamRowPaste(line, 3, next.pot1);
      if (parsed) {
        next.pot1 = parsed;
        record('Pot1');
      }
    } else if (/\(\s*4\s*,\s*2\s*\)|\bdlam\b|potential\s*2|\bc42\b/i.test(rest)) {
      const parsed = parseParamRowPaste(line, 3, next.pot2);
      if (parsed) {
        next.pot2 = parsed;
        record('Pot2');
      }
    } else if (/rsrv\s*,\s*psi|\bangles?\b|\bangfi\b/i.test(rest)) {
      const parsed = parseParamRowPaste(line, 3, next.angles);
      if (parsed) {
        next.angles = parsed;
        record('Angles');
      }
    } else if (/\blibrations?\b|\blib[12]\b/i.test(rest)) {
      const isSecond = /\blib2\b/i.test(rest) || (!/\blib1\b/i.test(rest) && libSeen > 0);
      const parsed = parseParamRowPaste(line, 3, isSecond ? next.lib2 : next.lib1);
      if (parsed) {
        if (isSecond) {
          next.lib2 = parsed;
          record('Lib2');
        } else {
          next.lib1 = parsed;
          libSeen += 1;
          record('Lib1');
        }
      }
    }
  }

  return matched.length ? { next, matched } : null;
}

export function formatSiteLocal(site: Site, includeSiteType: boolean): string {
  const nuclei = site.addNuclei ?? [];
  const lines: string[] = [];
  if (includeSiteType) {
    lines.push(`${site.siteType}  ItypeSite`);
  }
  lines.push(`${site.in2}  ${formatNumber(site.gamman)}  in2, gamman`);
  lines.push(`${[nuclei.length, ...nuclei.map((n) => n.in2)].join('  ')}  number of additional nuclei and their twice spins`);
  lines.push(`${site.nort}  ${site.keyLib}  NORT, keyLib`);
  lines.push(`${site.ipdf}  ${site.ipt}  diffusion model, number of potential terms`);
  lines.push(`${site.itw}  ${site.ist}  Lorentz frame, number of jump sites`);
  lines.push(`${formatNumber(site.cgtol)}  ${site.nstep}  cgtol, nstep`);
  lines.push(`${site.basis.join('  ')}  LEMX, LOMX, KMX, MMX, IPNMX`);
  lines.push(`${site.nonBrownian.join('  ')}  ml, mxy, mzz`);
  lines.push('       flag');
  lines.push(formatParamRow([site.shift, site.phase, site.content], 'Shift, phase, content'));
  lines.push(formatParamRow([site.gib0, site.gib2, site.gibX, site.lbg], 'gib0, gib2, gibX, Gaussian width'));
  lines.push(formatParamRow([...site.w, site.lbl], 'Wxx, Wyy, Wzz, Lorentz width'));
  lines.push(formatParamRow(site.g, 'g-values'));
  lines.push(formatParamRow(site.a, 'A-values'));
  lines.push(formatParamRow(site.magTilt, 'alm, bem, gam'));
  lines.push(formatParamRow(site.d, 'Dx, Dy, Dz'));
  lines.push(formatParamRow(site.diffTilt, 'ald, bed, gad'));
  lines.push(formatParamRow(site.pm, 'pml, pmxy, pmzz'));
  lines.push(formatParamRow(site.jumps, 'djf, djfprp, oss'));
  lines.push(formatParamRow(site.pot1, 'c20, c22, c40'));
  lines.push(formatParamRow(site.pot2, 'c42, c44, dlam'));
  lines.push(formatParamRow(site.lib1, 'librations'));
  lines.push(formatParamRow(site.lib2, 'librations'));
  lines.push(formatParamRow(site.angles, 'angfi, psi, angksi'));
  for (const nucleus of nuclei) {
    lines.push(
      `${formatNumber(nucleus.aPar.value)}  ${nucleus.aPar.flag}  ${formatNumber(nucleus.aPerp.value)}  ${nucleus.aPerp.flag}  ${nucleus.eq}  A parallel, A perpendicular, iEQ`,
    );
  }
  return lines.join('\n');
}
