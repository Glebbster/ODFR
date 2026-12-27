import type { Language } from './api';

export type ParameterKind =
  | 'd'
  | 'g'
  | 'a'
  | 'w'
  | 'lbl'
  | 'gib'
  | 'shift'
  | 'phase'
  | 'angle'
  | 'content'
  | 'pot'
  | 'scalar'
  | 'integer';

export type StepMode = 'normal' | 'coarse' | 'fine';

export type ParameterEditOptions = {
  replaceHistory?: boolean;
};

export type ParameterBounds = {
  min?: number;
  max?: number;
};

export type ParameterPreset = {
  id: string;
  span: number;
  unit: 'absolute' | 'percent' | 'decade';
  label: Record<Language, string>;
};

export type ParameterScale = {
  kind: ParameterKind;
  log: boolean;
  lower: number;
  upper: number;
  anchor: number;
  integer: boolean;
  position(value: number): number;
  valueAt(position: number): number;
};

export const PARAMETER_SLIDER_STEPS = 1000;
export const DEFAULT_PRESET_INDEX = 1;

const INTEGER_FIELDS = new Set([
  'kcontrol',
  'keyIparm',
  'keyCov',
  'fileNprm',
  'nfld',
  'naver',
  'keySpExp',
  'keySpCalc',
  'iwflag',
  'siteType',
  'in2',
  'nort',
  'keyLib',
  'ipdf',
  'ipt',
  'itw',
  'ist',
  'nstep',
  'basis',
  'nonBrownian',
  'eq',
]);

function normalizeZero(value: number): number {
  return Object.is(value, -0) ? 0 : value;
}

function clamp(value: number, min?: number, max?: number): number {
  let next = value;
  if (min !== undefined && next < min) next = min;
  if (max !== undefined && next > max) next = max;
  return normalizeZero(next);
}

function roundSig(value: number, sigFigs = 5): number {
  if (!Number.isFinite(value) || value === 0) return 0;
  return normalizeZero(Number(value.toPrecision(sigFigs)));
}

function roundClean(value: number): number {
  if (!Number.isFinite(value) || value === 0) return 0;
  return normalizeZero(Number(value.toPrecision(12)));
}

function formatPresetNumber(value: number, language: Language): string {
  const raw = String(value);
  return language === 'ru' ? raw.replace('.', ',') : raw;
}

function absPreset(span: number, suffix = ''): ParameterPreset {
  return {
    id: `abs:${span}`,
    span,
    unit: 'absolute',
    label: {
      ru: `±${formatPresetNumber(span, 'ru')}${suffix}`,
      en: `±${formatPresetNumber(span, 'en')}${suffix}`,
    },
  };
}

function pctPreset(span: number): ParameterPreset {
  return {
    id: `pct:${span}`,
    span,
    unit: 'percent',
    label: {
      ru: `±${formatPresetNumber(span, 'ru')}%`,
      en: `±${formatPresetNumber(span, 'en')}%`,
    },
  };
}

function decPreset(span: number): ParameterPreset {
  return {
    id: `dec:${span}`,
    span,
    unit: 'decade',
    label: {
      ru: `±${formatPresetNumber(span, 'ru')} дек.`,
      en: `±${formatPresetNumber(span, 'en')} dec`,
    },
  };
}

function rangePreset(upper: number, label: string): ParameterPreset {
  return {
    id: `range:${upper}`,
    span: upper,
    unit: 'absolute',
    label: {
      ru: `0–${label}`,
      en: `0–${label}`,
    },
  };
}

function physicalMin(kind: ParameterKind): number | undefined {
  switch (kind) {
    case 'd':
    case 'lbl':
    case 'content':
      return 0;
    case 'g':
      return 0.01;
    default:
      return undefined;
  }
}

function resolveBounds(kind: ParameterKind, bounds?: ParameterBounds): ParameterBounds {
  const pMin = physicalMin(kind);
  const min = pMin !== undefined && bounds?.min !== undefined
    ? Math.max(pMin, bounds.min)
    : bounds?.min ?? pMin;
  const max = bounds?.max;
  return { min, max };
}

function extractPathSegments(path: string): string[] {
  const parts = path.trim().split('.').filter(Boolean);
  let i = 0;
  if (parts[i] === 'pars' && /^\d+$/.test(parts[i + 1] ?? '')) i += 2;
  if (parts[i] === 'sites' && /^\d+$/.test(parts[i + 1] ?? '')) i += 2;
  return parts.slice(i);
}

export function parameterKind(path: string, integer = false): ParameterKind {
  if (integer) return 'integer';
  const parts = extractPathSegments(path);
  const head = parts[0] ?? '';

  if (head === 'addNuclei') {
    const sub = parts[2] ?? parts[1] ?? '';
    if (sub === 'in2' || sub === 'eq') return 'integer';
    return 'a';
  }
  if (INTEGER_FIELDS.has(head)) return 'integer';

  switch (head) {
    case 'd':
      return 'd';
    case 'g':
      return 'g';
    case 'a':
      return 'a';
    case 'w':
      return 'w';
    case 'lbl':
    case 'lbg':
      return 'lbl';
    case 'gib0':
    case 'gib2':
    case 'gibX':
    case 'gib':
      return 'gib';
    case 'shift':
    case 'shiftExp':
      return 'shift';
    case 'phase':
      return 'phase';
    case 'magTilt':
    case 'diffTilt':
    case 'angles':
      return 'angle';
    case 'content':
      return 'content';
    case 'pot1':
    case 'pot2':
      return 'pot';
    default:
      return 'scalar';
  }
}

export function parameterPresets(kind: ParameterKind, anchor: number): ParameterPreset[] {
  const safeAnchor = Number.isFinite(anchor) ? anchor : 0;
  const absAnchor = Math.abs(safeAnchor);

  switch (kind) {
    case 'd':
      return safeAnchor > 0
        ? [decPreset(0.5), decPreset(1), decPreset(2)]
        : [rangePreset(1e6, '1e6'), rangePreset(1e7, '1e7'), rangePreset(1e8, '1e8')];
    case 'g':
      return [absPreset(0.002), absPreset(0.005), absPreset(0.02)];
    case 'a':
      return absAnchor > 50
        ? [pctPreset(10), pctPreset(25), pctPreset(50)]
        : [absPreset(1), absPreset(5), absPreset(15)];
    case 'w':
    case 'lbl':
    case 'gib':
      return absAnchor <= 5
        ? [absPreset(0.5), absPreset(2), absPreset(10)]
        : [pctPreset(10), pctPreset(25), pctPreset(50)];
    case 'shift':
      return [absPreset(2), absPreset(5), absPreset(20)];
    case 'phase':
    case 'angle':
      return [absPreset(15, '°'), absPreset(45, '°'), absPreset(180, '°')];
    case 'content':
      return [pctPreset(10), pctPreset(25), pctPreset(50)];
    case 'pot':
      return [absPreset(0.5), absPreset(1.5), absPreset(4)];
    case 'scalar':
      return safeAnchor === 0
        ? [absPreset(0.05), absPreset(0.15), absPreset(0.5)]
        : [pctPreset(5), pctPreset(15), pctPreset(50)];
    case 'integer':
      return absAnchor < 50
        ? [absPreset(5), absPreset(15), absPreset(50)]
        : [pctPreset(10), pctPreset(25), pctPreset(50)];
  }
}

export function parameterScale(
  kind: ParameterKind,
  anchor: number,
  preset: ParameterPreset | number = DEFAULT_PRESET_INDEX,
  bounds?: ParameterBounds,
): ParameterScale {
  const safeAnchor = Number.isFinite(anchor) ? anchor : 0;
  const presets = parameterPresets(kind, safeAnchor);
  const chosen = typeof preset === 'number'
    ? presets[Math.max(0, Math.min(presets.length - 1, Math.trunc(preset)))]
    : preset;
  const effBounds = resolveBounds(kind, bounds);
  const isInteger = kind === 'integer';

  // Diffusion tensor: logarithmic when positive, non-negative linear when <= 0.
  if (kind === 'd') {
    if (safeAnchor > 0) {
      const decadeSpan = chosen.unit === 'decade' ? chosen.span : 1;
      const logAnchor = Math.log10(safeAnchor);
      let lower = roundSig(Math.pow(10, logAnchor - decadeSpan), 5);
      let upper = roundSig(Math.pow(10, logAnchor + decadeSpan), 5);
      if (!Number.isFinite(lower) || lower < Number.MIN_VALUE) lower = Number.MIN_VALUE;
      if (!Number.isFinite(upper) || upper <= 0) upper = 1e300;
      if (effBounds.min !== undefined && effBounds.min > 0) {
        lower = Math.max(lower, effBounds.min);
      }
      if (effBounds.max !== undefined) {
        upper = Math.min(upper, effBounds.max);
      }
      if (upper < lower) {
        if (effBounds.max !== undefined) lower = Math.max(Number.MIN_VALUE, upper);
        else upper = lower;
      }
      const logLower = Math.log10(lower);
      const logUpper = Math.log10(upper);
      const logSpan = logUpper - logLower;
      return {
        kind,
        log: true,
        lower,
        upper,
        anchor: safeAnchor,
        integer: false,
        position(value: number): number {
          if (!Number.isFinite(value) || value <= lower || logSpan <= 0) return 0;
          if (value >= upper) return PARAMETER_SLIDER_STEPS;
          const t = (Math.log10(value) - logLower) / logSpan;
          return Math.round(clamp(t, 0, 1) * PARAMETER_SLIDER_STEPS);
        },
        valueAt(position: number): number {
          if (position <= 0 || logSpan <= 0) return lower;
          if (position >= PARAMETER_SLIDER_STEPS) return upper;
          const t = position / PARAMETER_SLIDER_STEPS;
          const raw = Math.pow(10, logLower + t * logSpan);
          return clamp(roundSig(raw, 5), lower, upper);
        },
      };
    }

    // anchor <= 0: non-negative linear scale 0 .. upper (never negative diffusion).
    const lower = Math.max(0, effBounds.min ?? 0);
    const defaultUpper = chosen.unit === 'decade'
      ? roundSig(Math.pow(10, 6 + chosen.span), 5)
      : Math.max(1, chosen.span);
    let upper = Math.max(lower + 1, defaultUpper);
    if (effBounds.max !== undefined) upper = Math.min(upper, Math.max(lower, effBounds.max));
    return buildLinearScale(kind, safeAnchor, lower, upper, false);
  }

  // Content at zero: non-negative range 0 .. 2 (narrow 0..1, default 0..2, wide 0..4).
  if (kind === 'content' && safeAnchor <= 0) {
    const lower = Math.max(0, effBounds.min ?? 0);
    const targetUpper = chosen.span <= 10 ? 1 : chosen.span >= 50 ? 4 : 2;
    let upper = Math.max(lower, targetUpper);
    if (effBounds.max !== undefined) upper = Math.min(upper, Math.max(lower, effBounds.max));
    return buildLinearScale(kind, safeAnchor, lower, upper, false);
  }

  const baseAnchor = isInteger ? Math.round(safeAnchor) : safeAnchor;
  let halfSpan: number;
  if (chosen.unit === 'percent') {
    halfSpan = Math.abs(baseAnchor) * (chosen.span / 100);
    if (isInteger) {
      const minAbs = chosen.span <= 10 ? 5 : chosen.span <= 25 ? 15 : 50;
      halfSpan = Math.max(Math.abs(baseAnchor) < 50 ? minAbs : 1, Math.round(halfSpan));
    } else if (halfSpan === 0) {
      halfSpan = chosen.span / 100;
    }
  } else {
    halfSpan = isInteger ? Math.max(1, Math.round(chosen.span)) : chosen.span;
  }

  let lower = isInteger ? Math.round(baseAnchor - halfSpan) : roundClean(baseAnchor - halfSpan);
  let upper = isInteger ? Math.round(baseAnchor + halfSpan) : roundClean(baseAnchor + halfSpan);

  const effMin = isInteger && effBounds.min !== undefined ? Math.ceil(effBounds.min) : effBounds.min;
  const effMax = isInteger && effBounds.max !== undefined ? Math.floor(effBounds.max) : effBounds.max;

  if (effMin !== undefined) {
    if (lower < effMin) lower = effMin;
    if (upper < effMin) {
      upper = isInteger ? Math.round(effMin + halfSpan) : roundClean(effMin + halfSpan);
    }
  }
  if (effMax !== undefined) {
    if (upper > effMax) upper = effMax;
    if (lower > effMax) {
      lower = isInteger ? Math.round(effMax - halfSpan) : roundClean(effMax - halfSpan);
    }
  }
  if (effMin !== undefined && lower < effMin) lower = effMin;
  if (effMax !== undefined && upper > effMax) upper = effMax;
  if (upper < lower) upper = lower;

  return buildLinearScale(kind, baseAnchor, lower, upper, isInteger);
}

function buildLinearScale(
  kind: ParameterKind,
  anchor: number,
  lower: number,
  upper: number,
  integer: boolean,
): ParameterScale {
  const span = upper - lower;
  return {
    kind,
    log: false,
    lower: normalizeZero(lower),
    upper: normalizeZero(upper),
    anchor: normalizeZero(anchor),
    integer,
    position(value: number): number {
      if (!Number.isFinite(value) || span <= 0 || value <= lower) return 0;
      if (value >= upper) return PARAMETER_SLIDER_STEPS;
      return Math.round(((value - lower) / span) * PARAMETER_SLIDER_STEPS);
    },
    valueAt(position: number): number {
      if (position <= 0 || span <= 0) return normalizeZero(lower);
      if (position >= PARAMETER_SLIDER_STEPS) return normalizeZero(upper);
      const raw = lower + (position / PARAMETER_SLIDER_STEPS) * span;
      if (integer) {
        return clamp(Math.round(raw), lower, upper);
      }
      const step = span / PARAMETER_SLIDER_STEPS;
      if (Math.abs(raw) < step * 1e-6) return 0;
      const decimals = Math.max(0, Math.ceil(-Math.log10(step)) + 1);
      const rounded = decimals <= 10 ? Number(raw.toFixed(decimals)) : roundSig(raw, 6);
      return clamp(rounded, lower, upper);
    },
  };
}

export function stepParameter(
  kind: ParameterKind,
  value: number,
  direction: 1 | -1,
  mode: StepMode = 'normal',
  bounds?: ParameterBounds,
): number {
  const safeValue = Number.isFinite(value) ? value : 0;
  const effBounds = resolveBounds(kind, bounds);

  if (kind === 'd') {
    if (safeValue > 0) {
      const expStep = mode === 'coarse' ? 0.2 : mode === 'fine' ? 0.01 : 0.05;
      const raw = safeValue * Math.pow(10, direction * expStep);
      const minFloor = Math.max(Number.MIN_VALUE, effBounds.min ?? 0);
      return clamp(roundSig(raw, 5), minFloor, effBounds.max);
    }
    if (direction < 0) {
      return Math.max(0, effBounds.min ?? 0);
    }
    const seed = mode === 'coarse' ? 1e6 : mode === 'fine' ? 1e4 : 1e5;
    return clamp(seed, Math.max(0, effBounds.min ?? 0), effBounds.max);
  }

  if (kind === 'integer') {
    const delta = mode === 'coarse' ? 10 : 1;
    const effMin = effBounds.min !== undefined ? Math.ceil(effBounds.min) : undefined;
    const effMax = effBounds.max !== undefined ? Math.floor(effBounds.max) : undefined;
    return clamp(Math.round(safeValue) + direction * delta, effMin, effMax);
  }

  let delta: number;
  switch (kind) {
    case 'g':
      delta = mode === 'coarse' ? 0.005 : mode === 'fine' ? 0.0001 : 0.0005;
      break;
    case 'a':
      delta = mode === 'coarse' ? 2 : mode === 'fine' ? 0.1 : 0.5;
      break;
    case 'w':
    case 'lbl':
    case 'gib':
      delta = mode === 'coarse' ? 1 : mode === 'fine' ? 0.02 : 0.1;
      break;
    case 'shift':
      delta = mode === 'coarse' ? 1 : mode === 'fine' ? 0.05 : 0.2;
      break;
    case 'phase':
    case 'angle':
      delta = mode === 'coarse' ? 5 : mode === 'fine' ? 0.2 : 1;
      break;
    case 'content':
      delta = mode === 'coarse' ? 0.25 : mode === 'fine' ? 0.01 : 0.05;
      break;
    case 'pot':
      delta = mode === 'coarse' ? 0.5 : mode === 'fine' ? 0.02 : 0.1;
      break;
    case 'scalar': {
      const frac = mode === 'coarse' ? 0.05 : mode === 'fine' ? 0.002 : 0.01;
      delta = safeValue !== 0 ? Math.abs(safeValue) * frac : frac;
      break;
    }
  }

  return clamp(roundClean(safeValue + direction * delta), effBounds.min, effBounds.max);
}
