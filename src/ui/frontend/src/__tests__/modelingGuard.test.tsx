import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ParFile, RunSummary, Snapshot } from '../api';
import { ModelingTargetDialog, suggestModelingName, validateModelingName } from '../components/ModelingTargetDialog';
import { RunHistoryPanel } from '../components/RunHistoryPanel';
import { formatAppError } from '../errorFormat';
import { modelingTargetKey } from '../hooks/useModelingGuard';
import { texts } from '../i18n';
import { modelingStrings } from '../i18n/modelingStrings';
import { deriveWorkbenchState } from '../workbenchState';

function samplePar(kcontrol = 3): ParFile {
  const zero = { value: 0, flag: 0 };
  const triple = [zero, zero, zero];
  return {
    path: 'start.par', kcontrol, keyIparm: 1, keyCov: 1, fileNprm: 1, nfld: 100, naver: 1,
    keySpExp: 0, keySpCalc: 0, shiftExp: 0, rmsn: 0, iwflag: 0, b0: 3350, fieldI: -50, fieldF: 50,
    xtol: 1e-6, ftol: 1e-6, gtol: 1e-6,
    sites: [{
      siteType: 0, in2: 2, gamman: 0, nort: 1, keyLib: 0, ipdf: 0, ipt: 0, itw: 0, ist: 0,
      cgtol: 1e-6, nstep: 20, basis: [2, 2, 2, 2], nonBrownian: [0, 0, 0],
      shift: zero, phase: zero, content: { value: 1, flag: 0 }, gib0: zero, gib2: zero, gibX: zero,
      lbg: zero, lbl: zero, w: triple, g: [{ value: 2.005, flag: 1 }, { value: 2.005, flag: 0 }, { value: 2.002, flag: 0 }],
      a: triple, magTilt: triple, d: [{ value: 1e7, flag: 0 }, { value: 1e7, flag: 0 }, { value: 1e7, flag: 0 }],
      diffTilt: triple, pm: triple, jumps: triple, pot1: triple, pot2: triple, lib1: triple, lib2: triple,
      angles: triple, addNuclei: null,
    }],
  };
}

function sampleSnapshot(kcontrol = 3, withOutputs = true): Snapshot {
  return {
    dir: 'C:\\work\\sample',
    namFiles: ['namODFR.nam'],
    nam: {
      path: 'C:\\work\\sample\\namODFR.nam',
      tasks: [{
        index: 1,
        odfIn: 'ODF.par',
        odfOut: withOutputs ? 'ODFres.par' : '',
        spectra: [{
          parIn: 'start.par',
          parOut: withOutputs ? 'res.par' : '',
          specIn: 'exp.esr',
          specOut: withOutputs ? 'res.dat' : '',
          odfType: 0,
        }],
      }],
    },
    labels: ['hyp1'],
    files: [],
    scan: null,
    tasks: [{
      pars: [samplePar(kcontrol)],
      odf: { path: 'ODF.par', control: 0, penFlg: 0, penLev: 0, knet: 0, odfType: 0, sites: [] },
      diagnostics: [],
      inheritance: [{}],
    }],
    revision: 'rev-1',
    issues: [],
  };
}

describe('Wave C2 modeling guard, validation, workbench fit state, and UI', () => {
  it('validates modeling names and detects case-insensitive collisions', () => {
    const m = modelingStrings.ru;
    expect(validateModelingName('hyp2', ['hyp1'], m)).toBeNull();
    expect(validateModelingName('Гипотеза_1', ['hyp1'], m)).toBeNull();
    expect(validateModelingName('', ['hyp1'], m)).toBe(m.nameRequired);
    expect(validateModelingName('   ', ['hyp1'], m)).toBe(m.nameRequired);
    expect(validateModelingName('.hidden', [], m)).toBe(m.nameInvalid);
    expect(validateModelingName('a/b', [], m)).toBe(m.nameInvalid);
    expect(validateModelingName('bad:name', [], m)).toBe(m.nameInvalid);
    expect(validateModelingName('a'.repeat(81), [], m)).toBe(m.nameTooLong);
    expect(validateModelingName('HYP1', ['hyp1'], m)).toBe(m.nameExists);
  });

  it('suggests unique incremented modeling names', () => {
    expect(suggestModelingName('', [])).toBe('run_2');
    expect(suggestModelingName('', ['run_2', 'RUN_3'])).toBe('run_4');
    expect(suggestModelingName('hyp1', ['hyp1'])).toBe('hyp2');
    expect(suggestModelingName('hyp1', ['hyp1', 'hyp2'])).toBe('hyp3');
    expect(suggestModelingName('alpha', ['alpha'])).toBe('alpha_2');
  });

  it('scopes modelingTargetKey by workspace, NAM, and activeModelId', () => {
    const base = sampleSnapshot();
    const managed = { ...base, activeManaged: true, activeLabel: 'hyp1', activeModelId: 'm-123' };
    expect(modelingTargetKey(base)).toBe('C:\\work\\sample|C:\\work\\sample\\namODFR.nam|base');
    expect(modelingTargetKey(managed)).toBe('C:\\work\\sample|C:\\work\\sample\\namODFR.nam|m-123');
    expect(modelingTargetKey(base)).not.toBe(modelingTargetKey(managed));
  });

  it('enables Save & Fit on valid dirty draft while respecting Kcontrol and output paths', () => {
    const saved = sampleSnapshot(3, true);
    const dirtyDraft = { ...saved, tasks: [{ ...saved.tasks![0] }] };
    const state = deriveWorkbenchState({
      draft: dirtyDraft, saved, task: 0, spectrum: 0, editingLocked: false,
      weightsPending: false, weightsHasUnsaved: false, dirty: true,
      inspection: null, inspectionBusy: false, visibleView: null, selectedRun: null,
      language: 'ru', t: texts.ru,
    });
    expect(state.canSaveAndFit).toBe(true);
    expect(state.fitDisabled).toBe(false);
    expect(state.fitHint).toContain(modelingStrings.ru.saveAndFit);

    const calcOnly = sampleSnapshot(2, true);
    const dirtyCalcOnly = { ...calcOnly, tasks: [{ ...calcOnly.tasks![0] }] };
    const stateK2 = deriveWorkbenchState({
      draft: dirtyCalcOnly, saved: calcOnly, task: 0, spectrum: 0, editingLocked: false,
      weightsPending: false, weightsHasUnsaved: false, dirty: true,
      inspection: null, inspectionBusy: false, visibleView: null, selectedRun: null,
      language: 'ru', t: texts.ru,
    });
    expect(stateK2.canSaveAndFit).toBe(false);
    expect(stateK2.fitDisabled).toBe(true);

    const noOutputs = sampleSnapshot(3, false);
    const dirtyNoOutputs = { ...noOutputs, tasks: [{ ...noOutputs.tasks![0] }] };
    const stateNoOut = deriveWorkbenchState({
      draft: dirtyNoOutputs, saved: noOutputs, task: 0, spectrum: 0, editingLocked: false,
      weightsPending: false, weightsHasUnsaved: false, dirty: true,
      inspection: null, inspectionBusy: false, visibleView: null, selectedRun: null,
      language: 'ru', t: texts.ru,
    });
    expect(stateNoOut.fitDisabled).toBe(true);
  });

  it('formats modeling_exists and modeling_not_found coded errors in RU and EN', () => {
    const existsRu = formatAppError('', 'ru', { code: 'modeling_exists', message: 'exists', params: { label: 'hyp1' } });
    expect(existsRu.message).toContain('hyp1');
    expect(existsRu.message).toContain('уже существует');

    const missingEn = formatAppError('', 'en', { code: 'modeling_not_found', message: 'missing', params: { label: 'hyp9' } });
    expect(missingEn.message).toContain('hyp9');
    expect(missingEn.action?.kind).toBe('reloadWorkspace');
  });

  it('renders ModelingTargetDialog guard and create modes cleanly', () => {
    const guardHtml = renderToStaticMarkup(
      <ModelingTargetDialog
        mode="guard"
        action="autoCalc"
        activeLabel=""
        activeManaged={false}
        existingNames={['hyp1']}
        language="ru"
        onDecision={() => {}}
      />,
    );
    expect(guardHtml).toContain('Изменить текущее моделирование?');
    expect(guardHtml).toContain('data-testid="modeling-modify-current"');
    expect(guardHtml).toContain('data-testid="modeling-choose-new"');

    const createHtml = renderToStaticMarkup(
      <ModelingTargetDialog
        mode="create"
        activeLabel="hyp1"
        activeManaged
        existingNames={['hyp1']}
        language="ru"
        onDecision={() => {}}
      />,
    );
    expect(createHtml).toContain('data-testid="modeling-name-input"');
    expect(createHtml).toContain('runs/hyp2/');
  });

  it('renders RunHistoryPanel badges for active editable, stale start, managed origin, and legacy view-only', () => {
    const runs: RunSummary[] = [
      { label: '', hasStart: true, hasFinish: true, hasResultPar: true, hasResultOdf: false, modifiedAt: '2026-12-14T10:00:00Z', hasCovariance: false },
      {
        label: 'hyp1', modelId: 'm-1', managed: true, startStale: true,
        origin: { kind: 'draft', sourceLabel: '', createdAt: '2026-12-14T10:05:00Z' },
        hasStart: true, hasFinish: false, hasResultPar: false, hasResultOdf: false,
        modifiedAt: '2026-12-14T10:05:00Z', hasCovariance: false,
      },
      {
        label: 'hyp_empty', modelId: 'm-2', managed: true,
        hasStart: false, hasFinish: false, hasResultPar: false, hasResultOdf: false,
        modifiedAt: '2026-12-14T10:06:00Z', hasCovariance: false,
      },
      {
        label: 'old_flat', legacy: true,
        hasStart: true, hasFinish: false, hasResultPar: false, hasResultOdf: false,
        modifiedAt: '2026-12-14T09:00:00Z', hasCovariance: false,
      },
    ];
    const html = renderToStaticMarkup(
      <RunHistoryPanel
        runs={runs}
        active="hyp1"
        activeEditableLabel="hyp1"
        language="ru"
        t={texts.ru}
        loading={false}
        readOnly={false}
        canPromote={false}
        onSelect={() => {}}
        onPromote={() => {}}
        onCompare={() => {}}
      />,
    );
    expect(html).toContain('data-testid="run-active-badge"');
    expect(html).toContain('data-testid="run-stale-badge"');
    expect(html).toContain('data-testid="run-legacy-badge"');
    expect(html).toContain('из Основной');
    expect(html).toMatch(/data-testid="run-compare-hyp_empty"[^>]*disabled/);
  });
});
