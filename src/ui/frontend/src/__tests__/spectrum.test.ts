import { describe, expect, it } from 'vitest';
import type { Language, Spectrum, Theme } from '../api';
import { texts } from '../i18n';
import { defaultVisibility, deltaSse, metric, pairedPoints, toggleCurve } from '../spectrum';
import { chartPalettes, curveStyle } from '../components/SpectrumPanel';
import { getMetricTooltip, getParameterTooltip, type MetricTooltipKey } from '../tooltips';

const blank: Spectrum = { hExp: [], sExp: [], hMod: [], sModTotal: [], components: [], metadata: {} };
describe('spectrum display', () => {
  it('keeps experiment and both full models visible by default and toggles components independently', () => {
    expect(defaultVisibility).toMatchObject({ experiment: true, start: true, finish: true });
    const next = toggleCurve(defaultVisibility, 'start:3');
    expect(next['start:3']).toBe(true);
    expect(next['finish:3']).toBeUndefined();
    expect(toggleCurve(next, 'finish').finish).toBe(false);
    expect(defaultVisibility.finish).toBe(true);
  });

  it('preserves independent grids and represents a missing residual as a gap', () => {
    expect(pairedPoints([41, 42, 43], [2, null, 13])).toEqual([[41, 2], [42, null], [43, 13]]);
    expect(pairedPoints([41, 42], [5])).toEqual([[41, 5]]);
  });

  it('uses the reported SSE and preserves a zero score', () => {
    const start = { ...blank, metadata: { sse_w: '2.5e-2' } };
    const finish = { ...blank, metadata: { sse_w: 0, sse_unw: ' ' } };
    expect(metric(finish, 'sse_w')).toBe(0);
    expect(metric(finish, 'sse_unw')).toBeUndefined();
    expect(deltaSse(start, finish)).toBe(-0.025);
    expect(deltaSse(blank, finish)).toBeUndefined();
  });

  it('assigns distinct high-contrast colors and line styles for primary curves and site components in both themes', () => {
    const themes: Theme[] = ['dark', 'light'];
    for (const theme of themes) {
      const exp = curveStyle('experiment', theme);
      const start = curveStyle('start', theme);
      const finish = curveStyle('finish', theme);
      const live = curveStyle('live', theme);

      expect(exp).toMatchObject({ line: 'solid', width: 2.35, opacity: 1, legendStyle: 'solid' });
      expect(start).toMatchObject({ line: 'solid', width: 2.2, opacity: 1, legendStyle: 'solid' });
      expect(finish).toMatchObject({ line: 'solid', width: 2.5, opacity: 1, legendStyle: 'solid' });
      expect(live).toMatchObject({ line: 'solid', width: 2.4, opacity: 1, legendStyle: 'solid' });

      const primaryTones = new Set([exp.tone, start.tone, finish.tone, live.tone]);
      expect(primaryTones.size).toBe(4);

      const siteTones = [0, 1, 2, 3].map((i) => {
        const startSite = curveStyle(`start:${i}`, theme);
        const finishSite = curveStyle(`finish:${i}`, theme);
        expect(startSite).toMatchObject({ line: [4, 3], width: 2.15, opacity: 0.85, legendStyle: 'dotted' });
        expect(finishSite).toMatchObject({ line: [4, 3], width: 2.35, opacity: 1, legendStyle: 'dotted' });
        expect(startSite.tone).toBe(finishSite.tone);
        expect(startSite.tone).toBe(chartPalettes[theme].sites[i]);
        return finishSite.tone;
      });
      expect(new Set(siteTones).size).toBe(4);
    }

    expect(chartPalettes.dark).toMatchObject({
      exp: '#dce1e9',
      start: '#e3b16c',
      finish: '#ee8680',
      live: '#76bfdc',
      sites: ['#80adf2', '#72c7ce', '#bf97e4', '#e58db6'],
    });
    expect(chartPalettes.light).toMatchObject({
      exp: '#111827',
      start: '#d97706',
      finish: '#dc2626',
      live: '#0284c7',
      sites: ['#0066ff', '#00b853', '#a21caf', '#ff1e8a'],
    });
  });
  it('keeps the dark axes and all spectrum lines legible on graphite', () => {
    function luminance(hex: string) {
      const [r, g, b] = [1, 3, 5].map(i => {
        const c = parseInt(hex.slice(i, i + 2), 16) / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    }
    const { ink, exp, start, finish, live, compare, sites, background } = chartPalettes.dark;
    for (const color of [ink, exp, start, finish, live, compare, ...sites]) {
      expect((luminance(color) + 0.05) / (luminance(background) + 0.05)).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe('metric tooltips', () => {
  it('provides localized RU and EN formulas and explanations for loss metrics', () => {
    const keys: MetricTooltipKey[] = ['loss', 'lossWeighted', 'deltaLossWeighted'];
    const langs: Language[] = ['ru', 'en'];
    for (const key of keys) {
      for (const lang of langs) {
        const entry = getMetricTooltip(key, lang);
        expect(entry.title).toBeTruthy();
        expect(entry.formula).toBeTruthy();
        expect(entry.body).toBeTruthy();
        expect(entry.note).toBeTruthy();
      }
      expect(getMetricTooltip(key, 'ru').body).not.toBe(getMetricTooltip(key, 'en').body);
    }

    expect(getMetricTooltip('loss', 'en').formula).toBe('Loss = Σ (S_exp − S_mod)²');
    expect(getMetricTooltip('loss', 'ru').note).toContain('SSE_UNW');
    expect(getMetricTooltip('lossWeighted', 'en').formula).toBe('Loss weighted = Σ (wᵢ · (S_exp − S_mod))² / norm + P_ODF');
    expect(getMetricTooltip('lossWeighted', 'ru').body).toContain('P_ODF');
    expect(getMetricTooltip('lossWeighted', 'en').note).toContain('SSE_W');
    expect(getMetricTooltip('deltaLossWeighted', 'en').formula).toBe('ΔLoss weighted = Loss_w(Final) − Loss_w(Start)');
    expect(getMetricTooltip('deltaLossWeighted', 'ru').formula).toBe('ΔLoss weighted = Loss_w(Final) − Loss_w(Start)');
  });

  it('resolves localized RU and EN tooltips for all modeling and ODF parameters including site-prefixed paths', () => {
    const keys = [
      'fileNprm', 'varyingOdf', 'jvar',
      'kcontrol', 'b0', 'fieldI', 'fieldF', 'nfld', 'iwflag',
      'shiftExp', 'naver', 'keySpExp', 'keySpCalc', 'rmsn', 'keyIparm', 'keyCov',
      'xtol', 'ftol', 'gtol',
      'sites.0.basis.0', 'sites.0.basis.1', 'sites.0.basis.2', 'sites.0.basis.3', 'sites.0.basis.4',
      'sites.0.cgtol', 'sites.0.nstep', 'sites.0.nort', 'sites.1.siteType',
      'sites.0.in2', 'sites.0.gamman',
      'sites.0.shift', 'sites.0.phase', 'sites.0.content',
      'sites.0.gib0', 'sites.0.gib2', 'sites.0.gibX', 'sites.0.lbg',
      'sites.0.itw', 'sites.0.w.0', 'sites.0.w.2', 'sites.0.lbl',
      'sites.0.g.0', 'sites.2.g.2', 'sites.0.a.1', 'sites.0.d.0',
      'sites.0.magTilt.0', 'sites.0.diffTilt.2',
      'sites.0.ist', 'sites.0.nonBrownian.0', 'sites.0.nonBrownian.1', 'sites.0.nonBrownian.2',
      'sites.0.pm.1', 'sites.0.jumps.0', 'sites.0.jumps.1', 'sites.0.jumps.2',
      'sites.0.pot1.0', 'sites.0.pot2.1', 'sites.0.pot2.2', 'sites.0.ipdf', 'sites.0.ipt',
      'sites.0.angles.0', 'sites.0.angles.1', 'sites.0.angles.2',
      'sites.0.keyLib', 'sites.0.lib1.0', 'sites.0.lib2.2',
      'sites.0.addNuclei.0.in2', 'sites.0.addNuclei.0.eq', 'sites.0.addNuclei.0.aPar', 'sites.0.addNuclei.0.aPerp',
      'odf.control', 'odf.penFlg', 'odf.penLev', 'odf.knet', 'odf.odfType', 'odf.jmx', 'odf.keyOdf', 'odf.coeff',
    ];
    for (const key of keys) {
      const ru = getParameterTooltip(key, 'ru');
      const en = getParameterTooltip(key, 'en');
      expect(ru, `missing ru tooltip for ${key}`).toBeDefined();
      expect(en, `missing en tooltip for ${key}`).toBeDefined();
      expect(ru!.title).toBeTruthy();
      expect(ru!.body).toBeTruthy();
      expect(en!.title).toBeTruthy();
      expect(en!.body).toBeTruthy();
      expect(ru!.body).not.toBe(en!.body);
    }
    expect(getParameterTooltip('sites.0.d.0', 'ru')?.formula).toContain('log₁₀(D)');
    expect(getParameterTooltip('sites.0.g.1', 'en')?.formula).toContain('(g − 2)');
  });
});

describe('localization', () => {
  it('describes the spectrum keys as amplitude factors and Naver as a local fit', () => {
    for (const language of ['ru', 'en'] as const) {
      const factor = language === 'ru' ? /множитель амплитуды/u : /amplitude factor/i;
      for (const key of ['keySpExp', 'keySpCalc']) {
        const tip = getParameterTooltip(key, language);
        expect(tip?.title).toMatch(factor);
        expect(tip?.body).toMatch(language === 'ru' ? /0 обнуляет/u : /0 zeros/u);
      }
      expect(getParameterTooltip('keySpCalc', language)?.body).toMatch(language === 'ru' ? /первой производной/u : /first derivative/u);
      const naver = getParameterTooltip('naver', language);
      expect(naver?.body).toContain('2 × Naver');
      expect(naver?.body).toMatch(language === 'ru' ? /линейн/u : /fits a line/u);
    }
  });

  it('provides complete English and Russian strings and localizes the tabs and curve controls', () => {
    expect(Object.keys(texts.ru).sort()).toEqual(Object.keys(texts.en).sort());
    expect(texts.ru).toMatchObject({ workspace: 'Рабочая папка', workbench: 'Моделирование', finish: 'Финал' });
    expect(texts.en).toMatchObject({ workspace: 'Workspace', workbench: 'Modeling', finish: 'Final' });
    expect(Object.values(texts.ru).every(Boolean)).toBe(true);
  });
});
