import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  MAX_ESR_POINTS,
  defaultEsrPrepOptions,
  fieldToGauss,
  preprocessSpectrum,
  type BaselineOrder,
  type EsrPrepOptions,
  type SgWindow,
} from '../esrPrep';

function linspace(start: number, end: number, count: number): number[] {
  const step = (end - start) / (count - 1);
  return Array.from({ length: count }, (_, i) => start + i * step);
}

describe('esrPrep unit conversion, sorting, dedup, crop, and invert', () => {
  it('converts G, mT, and T to Gauss accurately', () => {
    expect(fieldToGauss(3350, 'G')).toBe(3350);
    expect(fieldToGauss(335, 'mT')).toBe(3350);
    expect(fieldToGauss(0.335, 'T')).toBeCloseTo(3350, 12);
    expect(() => fieldToGauss(NaN, 'G')).toThrow();
    expect(() => fieldToGauss(Infinity, 'mT')).toThrow();
  });

  it('sorts descending fields stably and averages duplicate fields without overflow', () => {
    const huge = 1e308;
    const rawH = [340, 338, 336, 336, 334, 332]; // mT descending, with duplicate at 336 mT
    const rawY = [5, 4, huge, huge, 2, 1];
    const result = preprocessSpectrum(rawH, rawY, {
      ...defaultEsrPrepOptions('mT'),
    });

    expect(result.reversed).toBe(true);
    expect(result.duplicatesAveraged).toBe(1);
    expect(result.h).toEqual([3320, 3340, 3360, 3380, 3400]);
    expect(result.y[0]).toBe(1);
    expect(result.y[1]).toBe(2);
    expect(Number.isFinite(result.y[2])).toBe(true);
    expect(result.y[2]).toBe(huge);
    expect(result.y[3]).toBe(4);
    expect(result.y[4]).toBe(5);
  });

  it('crops inclusively to [cropMin, cropMax] and enforces at least 4 remaining points', () => {
    const h = linspace(3300, 3400, 101);
    const y = h.map((x) => Math.sin((x - 3350) / 10));

    const cropped = preprocessSpectrum(h, y, {
      ...defaultEsrPrepOptions('G'),
      cropMin: 3320,
      cropMax: 3380,
    });
    expect(cropped.rawCount).toBe(101);
    expect(cropped.pointCount).toBe(61);
    expect(cropped.h[0]).toBe(3320);
    expect(cropped.h[cropped.h.length - 1]).toBe(3380);

    expect(() => preprocessSpectrum(h, y, {
      ...defaultEsrPrepOptions('G'),
      cropMin: 3350,
      cropMax: 3352, // only 3 points
    })).toThrow(/4/);

    expect(() => preprocessSpectrum(h, y, {
      ...defaultEsrPrepOptions('G'),
      cropMin: 3380,
      cropMax: 3320,
    })).toThrow();
  });

  it('inverts signal sign cleanly before baseline and smoothing', () => {
    const h = linspace(3300, 3400, 50);
    const y = h.map((_, i) => (i === 0 ? 0 : i - 25));
    const inverted = preprocessSpectrum(h, y, {
      ...defaultEsrPrepOptions('G'),
      invert: true,
    });
    expect(Object.is(inverted.y[0], -0)).toBe(false);
    expect(inverted.y[0]).toBe(0);
    expect(inverted.y[10]).toBe(-y[10]);
    expect(inverted.y[49]).toBe(-y[49]);
  });
});

describe('esrPrep polynomial baseline subtraction', () => {
  it.each([0, 1, 2, 3] as BaselineOrder[])('recovers exact degree-%i polynomial baseline over wings', (order) => {
    const h = linspace(3300, 3400, 201);
    const coeffs = [4.5, -2.25, 1.75, -0.8];
    const evalPoly = (x: number) => {
      const t = 2 * ((x - 3300) / 100) - 1;
      let val = 0;
      for (let p = 0; p <= order; p++) val += coeffs[p] * (t ** p);
      return val;
    };
    const trueSignal = h.map((x) => {
      const dx = (x - 3350) / 3.5;
      return -2 * dx * Math.exp(-(dx * dx));
    });
    const yWithBaseline = h.map((x, i) => trueSignal[i] + evalPoly(x));

    const res = preprocessSpectrum(h, yWithBaseline, {
      ...defaultEsrPrepOptions('G'),
      baselineOrder: order,
      wingPercent: 15,
    });

    let maxErr = 0;
    for (let i = 0; i < h.length; i++) {
      maxErr = Math.max(maxErr, Math.abs(res.y[i] - trueSignal[i]));
    }
    expect(maxErr).toBeLessThan(1e-10);
  });

  it('aligns negated baseline with raw spectrum wings when invert is enabled', () => {
    const h = linspace(3300, 3400, 101);
    const drift = h.map((x) => 2 + 0.05 * (x - 3350));
    const res = preprocessSpectrum(h, drift, {
      ...defaultEsrPrepOptions('G'),
      invert: true,
      baselineOrder: 1,
      wingPercent: 20,
    });
    for (let i = 0; i < h.length; i++) {
      expect(Math.abs(res.y[i])).toBeLessThan(1e-11);
      expect(Math.abs(-res.baseline[i] - drift[i])).toBeLessThan(1e-11);
    }
  });
});

describe('esrPrep Savitzky-Golay cubic smoothing and warnings', () => {
  it.each([5, 7, 11, 15, 21] as SgWindow[])(
    'preserves arbitrary cubic polynomials across interior and mode="interp" edges for window %i (< 1e-11)',
    (win) => {
      const h = linspace(3300, 3400, 65);
      const y = h.map((x) => {
        const u = (x - 3350) / 50;
        return 3.2 - 1.7 * u + 4.8 * u * u - 2.3 * u * u * u;
      });

      const res = preprocessSpectrum(h, y, {
        ...defaultEsrPrepOptions('G'),
        sgWindow: win,
      });

      expect(res.nonUniformGrid).toBe(false);
      let maxErr = 0;
      for (let i = 0; i < y.length; i++) {
        maxErr = Math.max(maxErr, Math.abs(res.y[i] - y[i]));
      }
      expect(maxErr).toBeLessThan(1e-11);
    },
  );

  it('reduces high-frequency alternating noise and flags non-uniform grids', () => {
    const hUniform = linspace(3300, 3400, 61);
    const noisy = hUniform.map((_, i) => (i % 2 === 0 ? 1 : -1));
    const smoothed = preprocessSpectrum(hUniform, noisy, {
      ...defaultEsrPrepOptions('G'),
      sgWindow: 11,
    });
    const rmsIn = Math.sqrt(noisy.reduce((s, v) => s + v * v, 0) / noisy.length);
    const rmsOut = Math.sqrt(smoothed.y.reduce((s, v) => s + v * v, 0) / smoothed.y.length);
    expect(rmsOut).toBeLessThan(rmsIn * 0.4);

    // Non-uniform grid (gap in the middle)
    const hNonUniform = [...linspace(3300, 3330, 15), ...linspace(3360, 3400, 15)];
    const yNonUniform = hNonUniform.map(() => 0);
    const flagged = preprocessSpectrum(hNonUniform, yNonUniform, {
      ...defaultEsrPrepOptions('G'),
      sgWindow: 5,
    });
    expect(flagged.nonUniformGrid).toBe(true);
    expect(flagged.warnings.length).toBeGreaterThan(0);
  });

  it('emits hasNonPositiveField and > 4096 warnings accurately', () => {
    const hNeg = linspace(-10, 100, 20);
    const yNeg = hNeg.map(() => 1);
    const resNeg = preprocessSpectrum(hNeg, yNeg, defaultEsrPrepOptions('G'));
    expect(resNeg.hasNonPositiveField).toBe(true);
    expect(resNeg.warnings.length).toBeGreaterThan(0);

    const hLarge = linspace(3000, 3500, MAX_ESR_POINTS + 1);
    const yLarge = hLarge.map(() => 0);
    const resLarge = preprocessSpectrum(hLarge, yLarge, defaultEsrPrepOptions('G'));
    expect(resLarge.exceedsMaxPoints).toBe(true);
    expect(resLarge.warnings.length).toBeGreaterThan(0);
  });
});

// Automatic cross-language Go <-> TypeScript golden fixture verification.
const goldenCandidates = [
  new URL('../../../testdata/esr_prep_golden.json', import.meta.url),
  new URL('../../testdata/esr_prep_golden.json', import.meta.url),
];
const goldenUrl = goldenCandidates.find((url) => existsSync(url));

type GoldenCase = {
  name: string;
  input: { x: number[]; y: number[] };
  options: EsrPrepOptions;
  expected: {
    h: number[];
    y: number[];
    baseline: number[];
    wingRanges: [number, number][];
    warnings: string[];
    hasNonPositiveField: boolean;
  };
};

describe('esrPrep Go <-> TypeScript golden reference', () => {
  if (!goldenUrl) {
    it.skip('skips golden comparison until testdata/esr_prep_golden.json is generated', () => {});
    return;
  }

  const cases = JSON.parse(readFileSync(goldenUrl, 'utf8')) as GoldenCase[];

  for (const tc of cases) {
    it(`matches Go golden reference case ${tc.name} within 1e-10`, () => {
      const actual = preprocessSpectrum(tc.input.x, tc.input.y, tc.options);
      expect(actual.h).toHaveLength(tc.expected.h.length);
      expect(actual.y).toHaveLength(tc.expected.y.length);
      expect(actual.baseline).toHaveLength(tc.expected.baseline.length);
      expect(actual.wingRanges).toEqual(tc.expected.wingRanges);
      expect(actual.hasNonPositiveField).toBe(tc.expected.hasNonPositiveField);
      expect(actual.warnings).toEqual(tc.expected.warnings);

      for (let i = 0; i < tc.expected.h.length; i++) {
        expect(Math.abs(actual.h[i] - tc.expected.h[i])).toBeLessThan(1e-10);
        expect(Math.abs(actual.y[i] - tc.expected.y[i])).toBeLessThan(1e-10);
      }
      for (let i = 0; i < tc.expected.baseline.length; i++) {
        expect(Math.abs(actual.baseline[i] - tc.expected.baseline[i])).toBeLessThan(1e-10);
      }
    });
  }
});
