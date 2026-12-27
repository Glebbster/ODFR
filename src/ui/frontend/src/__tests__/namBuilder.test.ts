import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { BlankProjectCard } from '../components/SyntheticWorkspace';
import { texts } from '../i18n';
import { namBuilderStrings } from '../i18n/namBuilderStrings';
import {
  applyOutputLayout,
  applyOutputLayoutWithSources,
  assignOutputsForNewSpectrum,
  assignOutputsForNewTask,
  buildParSourcesPayload,
  buildPresetTasks,
  buildPresetWithSources,
  detectInitialMode,
  duplicateTaskForBuilder,
  formatNamPreviewFallback,
  matchParForEsr,
  matchParsForEsrList,
  sortNaturally,
  validateBuilderState,
} from '../namBuilder';

describe('NAM Task Builder pure logic', () => {
  it('sorts angular series filenames naturally instead of lexicographically', () => {
    expect(sortNaturally(['100.esr', '010.esr', '000.esr', '20.esr', '090.esr'])).toEqual([
      '000.esr', '010.esr', '20.esr', '090.esr', '100.esr',
    ]);
  });

  it('generates collision-free flat and subfolder output layouts across single, series, and multi-task', () => {
    const scan = {
      dir: 'C:/calc',
      spectra: ['020.esr', '000.esr', '010.esr'],
      pars: ['000.par'],
      odfs: ['ODF.par'],
      weights: [],
      draft: null,
    };

    const singleFlat = buildPresetTasks('single', scan, ['000.esr'], 'flat', 0);
    expect(singleFlat).toHaveLength(1);
    expect(singleFlat[0].odfOut).toBe('ODFres.par');
    expect(singleFlat[0].spectra[0]).toMatchObject({
      specIn: '000.esr', parIn: '000.par', parOut: 'res.par', specOut: 'res.dat',
    });

    const seriesSub = buildPresetTasks('series', scan, [], 'subfolders', 2);
    expect(seriesSub).toHaveLength(1);
    expect(seriesSub[0].odfOut).toBe('Result_ODF/ODFres.par');
    expect(seriesSub[0].spectra.map((sp) => sp.specIn)).toEqual(['000.esr', '010.esr', '020.esr']);
    expect(seriesSub[0].spectra.map((sp) => sp.parIn)).toEqual(['000.par', 'params/spec_2.par', 'params/spec_3.par']);
    expect(seriesSub[0].spectra.map((sp) => sp.parOut)).toEqual([
      'Result_params/spec_1.par', 'Result_params/spec_2.par', 'Result_params/spec_3.par',
    ]);
    expect(seriesSub[0].spectra.map((sp) => sp.specOut)).toEqual([
      'Result_data/spec_1.dat', 'Result_data/spec_2.dat', 'Result_data/spec_3.dat',
    ]);
    expect(seriesSub[0].spectra.every((sp) => sp.odfType === 2)).toBe(true);

    const multiFlat = buildPresetTasks('multi', scan, [], 'flat', 0);
    expect(multiFlat).toHaveLength(3);
    const allOutputs = multiFlat.flatMap((tk) => [tk.odfOut, ...tk.spectra.flatMap((sp) => [sp.parOut, sp.specOut])]);
    expect(new Set(allOutputs.map((p) => p.toLowerCase())).size).toBe(allOutputs.length);

    // Duplicating identical tasks still yields strictly unique outputs after applyOutputLayout
    const dupApplied = applyOutputLayout([singleFlat[0], singleFlat[0]], 'subfolders');
    expect(dupApplied[0].odfOut).not.toBe(dupApplied[1].odfOut);
    expect(dupApplied[0].spectra[0].specOut).not.toBe(dupApplied[1].spectra[0].specOut);
  });

  it('detects collisions, missing inputs, and planned auto-created PAR/ODF files', () => {
    const s = namBuilderStrings.ru;
    const scan = {
      dir: 'C:/calc',
      spectra: ['000.esr', '010.esr'],
      pars: ['000.par'],
      odfs: [],
      weights: [],
      draft: null,
    };
    const tasks = buildPresetTasks('series', scan, [], 'flat', 2);
    const existing = new Set(['000.esr', '010.esr', '000.par']);

    // Template mode: 000.par exists -> 010.par & ODF.par planned for creation, valid!
    const ok = validateBuilderState({
      tasks, namFilename: 'namODFR.nam', existingPaths: existing,
      parSourceMode: 'template', parTemplatePath: '', strings: s,
    });
    expect(ok.valid).toBe(true);
    expect(ok.plannedCreates).toEqual([
      { path: 'ODF.par', kind: 'odf' },
      { path: '010.par', kind: 'par' },
    ]);

    // Existing-only mode rejects missing 010.par
    const missingPar = validateBuilderState({
      tasks, namFilename: 'namODFR.nam', existingPaths: existing,
      parSourceMode: 'none', parTemplatePath: '', strings: s,
    });
    expect(missingPar.valid).toBe(false);
    expect(missingPar.errors.some((e) => e.includes('010.par'))).toBe(true);

    // Output collision is caught
    const colliding = structuredClone(tasks);
    colliding[0].spectra[1].specOut = colliding[0].spectra[0].specOut;
    const dupRes = validateBuilderState({
      tasks: colliding, namFilename: 'namODFR.nam', existingPaths: existing,
      parSourceMode: 'template', parTemplatePath: '', strings: s,
    });
    expect(dupRes.valid).toBe(false);
    expect(dupRes.errors.some((e) => e.includes(s.errDuplicateOutput))).toBe(true);

    // Output overwriting input is caught
    const overwriteIn = structuredClone(tasks);
    overwriteIn[0].spectra[0].parOut = '000.par';
    const owRes = validateBuilderState({
      tasks: overwriteIn, namFilename: 'namODFR.nam', existingPaths: existing,
      parSourceMode: 'template', parTemplatePath: '', strings: s,
    });
    expect(owRes.valid).toBe(false);
    expect(owRes.errors.some((e) => e.includes(s.errOutputOverwritesInput))).toBe(true);

    expect(detectInitialMode(null, scan)).toBe('series');
    expect(formatNamPreviewFallback(tasks)).toContain("'000.esr'");
    expect(formatNamPreviewFallback(tasks)).toContain('end');
  });

  it('renders 4-workflow empty-folder hub cleanly in RU', () => {
    const html = renderToStaticMarkup(createElement(BlankProjectCard, {
      t: texts.ru,
      language: 'ru',
      busy: false,
      create: () => {},
      openSynthesis: () => {},
      openBuilder: () => {},
      importButton: createElement('button', { type: 'button' }, 'Импорт спектра'),
    }));
    expect(html).toContain('data-testid="empty-workspace-hub"');
    expect(html).toContain('Пустая папка — с чего начать?');
    expect(html).toContain('1. Импорт спектра');
    expect(html).toContain('2. Стартовый модельный проект');
    expect(html).toContain('3. Численный эксперимент');
    expect(html).toContain('4. Конструктор задания (.nam)');
    expect(html).toContain('data-testid="empty-open-builder"');
  });

  it('assigns unique subdir-scoped PAR paths for same-basename ESRs and rejects duplicate new PARs (B3)', () => {
    const s = namBuilderStrings.ru;
    const scan = {
      dir: 'C:/calc',
      spectra: ['roomA/sample.esr', 'roomB/sample.esr'],
      pars: [],
      odfs: [],
      weights: [],
      draft: null,
    };
    const existing = new Set(['rooma/sample.esr', 'roomb/sample.esr']);

    const series = buildPresetTasks('series', scan, [], 'flat', 0);
    expect(series[0].spectra.map((sp) => sp.parIn)).toEqual(['roomA/sample.par', 'roomB/sample.par']);
    const validRes = validateBuilderState({
      tasks: series,
      namFilename: 'namODFR.nam',
      existingPaths: existing,
      parSourceMode: 'preset',
      parTemplatePath: '',
      strings: s,
    });
    expect(validRes.valid).toBe(true);
    expect(validRes.plannedCreates.map((c) => c.path)).toEqual([
      'ODF.par',
      'roomA/sample.par',
      'roomB/sample.par',
    ]);

    const multi = buildPresetTasks('multi', scan, [], 'flat', 0);
    expect(multi.map((tk) => tk.spectra[0].parIn)).toEqual(['roomA/sample.par', 'roomB/sample.par']);

    // Duplicate non-existent PAR must fail validation immediately.
    const dupParTasks = structuredClone(series);
    dupParTasks[0].spectra[1].parIn = 'roomA/sample.par';
    const dupRes = validateBuilderState({
      tasks: dupParTasks,
      namFilename: 'namODFR.nam',
      existingPaths: existing,
      parSourceMode: 'preset',
      parTemplatePath: '',
      strings: s,
    });
    expect(dupRes.valid).toBe(false);
    expect(dupRes.errors.some((e) => e.includes(s.errDuplicateNewPar))).toBe(true);
  });

  it('preserves existing tasks custom output paths when adding a task or spectrum (B5)', () => {
    const existingTasks = [{
      index: 1,
      odfIn: 'ODF.par',
      odfOut: 'ODFres_t2.par', // intentionally collides with default Task 2 name
      spectra: [{
        parIn: 'start.par',
        parOut: 'kept/custom-par.par',
        specIn: 'sample.esr',
        specOut: 'kept/custom-result.dat',
        odfType: 0,
      }],
    }];

    const addedTask = assignOutputsForNewTask(existingTasks, {
      index: 2,
      odfIn: 'ODF.par',
      odfOut: '',
      spectra: [{ parIn: 'second.par', parOut: '', specIn: 'second.esr', specOut: '', odfType: 0 }],
    }, 'flat');

    // Original custom outputs stay completely untouched
    expect(existingTasks[0].odfOut).toBe('ODFres_t2.par');
    expect(existingTasks[0].spectra[0].parOut).toBe('kept/custom-par.par');
    expect(existingTasks[0].spectra[0].specOut).toBe('kept/custom-result.dat');

    // New task receives unique non-colliding outputs
    expect(addedTask.odfOut).toBe('ODFres_t2_2.par');
    expect(addedTask.spectra[0].parOut).toBe('second_t2_res.par');
    expect(addedTask.spectra[0].specOut).toBe('second_t2_res.dat');

    const addedSpec = assignOutputsForNewSpectrum(existingTasks, 0, {
      parIn: 'third.par',
      parOut: '',
      specIn: 'third.esr',
      specOut: '',
      odfType: 0,
    }, 'subfolders');
    expect(addedSpec.parOut).toBe('Result_params/spec_2.par');
    expect(addedSpec.specOut).toBe('Result_data/spec_2.dat');
    expect(existingTasks[0].spectra[0].specOut).toBe('kept/custom-result.dat');
  });

  it('keeps local dir+stem PAR ownership intact for partial sets in any order without stealing (C1)', () => {
    const partialScan = {
      dir: 'C:/calc',
      spectra: ['roomA/sample.esr', 'roomB/sample.esr'],
      pars: ['roomB/sample.par'],
      odfs: [],
      weights: [],
      draft: null,
    };

    // Series and multi modes must keep roomB/sample.par on roomB/sample.esr and create roomA/sample.par.
    const series = buildPresetTasks('series', partialScan, [], 'flat', 0);
    expect(series[0].spectra.map((sp) => [sp.specIn, sp.parIn])).toEqual([
      ['roomA/sample.esr', 'roomA/sample.par'],
      ['roomB/sample.esr', 'roomB/sample.par'],
    ]);

    const multi = buildPresetTasks('multi', partialScan, [], 'flat', 0);
    expect(multi.map((tk) => [tk.spectra[0].specIn, tk.spectra[0].parIn])).toEqual([
      ['roomA/sample.esr', 'roomA/sample.par'],
      ['roomB/sample.esr', 'roomB/sample.par'],
    ]);

    // Order independence (B before A, and A before B)
    expect(matchParsForEsrList(['roomA/sample.esr', 'roomB/sample.esr'], ['roomB/sample.par'])).toEqual([
      'roomA/sample.par',
      'roomB/sample.par',
    ]);
    expect(matchParsForEsrList(['roomB/sample.esr', 'roomA/sample.esr'], ['roomB/sample.par'])).toEqual([
      'roomB/sample.par',
      'roomA/sample.par',
    ]);

    // Partially filled 4-folder set
    expect(
      matchParsForEsrList(
        ['a/s.esr', 'b/s.esr', 'c/s.esr', 'd/s.esr'],
        ['b/s.par', 'd/s.par'],
      ),
    ).toEqual(['a/s.par', 'b/s.par', 'c/s.par', 'd/s.par']);

    // Selecting roomA/sample.esr alone or adding it manually must NOT steal roomB/sample.par
    const singleA = buildPresetTasks('single', partialScan, ['roomA/sample.esr'], 'flat', 0);
    expect(singleA[0].spectra[0].parIn).toBe('roomA/sample.par');
    expect(
      matchParForEsr('roomA/sample.esr', ['roomB/sample.par'], false, new Set(), partialScan.spectra),
    ).toBe('roomA/sample.par');

    // Separated data/ and params/ layout (unowned params/000.par with unique stem 000) still matches cleanly
    const separatedScan = {
      dir: 'C:/calc',
      spectra: ['data/000.esr', 'data/010.esr'],
      pars: ['params/000.par'],
      odfs: [],
      weights: [],
      draft: null,
    };
    const sepSeries = buildPresetTasks('series', separatedScan, [], 'flat', 0);
    expect(sepSeries[0].spectra.map((sp) => [sp.specIn, sp.parIn])).toEqual([
      ['data/000.esr', 'params/000.par'],
      ['data/010.esr', 'data/010.par'],
    ]);
  });

  it('builds 2 slots/tasks for series and multi presets when folder has 0 or 1 ESR (A1)', () => {
    const scanOne = {
      dir: 'C:/py40',
      spectra: ['hgo-040.esr'],
      pars: ['start.par'],
      odfs: ['ODF.par'],
      weights: [],
      draft: null,
    };
    const series1 = buildPresetTasks('series', scanOne, [], 'flat', 0);
    expect(series1).toHaveLength(1);
    expect(series1[0].spectra).toHaveLength(2);
    expect(series1[0].spectra.map((sp) => sp.specIn)).toEqual(['hgo-040.esr', '']);
    expect(series1[0].spectra.map((sp) => sp.parIn)).toEqual(['start.par', 'spec_2.par']);

    const multi1 = buildPresetTasks('multi', scanOne, [], 'flat', 0);
    expect(multi1).toHaveLength(2);
    expect(multi1.map((tk) => tk.spectra[0].specIn)).toEqual(['hgo-040.esr', 'hgo-040.esr']);
    expect(multi1.map((tk) => tk.spectra[0].parIn)).toEqual(['start.par', 'task2.par']);

    const scanZero = {
      dir: 'C:/empty',
      spectra: [],
      pars: [],
      odfs: [],
      weights: [],
      draft: null,
    };
    const series0 = buildPresetTasks('series', scanZero, [], 'flat', 0);
    expect(series0).toHaveLength(1);
    expect(series0[0].spectra).toHaveLength(2);
    expect(series0[0].spectra.map((sp) => sp.specIn)).toEqual(['', '']);

    const multi0 = buildPresetTasks('multi', scanZero, [], 'flat', 0);
    expect(multi0).toHaveLength(2);
    expect(multi0.map((tk) => tk.spectra[0].parIn)).toEqual(['task1.par', 'task2.par']);
  });

  it('uses taskN/start.par + taskN/result.{par,dat} + taskN/ODFres.par for multi-task 1-spectrum subfolders (A2)', () => {
    const scanOne = {
      dir: 'C:/py40',
      spectra: ['hgo-040.esr'],
      pars: ['start.par'],
      odfs: ['ODF.par'],
      weights: [],
      draft: null,
    };
    const multiSub = buildPresetTasks('multi', scanOne, [], 'subfolders', 0);
    expect(multiSub).toHaveLength(2);
    expect(multiSub[0]).toMatchObject({
      odfIn: 'ODF.par',
      odfOut: 'task1/ODFres.par',
      spectra: [{
        specIn: 'hgo-040.esr',
        parIn: 'task1/start.par',
        parOut: 'task1/result.par',
        specOut: 'task1/result.dat',
      }],
    });
    expect(multiSub[1]).toMatchObject({
      odfIn: 'ODF.par',
      odfOut: 'task2/ODFres.par',
      spectra: [{
        specIn: 'hgo-040.esr',
        parIn: 'task2/start.par',
        parOut: 'task2/result.par',
        specOut: 'task2/result.dat',
      }],
    });

    // Switching flat -> subfolders -> flat stays collision-free and preserves distinct existing PARs
    const existing = new Set(['hgo-040.esr', 'start.par', 'odf.par']);
    const flatThenSub = applyOutputLayout(buildPresetTasks('multi', scanOne, [], 'flat', 0), 'subfolders', existing);
    expect(flatThenSub.map((tk) => [tk.spectra[0].parIn, tk.spectra[0].parOut, tk.spectra[0].specOut, tk.odfOut])).toEqual([
      ['task1/start.par', 'task1/result.par', 'task1/result.dat', 'task1/ODFres.par'],
      ['task2/start.par', 'task2/result.par', 'task2/result.dat', 'task2/ODFres.par'],
    ]);
    const backToFlat = applyOutputLayout(flatThenSub, 'flat', existing);
    expect(backToFlat.map((tk) => tk.spectra[0].parIn)).toEqual(['hgo-040.par', 'hgo-040_2.par']);

    // Distinct existing per-ESR local PARs stay bound (C1) while missing ones use taskN/start.par
    const partialScan = {
      dir: 'C:/calc',
      spectra: ['roomA/sample.esr', 'roomB/sample.esr'],
      pars: ['roomB/sample.par'],
      odfs: ['ODF.par'],
      weights: [],
      draft: null,
    };
    const partialMultiSub = buildPresetTasks('multi', partialScan, [], 'subfolders', 0);
    expect(partialMultiSub.map((tk) => [tk.spectra[0].specIn, tk.spectra[0].parIn, tk.spectra[0].parOut, tk.spectra[0].specOut])).toEqual([
      ['roomA/sample.esr', 'task1/start.par', 'task1/result.par', 'task1/result.dat'],
      ['roomB/sample.esr', 'roomB/sample.par', 'task2/result.par', 'task2/result.dat'],
    ]);
  });

  it('names single-task subfolder outputs spec_1/spec_2 without start/finish and places new PARs under params/ (A3)', () => {
    const scanWithPar = {
      dir: 'C:/py40',
      spectra: ['hgo-040.esr'],
      pars: ['start.par'],
      odfs: ['ODF.par'],
      weights: [],
      draft: null,
    };
    const singleExistingPar = buildPresetTasks('single', scanWithPar, [], 'subfolders', 0);
    expect(singleExistingPar[0]).toMatchObject({
      odfOut: 'Result_ODF/ODFres.par',
      spectra: [{
        specIn: 'hgo-040.esr',
        parIn: 'start.par', // existing file on disk is kept
        parOut: 'Result_params/spec_1.par',
        specOut: 'Result_data/spec_1.dat',
      }],
    });

    const scanNoPar = {
      dir: 'C:/fresh',
      spectra: ['hgo-040.esr'],
      pars: [],
      odfs: [],
      weights: [],
      draft: null,
    };
    const singleNoPar = buildPresetTasks('single', scanNoPar, [], 'subfolders', 0);
    expect(singleNoPar[0]).toMatchObject({
      odfOut: 'Result_ODF/ODFres.par',
      spectra: [{
        specIn: 'hgo-040.esr',
        parIn: 'params/spec_1.par',
        parOut: 'Result_params/spec_1.par',
        specOut: 'Result_data/spec_1.dat',
      }],
    });

    // Multi-task with multi-spectrum task gets taskN/Result_params/spec_K.par
    const multiSeries = applyOutputLayout([
      {
        index: 1,
        odfIn: 'ODF.par',
        odfOut: '',
        spectra: [
          { parIn: 'a.par', parOut: '', specIn: 'a.esr', specOut: '', odfType: 2 },
          { parIn: 'b.par', parOut: '', specIn: 'b.esr', specOut: '', odfType: 2 },
        ],
      },
      {
        index: 2,
        odfIn: 'ODF.par',
        odfOut: '',
        spectra: [{ parIn: 'c.par', parOut: '', specIn: 'c.esr', specOut: '', odfType: 0 }],
      },
    ], 'subfolders', new Set());
    expect(multiSeries[0].odfOut).toBe('task1/ODFres.par');
    expect(multiSeries[0].spectra.map((sp) => [sp.parIn, sp.parOut, sp.specOut])).toEqual([
      ['task1/params/spec_1.par', 'task1/Result_params/spec_1.par', 'task1/Result_data/spec_1.dat'],
      ['task1/params/spec_2.par', 'task1/Result_params/spec_2.par', 'task1/Result_data/spec_2.dat'],
    ]);
    expect(multiSeries[1].odfOut).toBe('task2/ODFres.par');
    expect(multiSeries[1].spectra[0]).toMatchObject({
      parIn: 'task2/start.par',
      parOut: 'task2/result.par',
      specOut: 'task2/result.dat',
    });
  });

  it('preserves distinct per-task PAR sources across layout switches and task duplication (N1)', () => {
    const s = namBuilderStrings.ru;
    const existing = new Set(['sample.esr', 'a.par', 'b.par', 'odf.par']);
    const initialTasks = [
      {
        index: 1,
        odfIn: 'ODF.par',
        odfOut: 'ODFres_t1.par',
        spectra: [{ parIn: 'a.par', parOut: 'a_res.par', specIn: 'sample.esr', specOut: 'a_res.dat', odfType: 0 }],
      },
      {
        index: 2,
        odfIn: 'ODF.par',
        odfOut: 'ODFres_t2.par',
        spectra: [{ parIn: 'b.par', parOut: 'b_res.par', specIn: 'sample.esr', specOut: 'b_res.dat', odfType: 0 }],
      },
    ];

    // Switching to subfolders maps task1/start.par <- a.par and task2/start.par <- b.par
    const sub = applyOutputLayoutWithSources(initialTasks, 'subfolders', existing, {}, true);
    expect(sub.tasks.map((tk) => tk.spectra[0].parIn)).toEqual(['task1/start.par', 'task2/start.par']);
    expect(sub.parSources).toEqual({
      'task1/start.par': 'a.par',
      'task2/start.par': 'b.par',
    });

    // Validation succeeds without requiring a single global parTemplatePath
    const val = validateBuilderState({
      tasks: sub.tasks,
      namFilename: 'nam_sub.nam',
      existingPaths: existing,
      parSourceMode: 'template',
      parTemplatePath: '',
      parSources: sub.parSources,
      strings: s,
    });
    expect(val.valid).toBe(true);
    expect(val.unsourcedMissingParCount).toBe(0);
    expect(val.plannedCreates).toEqual([
      { path: 'task1/start.par', kind: 'par', sourcePar: 'a.par' },
      { path: 'task2/start.par', kind: 'par', sourcePar: 'b.par' },
    ]);

    // Duplicating Task 2 (b.par origin) preserves b.par, NOT a.par
    const dupChained = duplicateTaskForBuilder({
      tasks: sub.tasks,
      activeTaskIndex: 1,
      layout: 'subfolders',
      existingPaths: existing,
      parSources: sub.parSources,
      parSourceMode: 'template',
    });
    expect(dupChained.tasks[2].spectra[0].parIn).toBe('task3/start.par');
    expect(dupChained.parSources['task3/start.par']).toBe('b.par');

    // Switching back to flat restores original existing a.par & b.par for Tasks 1 & 2 and keeps b.par source for Task 3!
    const backFlat = applyOutputLayoutWithSources(dupChained.tasks, 'flat', existing, dupChained.parSources, true);
    expect(backFlat.tasks[0].spectra[0].parIn).toBe('a.par');
    expect(backFlat.tasks[1].spectra[0].parIn).toBe('b.par');
    expect(backFlat.tasks[2].spectra[0].parIn).toBe('sample.par');
    expect(backFlat.parSources['sample.par']).toBe('b.par');

    // In existing-only mode (parSourceMode = 'none'), switching to subfolders keeps a.par & b.par intact
    const subNoCreate = applyOutputLayoutWithSources(initialTasks, 'subfolders', existing, {}, false);
    expect(subNoCreate.tasks.map((tk) => tk.spectra[0].parIn)).toEqual(['a.par', 'b.par']);
    expect(subNoCreate.tasks.map((tk) => tk.spectra[0].specOut)).toEqual(['task1/result.dat', 'task2/result.dat']);
  });

  it('never hijacks unrelated existing PAR files on disk during duplication, layout switch, or preset generation (N2)', () => {
    const existingWithForeign = new Set([
      'sample.esr', 'a.par', 'b.par', 'odf.par', 'task2/start.par', 'task3/start.par', 'task2.par',
    ]);
    const subExistingTasks = [
      {
        index: 1,
        odfIn: 'ODF.par',
        odfOut: 'task1/ODFres.par',
        spectra: [{ parIn: 'a.par', parOut: 'task1/result.par', specIn: 'sample.esr', specOut: 'task1/result.dat', odfType: 0 }],
      },
      {
        index: 2,
        odfIn: 'ODF.par',
        odfOut: 'task2/ODFres.par',
        spectra: [{ parIn: 'b.par', parOut: 'task2/result.par', specIn: 'sample.esr', specOut: 'task2/result.dat', odfType: 0 }],
      },
    ];

    // Duplicating Task B must skip foreign task3/start.par on disk and map task3/start_2.par <- b.par
    const dupB = duplicateTaskForBuilder({
      tasks: subExistingTasks,
      activeTaskIndex: 1,
      layout: 'subfolders',
      existingPaths: existingWithForeign,
      parSources: {},
      parSourceMode: 'template',
    });
    expect(dupB.tasks[2].spectra[0].parIn).toBe('task3/start_2.par');
    expect(dupB.parSources['task3/start_2.par']).toBe('b.par');

    // Switching to subfolders must skip foreign task2/start.par on disk and map task2/start_2.par <- b.par
    const switched = applyOutputLayoutWithSources(subExistingTasks, 'subfolders', existingWithForeign, {}, true);
    expect(switched.tasks.map((tk) => tk.spectra[0].parIn)).toEqual(['task1/start.par', 'task2/start_2.par']);
    expect(switched.parSources).toEqual({
      'task1/start.par': 'a.par',
      'task2/start_2.par': 'b.par',
    });

    // Multi preset on 1 ESR with unrelated task2.par on disk must NOT hijack task2.par
    const presetMulti = buildPresetWithSources('multi', {
      dir: 'C:/calc',
      spectra: ['sample.esr'],
      pars: ['sample.par', 'task2.par'],
      odfs: ['ODF.par'],
      weights: [],
      draft: null,
    }, [], 'flat', 0);
    expect(presetMulti.tasks.map((tk) => tk.spectra[0].parIn)).toEqual(['sample.par', 'task2_2.par']);
  });

  it('keeps slot-bound source across empty-then-renamed PAR (N1b) and flags rescan disk conflict while preserving Go payload (N2b)', () => {
    const s = namBuilderStrings.ru;
    const baseExisting = new Set(['sample.esr', 'a.par', 'b.par', 'odf.par']);
    const subExistingTasks = [
      {
        index: 1,
        odfIn: 'ODF.par',
        odfOut: 'task1/ODFres.par',
        spectra: [{ parIn: 'a.par', parOut: 'task1/result.par', specIn: 'sample.esr', specOut: 'task1/result.dat', odfType: 0 }],
      },
      {
        index: 2,
        odfIn: 'ODF.par',
        odfOut: 'task2/ODFres.par',
        spectra: [{ parIn: 'b.par', parOut: 'task2/result.par', specIn: 'sample.esr', specOut: 'task2/result.dat', odfType: 0 }],
      },
    ];

    // Duplicate Task B -> slotSources[2][0] === 'b.par'
    const dup = duplicateTaskForBuilder({
      tasks: subExistingTasks,
      activeTaskIndex: 1,
      layout: 'subfolders',
      existingPaths: baseExisting,
      parSources: {},
      parSourceMode: 'template',
    });
    expect(dup.tasks[2].spectra[0].parIn).toBe('task3/start.par');
    expect(dup.slotSources).toEqual([[''], [''], ['b.par']]);

    // N1b: clearing parIn to '' and then typing 'task3/custom.par' preserves slotSources[2][0] === 'b.par'
    const cleared = structuredClone(dup.tasks);
    cleared[2].spectra[0].parIn = '';
    const renamed = structuredClone(cleared);
    renamed[2].spectra[0].parIn = 'task3/custom.par';
    const valRenamed = validateBuilderState({
      tasks: renamed,
      namFilename: 'nam_custom.nam',
      existingPaths: baseExisting,
      parSourceMode: 'template',
      parTemplatePath: '',
      slotSources: dup.slotSources,
      strings: s,
    });
    expect(valRenamed.valid).toBe(true);
    expect(valRenamed.plannedCreates).toEqual([{ path: 'task3/custom.par', kind: 'par', sourcePar: 'b.par' }]);
    expect(buildParSourcesPayload(renamed, dup.slotSources, 'template')).toEqual({
      'task3/custom.par': 'b.par',
    });

    // N2b: foreign task3/start.par appears on disk before save (e.g. after Rescan)
    const afterRescanExisting = new Set([...baseExisting, 'task3/start.par']);
    const valConflict = validateBuilderState({
      tasks: dup.tasks,
      namFilename: 'nam_conflict.nam',
      existingPaths: afterRescanExisting,
      parSourceMode: 'template',
      parTemplatePath: '',
      slotSources: dup.slotSources,
      strings: s,
    });
    expect(valConflict.valid).toBe(false);
    expect(valConflict.errors.some((e) => e.includes(s.errPlannedParExists) && e.includes('task3/start.par'))).toBe(true);
    // Payload STILL keeps task3/start.par -> b.par so Go rejects collision even if submitted directly
    expect(buildParSourcesPayload(dup.tasks, dup.slotSources, 'template')).toEqual({
      'task3/start.par': 'b.par',
    });

    // Re-applying layout resolves the N2b conflict cleanly to task3/start_2.par <- b.par
    const resolved = applyOutputLayoutWithSources(
      dup.tasks, 'subfolders', afterRescanExisting, {}, true, dup.slotSources,
    );
    expect(resolved.tasks[2].spectra[0].parIn).toBe('task3/start_2.par');
    expect(resolved.slotSources[2][0]).toBe('b.par');
    expect(buildParSourcesPayload(resolved.tasks, resolved.slotSources, 'template')).toEqual({
      'task1/start.par': 'a.par',
      'task2/start.par': 'b.par',
      'task3/start_2.par': 'b.par',
    });
  });
});
