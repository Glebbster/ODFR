import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { NumberInput } from '../components/Fields';
import { texts } from '../i18n';
import { formatParameterValue, formatPower10, normalizePower10Input } from '../parameterFormat';
import { parseNumericDraft } from '../parameters';
import { formatParamRow, parseParamRowPaste, parseParSnippet } from '../parClipboard';
import type { Param, Site } from '../api';

describe('formatParameterValue', () => {
  it('formats rotational diffusion D in 4-sig-fig *10^ notation for typical rates and fixed for small values', () => {
    expect(formatParameterValue(1556600, 'd')).toBe('1.557*10^6');
    expect(formatParameterValue(23325700, 'd')).toBe('2.333*10^7');
    expect(formatParameterValue(48854500, 'd')).toBe('4.885*10^7');
    expect(formatParameterValue(60000000, 'd')).toBe('6*10^7');
    expect(formatParameterValue(10000, 'd')).toBe('1*10^4');
    expect(formatParameterValue(0.005, 'd')).toBe('5*10^-3');
    expect(formatParameterValue(500, 'd')).toBe('500');
    expect(formatParameterValue(0.05123, 'd')).toBe('0.0512');
    expect(formatParameterValue(0, 'd')).toBe('0');
  });

  it('trims g to 6 decimals, A/W/gib/shift/content/pot to 3 decimals, and angles/phase to 2 decimals', () => {
    expect(formatParameterValue(2.007138006482, 'g')).toBe('2.007138');
    expect(formatParameterValue(2.008, 'g')).toBe('2.008');

    expect(formatParameterValue(8.270886228481, 'a')).toBe('8.271');
    expect(formatParameterValue(4.530150082818, 'a')).toBe('4.53');
    expect(formatParameterValue(35.290055263826, 'a')).toBe('35.29');

    expect(formatParameterValue(7.896673110949, 'shift')).toBe('7.897');
    expect(formatParameterValue(6.905005947457, 'gib')).toBe('6.905');
    expect(formatParameterValue(17.300222896819, 'content')).toBe('17.3');
    expect(formatParameterValue(4.087175094161, 'w')).toBe('4.087');
    expect(formatParameterValue(0.656208684725, 'lbl')).toBe('0.656');
    expect(formatParameterValue(-1.23456, 'pot')).toBe('-1.235');

    expect(formatParameterValue(45.126, 'angle')).toBe('45.13');
    expect(formatParameterValue(90, 'phase')).toBe('90');
    for (const n of [0.003, -0.003, 0.0001]) {
      for (const kind of ['phase', 'angle'] as const) {
        expect(formatParameterValue(n, kind)).not.toMatch(/^-?0$/);
      }
    }
    expect(formatParameterValue(-0.0001, 'angle')).toBe('-1*10^-4');
  });

  it('formats scalar parameters cleanly including small tolerances and leaves integers and service fields intact', () => {
    expect(formatParameterValue(3355.5, 'scalar')).toBe('3355.5');
    expect(formatParameterValue(1e-5, 'scalar')).toBe('1*10^-5');
    expect(formatParameterValue(1e-6, 'scalar')).toBe('1*10^-6');
    expect(formatParameterValue(0.0003077, 'scalar')).toBe('3.077*10^-4');
    expect(formatParameterValue(1e7, 'scalar')).toBe('1*10^7');
    expect(formatParameterValue(1024, 'integer')).toBe('1024');
    expect(formatParameterValue(8.270886228481, undefined)).toBe('8.270886228481');
    expect(formatParameterValue(null, 'a')).toBe('');
    expect(formatPower10(-2.5e-4, 4)).toBe('-2.5*10^-4');
  });
});

describe('power-of-10 numeric parsing', () => {
  it('parses *10^, ×10^, ·10^, x10^, spaced forms, comma decimals, and bare 10^n', () => {
    expect(normalizePower10Input('6 * 10^7')).toBe('6e7');
    expect(parseNumericDraft('6*10^7')).toBe(6e7);
    expect(parseNumericDraft('6 * 10^7')).toBe(6e7);
    expect(parseNumericDraft('1.557×10^6')).toBe(1557000);
    expect(parseNumericDraft('1,557·10^+6')).toBe(1557000);
    expect(parseNumericDraft('-2.5x10^-4')).toBe(-0.00025);
    expect(parseNumericDraft('10^7')).toBe(1e7);
    expect(parseNumericDraft('-10^-5')).toBe(-1e-5);
    expect(parseNumericDraft('3*10^2', true)).toBe(300);
  });

  it('rejects malformed power-of-10 strings and preserves existing rejections', () => {
    for (const bad of ['−1', '6*10^', '6*10^1.5', '6*2^7', '10^999', '1,2,3*10^5']) {
      expect(parseNumericDraft(bad), bad).toBeUndefined();
    }
    expect(parseNumericDraft('3.5*10^0', true)).toBeUndefined();
  });
});

describe('parClipboard power-of-10 vs Fortran repeat disambiguation', () => {
  const current3: Param[] = [
    { value: 1e6, flag: 0 },
    { value: 1e6, flag: 4 },
    { value: 5e6, flag: 0 },
  ];

  it('parses *10^ rows (including spaced forms) before Fortran n*value repeats', () => {
    expect(parseParamRowPaste('6*10^7  1  6*10^7  4  5*10^7  1  Dx, Dy, Dz', 3, current3)).toEqual([
      { value: 6e7, flag: 1 },
      { value: 6e7, flag: 4 },
      { value: 5e7, flag: 1 },
    ]);
    expect(parseParamRowPaste('6 * 10^7  2.5 × 10^6  10^8', 3, current3)).toEqual([
      { value: 6e7, flag: 0 },
      { value: 2.5e6, flag: 4 },
      { value: 1e8, flag: 0 },
    ]);
    // Single power-of-10 token must NOT trigger row paste so cell-0 single paste works normally.
    expect(parseParamRowPaste('6 * 10^7', 3, current3)).toBeNull();
    expect(parseParamRowPaste('1.557*10^6', 3, current3)).toBeNull();
  });

  it('keeps Fortran repeat syntax and Fortran-compatible row copy intact', () => {
    expect(parseParamRowPaste('3*0', 3, current3)).toEqual([
      { value: 0, flag: 0 },
      { value: 0, flag: 4 },
      { value: 0, flag: 0 },
    ]);
    expect(parseParamRowPaste('3*1.5*10^6', 3, current3)).toEqual([
      { value: 1.5e6, flag: 0 },
      { value: 1.5e6, flag: 4 },
      { value: 1.5e6, flag: 0 },
    ]);
    expect(formatParamRow([{ value: 1556600, flag: 1 }], 'Dx')).toBe('1.5566e+6  1  Dx');
  });

  it('parses multi-line snippets containing spaced *10^ diffusion lines', () => {
    const zero = () => ({ value: 0, flag: 0 });
    const triple = () => [zero(), zero(), zero()];
    const site: Site = {
      siteType: 0, in2: 2, gamman: 0, nort: 1, keyLib: 0, ipdf: 0, ipt: 0, itw: 1, ist: 0,
      cgtol: 1e-6, nstep: 1000, basis: [16, 15, 8, 2, 2], nonBrownian: [0, 0, 0],
      shift: zero(), phase: zero(), content: { value: 1, flag: 0 },
      gib0: zero(), gib2: zero(), gibX: zero(), lbg: zero(), lbl: zero(),
      w: triple(), g: triple(), a: triple(), magTilt: triple(), d: current3,
      diffTilt: triple(), pm: triple(), jumps: triple(), pot1: triple(), pot2: triple(),
      lib1: triple(), lib2: triple(), angles: triple(), addNuclei: [],
    };
    const res = parseParSnippet('6 * 10^7  1  6 * 10^7  4  5 * 10^7  1  diffusion tensor', site);
    expect(res?.matched).toContain('D');
    expect(res?.next.d).toEqual([
      { value: 6e7, flag: 1 },
      { value: 6e7, flag: 4 },
      { value: 5e7, flag: 1 },
    ]);
  });
});

describe('NumberInput compact display and untouched validity', () => {
  it('renders compact value with exact raw value in title and data-raw-value', () => {
    const htmlA = renderToStaticMarkup(createElement(NumberInput, {
      label: 'Aₓₓ',
      value: 8.270886228481,
      formatKind: 'a',
      t: texts.ru,
      onChange: () => {},
    }));
    expect(htmlA).toContain('value="8.271"');
    expect(htmlA).toContain('data-raw-value="8.270886228481"');
    expect(htmlA).toContain('title="Aₓₓ: 8.270886228481"');
    expect(htmlA).not.toContain('aria-invalid');

    const htmlD = renderToStaticMarkup(createElement(NumberInput, {
      label: 'Dₓ',
      value: 1556600,
      formatKind: 'd',
      t: texts.ru,
      onChange: () => {},
    }));
    expect(htmlD).toContain('value="1.557*10^6"');
    expect(htmlD).toContain('data-raw-value="1556600"');
    expect(htmlD).toContain('title="Dₓ: 1556600"');
  });

  it('keeps untouched boundary values valid even when formatted text rounds, while flagging genuinely out-of-range values', () => {
    const htmlMinBoundary = renderToStaticMarkup(createElement(NumberInput, {
      label: 'B0',
      value: Number.MIN_VALUE,
      formatKind: 'scalar',
      min: Number.MIN_VALUE,
      t: texts.ru,
      onChange: () => {},
    }));
    expect(htmlMinBoundary).not.toContain('aria-invalid="true"');

    const htmlInvalid = renderToStaticMarkup(createElement(NumberInput, {
      label: 'NFLD',
      value: 1,
      integer: true,
      formatKind: 'integer',
      min: 2,
      t: texts.ru,
      onChange: () => {},
    }));
    expect(htmlInvalid).toContain('aria-invalid="true"');
  });
});
