import { describe, expect, it } from 'vitest';
import type { Spectrum } from '../api';
import { displayField, doubleIntegral, integrateFirst, measureField, physicalField, spinFractions } from '../eprMath';

describe('EPR axes and separation', () => {
  it('round-trips model field between G and mT and gives positive separation independent of click order', () => {
    expect(displayField(3355, 'gauss')).toBe(3355);
    expect(displayField(3355, 'mt')).toBe(335.5);
    expect(physicalField(displayField(3310, 'mt'), 'mt')).toBeCloseTo(3310, 9);
    const delta = measureField(3410, 3390);
    expect(delta).toEqual(measureField(3390, 3410));
    expect(delta.deltaGauss).toBe(20);
    expect(delta.deltaMT).toBe(2);
    expect('deltaG' in delta).toBe(false);
    expect('deltaMHz' in delta).toBe(false);
  });
});

describe('trapezoidal integration on the native field grid', () => {
  it('integrates uneven steps and rejects incompatible arrays', () => {
    expect(integrateFirst([1, 2, 5], [2, 2, 2])).toEqual([0, 2, 8]);
    expect(integrateFirst([1, 2, 5], [2, 4, 10])).toEqual([0, 3, 24]);
    expect(integrateFirst([1, 2, 5], [2, 4])).toEqual([]);
    expect(integrateFirst([1, 5, 2], [2, 2, 2])).toEqual([]);
    expect(integrateFirst([1, 2], [2, NaN])).toEqual([]);
  });

  it('uses absolute site integrals and does not normalize unavailable areas', () => {
    expect(doubleIntegral([0, 1, 2], [1, 1, 1])).toBe(2);
    expect(doubleIntegral([2, 1, 0], [1, 1, 1])).toBe(2);
    const data: Spectrum = {
      hExp: [], sExp: [], hMod: [0, 1, 2], sModTotal: [1, 1, 1],
      components: [[2, 2, 2], [-3, -3, -3]], metadata: null,
    };
    expect(spinFractions(data, 2)).toEqual([40, 60]);
    expect(spinFractions(data, 4)).toEqual([]);
    expect(spinFractions({ ...data, components: [[0, 0, 0], [0, 0, 0]] }, 2)).toEqual([]);
    expect(spinFractions({ ...data, components: null }, 1)).toEqual([100]);
    expect(spinFractions({ ...data, components: [[2, 2], [3, 3, 3]] })).toEqual([]);
  });
});
