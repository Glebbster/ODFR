import { describe, expect, it } from 'vitest';
import type { ActiveVariable, CovarianceSummary, OdfFile, ParFile, RunSummary, Site, Snapshot, TaskInputs } from '../api';
import { covarianceForVariables, quickFlag, taskParameter, variableNavigation } from '../fitVariables';
import { texts } from '../i18n';
import { effectiveOdfInput, promoteResultValues } from '../parameters';
import { finishedRunStatus, recordLoss, sortRuns } from '../runHistory';
import { requiresManualSave, useEditor } from '../store';

const scalars = ['shift', 'phase', 'content', 'gib0', 'gib2', 'gibX', 'lbg', 'lbl'] as const;
const tensors = ['w', 'g', 'a', 'magTilt', 'd', 'diffTilt', 'pm', 'jumps', 'pot1', 'pot2', 'lib1', 'lib2', 'angles'] as const;

function site(value: number, flag: number): Site {
  const param = () => ({ value, flag });
  return {
    siteType: 0, in2: 2, gamman: 0, nort: 20, keyLib: 0, ipdf: 0, ipt: 0, itw: 0, ist: 0,
    cgtol: 1e-6, nstep: 500, basis: [16, 15, 8, 2, 1], nonBrownian: [0, 0, 0],
    ...Object.fromEntries(scalars.map((key) => [key, param()])),
    ...Object.fromEntries(tensors.map((key) => [key, [param(), param(), param()]])),
    addNuclei: [{ in2: 1, eq: 0, aPar: param(), aPerp: param() }],
  } as Site;
}

function par(value: number, flag: number, path: string, sites = 1): ParFile {
  return {
    path, source: path + '-bytes', raw: path + '-raw', kcontrol: 3, keyIparm: 0, keyCov: 1,
    fileNprm: 120, nfld: 1024, naver: 1, keySpExp: 1, keySpCalc: 1, shiftExp: 0, rmsn: 1,
    iwflag: 4, b0: 3355, fieldI: -85, fieldF: 94, xtol: 0, ftol: 0, gtol: 0,
    sites: Array.from({ length: sites }, () => site(value, flag)),
  };
}

function odf(path: string, odfType: number, control: number, values: number[], flag: number): OdfFile {
  return { path, source: path + '-bytes', control, penFlg: 1, penLev: 3, knet: 0, odfType,
    sites: [{ keyOdf: 0, jmx: 2, rows: [
      { rank: 0, coefficients: [{ value: 1, flag: 0 }] },
      { rank: 2, coefficients: values.map((value) => ({ value, flag })) },
    ] }] };
}

it('uses inherited ODF potentials and site type for later PARs while preserving independent parameters', () => {
  const first = par(5, 0, 'first.par', 2);
  first.sites[1].siteType = 1;
  const second = par(2, 0, 'second.par', 2);
  second.sites[1].pot1[1].flag = 11;
  const map = {
    'sites.1.siteType': true,
    'sites.1.pot1.0.value': true,
    'sites.1.pot1.1.value': true,
    'sites.1.pot2.2.value': true,
  };
  const effective = effectiveOdfInput(second, first, map, 1)!;
  expect(effective.sites[0]).toBe(second.sites[0]);
  expect(effective.sites[1]).toMatchObject({
    siteType: 1,
    pot1: [{ value: 5, flag: 0 }, { value: 2, flag: 11 }, { value: 2, flag: 0 }],
    pot2: [{ value: 2, flag: 0 }, { value: 2, flag: 0 }, { value: 5, flag: 0 }],
  });
  expect(second.sites[1].siteType).toBe(0);
  expect(second.sites[1].pot2[2].value).toBe(2);
  expect(effectiveOdfInput(second, first, map, 2)).toBe(second);
  expect(effectiveOdfInput(second, first, {}, 1)).toBe(second);
});

describe('promoting a run to the draft', () => {
  it('updates all existing matching numerical values without changing flags, topology or serialized sources', () => {
    const start: TaskInputs = { pars: [par(1, 2, 'one.par', 2), par(2, 12, 'two.par'), par(3, 0, 'three.par')],
      odf: odf('ODF.par', 3, 3, [0.1, 0.2], 1) };
    const results = [par(4, 0, 'res-one.par'), par(5, 0, 'res-two.par'), null, par(9, 0, 'unused.par')];
    results[0]!.kcontrol = 2;
    results[0]!.sites[0].in2 = 1;
    const finalOdf = odf('ODFres.par', 3, 4, [0.4, 0.5, 0.6], 0);
    const original = structuredClone(start);
    const next = promoteResultValues(start, results, finalOdf);
    for (const [index, value] of [4, 5].entries()) {
      const after = next.pars[index]!.sites[0];
      const before = start.pars[index]!.sites[0];
      for (const key of scalars) expect(after[key]).toEqual({ value, flag: before[key].flag });
      for (const key of tensors) expect(after[key]).toEqual(before[key].map(({ flag }) => ({ value, flag })));
      expect(after.addNuclei![0]).toEqual({
        in2: 1, eq: 0, aPar: { value, flag: before.shift.flag }, aPerp: { value, flag: before.shift.flag },
      });
      expect(after.in2).toBe(before.in2);
      expect(next.pars[index]!.kcontrol).toBe(start.pars[index]!.kcontrol);
      expect(next.pars[index]!.source).toBe(start.pars[index]!.source);
      expect(next.pars[index]!.path).toBe(start.pars[index]!.path);
    }
    expect(next.pars).toHaveLength(3);
    expect(next.pars[0]!.sites[1]).toEqual(start.pars[0]!.sites[1]);
    expect(next.pars[2]).toBe(start.pars[2]);
    expect(next.odf?.sites[0].rows?.[1].coefficients).toEqual([{ value: 0.4, flag: 1 }, { value: 0.6, flag: 1 }]);
    expect(next.odf).toMatchObject({ control: 3, source: 'ODF.par-bytes', path: 'ODF.par' });
    expect(start).toEqual(original);
    expect(results[0]!.sites[0].shift).toEqual({ value: 4, flag: 0 });
  });

  it('keeps unmatched inputs and records a promotion as a single Undo/Redo operation before manual save', () => {
    const start = { pars: [par(1, 1, 'one.par')], odf: odf('ODF.par', 2, 0, [0.1, 0.2], 1),
      diagnostics: [], inheritance: [] };
    const snapshot: Snapshot = { dir: 'C:/unit-test', namFiles: [], nam: null, labels: [], files: [],
      scan: null, tasks: [start], revision: 'unchanged', issues: [] };
    const incompatibleOdf = odf('other.par', 3, 0, [1, 2, 3], 0);
    expect(promoteResultValues(start, [null], incompatibleOdf)).toEqual(start);
    useEditor.getState().load(snapshot);
    useEditor.getState().change((draft) => {
      draft.tasks![0] = promoteResultValues(draft.tasks![0], [par(8, 0, 'res.par')]);
    });
    expect(useEditor.getState().draft?.tasks?.[0].pars[0]?.sites[0].shift).toEqual({ value: 8, flag: 1 });
    expect(useEditor.getState().saved).toBe(snapshot);
    expect(useEditor.getState().past).toHaveLength(1);
    useEditor.getState().undo();
    expect(useEditor.getState().draft).toBe(snapshot);
    useEditor.getState().redo();
    expect(useEditor.getState().draft?.tasks?.[0].pars[0]?.sites[0].shift.value).toBe(8);
    expect(useEditor.getState().draft?.revision).toBe('unchanged');
  });
});

it('retains site removal through save and calculation reload and marks redo clean', () => {
  const original: Snapshot = {
    dir: 'C:/calc', namFiles: ['namODFR.nam'], nam: { path: 'C:/calc/namODFR.nam', tasks: [] },
    labels: [], files: [], scan: null, revision: 'original', issues: [], tasks: [{
      pars: [par(1, 0, 'start.par', 2)], odf: odf('ODF.par', 3, 3, [0.1, 0.2], 1),
      diagnostics: [], inheritance: [],
    }],
  };
  original.tasks![0].odf!.sites.push({ jmx: 0, keyOdf: 0, rows: [] });
  const editor = useEditor.getState();
  editor.load(original);
  editor.change((draft) => {
    draft.tasks![0].pars[0]!.sites.pop();
    draft.tasks![0].odf!.sites.pop();
  });
  const submitted = useEditor.getState().draft!;
  const saved = { ...structuredClone(submitted), revision: 'one-site' };
  editor.syncSaved(saved, submitted);
  const afterCalc = { ...structuredClone(saved), labels: ['calculation'] };
  editor.syncSaved(afterCalc, saved);
  expect(useEditor.getState().draft).toBe(afterCalc);

  editor.undo();
  const undone = useEditor.getState().draft!;
  expect(undone).not.toBe(useEditor.getState().saved);
  expect(undone.tasks![0]).toEqual(original.tasks![0]);
  editor.redo();
  expect(useEditor.getState().draft).toBe(useEditor.getState().saved);

  editor.undo();
  const restored = { ...structuredClone(undone), labels: afterCalc.labels };
  editor.syncSaved(restored, undone);
  expect(useEditor.getState().draft).toBe(restored);
  editor.redo();
  expect(useEditor.getState().draft?.tasks![0]).toEqual(submitted.tasks![0]);
  editor.undo();
  expect(useEditor.getState().draft).toBe(restored);
});

it('preserves new edits and tracks the saved checkpoint when a save completes', () => {
  const original: Snapshot = {
    dir: 'C:/calc', namFiles: ['namODFR.nam'], nam: { path: 'C:/calc/namODFR.nam', tasks: [] },
    labels: [], files: [], scan: null, revision: 'start', issues: [], tasks: [{
      pars: [par(1, 0, 'start.par')], odf: null, diagnostics: [], inheritance: [],
    }],
  };
  const editor = useEditor.getState();
  editor.load(original);
  editor.change((draft) => { draft.tasks![0].pars[0]!.sites[0].phase.value = 2; });
  const submitted = useEditor.getState().draft!;
  editor.change((draft) => { draft.tasks![0].pars[0]!.sites[0].phase.value = 3; });
  const newer = useEditor.getState().draft!;
  const saved = { ...structuredClone(submitted), revision: 'saved' };
  editor.syncSaved(saved, submitted);
  expect(useEditor.getState().saved).toBe(saved);
  expect(useEditor.getState().draft).toBe(newer);
  editor.undo();
  expect(useEditor.getState().draft).toBe(saved);

  editor.change((draft) => { draft.tasks![0].pars[0]!.sites[0].phase.value = 4; });
  const local = useEditor.getState().draft!;
  const reloaded = { ...structuredClone(saved), labels: ['calculation'] };
  editor.syncSaved(reloaded, saved);
  expect(useEditor.getState().draft).toBe(local);
  editor.undo();
  expect(useEditor.getState().draft).toBe(reloaded);
});

describe('manual save requirements follow the editor history', () => {
  const pending = () => {
    const { saved, draft } = useEditor.getState();
    return requiresManualSave(draft, saved);
  };

  function startEditor() {
    const editor = useEditor.getState();
    const model = par(1, 1, 'start.par');
    model.iwflag = 0;
    editor.load({
      dir: 'C:/calc', namFiles: ['namODFR.nam'], nam: { path: 'C:/calc/namODFR.nam', tasks: [] },
      labels: [], files: [], scan: null, revision: 'start', issues: [], tasks: [{
        pars: [model], odf: null, diagnostics: [], inheritance: [],
      }],
    });
    return editor;
  }

  it('unblocks unrelated auto edits after undoing promotion and restores the guard on redo', () => {
    const editor = startEditor();
    const changeFlag = (draft: Snapshot) => { draft.tasks![0].pars[0]!.sites[0].gib0.flag = 0; };
    editor.change((draft) => {
      draft.tasks![0] = promoteResultValues(draft.tasks![0], [par(2, 0, 'res.par')]);
    }, { manualSave: true });
    expect(pending()).toBe(true);
    editor.change(changeFlag);
    expect(pending()).toBe(true);
    editor.undo();
    expect(pending()).toBe(true);
    editor.undo();
    expect(pending()).toBe(false);
    editor.redo();
    expect(pending()).toBe(true);
    editor.undo();
    editor.change(changeFlag);
    expect(pending()).toBe(false);
    expect(useEditor.getState().draft).not.toBe(useEditor.getState().saved);
  });

  it('protects the manual IWflag edit until its own checkpoint is saved', () => {
    const editor = startEditor();
    const changePhase = (draft: Snapshot) => { draft.tasks![0].pars[0]!.sites[0].phase.value += 1; };
    editor.change(changePhase);
    editor.change((draft) => { draft.tasks![0].pars[0]!.iwflag = 4; }, { manualSave: true });
    expect(pending()).toBe(true);
    editor.undo();
    expect(pending()).toBe(false);
    editor.redo();
    expect(pending()).toBe(true);

    const save = () => {
      const checkpoint = useEditor.getState().draft!;
      editor.syncSaved(structuredClone(checkpoint), checkpoint);
    };
    save();
    expect(pending()).toBe(false);
    editor.undo();
    expect(pending()).toBe(false);
    editor.redo();
    expect(pending()).toBe(false);
    editor.undo();
    save();
    editor.redo();
    expect(pending()).toBe(true);
  });
});

const g: ActiveVariable = {
  index: 1, spectrum: 1, site: 1, label: 'gxx', path: 'pars.0.sites.0.g.0.value',
  flag: 2, transform: 'g_milli', value: 2.003, optimizerValue: 3,
};
const d: ActiveVariable = {
  index: 2, spectrum: 2, site: 1, label: 'Dxx', path: 'pars.1.sites.0.d.0.value',
  flag: 12, transform: 'log10', value: 1e7, optimizerValue: 7,
};

describe('active variable actions and covariance', () => {
  it('resolves exact scalar, tensor, nested nucleus and ODF coefficient addresses', () => {
    expect(variableNavigation('pars.0.sites.0.phase.value')).toMatchObject({ mode: 'par', spectrum: 0, site: 0, field: 'phase' });
    expect(variableNavigation(d.path)).toEqual({ mode: 'par', path: d.path, spectrum: 1, site: 0, field: 'd' });
    const nucleus = 'pars.2.sites.3.addNuclei.1.aPerp.value';
    expect(variableNavigation(nucleus)).toEqual({ mode: 'par', path: nucleus, spectrum: 2, site: 3, field: 'addNuclei' });
    const coefficient = 'odf.sites.1.rows.3.coefficients.2.value';
    expect(variableNavigation(coefficient)).toEqual({ mode: 'odf', path: coefficient, site: 1 });
    expect(variableNavigation('pars.0.sites.0.phase.flag')).toBeUndefined();
    expect(variableNavigation('odf.sites.1.rows.3.coefficients.value')).toBeUndefined();
  });

  it('uses the literal flag and retains local independence', () => {
    const data = { pars: [par(2.003, 2, 'first.par'), par(1e7, 12, 'second.par')], odf: null };
    expect(quickFlag(g, taskParameter(data, g.path))).toEqual({ on: 2, off: 0 });
    expect(quickFlag(d, taskParameter(data, d.path))).toEqual({ on: 12, off: 10 });
    expect(quickFlag({ ...g, generated: true }, taskParameter(data, g.path))).toBeUndefined();
    expect(quickFlag(g, { value: 2.003, flag: 6 })).toBeUndefined();
    expect(taskParameter(data, 'pars.2.sites.0.d.0.value')).toBeUndefined();
    expect(taskParameter(data, 'pars.0.sites.0.addNuclei.0.aPar.value')).toMatchObject({ flag: 2 });
    expect(taskParameter(data, 'pars.0.sites.0.g.0.flag')).toBeUndefined();
  });

  it('uses archived variable order and applies g and log transforms to sigma independently', () => {
    const summary: CovarianceSummary = { nprm: 2, sseW: 5, sseUnw: 2,
      values: [3, 7], sigmas: [0.2, 0.4], strongCorrelations: [{ i: 2, j: 1, r: -0.92 }] };
    const stats = covarianceForVariables(summary, [g, d]);
    expect(stats.get(g.path)).toMatchObject({ sigma: 0.0002, transform: 'g_milli', correlations: [{ r: -0.92, variable: d }] });
    expect(stats.get(d.path)).toMatchObject({ sigma: 0.4, transform: 'log10', correlations: [{ r: -0.92, variable: g }] });
    expect(covarianceForVariables(summary, [d, g]).size).toBe(0);
    expect(covarianceForVariables(summary, [g]).size).toBe(0);
    expect(covarianceForVariables(undefined, [g, d]).size).toBe(0);
  });
});

it('keeps exact loss points distinct from sampled observations, deduplicates and isolates jobs', () => {
  const sample = recordLoss({}, 0, { iter: 6, sseW: 3, sampled: true }, false);
  const exact = recordLoss(sample, 0, { iter: 0, sseW: 9 }, true);
  expect(exact[0].points).toEqual([{ iter: 0, sseW: 9 }]);
  expect(recordLoss(exact, 0, { iter: 6, sseW: 3, sampled: true }, false)).toBe(exact);
  const next = recordLoss(exact, 0, { iter: 0, sseW: 9, sseUnw: 8 }, true);
  expect(next[0].points).toEqual([{ iter: 0, sseW: 9, sseUnw: 8 }]);
  expect(recordLoss(next, 0, { iter: 0, sseW: 9, sseUnw: 8 }, true)).toBe(next);
  const other = recordLoss(next, 1, { iter: 1, sseW: 10, sampled: true }, false);
  expect(other[0]).toBe(next[0]);
  expect(other[1]).toMatchObject({ exact: false, points: [{ iter: 1, sseW: 10 }] });
});

describe('fit completion status', () => {
  it('reports an acknowledged stop with a solver error as failed', () => {
    expect(finishedRunStatus({ status: 'failed', error: 'exit status 3', stopAcknowledged: true })).toBe('failed');
    expect(finishedRunStatus({ status: 'failed', stopAcknowledged: true })).toBe('failed');
    expect(finishedRunStatus({ status: 'stopped', error: 'could not finalize results', stopAcknowledged: true })).toBe('failed');
  });

  it('honors explicit termination and distinguishes clean stops from completion', () => {
    expect(finishedRunStatus({ status: 'terminated', error: 'process killed', stopAcknowledged: true })).toBe('terminated');
    expect(finishedRunStatus({ status: 'stopped', stopAcknowledged: true })).toBe('stopped');
    expect(finishedRunStatus({ status: 'stopped' })).toBe('stopped');
    expect(finishedRunStatus({ status: 'canceled' })).toBe('stopped');
    expect(finishedRunStatus({ status: 'cancelled' })).toBe('stopped');
    expect(finishedRunStatus({ status: 'complete' })).toBe('finished');
    expect(finishedRunStatus({ status: 'complete', stopAcknowledged: true })).toBe('finished');
    expect(finishedRunStatus({ status: 'failed' })).toBe('failed');
    expect(finishedRunStatus({ error: 'exit status 3' })).toBe('failed');
  });
});

it('sorts named and unnamed runs and keeps missing losses last', () => {
  const record = (label: string, modifiedAt: string, finishSSEW?: number): RunSummary => ({
    label, modifiedAt, finishSSEW, hasStart: true, hasFinish: finishSSEW !== undefined,
    hasResultOdf: false, hasResultPar: false, hasCovariance: false,
  });
  const runs = [record('it10', '2026-12-01', 2), record('it2', '2026-12-02', 3), record('', '2026-12-03')];
  expect(sortRuns(runs, 'recent', 'en').map((run) => run.label)).toEqual(['', 'it2', 'it10']);
  expect(sortRuns(runs, 'name', 'en').map((run) => run.label)).toEqual(['', 'it2', 'it10']);
  expect(sortRuns(runs, 'loss', 'ru').map((run) => run.label)).toEqual(['it10', 'it2', '']);
  expect(texts.ru).toMatchObject({ runs: 'Расчёты', variables: 'Варьируемые', useFinal: 'Принять финал как старт' });
  expect(texts.en).toMatchObject({ runs: 'Runs', variables: 'Variables', useFinal: 'Set as start' });
});
