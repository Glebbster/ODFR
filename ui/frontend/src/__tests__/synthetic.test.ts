import { describe, expect, it } from 'vitest';
import { DEFAULT_CENTER_FIELD, parseNoiseSeed } from '../synthetic';
import { syntheticStrings } from '../i18n/syntheticStrings';

describe('numerical experiment controls', () => {
  it('provides a positive default center field B0 in Gauss', () => {
    expect(DEFAULT_CENTER_FIELD).toBe(3350);
  });
  it('round-trips int64 seeds without passing them through a floating-point number', () => {
    expect(parseNoiseSeed('')).toBe('0');
    expect(parseNoiseSeed(' +0023 ')).toBe('23');
    expect(parseNoiseSeed('9223372036854775807')).toBe('9223372036854775807');
    expect(parseNoiseSeed('-9223372036854775808')).toBe('-9223372036854775808');
    for (const value of ['1.5', '12e3', '9223372036854775808', '-9223372036854775809']) {
      expect(parseNoiseSeed(value)).toBeUndefined();
    }
  });
  it('supplies every numerical-experiment control in both languages', () => {
    expect(Object.keys(syntheticStrings.en).sort()).toEqual(Object.keys(syntheticStrings.ru).sort());
  });
});
