import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseSynthesisSeed, synthesizePreview, type SynthesisDistortions } from '../synthesisMath';

const golden = JSON.parse(readFileSync(new URL('../../../testdata/synthesis_golden.json', import.meta.url), 'utf8')) as Array<{
  h: number[];
  clean: number[];
  distortions: SynthesisDistortions;
  signal: number[];
  baseline: number[];
  peak: number;
  sigma: number;
  baselineSpan: number;
}>;

describe('synthesis preview', () => {
  for (const example of golden) {
    it(`matches the shared Go reference within 1e-12 for seed ${example.distortions.seed}`, () => {
      const { signal, baseline, peak, sigma, baselineSpan } = synthesizePreview(example.h, example.clean, example.distortions);
      expect(signal).toHaveLength(example.h.length);
      expect(baseline).toHaveLength(example.h.length);
      for (let i = 0; i < example.h.length; i++) {
        expect(Math.abs(signal[i] - example.signal[i])).toBeLessThan(1e-12);
        expect(Math.abs(baseline[i] - example.baseline[i])).toBeLessThan(1e-12);
      }
      expect(peak).toBe(example.peak);
      expect(sigma).toBe(example.sigma);
      expect(Math.abs(baselineSpan - example.baselineSpan)).toBeLessThan(1e-12);
    });
  }

  it('preserves the input when distortion is disabled and validates active settings', () => {
    const sample = golden[0];
    const none = { ...sample.distortions, noiseMode: 'none', seed: '', baselineC0: 0, baselineC1: 0, baselineC2: 0 };
    expect(synthesizePreview(sample.h, sample.clean, none).signal).toEqual(sample.clean);
    for (const invalid of [
      { noiseMode: 'snr', noiseSNR: 0 }, { noiseMode: 'sigma', noiseSigma: -1 }, { seed: '-1' }, { baselineC0: Infinity },
    ]) {
      expect(() => synthesizePreview(sample.h, sample.clean, { ...none, ...invalid })).toThrow();
    }
    expect(parseSynthesisSeed(' 018446744073709551615 ')).toBe('18446744073709551615');
    for (const invalid of ['18446744073709551616', '-1', '+1', '1e3', '']) {
      expect(parseSynthesisSeed(invalid)).toBeUndefined();
    }
  });
});
