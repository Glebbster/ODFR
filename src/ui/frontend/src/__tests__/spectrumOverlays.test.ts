import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ConvergenceChart } from '../components/ConvergenceChart';
import { displayField } from '../eprMath';
import { uiStrings } from '../i18n/uiStrings';
import {
  buildSpectrumMarkLine, fieldMarkPrecision, fieldWindowOverlays, findNearestMarkerIndex,
  resolveCurveFileLabels, resolveFilePairLabels, resolveSpectrumSources, sampleCurveAtX, spectrumTooltipPosition, stripFileExtension,
} from '../spectrum';

describe('fieldWindowOverlays', () => {
  it('shades only excluded outer margins for 56%/100% style windows instead of the active interior', () => {
    const overlay = fieldWindowOverlays([3270.5, 3449.5], 3260, 3460);
    expect(overlay.active).toBe(true);
    expect(overlay.excludedAreas).toEqual([
      [3260, 3270.5],
      [3449.5, 3460],
    ]);
    expect(overlay.boundaryLines).toEqual([3270.5, 3449.5]);
  });

  it('returns inactive when the window covers the full plot within edge tolerance', () => {
    expect(fieldWindowOverlays([3260.5, 3459.5], 3260, 3460)).toEqual({
      excludedAreas: [],
      boundaryLines: [],
      active: false,
    });
    expect(fieldWindowOverlays([3200, 3500], 3260, 3460)).toEqual({
      excludedAreas: [],
      boundaryLines: [],
      active: false,
    });
  });

  it('handles single-sided clipping on either edge', () => {
    const leftOnly = fieldWindowOverlays([3300, 3500], 3260, 3460);
    expect(leftOnly).toEqual({
      excludedAreas: [[3260, 3300]],
      boundaryLines: [3300],
      active: true,
    });

    const rightOnly = fieldWindowOverlays([3200, 3420], 3260, 3460);
    expect(rightOnly).toEqual({
      excludedAreas: [[3420, 3460]],
      boundaryLines: [3420],
      active: true,
    });
  });

  it('masks the entire plot when the window does not overlap the plotted range', () => {
    expect(fieldWindowOverlays([3500, 3600], 3260, 3460)).toEqual({
      excludedAreas: [[3260, 3460]],
      boundaryLines: [],
      active: true,
    });
  });

  it('handles mT-converted window bounds identically', () => {
    const toMt = (h: number) => displayField(h, 'mt');
    const overlay = fieldWindowOverlays([toMt(3270.5), toMt(3449.5)], toMt(3260), toMt(3460));
    expect(overlay.active).toBe(true);
    expect(overlay.excludedAreas).toHaveLength(2);
    expect(overlay.boundaryLines).toHaveLength(2);
    expect(overlay.boundaryLines[0]).toBeCloseTo(327.05, 10);
    expect(overlay.boundaryLines[1]).toBeCloseTo(344.95, 10);
  });
});

describe('findNearestMarkerIndex', () => {
  it('picks the closest marker within pixel tolerance and ignores distant or NaN entries', () => {
    expect(findNearestMarkerIndex(205, [100, 210, 350], 18)).toBe(1);
    expect(findNearestMarkerIndex(150, [100, 210, 350], 18)).toBe(-1);
    expect(findNearestMarkerIndex(102, [NaN, 100], 18)).toBe(1);
    expect(findNearestMarkerIndex(NaN, [100, 200], 18)).toBe(-1);
  });
});

describe('buildSpectrumMarkLine', () => {
  it('merges unlabeled window boundaries with labeled ruler markers using full precision', () => {
    const line = buildSpectrumMarkLine(
      [3270.5, 3449.5],
      [3320, 3380],
      (v) => v,
      { ink: '#52665a', foreground: '#111827', windowLine: 'rgba(71, 85, 105, 0.45)' },
    );
    expect(line.precision).toBe(fieldMarkPrecision);
    expect(line.data).toHaveLength(4);
    const items = line.data as Array<{ name?: string; xAxis?: number; label?: { show?: boolean } }>;
    expect(items[0].xAxis).toBe(3270.5);
    expect(items[0].label?.show).toBe(false);
    expect(items[1].xAxis).toBe(3449.5);
    expect(items[1].label?.show).toBe(false);
    expect(items[2].name).toBe('A');
    expect(items[2].xAxis).toBe(3320);
    expect(items[2].label?.show).toBe(true);
    expect(items[3].name).toBe('B');
    expect(items[3].xAxis).toBe(3380);
  });
});

describe('ConvergenceChart close control', () => {
  it('renders localized close button and panel id when onClose is provided', () => {
    const htmlRu = renderToStaticMarkup(createElement(ConvergenceChart, {
      id: 'conv-panel-1',
      points: [{ iter: 1, sseW: 0.1 }, { iter: 2, sseW: 0.05 }],
      language: 'ru',
      theme: 'dark',
      onClose: () => {},
    }));
    expect(htmlRu).toContain('id="conv-panel-1"');
    expect(htmlRu).toContain(`aria-label="${uiStrings.ru.closeConvergence}"`);
    expect(htmlRu).toContain('data-testid="convergence-close"');

    const htmlEn = renderToStaticMarkup(createElement(ConvergenceChart, {
      points: [{ iter: 1, sseW: 0.1 }],
      language: 'en',
      theme: 'light',
      onClose: () => {},
    }));
    expect(htmlEn).toContain(`aria-label="${uiStrings.en.closeConvergence}"`);
  });
});

describe('sampleCurveAtX and spectrumTooltipPosition', () => {
  it('interpolates monotonically ascending (Gauss) and descending (g-factor) curves without dropping points', () => {
    const gauss: [number, number | null][] = [[3300, 0], [3350, 10], [3400, -10]];
    expect(sampleCurveAtX(gauss, 3325)).toBeCloseTo(5, 9);
    expect(sampleCurveAtX(gauss, 3375)).toBeCloseTo(0, 9);
    expect(sampleCurveAtX(gauss, 3290)).toBeUndefined();
    expect(sampleCurveAtX(gauss, 3410)).toBeUndefined();

    const gAxis: [number, number | null][] = [[2.05, 1], [2.02, 4], [1.99, 10]];
    expect(sampleCurveAtX(gAxis, 2.035)).toBeCloseTo(2.5, 9);
    expect(sampleCurveAtX(gAxis, 2.005)).toBeCloseTo(7, 9);
    expect(sampleCurveAtX(gAxis, 2.06)).toBeUndefined();
  });

  it('places tooltip clear of the cursor and flips cleanly near the right edge', () => {
    const [rx, ry] = spectrumTooltipPosition([120, 200], [180, 100], [700, 450]);
    expect(rx).toBe(138);
    expect(ry).toBe(150);

    const [lx] = spectrumTooltipPosition([580, 200], [180, 100], [700, 450]);
    expect(lx).toBe(382); // flipped cleanly left of cursor (580 - 180 - 18)
  });
});

describe('resolveCurveFileLabels', () => {
  it('strips extensions for normal single-folder workspaces', () => {
    expect(stripFileExtension('runs/hyp2/start.par')).toBe('start');
    expect(stripFileExtension('hgo-056.esr')).toBe('hgo-056');
    const labels = resolveCurveFileLabels({
      specIn: 'hgo-056.esr',
      parIn: 'start.par',
      parOut: 'res.par',
      fallbackExp: 'Эксперимент',
      fallbackStart: 'Начало',
      fallbackFinish: 'Финал',
    });
    expect(labels.experiment).toBe('hgo-056');
    expect(labels.start).toBe('start');
    expect(labels.finish).toBe('res');
  });

  it('disambiguates colliding stems using parent folder names (e.g. lc-fl series)', () => {
    const labels = resolveCurveFileLabels({
      specIn: 'data/000.esr',
      parIn: 'params/000.par',
      parOut: 'outputs/000.par',
      fallbackExp: 'Эксперимент',
      fallbackStart: 'Начало',
      fallbackFinish: 'Финал',
    });
    expect(labels.experiment).toBe('data/000');
    expect(labels.start).toBe('params/000');
    expect(labels.finish).toBe('outputs/000');
  });

  it('falls back cleanly to role names when file paths are absent', () => {
    const labels = resolveCurveFileLabels({
      fallbackExp: 'Эксперимент',
      fallbackStart: 'Начало',
      fallbackFinish: 'Финал',
    });
    expect(labels.experiment).toBe('Эксперимент');
    expect(labels.start).toBe('Начало');
    expect(labels.finish).toBe('Финал');
  });
});

describe('resolveFilePairLabels', () => {
  it('strips .par extensions for parameter-panel source toggles', () => {
    const labels = resolveFilePairLabels({
      inputPath: 'start.par',
      resultPath: 'res.par',
      fallbackInput: 'Входные',
      fallbackResult: 'Финал',
    });
    expect(labels).toEqual({
      input: 'start',
      result: 'res',
      inputTitle: 'start.par · Входные',
      resultTitle: 'res.par · Финал',
    });
  });

  it('disambiguates colliding stems via parent folder and falls back when paths are empty', () => {
    expect(resolveFilePairLabels({
      inputPath: 'params/000.par',
      resultPath: 'outputs/000.par',
      fallbackInput: 'Входные',
      fallbackResult: 'Финал',
    })).toMatchObject({ input: 'params/000', result: 'outputs/000' });

    expect(resolveFilePairLabels({
      inputPath: 'start.par',
      resultPath: 'start.par',
      fallbackInput: 'Входные',
      fallbackResult: 'Финал',
    })).toMatchObject({ input: 'start (Входные)', result: 'start (Финал)' });

    expect(resolveFilePairLabels({
      fallbackInput: 'Входные',
      fallbackResult: 'Финал',
    })).toMatchObject({ input: 'Входные', result: 'Финал' });
  });
});

describe('spectrum provenance after PAR reassignment', () => {
  const sources = (parameterFile: string | null, parIn = 'res.par', parOut = 'replay.par') =>
    resolveSpectrumSources({
      dir: 'C:/run', parIn, parOut,
      start: { path: 'C:/run/res_start.dat', metadata: { parameter_file: parameterFile } },
      finish: { path: 'C:/run/res.dat', metadata: { parameter_file: 'start.par' } },
    });

  it('keeps the original start and DAT names while the new input has not been recalculated', () => {
    expect(sources('replay.par')).toMatchObject({
      startFile: 'replay.par', finishFile: 'res.dat', differentStart: true, differentResult: true,
    });
  });
  it('tracks a fresh calculation without assigning its old result to the second PAR', () => {
    expect(sources('RES.par', 'C:\\run\\res.par')).toMatchObject({ differentStart: false, differentResult: true });
    expect(sources('start.par', './start.par', 'res.par')).toMatchObject({ differentStart: false, differentResult: false });
    expect(sources('A/start.par', 'B/start.par', 'res.par').differentStart).toBe(true);
  });
  it('avoids attributing a headerless DAT to the selected PAR', () => {
    expect(sources(null).startFile).toBe('res_start.dat');
  });
});
