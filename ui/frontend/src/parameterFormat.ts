import type { ParameterKind } from './parameterStep';

const POWER10_RE = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+))\s*[*×·xX]\s*10\^([+-]?\d+)$/;
const BARE_POWER10_RE = /^([+-]?)10\^([+-]?\d+)$/;

/**
 * Normalizes decimal commas (single comma without dot) and scientific power-of-10
 * strings such as `6*10^7`, `1.557×10^6`, `6 * 10^-5`, or `10^6` into `e`-notation.
 */
export function normalizePower10Input(raw: string): string {
  let s = raw.trim();
  if (!s) return s;
  if (s.includes(',') && !s.includes('.')) {
    if (s.indexOf(',') !== s.lastIndexOf(',')) return s;
    s = s.replace(',', '.');
  }
  const mantissaMatch = POWER10_RE.exec(s);
  if (mantissaMatch) {
    return `${mantissaMatch[1]}e${mantissaMatch[2]}`;
  }
  const bareMatch = BARE_POWER10_RE.exec(s);
  if (bareMatch) {
    return `${bareMatch[1]}1e${bareMatch[2]}`;
  }
  return s;
}

export function formatPower10(value: number, sigFigs = 4): string {
  if (!Number.isFinite(value)) return String(value);
  if (value === 0) return '0';
  const expStr = value.toExponential(Math.max(0, sigFigs - 1));
  const [mantissa, rawExp] = expStr.split('e');
  const trimmedMantissa = mantissa.replace(/(\.\d*?[1-9])0+$/, '$1').replace(/\.0+$/, '');
  const exp = Number(rawExp);
  if (exp === 0) return trimmedMantissa === '-0' ? '0' : trimmedMantissa;
  return `${trimmedMantissa}*10^${exp}`;
}

function formatFixedTrimmed(value: number, maxDecimals: number): string {
  const fixed = value.toFixed(maxDecimals);
  const trimmed = fixed.replace(/(\.\d*?[1-9])0+$/, '$1').replace(/\.0+$/, '');
  return trimmed === '-0' ? '0' : trimmed;
}

/**
 * Formats a parameter value for compact, readable display in NumberInput while
 * leaving service fields (kind === undefined) verbatim as String(value).
 */
export function formatParameterValue(value: number | null, kind?: ParameterKind): string {
  if (value === null) return '';
  if (!Number.isFinite(value)) return String(value);
  if (value === 0) return '0';
  if (!kind) return String(value);
  if (kind === 'integer') return String(Math.round(value));

  const abs = Math.abs(value);

  switch (kind) {
    case 'd':
      if (abs >= 1e4 || abs < 1e-2) return formatPower10(value, 4);
      return formatFixedTrimmed(value, abs < 1 ? 4 : 3);
    case 'g':
      if (abs >= 1e5 || abs < 1e-3) return formatPower10(value, 4);
      return formatFixedTrimmed(value, 6);
    case 'a':
    case 'w':
    case 'lbl':
    case 'gib':
    case 'shift':
    case 'content':
    case 'pot':
      if (abs >= 1e5 || abs < 1e-3) return formatPower10(value, 4);
      return formatFixedTrimmed(value, 3);
    case 'phase':
    case 'angle':
      if (abs >= 1e5 || abs < 1e-2) return formatPower10(value, 4);
      return formatFixedTrimmed(value, 2);
    case 'scalar':
      if (abs >= 1e5 || abs < 1e-2) return formatPower10(value, 4);
      return formatFixedTrimmed(value, 3);
  }
}
