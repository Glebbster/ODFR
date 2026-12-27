import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { SeriesSpectrum } from '../api';
import { SeriesPanel } from '../components/SeriesPanel';
import { texts } from '../i18n';
import { highLossIndices, normalizedSeriesPoints, prepareSeries, stackBaseline } from '../series';

const series: SeriesSpectrum[] = [
  {
    index: 0, parIn: 'params/000.par', specIn: 'data/000.esr', psi: -5.329084218371,
    exp: { hExp: [3270, 3300, 3340], sExp: [-2, 4, 0] },
    start: { hMod: [3275, 3335], sModTotal: [-1, 0.5] },
    finish: { hMod: [3275, 3335], sModTotal: [-1, 2] },
    sseW: 0.0044726131, sseUnw: 0.00121, deltaSseW: -0.003,
  },
  {
    index: 1, parIn: 'params/010.par', specIn: 'data/010.esr', psi: 4.670915781629,
    exp: { hExp: [3310, 3350], sExp: [10, -5] },
    finish: { hMod: [3301, 3349], sModTotal: [7, -4] },
    sseW: 0.0030906465,
  },
];

describe('series visual data', () => {
  it('uses native curve axes and one denominator per spectrum across all sources', () => {
    const { rows, fieldBounds, absoluteYMax } = prepareSeries(series);
    expect(fieldBounds).toEqual([3270, 3350]);
    expect(absoluteYMax).toBe(10);
    expect(rows.map((row) => row.amplitude)).toEqual([4, 10]);
    const baseline = stackBaseline(0, rows.length);
    expect(baseline).toBeGreaterThan(stackBaseline(1, rows.length));
    const exp = normalizedSeriesPoints(rows[0], 'experiment', baseline);
    const fitted = normalizedSeriesPoints(rows[0], 'finish', baseline);
    expect(exp).toEqual([[3270, baseline - 0.5], [3300, baseline + 1], [3340, baseline]]);
    expect(fitted).toEqual([[3275, baseline - 0.25], [3335, baseline + 0.5]]);
    expect(rows[1].curves.start).toEqual([]);
  });

  it('handles gaps, absent series results and a one-point field range', () => {
    const nil = { index: 2, parIn: 'none.par', specIn: 'none.esr', psi: null, exp: null, start: null, finish: null };
    expect(prepareSeries([nil])).toMatchObject({ fieldBounds: [0, 1], absoluteYMax: 1, hasPoints: false });
    expect(prepareSeries([{ ...nil, exp: { hExp: [3300, 3340, 3350], sExp: [0, NaN] } }]))
      .toMatchObject({ fieldBounds: [3299, 3301], absoluteYMax: 1, hasPoints: true });
  });

  it('highlights high individual losses with ties and leaves missing data unranked', () => {
    const withTie = [...series, { ...series[1], index: 2, sseW: series[0].sseW }, { ...series[1], index: 3, sseW: null }];
    expect([...highLossIndices(withTie)]).toEqual([0, 2]);
    expect([...highLossIndices(withTie.slice(0, 1))]).toEqual([]);
    expect([...highLossIndices(withTie.map((entry) => ({ ...entry, sseW: 0.2 })))]).toEqual([]);
  });

  it('renders the input PSI rather than guessing from the filename and exposes actual angular losses', () => {
    const html = renderToStaticMarkup(<SeriesPanel data={{ spectra: series, issues: [] }} loading={false}
      layout="tiles" onLayout={() => {}} activeSpectrum={1} onSelect={() => {}} theme="dark" language="en" t={texts.en} />);
    expect(html).toContain('1 · ψ=−5.33°');
    expect(html).toContain('2 · ψ=4.67°');
    expect(html).toContain('data-high="true"');
    expect(html).toContain('0.0044726');
    expect(html).toContain('Loss 0.00121');
    expect(html).toContain('Magnetic field (G)');
  });
});
