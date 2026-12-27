import { beforeEach, describe, expect, it } from 'vitest';
import type { NamFile, Site, Snapshot } from '../api';
import { changedLines } from '../diff';
import { flagLabel, flagTone } from '../components/Fields';
import { localPath } from '../components/WorkspaceTab';
import { texts } from '../i18n';
import { fillMissingOutputPaths, hasAllOutputPaths, hasFitOutputs, independent, inheritedValue, parseNumericDraft, removeSiteAt, tensorSymmetry, updateSpin } from '../parameters';
import { formatParamRow, formatSiteLocal, parseParamRowPaste, parseParSnippet } from '../parClipboard';
import { useEditor } from '../store';
import { editorShortcut } from '../shortcuts';

const initial: Snapshot = {
  dir: 'C:/calc', namFiles: ['namODFR.nam'], nam: {
    path: 'C:/calc/namODFR.nam', source: 'YQ==', raw: 'a', tasks: [{ index: 1, odfIn: 'ODF.par', odfOut: 'ODFres.par', spectra: [] }],
  }, labels: [], files: [], scan: null, tasks: [], revision: 'abc', issues: [],
};
describe('workspace draft and numerical editing', () => {
  beforeEach(() => useEditor.getState().load(initial));

  it('restores the original reference on undo and keeps the on-disk bytes', () => {
    useEditor.getState().change((draft) => { draft.nam!.tasks[0].odfIn = 'second.par'; });
    const firstEdit = useEditor.getState().draft;
    expect(firstEdit?.nam?.source).toBe('YQ==');
    expect(firstEdit?.revision).toBe('abc');
    expect(firstEdit?.nam?.tasks[0].odfIn).toBe('second.par');
    expect(useEditor.getState().saved).toBe(initial);
    useEditor.getState().undo();
    expect(useEditor.getState().draft).toBe(initial);
    useEditor.getState().redo();
    expect(useEditor.getState().draft).toBe(firstEdit);
  });

  it('skips unchanged edits and clears redo after a new edit', () => {
    useEditor.getState().change((draft) => { draft.nam!.path = initial.nam!.path; });
    expect(useEditor.getState().past).toHaveLength(0);
    useEditor.getState().change((draft) => { draft.nam!.tasks[0].odfIn = 'one.par'; });
    useEditor.getState().undo();
    useEditor.getState().change((draft) => { draft.nam!.tasks[0].odfIn = 'two.par'; });
    expect(useEditor.getState().future).toHaveLength(0);
  });

  it('treats a local Windows path and its absolute form as the same workspace link', () => {
    expect(localPath('C:\\calc', 'c:\\CALC\\params\\sample.par')).toBe('params/sample.par');
    expect(localPath('C:/calc', 'C:/calculated/sample.par')).toBe('C:/calculated/sample.par');
    expect(localPath('/tmp/calc', '/tmp/CALC/sample.par')).toBe('/tmp/CALC/sample.par');
  });

  it('accepts scientific and locale input while rejecting partial and invalid numbers', () => {
    expect(parseNumericDraft('−1')).toBeUndefined();
    expect(parseNumericDraft('-1,25D-4')).toBe(-0.000125);
    expect(parseNumericDraft('3.0', true)).toBe(3);
    expect(parseNumericDraft('.25')).toBe(0.25);
    for (const draft of ['', '-', '1e-', '1.2.3', 'Infinity', '1e999']) expect(parseNumericDraft(draft)).toBeUndefined();
    expect(parseNumericDraft('3.5', true)).toBeUndefined();
    expect(parseNumericDraft('0', true, 1)).toBeUndefined();
  });
});

it('shows inserted and changed raw lines without highlighting shifted matching lines', () => {
  expect(changedLines(['header', 'before', 'shared'], ['header', 'insert', 'after', 'shared'])).toEqual({
    before: [false, true, false], after: [false, true, true, false],
  });
});

it('resolves save and undo shortcuts on Cyrillic and Latin keyboard layouts', () => {
  const modifiers = { ctrlKey: true, metaKey: false, altKey: false, shiftKey: false };
  expect(editorShortcut({ ...modifiers, key: 'ы', code: 'KeyS' })).toBe('save');
  expect(editorShortcut({ ...modifiers, key: 'я', code: 'KeyZ' })).toBe('undo');
  expect(editorShortcut({ ...modifiers, key: 'Я', code: 'KeyZ', shiftKey: true })).toBe('redo');
  expect(editorShortcut({ ...modifiers, ctrlKey: false, metaKey: true, key: 's', code: 'KeyS' })).toBe('save');
  expect(editorShortcut({ ...modifiers, key: 'y', code: 'KeyY' })).toBe('redo');
  expect(editorShortcut({ ...modifiers, key: 'ы', code: 'KeyS', altKey: true })).toBeUndefined();
  expect(editorShortcut({ ...modifiers, key: 'ы', code: 'KeyS', ctrlKey: false })).toBeUndefined();
});

describe('tensor and inheritance controls', () => {
  const values = [{ value: 2, flag: 1 }, { value: 3, flag: 0 }, { value: 5, flag: 1 }];
  it('applies iso, axial g/A/D and axial W using the correct ODFR links', () => {
    expect(tensorSymmetry('g', 'iso', values)).toEqual([
      { value: 2, flag: 1 }, { value: 2, flag: 5 }, { value: 2, flag: 5 },
    ]);
    for (const kind of ['g', 'a', 'd'] as const) {
      expect(tensorSymmetry(kind, 'axial', values).map((parameter) => parameter.flag)).toEqual([1, 4, 1]);
    }
    const local = values.map((value) => ({ ...value, flag: value.flag + 10 }));
    const axialW = tensorSymmetry('w', 'axial', local);
    expect(axialW.map((parameter) => parameter.flag)).toEqual([11, 15, 11]);
    expect(tensorSymmetry('w', 'rhombic', axialW).map((parameter) => parameter.flag)).toEqual([11, 11, 11]);
    expect(values[1]).toEqual({ value: 3, flag: 0 });
  });
  it('shows inherited values and detaches flags locally without modifying PAR #1', () => {
    const path = 'sites.0.g.1.value';
    const inheritance = { [path]: true };
    expect(inheritedValue(path, 3, 2, inheritance)).toBe(2);
    expect(inheritedValue('sites.0.angles.1.value', 3, 2, inheritance)).toBe(3);
    expect(independent({ value: 3, flag: 1 }, values[0])).toEqual({ value: 2, flag: 11 });
    expect(values[0]).toEqual({ value: 2, flag: 1 });
  });
});

function makeSite(overrides: Partial<Site> = {}): Site {
  const zero = () => ({ value: 0, flag: 0 });
  const triple = () => [zero(), zero(), zero()];
  return {
    siteType: 0,
    in2: 0,
    gamman: 0.0003077,
    nort: 20,
    keyLib: 0,
    ipdf: 0,
    ipt: 0,
    itw: 0,
    ist: 0,
    cgtol: 1e-6,
    nstep: 0,
    basis: [16, 15, 8, 2, 0],
    nonBrownian: [0, 0, 0],
    shift: zero(),
    phase: zero(),
    content: { value: 1, flag: 0 },
    gib0: zero(),
    gib2: zero(),
    gibX: zero(),
    lbg: zero(),
    lbl: zero(),
    w: [{ value: 1, flag: 0 }, { value: 1, flag: 5 }, { value: 1, flag: 5 }],
    g: [{ value: 2.008, flag: 0 }, { value: 2.006, flag: 0 }, { value: 2.002, flag: 0 }],
    a: triple(),
    magTilt: triple(),
    d: [{ value: 1e7, flag: 0 }, { value: 1e7, flag: 4 }, { value: 5e7, flag: 0 }],
    diffTilt: triple(),
    pm: triple(),
    jumps: triple(),
    pot1: triple(),
    pot2: triple(),
    lib1: triple(),
    lib2: triple(),
    angles: triple(),
    addNuclei: [],
    ...overrides,
  };
}

describe('spin defaults and site removal', () => {
  it('sets IPNMX and NSTEP=1000 when switching singlet 0 to triplet 2', () => {
    const site = makeSite({ in2: 0, nstep: 0, basis: [16, 15, 8, 2, 0] });
    updateSpin(site, 2);
    expect(site.in2).toBe(2);
    expect(site.basis[4]).toBe(2);
    expect(site.nstep).toBe(1000);

    const preset = makeSite({ in2: 0, nstep: 250, basis: [16, 15, 8, 2, 4] });
    updateSpin(preset, 2);
    expect(preset.basis[4]).toBe(4);
    expect(preset.nstep).toBe(250);
  });

  it('removes a site while safely clearing or shifting siteType and 91..95 flags', () => {
    const single = [makeSite()];
    expect(removeSiteAt(single, 0)).toBe(single);

    const s0 = makeSite();
    const s1 = makeSite({
      siteType: 1,
      g: [{ value: 2, flag: 91 }, { value: 2, flag: 0 }, { value: 2, flag: 0 }],
    });
    const s2 = makeSite({
      siteType: 2,
      d: [{ value: 1e7, flag: 92 }, { value: 1e7, flag: 91 }, { value: 1e7, flag: 95 }],
    });

    // Removing site 0 shifts references to old site 1 (siteType=2, flag=92) down to 1 / 91,
    // resets new site 0's siteType and deleted-site flags (91 -> 0), and clears out-of-range 95 -> 0.
    const afterRemoveFirst = removeSiteAt([s0, s1, s2], 0);
    expect(afterRemoveFirst).toHaveLength(2);
    expect(afterRemoveFirst[0].siteType).toBe(0);
    expect(afterRemoveFirst[0].g[0].flag).toBe(0);
    expect(afterRemoveFirst[1].siteType).toBe(1);
    expect(afterRemoveFirst[1].d.map((p) => p.flag)).toEqual([91, 0, 0]);

    // Removing site 1 clears references to site 1 (siteType=2, flag=92) while preserving flag=91.
    const afterRemoveMiddle = removeSiteAt([s0, s1, s2], 1);
    expect(afterRemoveMiddle).toHaveLength(2);
    expect(afterRemoveMiddle[1].siteType).toBe(0);
    expect(afterRemoveMiddle[1].d.map((p) => p.flag)).toEqual([0, 91, 0]);
  });
});

describe('native .par clipboard formatting and parsing', () => {
  const current3 = [{ value: 2.0, flag: 1 }, { value: 2.0, flag: 4 }, { value: 2.0, flag: 2 }];
  const current4 = [{ value: 1.0, flag: 1 }, { value: 1.0, flag: 5 }, { value: 1.0, flag: 5 }, { value: 0.2, flag: 0 }];

  it('formats native .par rows with scientific notation for large and tiny magnitudes', () => {
    expect(formatParamRow(
      [{ value: 2.007138006482, flag: 0 }, { value: 2.009865020642, flag: 0 }, { value: 2.002463007919, flag: 0 }],
      'g-values',
    )).toBe('2.007138006482  0  2.009865020642  0  2.002463007919  0  g-values');
    expect(formatParamRow(
      [{ value: 1e7, flag: 2 }, { value: 0, flag: 0 }, { value: 5e-5, flag: 1 }],
      'Dx, Dy, Dz',
    )).toBe('1e+7  2  0  0  5e-5  1  Dx, Dy, Dz');
  });

  it('parses single-row .par pastes and leaves single numbers to normal input paste', () => {
    expect(parseParamRowPaste('2.0075', 3, current3)).toBeNull();
    expect(parseParamRowPaste('2,0075', 3, current3)).toBeNull();

    expect(parseParamRowPaste('2.007  2.009  2.002', 3, current3)).toEqual([
      { value: 2.007, flag: 1 },
      { value: 2.009, flag: 4 },
      { value: 2.002, flag: 2 },
    ]);

    expect(parseParamRowPaste('2.007138006482  0  2.009865020642  1  2.002463007919  2  g-values', 3, current3)).toEqual([
      { value: 2.007138006482, flag: 0 },
      { value: 2.009865020642, flag: 1 },
      { value: 2.002463007919, flag: 2 },
    ]);

    expect(parseParamRowPaste('0.45 1 0.45 5 0.60 1 0.15 0 Lorentz width', 4, current4)).toEqual([
      { value: 0.45, flag: 1 },
      { value: 0.45, flag: 5 },
      { value: 0.6, flag: 1 },
      { value: 0.15, flag: 0 },
    ]);

    expect(parseParamRowPaste('1.25D+7  2  1,25d7  4  3.5D8  2  diffusion tensor', 3, current3)).toEqual([
      { value: 1.25e7, flag: 2 },
      { value: 1.25e7, flag: 4 },
      { value: 3.5e8, flag: 2 },
    ]);

    // Invalid flag in odd position is rejected.
    expect(parseParamRowPaste('2.007  99  2.009  0  2.002  0  g-values', 3, current3)).toBeNull();
  });

  it('parses multi-line .par snippets and formats local fallback site text', () => {
    const base = makeSite();
    const snippet = [
      '0  0  0  ShiftExp, rmsn, iwflag',
      '2.0071  1  2.0098  0  2.0024  2  g-values',
      '6.1  1  6.1  4  33.2  1  A-values',
      '1.5D7  2  1.5D7  4  8.0D7  2  diffusion tensor',
      '10  0  20  0  30  0  diffusion tilt',
      '0.1  0  0.2  0  0.3  0  librations',
      '0.4  0  0.5  0  0.6  0  librations',
    ].join('\n');
    const parsed = parseParSnippet(snippet, base);
    expect(parsed).not.toBeNull();
    expect(parsed!.matched).toEqual(['g', 'A', 'D', 'DiffTilt', 'Lib1', 'Lib2']);
    expect(parsed!.next.shift.value).toBe(0);
    expect(parsed!.next.g).toEqual([
      { value: 2.0071, flag: 1 },
      { value: 2.0098, flag: 0 },
      { value: 2.0024, flag: 2 },
    ]);
    expect(parsed!.next.a).toEqual([
      { value: 6.1, flag: 1 },
      { value: 6.1, flag: 4 },
      { value: 33.2, flag: 1 },
    ]);
    expect(parsed!.next.d).toEqual([
      { value: 1.5e7, flag: 2 },
      { value: 1.5e7, flag: 4 },
      { value: 8e7, flag: 2 },
    ]);
    expect(parsed!.next.diffTilt.map((p) => p.value)).toEqual([10, 20, 30]);
    expect(parsed!.next.lib1.map((p) => p.value)).toEqual([0.1, 0.2, 0.3]);
    expect(parsed!.next.lib2.map((p) => p.value)).toEqual([0.4, 0.5, 0.6]);
    expect(parseParSnippet('unrelated comment text', base)).toBeNull();

    const dumped = formatSiteLocal(parsed!.next, true);
    expect(dumped).toContain('ItypeSite');
    expect(dumped).toContain('g-values');
    expect(dumped).toContain('A-values');
    expect(dumped).toContain('Dx, Dy, Dz');
  });
});

describe('flag labels and visual tones', () => {
  it('maps ODFR xpack.f flags to accurate Russian and English labels', () => {
    expect(flagLabel(2, texts.en)).toMatch(/transformed/i);
    expect(flagLabel(2, texts.ru)).toMatch(/преобр\./i);
    expect(flagLabel(3, texts.en)).toMatch(/trace/i);
    expect(flagLabel(3, texts.ru)).toMatch(/след/i);
    expect(flagLabel(7, texts.en)).toMatch(/jointly/i);
    expect(flagLabel(7, texts.ru)).toMatch(/совместно/i);
    expect(flagLabel(8, texts.en)).not.toBe(texts.en.flagOther);
    expect(flagLabel(8, texts.ru)).not.toBe(texts.ru.flagOther);
    expect(flagLabel(10, texts.en)).toMatch(/locally/i);
    expect(flagLabel(10, texts.ru)).toMatch(/локально/i);
    expect(flagLabel(91, texts.en)).toContain('1');
    expect(flagLabel(93, texts.ru)).toContain('3');

    expect(flagTone(0)).toBe('fixed');
    expect(flagTone(10)).toBe('fixed');
    expect(flagTone(1)).toBe('vary');
    expect(flagTone(2)).toBe('vary');
    expect(flagTone(12)).toBe('vary');
    expect(flagTone(3)).toBe('link');
    expect(flagTone(4)).toBe('link');
    expect(flagTone(5)).toBe('link');
    expect(flagTone(91)).toBe('link');
    expect(flagTone(6)).toBe('broadcast');
    expect(flagTone(7)).toBe('broadcast');
    expect(flagTone(8)).toBe('broadcast');
  });
});

describe('fit output path validation and auto-fill', () => {
  it.each([
    ['././000_res.par', 'C:/work/run'],
    ['results/../000_res.par', 'C:/work/run'],
    ['RESULTS\\nested/../..\\000_RES.PAR', 'C:/work/run'],
    ['../run/000_res.par', 'C:/work/run'],
    ['c:\\WORK\\run\\.\\000_RES.PAR', 'C:/work/run'],
    ['\\\\?\\C:\\work\\run\\000_res.par', 'C:/work/run'],
    ['\\\\SERVER\\Share\\run\\results\\..\\000_res.par', '//server/share/run'],
    ['\\\\?\\UNC\\server\\share\\run\\000_res.par', '//server/share/run'],
    ['/work/run/results/../000_res.par', '/work/run'],
    ['D:/work/run/000_res.par', 'C:/work/run', '000_res.par'],
    ['//server/other-share/run/000_res.par', '//server/share/run', '000_res.par'],
  ])('generates a distinct output when %s is already listed in %s', (existing, dir, expected = '000_res_2.par') => {
    const nam: NamFile = { path: `${dir}/namODFR.nam`, tasks: [{
      index: 1, odfIn: 'ODF.par', odfOut: 'ODFres.par', spectra: [
        { parIn: 'a.par', parOut: '', specIn: '000.esr', specOut: '', odfType: 0 },
        { parIn: 'b.par', parOut: existing, specIn: '010.esr', specOut: '010.dat', odfType: 0 },
      ],
    }] };

    fillMissingOutputPaths(nam, dir);

    expect(nam.tasks[0].spectra[0].parOut).toBe(expected);
    expect(nam.tasks[0].spectra[1].parOut).toBe(existing);
  });

  it('detects missing fit output paths and fills defaults without overwriting existing paths or colliding', () => {
    const single: NamFile = {
      path: 'namODFR.nam',
      tasks: [{
        index: 1,
        odfIn: 'ODF.par',
        odfOut: 'ODFres.par',
        spectra: [{ parIn: 'start.par', parOut: '', specIn: 'hgo-056.esr', specOut: '', odfType: 0 }],
      }],
    };
    expect(hasFitOutputs(single)).toBe(false);
    expect(hasAllOutputPaths(single)).toBe(false);

    fillMissingOutputPaths(single);
    expect(single.tasks[0].odfOut).toBe('ODFres.par');
    expect(single.tasks[0].spectra[0].parOut).toBe('res.par');
    expect(single.tasks[0].spectra[0].specOut).toBe('res.dat');
    expect(hasFitOutputs(single)).toBe(true);
    expect(hasAllOutputPaths(single)).toBe(true);

    const series: NamFile = {
      path: 'namODFR.nam',
      tasks: [{
        index: 1,
        odfIn: 'ODF.par',
        odfOut: '',
        spectra: [
          { parIn: 'a.par', parOut: 'custom.par', specIn: '010.esr', specOut: '', odfType: 2 },
          { parIn: 'b.par', parOut: '', specIn: '010.esr', specOut: '', odfType: 2 },
        ],
      }],
    };
    expect(hasFitOutputs(series)).toBe(false);
    fillMissingOutputPaths(series);
    expect(series.tasks[0].odfOut).toBe('ODFres.par');
    expect(series.tasks[0].spectra[0]).toMatchObject({ parOut: 'custom.par', specOut: '010_res.dat' });
    expect(series.tasks[0].spectra[1]).toMatchObject({ parOut: '010_res.par', specOut: '010_res_2.dat' });
    expect(hasFitOutputs(series)).toBe(true);

    const odfOnlyMissing: NamFile = {
      path: 'namODFR.nam',
      tasks: [{
        index: 1,
        odfIn: 'ODF.par',
        odfOut: '',
        spectra: [{ parIn: 'start.par', parOut: 'res.par', specIn: 'exp.esr', specOut: 'res.dat', odfType: 0 }],
      }],
    };
    expect(hasFitOutputs(odfOnlyMissing)).toBe(true);
    expect(hasAllOutputPaths(odfOnlyMissing)).toBe(false);
    odfOnlyMissing.tasks[0].spectra[0].odfType = 2;
    expect(hasFitOutputs(odfOnlyMissing)).toBe(false);
  });
});
