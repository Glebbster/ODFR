import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { RunComparison, RunSummary, Spectrum, View } from '../api';
import { texts } from '../i18n';
import { compareStrings } from '../i18n/compareStrings';
import { uiStrings } from '../i18n/uiStrings';
import { ConvergenceChart } from '../components/ConvergenceChart';
import { RunHistoryPanel } from '../components/RunHistoryPanel';
import { SpectrumExport } from '../components/SpectrumExport';
import { chartPalettes, curveStyle, SpectrumPanel } from '../components/SpectrumPanel';
import type { WeightEditorController } from '../components/WeightEditorBar';
import { defaultVisibility } from '../spectrum';
import { comparisonDelta, comparisonPercent, valuesDiffer } from '../runCompare';

const FORBIDDEN_RU = /\b(прогон\p{L}*|синтез\p{L}*|автопересч[её]т\p{L}*|базлайн\p{L}*|кроп\p{L}*|слайдер\p{L}*|фиттинг\p{L}*)\b/iu;

function makeSpectrum(metadata: Record<string, unknown>): Spectrum {
  return {
    hExp: [3300, 3350, 3400],
    sExp: [0, 1, 0],
    hMod: [3300, 3350, 3400],
    sModTotal: [0, 0.9, 0],
    components: [],
    metadata,
  };
}

function makeSummary(overrides: Partial<RunSummary> = {}): RunSummary {
  return {
    label: 'runA',
    hasStart: true,
    hasFinish: true,
    hasResultPar: true,
    hasResultOdf: false,
    startSSEW: 0.5,
    finishSSEW: 0.08,
    finishSSEUnw: 1.2,
    deltaSSEW: -0.42,
    modifiedAt: '2026-12-06T10:00:00Z',
    hasCovariance: false,
    cpuSeconds: 2.5,
    ...overrides,
  };
}

function makeWeightsStub(): WeightEditorController {
  return {
    open: false,
    setOpen: () => {},
    scope: 'spectrum',
    chooseScope: () => {},
    profile: null,
    grid: [],
    selectedBorder: null,
    selectedRegion: 0,
    selectBorder: () => {},
    selectRegion: () => {},
    canEdit: false,
    canSave: false,
    hasUnsaved: false,
    matchesGrids: () => true,
    canAddBorder: false,
    moveBorder: () => {},
    addBorder: () => {},
    removeBorder: () => {},
    setWeight: () => {},
    reset: () => {},
    saveWeights: async () => {},
    reload: () => {},
    invalidateAll: () => {},
    file: undefined,
    loading: false,
    saving: false,
    dirty: false,
    error: undefined,
  };
}

describe('runCompare helpers and i18n bundles', () => {
  it('computes valuesDiffer, comparisonDelta, and comparisonPercent accurately', () => {
    expect(valuesDiffer(1, 1 + 1e-13)).toBe(false);
    expect(valuesDiffer(1, 1 + 1e-11)).toBe(true);
    expect(valuesDiffer(1e8, 1e8 + 5e-5)).toBe(false);
    expect(valuesDiffer(1e8, 1e8 + 2e-4)).toBe(true);
    expect(valuesDiffer(Number.NaN, Number.NaN)).toBe(false);
    expect(valuesDiffer(Number.POSITIVE_INFINITY, 1)).toBe(true);

    expect(comparisonDelta(10, 7)).toBe(-3);
    expect(comparisonDelta(7, 10)).toBe(3);
    expect(comparisonDelta(undefined, 7)).toBeUndefined();
    expect(comparisonDelta(7, Number.NaN)).toBeUndefined();

    expect(comparisonPercent(10, 7.5)).toBeCloseTo(-25, 12);
    expect(comparisonPercent(-10, -7.5)).toBeCloseTo(25, 12);
    expect(comparisonPercent(0, 5)).toBeUndefined();
    expect(comparisonPercent(undefined, 5)).toBeUndefined();
  });

  it('exposes compare curve visibility, theme styles, and clean RU/EN strings in compareStrings and uiStrings', () => {
    expect(defaultVisibility.compare).toBe(true);
    expect(chartPalettes.light.compare).toBe('#7c3aed');
    expect(chartPalettes.dark.compare).toBe('#b59be5');
    expect(curveStyle('compare', 'light')).toEqual({
      tone: '#7c3aed',
      line: 'solid',
      width: 2.35,
      opacity: 1,
      legendStyle: 'solid',
    });
    expect(curveStyle('compare', 'dark')).toEqual({
      tone: '#b59be5',
      line: 'solid',
      width: 2.35,
      opacity: 1,
      legendStyle: 'solid',
    });

    expect(Object.keys(compareStrings.ru).sort()).toEqual(Object.keys(compareStrings.en).sort());
    expect(Object.keys(uiStrings.ru).sort()).toEqual(Object.keys(uiStrings.en).sort());
    for (const [key, value] of Object.entries(uiStrings.ru)) {
      expect(value.trim().length, `uiStrings.ru.${key}`).toBeGreaterThan(0);
      expect(value, `uiStrings.ru.${key}`).not.toMatch(FORBIDDEN_RU);
    }
    for (const [key, value] of Object.entries(uiStrings.en)) {
      expect(value.trim().length, `uiStrings.en.${key}`).toBeGreaterThan(0);
    }
    expect(uiStrings.ru).toMatchObject({
      seriesScope: 'серия',
      spectrumScope: 'спектр',
      loadingComparison: 'Загрузка сравнения…',
    });
    expect(uiStrings.en).toMatchObject({
      seriesScope: 'series',
      spectrumScope: 'spectrum',
      loadingComparison: 'Loading comparison…',
    });
  });
});

describe('RunHistoryPanel Go RunComparison rendering', () => {
  const runA = makeSummary({ label: '', finishSSEW: 0.0842, finishSSEUnw: 1.45, cpuSeconds: 4.2 });
  const runB = makeSummary({ label: 'fit2', finishSSEW: 0.0615, finishSSEUnw: 1.12, cpuSeconds: 3.1 });

  it('renders multi-spectrum Go RunComparison DTO with distinct spectrum loss, NPRM, fractions, parameter diffs, and deduplicated issues', () => {
    const multiComparison: RunComparison = {
      labelA: '',
      labelB: 'fit2',
      sseWA: 0.0842,
      sseWB: 0.0615,
      deltaSseW: -0.0227,
      sseWSpA: 0.0195,
      sseWSpB: 0.0142,
      deltaSseWSp: -0.0053,
      hasDistinctSpectrumLoss: true,
      sseUnwA: 1.45,
      sseUnwB: 1.12,
      deltaSseUnw: -0.33,
      nprmA: 5,
      nprmB: 3,
      deltaNprm: -2,
      nprmSourceA: 'result',
      nprmSourceB: 'result',
      cpuA: 4.2,
      cpuB: 3.1,
      deltaCpu: -1.1,
      fractions: [
        { site: 1, a: 62, b: 58, delta: -4 },
        { site: 2, a: 38, b: 42, delta: 4 },
      ],
      hasParComparison: true,
      siteCount: 2,
      paramDiffs: [
        { key: 'site.0.g.0', label: 'gₓₓ', site: 1, source: 'par', a: 2.0021, b: 2.0055, delta: 0.0034 },
        { key: 'odf.site.0.rank.2.m.0', label: 'C(2, 0)', site: 1, source: 'odf', a: 0.2, b: 0.35, delta: 0.15 },
      ],
      issuesA: ['shared warning', 'issue A only'],
      issuesB: ['shared warning', 'issue B only'],
    };

    const html = renderToStaticMarkup(createElement(RunHistoryPanel, {
      runs: [runA, runB],
      active: '',
      language: 'ru',
      t: texts.ru,
      loading: false,
      readOnly: false,
      canPromote: true,
      onSelect: () => {},
      onPromote: () => {},
      compareLabel: 'fit2',
      onCompare: () => {},
      comparison: multiComparison,
    }));

    expect(html).toContain('data-testid="run-compare-fit2"');
    expect(html).not.toContain('data-testid="run-compare-default"');
    expect(html).toContain('data-compared="true"');
    expect(html).toContain('data-testid="run-compare-card"');
    expect(html).toContain('data-testid="clear-compare-card"');
    expect(html).toContain('data-role="a"');
    expect(html).toContain('data-role="b"');
    expect(html).toContain('data-testid="compare-row-sse-w-sp"');
    expect(html).toContain('Loss weighted (спектр)');
    expect(html).toContain('Переменные (NPRM)');
    expect(html).toContain('Время CPU (с)');
    expect(html).toContain('Доля · Сайт 1');
    expect(html).toContain('Доля · Сайт 2');
    expect(html).toContain('data-tone="better"');
    expect(html).toContain('data-tone="worse"');
    expect(html).toContain('Изменённые параметры');
    expect(html).toContain('Сайт 1 · gₓₓ');
    expect(html).toContain('ODF · Сайт 1 · C(2, 0)');
    expect(html).toMatch(/<details[^>]*class="run-compare-params"[^>]*open=""/);
    expect(html.match(/shared warning/g)).toHaveLength(1);
    expect(html).toContain('issue A only');
    expect(html).toContain('issue B only');
  });

  it('renders single-spectrum DTO without spectrum-loss row and handles matching params and missing final .par', () => {
    const singleMatching: RunComparison = {
      labelA: '',
      labelB: 'fit2',
      sseWA: 0.05,
      sseWB: 0.04,
      deltaSseW: -0.01,
      hasDistinctSpectrumLoss: false,
      nprmA: 2,
      nprmB: 2,
      deltaNprm: 0,
      fractions: [],
      hasParComparison: true,
      siteCount: 1,
      paramDiffs: [],
    };

    const singleHtml = renderToStaticMarkup(createElement(RunHistoryPanel, {
      runs: [runA, runB],
      active: '',
      language: 'ru',
      t: texts.ru,
      loading: false,
      readOnly: false,
      canPromote: true,
      onSelect: () => {},
      onPromote: () => {},
      compareLabel: 'fit2',
      onCompare: () => {},
      comparison: singleMatching,
    }));

    expect(singleHtml).toContain('data-testid="run-compare-card"');
    expect(singleHtml).not.toContain('data-testid="compare-row-sse-w-sp"');
    expect(singleHtml).toContain(compareStrings.ru.parametersMatch);

    const calcOnlyHtml = renderToStaticMarkup(createElement(RunHistoryPanel, {
      runs: [runA, runB],
      active: '',
      language: 'ru',
      t: texts.ru,
      loading: false,
      readOnly: false,
      canPromote: false,
      onSelect: () => {},
      onPromote: () => {},
      compareLabel: 'fit2',
      onCompare: () => {},
      comparison: { ...singleMatching, hasParComparison: false },
    }));
    expect(calcOnlyHtml).toContain(compareStrings.ru.missingResultPar);
  });

  it('renders compact loading and error states inside run-compare-card without flashing empty metrics', () => {
    const loadingHtml = renderToStaticMarkup(createElement(RunHistoryPanel, {
      runs: [runA, runB],
      active: '',
      language: 'ru',
      t: texts.ru,
      loading: false,
      readOnly: false,
      canPromote: true,
      onSelect: () => {},
      onPromote: () => {},
      compareLabel: 'fit2',
      onCompare: () => {},
      comparison: null,
      comparisonLoading: true,
    }));

    expect(loadingHtml).toContain('data-testid="run-compare-card"');
    expect(loadingHtml).toContain('data-testid="clear-compare-card"');
    expect(loadingHtml).toContain('data-role="a"');
    expect(loadingHtml).toContain('data-role="b"');
    expect(loadingHtml).toContain(uiStrings.ru.loadingComparison);
    expect(loadingHtml).not.toContain('run-compare-table');

    const errorHtml = renderToStaticMarkup(createElement(RunHistoryPanel, {
      runs: [runA, runB],
      active: '',
      language: 'en',
      t: texts.en,
      loading: false,
      readOnly: false,
      canPromote: true,
      onSelect: () => {},
      onPromote: () => {},
      compareLabel: 'fit2',
      onCompare: () => {},
      comparison: null,
      comparisonLoading: false,
      comparisonError: 'run "fit2": missing output curve',
    }));

    expect(errorHtml).toContain('data-testid="run-compare-card"');
    expect(errorHtml).toContain('data-testid="clear-compare-card"');
    expect(errorHtml).toContain('role="alert"');
    expect(errorHtml).toContain('run &quot;fit2&quot;: missing output curve');
    expect(errorHtml).not.toContain('run-compare-table');
  });

  it('renders localized ConditionsComparison badges for match, differ, and unknown states', () => {
    const baseComparison: RunComparison = {
      labelA: 'runA',
      labelB: 'runB',
      sseWA: 0.05,
      sseWB: 0.04,
      deltaSseW: -0.01,
      hasDistinctSpectrumLoss: false,
      fractions: [],
      hasParComparison: false,
      siteCount: 1,
      paramDiffs: [],
    };
    const renderConditions = (conditions: RunComparison['conditions'], language: 'ru' | 'en' = 'ru') =>
      renderToStaticMarkup(createElement(RunHistoryPanel, {
        runs: [runA, runB],
        active: 'runA',
        language,
        t: texts[language],
        loading: false,
        readOnly: false,
        canPromote: false,
        onSelect: () => {},
        onPromote: () => {},
        compareLabel: 'runB',
        onCompare: () => {},
        comparison: { ...baseComparison, conditions },
      }));

    const matchHtml = renderConditions({ status: 'match' }, 'ru');
    expect(matchHtml).toContain('data-testid="run-compare-conditions"');
    expect(matchHtml).toContain('data-status="match"');
    expect(matchHtml).toContain('Условия расчёта:');
    expect(matchHtml).toContain('Совпадают');

    const differHtml = renderConditions({ status: 'differ', differences: ['weights', 'field_window'] }, 'ru');
    expect(differHtml).toContain('data-status="differ"');
    expect(differHtml).toContain('Отличаются: веса, окно поля');

    const unknownEn = renderConditions({ status: 'unknown' }, 'en');
    expect(unknownEn).toContain('data-status="unknown"');
    expect(unknownEn).toContain('Run conditions:');
    expect(unknownEn).toContain('Unknown');
  });
});

describe('SpectrumPanel metrics formatting, multi-spectrum scope, and compare legend', () => {
  const weightsStub = makeWeightsStub();

  it('formats metrics with unified formatScientific and keeps clean single-spectrum labels plus compare legend', () => {
    const baseView: View = {
      experiment: makeSpectrum({}),
      start: makeSpectrum({ sse_w: 0.2 }),
      finish: makeSpectrum({ sse_w: 0.04631, sse_unw: 0.0004631 }),
      fieldWindow: null,
      issues: null,
      naver: 1,
      residualStart: [0, 0.1, 0],
      residualFinish: [0, 0.02, 0],
    };
    const startOnlyCompare: View = {
      experiment: null,
      start: makeSpectrum({ sse_w: 0.15 }),
      finish: null,
      fieldWindow: null,
      issues: null,
      naver: 1,
      residualStart: [0, 0.08, 0],
      residualFinish: null,
    };

    const htmlDefault = renderToStaticMarkup(createElement(SpectrumPanel, {
      data: baseView,
      step: null,
      accepted: false,
      spectrum: 0,
      theme: 'dark',
      language: 'ru',
      t: texts.ru,
      logs: [],
      identity: 'dir|nam|0|0|runA',
      busy: false,
      showLog: false,
      startFractions: [],
      finishFractions: [],
      inputs: undefined,
      result: null,
      weights: weightsStub,
      onSetIwflag: () => {},
      compareView: startOnlyCompare,
      compareLabel: '',
      onClearCompare: () => {},
    }));

    expect(htmlDefault).toContain('data-testid="metric-loss-weighted"');
    expect(htmlDefault).not.toContain('data-testid="metric-spectrum-loss"');
    expect(htmlDefault).not.toContain('· серия');
    expect(htmlDefault).toContain('0.04631');
    expect(htmlDefault).not.toContain('4.6310e−2');
    expect(htmlDefault).toContain('4.6310e−4');
    expect(htmlDefault).toContain('−0.15369');
    expect(htmlDefault).toContain('Сравнение · Основной (Начало)');
    expect(htmlDefault).toContain('data-testid="clear-compare-legend"');
    expect(htmlDefault).toContain('aria-label="Сбросить сравнение"');

    // Hidden while showLog is true (solver running)
    const htmlRunning = renderToStaticMarkup(createElement(SpectrumPanel, {
      data: baseView,
      step: null,
      accepted: false,
      spectrum: 0,
      theme: 'dark',
      language: 'ru',
      t: texts.ru,
      logs: [],
      identity: 'dir|nam|0|0|runA',
      busy: false,
      showLog: true,
      startFractions: [],
      finishFractions: [],
      inputs: undefined,
      result: null,
      weights: weightsStub,
      onSetIwflag: () => {},
      compareView: startOnlyCompare,
      compareLabel: 'runB',
      onClearCompare: () => {},
    }));
    expect(htmlRunning).not.toContain('data-testid="clear-compare-legend"');
  });

  it('displays series scope and compact per-spectrum loss with optional psi angle for multi-spectrum tasks', () => {
    const seriesView: View = {
      experiment: makeSpectrum({}),
      start: makeSpectrum({ sse_w: 0.25, sse_w_sp: 0.02 }),
      finish: makeSpectrum({ sse_w: 0.04631, sse_w_sp: 0.00312, sse_unw: 1.25 }),
      fieldWindow: null,
      issues: null,
      naver: 1,
      residualStart: [0, 0.1, 0],
      residualFinish: [0, 0.02, 0],
    };

    const htmlRu = renderToStaticMarkup(createElement(SpectrumPanel, {
      data: seriesView,
      step: null,
      accepted: false,
      spectrum: 2,
      theme: 'dark',
      language: 'ru',
      t: texts.ru,
      logs: [],
      identity: 'dir|nam|0|2|runA',
      busy: false,
      showLog: false,
      startFractions: [],
      finishFractions: [],
      inputs: undefined,
      result: null,
      weights: weightsStub,
      onSetIwflag: () => {},
      seriesCount: 14,
      psiAngle: 30.5,
    }));

    expect(htmlRu).toContain('data-testid="metric-loss-weighted"');
    expect(htmlRu).toContain('Loss weighted · серия (14)');
    expect(htmlRu).toContain('data-testid="metric-spectrum-loss"');
    expect(htmlRu).toContain('Loss weighted · спектр 3/14 (ψ = 30.5°)');
    expect(htmlRu).toContain('0.00312');

    const htmlEnZeroPsi = renderToStaticMarkup(createElement(SpectrumPanel, {
      data: seriesView,
      step: null,
      accepted: false,
      spectrum: 0,
      theme: 'light',
      language: 'en',
      t: texts.en,
      logs: [],
      identity: 'dir|nam|0|0|runA',
      busy: false,
      showLog: false,
      startFractions: [],
      finishFractions: [],
      inputs: undefined,
      result: null,
      weights: weightsStub,
      onSetIwflag: () => {},
      seriesCount: 14,
      psiAngle: 0,
    }));

    expect(htmlEnZeroPsi).toContain('Loss weighted · series (14)');
    expect(htmlEnZeroPsi).toContain('Loss weighted · spectrum 1/14 (ψ = 0°)');

    // Without sse_w_sp or psiAngle: omits per-spectrum metric when sse_w_sp is absent
    const htmlNoSpLoss = renderToStaticMarkup(createElement(SpectrumPanel, {
      data: { ...seriesView, finish: makeSpectrum({ sse_w: 0.04631 }) },
      step: null,
      accepted: false,
      spectrum: 1,
      theme: 'light',
      language: 'en',
      t: texts.en,
      logs: [],
      identity: 'dir|nam|0|1|runA',
      busy: false,
      showLog: false,
      startFractions: [],
      finishFractions: [],
      inputs: undefined,
      result: null,
      weights: weightsStub,
      onSetIwflag: () => {},
      seriesCount: 5,
      psiAngle: null,
    }));

    expect(htmlNoSpLoss).toContain('Loss weighted · series (5)');
    expect(htmlNoSpLoss).not.toContain('data-testid="metric-spectrum-loss"');
  });

  it('localizes ConvergenceChart and SpectrumExport using uiStrings in RU and EN', () => {
    const convRu = renderToStaticMarkup(createElement(ConvergenceChart, { points: [], language: 'ru', theme: 'dark' }));
    expect(convRu).toContain(`aria-label="${uiStrings.ru.fitConvergence}"`);
    expect(convRu).toContain(`aria-label="${uiStrings.ru.lossScale}"`);
    expect(convRu).toContain(uiStrings.ru.noIterations);

    const convEn = renderToStaticMarkup(createElement(ConvergenceChart, { points: [{ iter: 1, sseW: 0.05, sampled: true }], language: 'en', theme: 'light' }));
    expect(convEn).toContain(`aria-label="${uiStrings.en.fitConvergence}"`);
    expect(convEn).toContain(`Loss weighted · ${uiStrings.en.observation.toLowerCase()}`);

    const expRu = renderToStaticMarkup(createElement(SpectrumExport, {
      chart: { current: null },
      language: 'ru',
      background: chartPalettes.dark.background,
      spectrum: 0,
      inputs: undefined,
      result: null,
      view: null,
      startFractions: [],
      finishFractions: [],
    }));
    expect(expRu).toContain(uiStrings.ru.exportBtn);

    const expEn = renderToStaticMarkup(createElement(SpectrumExport, {
      chart: { current: null },
      language: 'en',
      background: '#ffffff',
      spectrum: 0,
      inputs: undefined,
      result: null,
      view: null,
      startFractions: [],
      finishFractions: [],
    }));
    expect(expEn).toContain(uiStrings.en.exportBtn);
  });
});
