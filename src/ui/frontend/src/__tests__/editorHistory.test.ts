import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NamFile, OdfFile, ParFile, Site, Snapshot, TaskInputs } from '../api';
import { isDraftRevisionStale } from '../hooks/useDraftRecovery';
import { MAX_UNDO, requiresManualSave, useEditor } from '../store';
import { describeOdfEdit, describeParEdit } from '../undoDescribe';

function makePar(path: string, b0: number): ParFile {
  return {
    path,
    kcontrol: 3,
    keyIparm: 0,
    keyCov: 1,
    fileNprm: 1,
    nfld: 1024,
    naver: 1,
    keySpExp: 0,
    keySpCalc: 0,
    shiftExp: 0,
    rmsn: 0,
    iwflag: 0,
    b0,
    fieldI: 3250,
    fieldF: 3450,
    xtol: 1e-6,
    ftol: 1e-6,
    gtol: 1e-6,
    sites: [],
  };
}

function makeSnapshot(): Snapshot {
  return {
    dir: 'C:/calc',
    namFiles: ['namODFR.nam'],
    nam: {
      path: 'C:/calc/namODFR.nam',
      tasks: [{
        index: 1,
        odfIn: 'ODF.par',
        odfOut: 'ODFres.par',
        spectra: [{ parIn: 'start.par', parOut: 'res.par', specIn: 'exp.esr', specOut: 'res.dat', odfType: 0 }],
      }],
    },
    labels: [],
    files: [],
    scan: null,
    tasks: [{
      pars: [makePar('start.par', 3350)],
      odf: null,
      diagnostics: [{ severity: 'warning', message: 'existing warning', path: 'b0' }],
      inheritance: [{ 'sites.0.g.0.value': true }],
      variables: [{
        index: 1,
        spectrum: 0,
        site: 0,
        path: 'sites.0.g.0.value',
        label: 'g_x',
        flag: 1,
        transform: 'g_milli',
        value: 2.005,
        optimizerValue: 5,
      }],
    }],
    revision: 'rev-1',
    issues: [],
  };
}

describe('editor history: named steps, atomic undoSteps, and cached draft recovery', () => {
  let initial: Snapshot;

  beforeEach(() => {
    initial = makeSnapshot();
    useEditor.getState().load(initial);
  });

  it('tracks named undo/redo labels in lockstep and enforces MAX_UNDO cap', () => {
    const store = useEditor.getState;
    store().change((draft) => { draft.tasks![0].pars[0]!.b0 = 3351; }, { label: '  B0 = 3351  ' });
    store().change((draft) => { draft.tasks![0].pars[0]!.b0 = 3352; }, { label: 'B0 = 3352' });
    store().change((draft) => { draft.tasks![0].pars[0]!.b0 = 3353; });

    expect(store().past).toHaveLength(3);
    expect(store().pastLabels).toEqual(['B0 = 3351', 'B0 = 3352', '']);
    expect(store().future).toEqual([]);
    expect(store().futureLabels).toEqual([]);

    store().undo();
    expect(store().draft!.tasks![0].pars[0]!.b0).toBe(3352);
    expect(store().pastLabels).toEqual(['B0 = 3351', 'B0 = 3352']);
    expect(store().futureLabels).toEqual(['']);

    store().undo();
    expect(store().draft!.tasks![0].pars[0]!.b0).toBe(3351);
    expect(store().pastLabels).toEqual(['B0 = 3351']);
    expect(store().futureLabels).toEqual(['B0 = 3352', '']);

    store().redo();
    expect(store().draft!.tasks![0].pars[0]!.b0).toBe(3352);
    expect(store().pastLabels).toEqual(['B0 = 3351', 'B0 = 3352']);
    expect(store().futureLabels).toEqual(['']);

    // Exceed MAX_UNDO and confirm past and pastLabels stay aligned at 60.
    for (let i = 0; i < MAX_UNDO + 10; i++) {
      store().change((draft) => { draft.tasks![0].pars[0]!.b0 = 3400 + i; }, { label: `step-${i}` });
    }
    expect(store().past).toHaveLength(MAX_UNDO);
    expect(store().pastLabels).toHaveLength(MAX_UNDO);
    expect(store().pastLabels[0]).toBe('step-10');
    expect(store().pastLabels[MAX_UNDO - 1]).toBe(`step-${MAX_UNDO + 9}`);
  });

  it('keeps atomic drag edits in one history slot with replaceHistory and updates the latest label', () => {
    const store = useEditor.getState;

    // Initial tick pushes pre-drag snapshot once.
    store().change((draft) => { draft.tasks![0].pars[0]!.b0 = 3355; }, { label: 'B0: 3355' });
    // Subsequent drag ticks replace history without adding snapshots.
    store().change((draft) => { draft.tasks![0].pars[0]!.b0 = 3360; }, { replaceHistory: true, label: 'B0: 3360' });
    store().change((draft) => { draft.tasks![0].pars[0]!.b0 = 3365; }, { replaceHistory: true });

    expect(store().past).toHaveLength(1);
    expect(store().past[0]).toBe(initial);
    expect(store().pastLabels).toEqual(['B0: 3360']);
    expect(store().draft!.tasks![0].pars[0]!.b0).toBe(3365);

    // One undo returns straight to pre-drag initial state.
    store().undo();
    expect(store().draft).toBe(initial);
    expect(store().futureLabels).toEqual(['B0: 3360']);

    // replaceHistory when past is empty never desyncs pastLabels length.
    useEditor.getState().load(initial);
    store().change((draft) => { draft.tasks![0].pars[0]!.b0 = 3370; }, { replaceHistory: true, label: 'orphan' });
    expect(store().past).toHaveLength(0);
    expect(store().pastLabels).toHaveLength(0);
  });

  it('jumps back multiple steps atomically via undoSteps(count) and supports full redo', () => {
    const store = useEditor.getState;
    store().change((draft) => { draft.tasks![0].pars[0]!.b0 = 3351; }, { label: 'edit-1' });
    store().change((draft) => { draft.tasks![0].pars[0]!.b0 = 3352; }, { label: 'edit-2' });
    store().change((draft) => { draft.tasks![0].pars[0]!.b0 = 3353; }, { label: 'edit-3' });
    store().change((draft) => { draft.tasks![0].pars[0]!.b0 = 3354; }, { label: 'edit-4' });

    const listener = vi.fn();
    const unsubscribe = useEditor.subscribe(listener);
    store().undoSteps(3);
    unsubscribe();

    expect(listener).toHaveBeenCalledTimes(1);
    expect(store().draft!.tasks![0].pars[0]!.b0).toBe(3351);
    expect(store().past).toHaveLength(1);
    expect(store().pastLabels).toEqual(['edit-1']);
    expect(store().future).toHaveLength(3);
    expect(store().futureLabels).toEqual(['edit-2', 'edit-3', 'edit-4']);

    // Redo step-by-step restores every snapshot and label in exact order.
    store().redo();
    expect(store().draft!.tasks![0].pars[0]!.b0).toBe(3352);
    expect(store().pastLabels).toEqual(['edit-1', 'edit-2']);
    expect(store().futureLabels).toEqual(['edit-3', 'edit-4']);

    // Out-of-range counts are clamped or ignored cleanly.
    store().undoSteps(0);
    store().undoSteps(-2);
    store().undoSteps(Number.NaN);
    expect(store().draft!.tasks![0].pars[0]!.b0).toBe(3352);

    store().undoSteps(99);
    expect(store().draft).toBe(initial);
    expect(store().past).toEqual([]);
    expect(store().pastLabels).toEqual([]);
    expect(store().futureLabels).toEqual(['edit-1', 'edit-2', 'edit-3', 'edit-4']);
  });

  it('restores cached draft while preserving saved snapshot, existing task metadata, and undoability', () => {
    const store = useEditor.getState;
    const recoveredNam: NamFile = {
      path: 'C:/calc/namODFR.nam',
      tasks: [
        {
          index: 1,
          odfIn: 'ODF.par',
          odfOut: 'ODFres.par',
          spectra: [
            { parIn: 'start.par', parOut: 'res.par', specIn: 'exp.esr', specOut: 'res.dat', odfType: 0 },
            { parIn: 'second.par', parOut: 'res2.par', specIn: 'exp2.esr', specOut: 'res2.dat', odfType: 0 },
          ],
        },
        {
          index: 2,
          odfIn: 'ODF2.par',
          odfOut: 'ODFres2.par',
          spectra: [{ parIn: 'task2.par', parOut: 'task2_res.par', specIn: 't2.esr', specOut: 't2.dat', odfType: 0 }],
        },
      ],
    };
    const recoveredTasks: TaskInputs[] = [
      { pars: [makePar('start.par', 3399), makePar('second.par', 3405)], odf: null },
      { pars: [makePar('task2.par', 3410)], odf: null },
    ];

    store().restoreCachedDraft(recoveredNam, recoveredTasks);

    // Draft is updated & marked dirty (draft !== saved), while saved stays untouched.
    expect(store().saved).toBe(initial);
    expect(store().draft).not.toBe(store().saved);
    expect(store().draft!.nam!.tasks).toHaveLength(2);
    expect(store().draft!.tasks![0].pars[0]!.b0).toBe(3399);
    expect(store().draft!.tasks![0].pars[1]!.b0).toBe(3405);
    expect(store().draft!.tasks![1].pars[0]!.b0).toBe(3410);

    // Existing slot metadata preserved; new spectrum/task slots filled safely with [] / {}.
    expect(store().draft!.tasks![0].diagnostics).toEqual(initial.tasks![0].diagnostics);
    expect(store().draft!.tasks![0].variables).toEqual(initial.tasks![0].variables);
    expect(store().draft!.tasks![0].inheritance).toEqual([{ 'sites.0.g.0.value': true }, {}]);
    expect(store().draft!.tasks![1].diagnostics).toEqual([]);
    expect(store().draft!.tasks![1].variables).toEqual([]);
    expect(store().draft!.tasks![1].inheritance).toEqual([{}]);

    // Default Russian label recorded, requiresManualSave enforced, and fully undoable back to saved snapshot.
    expect(store().past).toEqual([initial]);
    expect(store().pastLabels).toEqual(['Восстановлен черновик']);
    expect(requiresManualSave(store().draft, store().saved)).toBe(true);

    store().undo();
    expect(store().draft).toBe(initial);
    expect(store().draft).toBe(store().saved);
    expect(requiresManualSave(store().draft, store().saved)).toBe(false);
    expect(store().futureLabels).toEqual(['Восстановлен черновик']);

    // Custom label overrides the default label and still requires manual save.
    store().restoreCachedDraft(recoveredNam, recoveredTasks, 'Recovered snapshot');
    expect(store().pastLabels).toEqual(['Recovered snapshot']);
    expect(requiresManualSave(store().draft, store().saved)).toBe(true);
    expect(store().future).toEqual([]);
    expect(store().futureLabels).toEqual([]);
  });

  it('detects stale draft revisions and computes distinct human-readable Undo diff labels', () => {
    expect(isDraftRevisionStale({ revision: 'rev-1' }, { revision: 'rev-2' })).toBe(true);
    expect(isDraftRevisionStale({ revision: 'rev-2' }, { revision: 'rev-2' })).toBe(false);
    expect(isDraftRevisionStale({ revision: '' }, { revision: 'rev-2' })).toBe(false);

    const p = (value: number, flag = 0) => ({ value, flag });
    const site: Site = {
      siteType: 0, in2: 2, gamman: 0, nort: 20, keyLib: 0, ipdf: 0, ipt: 0, itw: 1, ist: 0, cgtol: 1e-6, nstep: 500,
      basis: [8, 4, 2, 2, 2], nonBrownian: [0, 0, 0],
      shift: p(7.442, 1), phase: p(0), content: p(54.14, 1), gib0: p(3.04), gib2: p(0), gibX: p(0), lbg: p(0), lbl: p(0),
      w: [p(4.08), p(4.08), p(4.08)], g: [p(2.007), p(2.009), p(2.002)], a: [p(8.27), p(4.53), p(35.29)],
      magTilt: [p(0), p(0), p(0)], d: [p(3.184e6), p(3.184e6), p(3.184e6)], diffTilt: [p(0), p(0), p(0)],
      pm: [p(0), p(0), p(0)], jumps: [p(0), p(0), p(0)], pot1: [p(0), p(0), p(0), p(0), p(0)],
      pot2: [p(0), p(0), p(0), p(0), p(0)], lib1: [p(0), p(0), p(0)], lib2: [p(0), p(0), p(0)],
      angles: [p(0), p(0), p(0)], addNuclei: null,
    };
    const basePar: ParFile = { ...makePar('start.par', 3355.5), sites: [site] };

    const shiftPar = structuredClone(basePar);
    shiftPar.sites[0].shift.value = 10.942;
    const dxPar = structuredClone(basePar);
    dxPar.sites[0].d[0].value = 5.2e6;
    const flagPar = structuredClone(basePar);
    flagPar.sites[0].g[0].flag = 1;
    const isoWPar = structuredClone(basePar);
    isoWPar.sites[0].w.forEach((entry) => { entry.value = 2.5; });

    const shiftLabel = describeParEdit(basePar, shiftPar, 'ru', 'fallback');
    const dxLabel = describeParEdit(basePar, dxPar, 'ru', 'fallback');
    const flagLabel = describeParEdit(basePar, flagPar, 'ru', 'fallback');
    const isoWLabel = describeParEdit(basePar, isoWPar, 'ru', 'fallback');

    expect(shiftLabel).toContain('Сайт 1');
    expect(shiftLabel).toContain('Shift');
    expect(dxLabel).toContain('Сайт 1');
    expect(dxLabel).toContain('Dx');
    expect(shiftLabel).not.toBe(dxLabel);
    expect(flagLabel).toContain('gxx');
    expect(flagLabel).toContain('флаг 0 → 1');
    expect(isoWLabel).toBe('Сайт 1 · W (3)');

    // Functional label on replaceHistory compares against pre-drag baseline.
    const store = useEditor.getState;
    const snap = makeSnapshot();
    snap.tasks![0].pars[0] = basePar;
    store().load(snap);
    store().change((draft) => { draft.tasks![0].pars[0]!.sites[0].d[0].value = 4.0e6; }, {
      label: (before, after) => describeParEdit(before.tasks![0].pars[0], after.tasks![0].pars[0], 'ru', 'fallback'),
    });
    store().change((draft) => { draft.tasks![0].pars[0]!.sites[0].d[0].value = 5.2e6; }, {
      replaceHistory: true,
      label: (before, after) => describeParEdit(before.tasks![0].pars[0], after.tasks![0].pars[0], 'ru', 'fallback'),
    });
    expect(store().past).toHaveLength(1);
    expect(store().pastLabels[0]).toContain('3.184e6');
    expect(store().pastLabels[0]).toContain('5.2e6');

    const baseOdf: OdfFile = {
      path: 'ODF.par', control: 0, penFlg: 0, penLev: 0, knet: 20, odfType: 2,
      sites: [{ jmx: 2, keyOdf: 0, rows: [{ rank: 2, coefficients: [p(0.5, 1)] }] }],
    };
    const nextOdf = structuredClone(baseOdf);
    nextOdf.sites[0].rows![0].coefficients[0].value = 0.75;
    expect(describeOdfEdit(baseOdf, nextOdf, 'ru')).toContain('ODF · Сайт 1 · c(2,0)');
  });
});
