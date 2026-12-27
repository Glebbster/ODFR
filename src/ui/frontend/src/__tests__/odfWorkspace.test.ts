import { describe, expect, it } from 'vitest';
import type { NamFile, OdfFile } from '../api';
import { isotropicTask, odfConversionLosesData, odfForType, showSpectrumPicker } from '../odfWorkspace';

const nam = (types: number[][]): NamFile => ({ path: 'job.nam', tasks: types.map((items, i) => ({ index: i + 1,
  odfIn: 'ODF.par', odfOut: 'ODFres.par', spectra: items.map(odfType => ({ parIn: '', parOut: '', specIn: '', specOut: '', odfType })) })) });

describe('ODF workspace layout', () => {
  it('only shows a picker when there is a choice and treats mixed tasks as active', () => {
    expect(showSpectrumPicker(nam([[0]]), 0)).toBe(false);
    expect(showSpectrumPicker(nam([[0], [1]]), 0)).toBe(true);
    expect(showSpectrumPicker(nam([[0, 2]]), 0)).toBe(true);
    expect(isotropicTask(nam([[0, 0]]), 0)).toBe(true);
    expect(isotropicTask(nam([[0, 2]]), 0)).toBe(false);
    expect(isotropicTask(null, 0)).toBe(false);
  });
  it('converts an ODF view without mutating the shared source coefficients', () => {
    const source: OdfFile = { path: 'ODF.par', control: 2, penFlg: 0, penLev: 0, knet: 0, odfType: 2,
      sites: [{ jmx: 2, keyOdf: 0, rows: [
        { rank: 0, coefficients: [{ value: 1, flag: 0 }] },
        { rank: 2, coefficients: [{ value: 3, flag: 1 }, { value: 4, flag: 0 }] },
      ] }] };
    const before = structuredClone(source);
    const result = odfForType(source, 3);
    expect(result.sites[0].rows?.[1].coefficients).toEqual([
      { value: 3, flag: 1 }, { value: 0, flag: 0 }, { value: 4, flag: 0 },
    ]);
    expect(source).toEqual(before);
    expect(odfForType(source, 2)).toBe(source);
    expect(odfConversionLosesData(result, 2)).toBe(false);
    result.sites[0].rows![1].coefficients[1].value = 0.1;
    expect(odfConversionLosesData(result, 2)).toBe(true);
    expect(source).toEqual(before);
    const expanded = odfForType(source, 2, 4);
    expect(expanded.sites).toHaveLength(4);
    expect(expanded.sites[3]).toEqual({ jmx: 0, keyOdf: 0, rows: [{ rank: 0, coefficients: [{ value: 1, flag: 0 }] }] });
    expect(source.sites).toHaveLength(1);
  });
});
