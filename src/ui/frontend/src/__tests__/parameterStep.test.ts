import { beforeEach, describe, expect, it } from 'vitest';
import type { Snapshot } from '../api';
import {
  DEFAULT_PRESET_INDEX,
  PARAMETER_SLIDER_STEPS,
  parameterKind,
  parameterPresets,
  parameterScale,
  stepParameter,
} from '../parameterStep';
import { requiresManualSave, useEditor } from '../store';

describe('parameterKind classification', () => {
  it('maps ODFR .par paths and integer flags to exact physical kinds', () => {
    expect(parameterKind('sites.0.d.0')).toBe('d');
    expect(parameterKind('pars.0.sites.1.d.2.value')).toBe('d');
    expect(parameterKind('sites.0.g.1')).toBe('g');
    expect(parameterKind('sites.0.a.2')).toBe('a');
    expect(parameterKind('sites.0.addNuclei.0.aPar')).toBe('a');
    expect(parameterKind('sites.0.addNuclei.0.aPerp')).toBe('a');
    expect(parameterKind('sites.0.addNuclei.0.in2', true)).toBe('integer');
    expect(parameterKind('sites.0.addNuclei.0.eq')).toBe('integer');
    expect(parameterKind('sites.0.w.0')).toBe('w');
    expect(parameterKind('sites.0.lbl')).toBe('lbl');
    expect(parameterKind('sites.0.lbg')).toBe('lbl');
    expect(parameterKind('sites.0.gib0')).toBe('gib');
    expect(parameterKind('sites.0.gib2')).toBe('gib');
    expect(parameterKind('sites.0.gibX')).toBe('gib');
    expect(parameterKind('sites.0.shift')).toBe('shift');
    expect(parameterKind('shiftExp')).toBe('shift');
    expect(parameterKind('sites.0.phase')).toBe('phase');
    expect(parameterKind('sites.0.magTilt.0')).toBe('angle');
    expect(parameterKind('sites.0.diffTilt.1')).toBe('angle');
    expect(parameterKind('sites.0.angles.2')).toBe('angle');
    expect(parameterKind('sites.0.content')).toBe('content');
    expect(parameterKind('sites.0.pot1.0')).toBe('pot');
    expect(parameterKind('sites.0.pot2.2')).toBe('pot');
    expect(parameterKind('b0')).toBe('scalar');
    expect(parameterKind('fieldI')).toBe('scalar');
    expect(parameterKind('fieldF')).toBe('scalar');
    expect(parameterKind('freqGHz')).toBe('scalar');
    expect(parameterKind('sites.0.pm.0')).toBe('scalar');
    expect(parameterKind('sites.0.jumps.1')).toBe('scalar');
    expect(parameterKind('sites.0.lib1.2')).toBe('scalar');
    expect(parameterKind('sites.0.lib2.0')).toBe('scalar');
    expect(parameterKind('nfld', true)).toBe('integer');
    expect(parameterKind('nfld')).toBe('integer');
    expect(parameterKind('sites.0.nstep')).toBe('integer');
    expect(parameterKind('sites.0.nort')).toBe('integer');
    expect(parameterKind('sites.0.basis.0')).toBe('integer');
    expect(parameterKind('customField', true)).toBe('integer');
  });
});

describe('parameterPresets and parameterScale physical bounds', () => {
  it('uses logarithmic decades for positive diffusion D and non-negative linear range at 0', () => {
    const posPresets = parameterPresets('d', 1e7);
    expect(posPresets.map((p) => p.span)).toEqual([0.5, 1, 2]);
    expect(posPresets[DEFAULT_PRESET_INDEX].label.ru).toBe('±1 дек.');
    expect(posPresets[DEFAULT_PRESET_INDEX].label.en).toBe('±1 dec');

    const logScale = parameterScale('d', 1e7, DEFAULT_PRESET_INDEX);
    expect(logScale.log).toBe(true);
    expect(logScale.lower).toBe(1e6);
    expect(logScale.upper).toBe(1e8);
    expect(logScale.position(1e6)).toBe(0);
    expect(logScale.position(1e7)).toBe(500);
    expect(logScale.position(1e8)).toBe(PARAMETER_SLIDER_STEPS);
    expect(logScale.valueAt(0)).toBe(1e6);
    expect(logScale.valueAt(500)).toBe(1e7);
    expect(logScale.valueAt(PARAMETER_SLIDER_STEPS)).toBe(1e8);

    // Extremely small positive diffusion stays strictly >= Number.MIN_VALUE
    const tinyScale = parameterScale('d', 1e-322, 2);
    expect(tinyScale.log).toBe(true);
    expect(tinyScale.lower).toBeGreaterThanOrEqual(Number.MIN_VALUE);

    // Zero or negative diffusion never produces negative values
    for (const anchor of [0, -10]) {
      const zeroScale = parameterScale('d', anchor, DEFAULT_PRESET_INDEX);
      expect(zeroScale.log).toBe(false);
      expect(zeroScale.lower).toBe(0);
      expect(zeroScale.upper).toBeGreaterThan(0);
      expect(zeroScale.valueAt(0)).toBe(0);
      expect(zeroScale.valueAt(500)).toBeGreaterThan(0);
    }
  });

  it('enforces physicalMin=0.01 for g and uses exact presets', () => {
    const presets = parameterPresets('g', 2.006);
    expect(presets.map((p) => p.span)).toEqual([0.002, 0.005, 0.02]);

    const normal = parameterScale('g', 2.006, 1);
    expect(normal.lower).toBe(2.001);
    expect(normal.upper).toBe(2.011);
    expect(normal.position(2.006)).toBe(500);
    expect(normal.valueAt(500)).toBe(2.006);

    const low = parameterScale('g', 0.012, 2);
    expect(low.lower).toBe(0.01);
    expect(low.upper).toBe(0.032);
  });

  it('switches hyperfine A and linewidth W/Lbl/Gib presets based on anchor magnitude and enforces lbl >= 0', () => {
    expect(parameterPresets('a', 15).map((p) => [p.unit, p.span])).toEqual([
      ['absolute', 1], ['absolute', 5], ['absolute', 15],
    ]);
    expect(parameterPresets('a', 80).map((p) => [p.unit, p.span])).toEqual([
      ['percent', 10], ['percent', 25], ['percent', 50],
    ]);
    const bigA = parameterScale('a', 100, 1);
    expect(bigA.lower).toBe(75);
    expect(bigA.upper).toBe(125);

    expect(parameterPresets('w', 2).map((p) => [p.unit, p.span])).toEqual([
      ['absolute', 0.5], ['absolute', 2], ['absolute', 10],
    ]);
    expect(parameterPresets('w', 10).map((p) => [p.unit, p.span])).toEqual([
      ['percent', 10], ['percent', 25], ['percent', 50],
    ]);

    const lblAtZero = parameterScale('lbl', 0, 1);
    expect(lblAtZero.lower).toBe(0);
    expect(lblAtZero.upper).toBe(2);

    const gibNegativeAllowed = parameterScale('gib', 0, 1);
    expect(gibNegativeAllowed.lower).toBe(-2);
    expect(gibNegativeAllowed.upper).toBe(2);
  });

  it('handles shift, phase/angle, content, potential, scalar, and adaptive integer scales', () => {
    const shiftScale = parameterScale('shift', 0, 1);
    expect([shiftScale.lower, shiftScale.upper]).toEqual([-5, 5]);

    const phaseScale = parameterScale('phase', 10, 1);
    expect([phaseScale.lower, phaseScale.upper]).toEqual([-35, 55]);
    const angleScale = parameterScale('angle', 0, 2);
    expect([angleScale.lower, angleScale.upper]).toEqual([-180, 180]);

    // content >= 0 and range 0..2 at anchor === 0
    const contentZero = parameterScale('content', 0, DEFAULT_PRESET_INDEX);
    expect([contentZero.lower, contentZero.upper]).toEqual([0, 2]);
    const contentOne = parameterScale('content', 1, 2);
    expect([contentOne.lower, contentOne.upper]).toEqual([0.5, 1.5]);

    const potScale = parameterScale('pot', 0, 1);
    expect([potScale.lower, potScale.upper]).toEqual([-1.5, 1.5]);

    // scalar percent and zero fallback + bounds.min
    const b0Scale = parameterScale('scalar', 3350, 1, { min: Number.MIN_VALUE });
    expect(b0Scale.lower).toBe(2847.5);
    expect(b0Scale.upper).toBe(3852.5);
    const scalarZero = parameterScale('scalar', 0, 1);
    expect([scalarZero.lower, scalarZero.upper]).toEqual([-0.15, 0.15]);
    const freqZero = parameterScale('scalar', 0.1, 2, { min: Number.MIN_VALUE });
    expect(freqZero.lower).toBeGreaterThan(0);

    // integer adaptive: < 50 uses absolute ±5/±15/±50, >= 50 uses ±10%/±25%/±50% rounded to integer
    const smallInt = parameterScale('integer', 20, 1, { min: 1, max: 100 });
    expect(smallInt.integer).toBe(true);
    expect([smallInt.lower, smallInt.upper]).toEqual([5, 35]);

    const bigInt = parameterScale('integer', 1024, 1, { min: 2, max: 4096 });
    expect([bigInt.lower, bigInt.upper]).toEqual([768, 1280]);
    expect(Number.isInteger(bigInt.valueAt(333))).toBe(true);

    const clampedInt = parameterScale('integer', 4096, 1, { min: 2, max: 4096 });
    expect(clampedInt.upper).toBe(4096);
    expect(clampedInt.lower).toBe(3072);
  });
});

describe('stepParameter keyboard stepping', () => {
  it('steps diffusion logarithmically when positive and never goes negative at 0', () => {
    expect(stepParameter('d', 1e7, 1, 'normal')).toBe(1.122e7);
    expect(stepParameter('d', 1e7, -1, 'normal')).toBe(8.9125e6);
    expect(stepParameter('d', 1e7, 1, 'coarse')).toBe(1.5849e7);
    expect(stepParameter('d', 1e7, 1, 'fine')).toBe(1.0233e7);

    expect(stepParameter('d', 0, 1, 'normal')).toBe(1e5);
    expect(stepParameter('d', 0, 1, 'coarse')).toBe(1e6);
    expect(stepParameter('d', 0, -1, 'normal')).toBe(0);
    expect(stepParameter('d', 0, -1, 'coarse')).toBe(0);
  });

  it('steps all other parameter kinds with exact normal/coarse/fine deltas and bounds', () => {
    expect(stepParameter('g', 2.006, 1, 'normal')).toBe(2.0065);
    expect(stepParameter('g', 2.006, 1, 'coarse')).toBe(2.011);
    expect(stepParameter('g', 2.006, -1, 'fine')).toBe(2.0059);
    expect(stepParameter('g', 0.01, -1, 'normal')).toBe(0.01);

    expect(stepParameter('a', 10, 1, 'normal')).toBe(10.5);
    expect(stepParameter('a', 10, 1, 'coarse')).toBe(12);
    expect(stepParameter('a', 10, -1, 'fine')).toBe(9.9);

    expect(stepParameter('w', 1, 1, 'normal')).toBe(1.1);
    expect(stepParameter('w', 1, 1, 'coarse')).toBe(2);
    expect(stepParameter('w', 1, -1, 'fine')).toBe(0.98);
    expect(stepParameter('lbl', 0.05, -1, 'normal')).toBe(0);

    expect(stepParameter('shift', 0, 1, 'normal')).toBe(0.2);
    expect(stepParameter('shift', 0, 1, 'coarse')).toBe(1);
    expect(stepParameter('shift', 0, -1, 'fine')).toBe(-0.05);

    expect(stepParameter('phase', 10, 1, 'normal')).toBe(11);
    expect(stepParameter('angle', 10, 1, 'coarse')).toBe(15);
    expect(stepParameter('angle', 10, -1, 'fine')).toBe(9.8);

    expect(stepParameter('content', 0.02, -1, 'normal')).toBe(0);
    expect(stepParameter('content', 1, 1, 'coarse')).toBe(1.25);
    expect(stepParameter('content', 1, 1, 'fine')).toBe(1.01);

    expect(stepParameter('pot', 0, 1, 'normal')).toBe(0.1);
    expect(stepParameter('pot', 0, 1, 'coarse')).toBe(0.5);
    expect(stepParameter('pot', 0, -1, 'fine')).toBe(-0.02);

    expect(stepParameter('scalar', 100, 1, 'normal')).toBe(101);
    expect(stepParameter('scalar', 100, 1, 'coarse')).toBe(105);
    expect(stepParameter('scalar', 100, -1, 'fine')).toBe(99.8);
    expect(stepParameter('scalar', 0, -1, 'normal', { min: Number.MIN_VALUE })).toBe(Number.MIN_VALUE);
    expect(stepParameter('scalar', 0.01, -1, 'coarse', { min: 0.0098 })).toBe(0.0098);

    expect(stepParameter('integer', 50, 1, 'normal', { min: 2, max: 4096 })).toBe(51);
    expect(stepParameter('integer', 50, 1, 'coarse', { min: 2, max: 4096 })).toBe(60);
    expect(stepParameter('integer', 50, -1, 'fine', { min: 2, max: 4096 })).toBe(49);
    expect(stepParameter('integer', 2, -1, 'coarse', { min: 2, max: 4096 })).toBe(2);
    expect(stepParameter('integer', 4096, 1, 'coarse', { min: 2, max: 4096 })).toBe(4096);
  });
});

describe('useEditor atomic replaceHistory support', () => {
  const initial: Snapshot = {
    dir: 'C:/calc',
    namFiles: ['namODFR.nam'],
    nam: {
      path: 'C:/calc/namODFR.nam',
      tasks: [{ index: 1, odfIn: 'ODF.par', odfOut: 'ODFres.par', spectra: [] }],
    },
    labels: [],
    files: [],
    scan: null,
    tasks: [],
    revision: 'rev1',
    issues: [],
  };

  beforeEach(() => useEditor.getState().load(initial));

  it('collapses slider drag edits into a single undo entry while preserving manualChanges', () => {
    // Establish a manualSave change first so we verify WeakMap preservation.
    useEditor.getState().change((draft) => {
      draft.nam!.tasks[0].odfIn = 'manual.par';
    }, { manualSave: true });
    expect(requiresManualSave(useEditor.getState().draft, useEditor.getState().saved)).toBe(true);
    expect(useEditor.getState().past).toHaveLength(1);

    // Start slider gesture: first edit pushes history (replaceHistory: false).
    useEditor.getState().change((draft) => {
      draft.nam!.tasks[0].odfOut = 'step1.par';
    }, { replaceHistory: false });
    expect(useEditor.getState().past).toHaveLength(2);

    // Subsequent drag ticks replace current draft without growing past, and clear future.
    useEditor.getState().change((draft) => {
      draft.nam!.tasks[0].odfOut = 'step2.par';
    }, { replaceHistory: true });
    useEditor.getState().change((draft) => {
      draft.nam!.tasks[0].odfOut = 'step3.par';
    }, { replaceHistory: true });

    expect(useEditor.getState().past).toHaveLength(2);
    expect(useEditor.getState().future).toHaveLength(0);
    expect(useEditor.getState().draft?.nam?.tasks[0].odfOut).toBe('step3.par');
    expect(requiresManualSave(useEditor.getState().draft, useEditor.getState().saved)).toBe(true);

    // Single undo returns cleanly to pre-drag state.
    useEditor.getState().undo();
    expect(useEditor.getState().draft?.nam?.tasks[0].odfOut).toBe('ODFres.par');
    expect(useEditor.getState().future).toHaveLength(1);

    // Redo returns to final drag state.
    useEditor.getState().redo();
    expect(useEditor.getState().draft?.nam?.tasks[0].odfOut).toBe('step3.par');

    // Undo once more, then a replaceHistory edit clears future cleanly.
    useEditor.getState().undo();
    useEditor.getState().change((draft) => {
      draft.nam!.tasks[0].odfOut = 'replaced.par';
    }, { replaceHistory: true });
    expect(useEditor.getState().future).toHaveLength(0);
    expect(useEditor.getState().draft?.nam?.tasks[0].odfOut).toBe('replaced.par');
  });
});
