import { describe, expect, it } from 'vitest';
import { initialSynthesisDistortions, maxSynthesisPoints, synthesisPreset, synthesisSinglet, validSynthesisGrid } from '../synthesisDraft';
import { parseSynthesisSeed } from '../synthesisMath';

describe('synthesis draft', () => {
  it('starts with an independent, fixed singlet at the chosen center field B0', () => {
    const draft = synthesisSinglet(12000);
    expect(draft.b0).toBe(12000);
    expect(draft.nfld).toBe(1024);
    expect(draft.sites).toHaveLength(1);
    expect(draft.sites[0].in2).toBe(0);
    expect(draft.sites[0].content).toEqual({ value: 1, flag: 0 });
    draft.sites[0].g[0].value = 12;
    expect(synthesisSinglet().sites[0].g[0].value).toBe(2.006);
  });

  it.each([
    ['nitroxide', 2, [6, 6, 34]],
    ['doublet', 1, [15, 15, 15]],
  ] as const)('builds a solver-ready %s', (preset, spin, hyperfine) => {
    const site = synthesisPreset(preset);
    expect(site.in2).toBe(spin);
    expect(site.basis[4]).toBe(spin);
    expect(site.nstep).toBe(1000);
    expect(site.a.map(param => param.value)).toEqual(hyperfine);
    expect([...site.a, ...site.g, ...site.w].every(param => param.flag === 0)).toBe(true);
  });

  it('rejects invalid grids before scheduling a solver calculation', () => {
    const par = synthesisSinglet(3350);
    expect(validSynthesisGrid(par)).toBe(true);
    expect(validSynthesisGrid({ ...par, b0: 0 })).toBe(false);
    expect(validSynthesisGrid({ ...par, fieldF: par.fieldI })).toBe(false);
    expect(validSynthesisGrid({ ...par, nfld: maxSynthesisPoints + 1 })).toBe(false);
    expect(validSynthesisGrid({ ...par, fieldI: -1e308, fieldF: 1e308 })).toBe(false);
  });

  it('assigns the canonical default seed 42 before enabling noise', () => {
    const first = initialSynthesisDistortions();
    expect(first.noiseMode).toBe('none');
    expect(first.seed).toBe('42');
    expect(parseSynthesisSeed(first.seed)).toBe('42');
    expect([first.baselineC0, first.baselineC1, first.baselineC2]).toEqual([0, 0, 0]);
  });
});
