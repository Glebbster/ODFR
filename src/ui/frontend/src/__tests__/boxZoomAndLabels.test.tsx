import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ParFile } from '../api';
import { buildSelectionBox, classifyBoxZoom, spectrumGridBounds } from '../boxZoom';
import { ParameterPanel } from '../components/ParameterPanel';
import { texts } from '../i18n';
import { getParameterTooltip } from '../tooltips';
import { hydrateViewStore, resetViewStoreForTests, spectrumZoomKey, useViewStore } from '../store/viewStore';

function createMemoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() { return data.size; },
    clear() { data.clear(); },
    getItem(key: string) { return data.get(key) ?? null; },
    key(index: number) { return [...data.keys()][index] ?? null; },
    removeItem(key: string) { data.delete(key); },
    setItem(key: string, value: string) { data.set(key, String(value)); },
  };
}

function samplePar(): ParFile {
  const p = (value: number, flag = 0) => ({ value, flag });
  return {
    path: 'start.par',
    kcontrol: 3,
    fileNprm: 2,
    b0: 3350,
    fieldI: -80,
    fieldF: 80,
    nfld: 512,
    iwflag: 0,
    shiftExp: 0,
    naver: 1,
    keySpExp: 1,
    keySpCalc: 1,
    rmsn: 1,
    keyIparm: 0,
    keyCov: 0,
    xtol: 1e-4,
    ftol: 1e-4,
    gtol: 1e-4,
    sites: [{
      siteType: 0,
      in2: 2,
      gamman: 1934,
      basis: [16, 15, 8, 2, 2],
      cgtol: 1e-5,
      nstep: 1000,
      nort: 20,
      shift: p(0.5, 1),
      phase: p(0),
      content: p(1, 1),
      gib0: p(0.8),
      gib2: p(0),
      gibX: p(0),
      lbg: p(0),
      itw: 0,
      w: [p(0.5), p(0.5), p(0.5)],
      lbl: p(0),
      g: [p(2.008), p(2.006), p(2.002)],
      a: [p(6), p(6), p(34)],
      d: [p(1e7), p(1e7), p(1e7)],
      magTilt: [p(10), p(0), p(0)],
      diffTilt: [p(0), p(0), p(0)],
      ist: 0,
      nonBrownian: [0, 0, 0],
      pm: [p(0), p(0), p(0)],
      jumps: [p(1e6), p(0), p(0)],
      pot1: [p(1.2), p(0), p(0)],
      pot2: [p(0), p(0), p(0)],
      ipdf: 0,
      ipt: 1,
      angles: [p(0), p(45), p(0)],
      keyLib: 1,
      lib1: [p(5), p(5), p(5)],
      lib2: [p(0), p(0), p(0)],
      addNuclei: [{ in2: 1, eq: 0, aPar: p(1.5), aPerp: p(0.5) }],
    }],
  };
}

describe('boxZoom geometry and 2D zoom persistence', () => {
  let storage: Storage;

  beforeEach(() => {
    storage = createMemoryStorage();
    vi.stubGlobal('window', { localStorage: storage });
    resetViewStoreForTests(true);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    resetViewStoreForTests();
  });

  it('clamps drag boxes to main spectrum grid bounds and classifies 2D/1D/micro drags', () => {
    const fullBounds = spectrumGridBounds(600, 400, false);
    expect(fullBounds).toEqual({ left: 74, right: 580, top: 24, bottom: 350 });
    const resBounds = spectrumGridBounds(600, 400, true);
    expect(resBounds.left).toBe(74);
    expect(resBounds.right).toBe(580);
    expect(resBounds.top).toBe(24);
    expect(resBounds.bottom).toBeCloseTo(232, 6);

    // Reverse drag extending past outer margins clamps cleanly to bounds
    const box = buildSelectionBox({ x: 300, y: 200 }, { x: 10, y: 500 }, fullBounds);
    expect(box).toEqual({ left: 74, top: 200, width: 226, height: 150, x1: 74, y1: 200, x2: 300, y2: 350 });
    expect(classifyBoxZoom(box)).toEqual({ applyX: true, applyY: true });
    expect(classifyBoxZoom({ width: 80, height: 5 })).toEqual({ applyX: true, applyY: false });
    expect(classifyBoxZoom({ width: 4, height: 60 })).toEqual({ applyX: false, applyY: true });
    expect(classifyBoxZoom({ width: 6, height: 7 })).toEqual({ applyX: false, applyY: false });
  });

  it('persists and hydrates 2D box-zoom (Gauss + Y bounds) through viewStore while preserving X-only entries', () => {
    const zKey = spectrumZoomKey('C:/work', 'C:/work/namODFR.nam', 0, 0);
    useViewStore.getState().setZoom(zKey, { minGauss: 3340, maxGauss: 3310, minY: 0.08, maxY: -0.05 });
    expect(useViewStore.getState().zooms[zKey]).toEqual({
      minGauss: 3310,
      maxGauss: 3340,
      minY: -0.05,
      maxY: 0.08,
    });

    // Hydrate from persisted localStorage
    resetViewStoreForTests(false);
    hydrateViewStore();
    expect(useViewStore.getState().zooms[zKey]).toEqual({
      minGauss: 3310,
      maxGauss: 3340,
      minY: -0.05,
      maxY: 0.08,
    });

    // Zero-span Y collapses cleanly to X-only zoom
    useViewStore.getState().setZoom(zKey, { minGauss: 3310, maxGauss: 3340, minY: 0.05, maxY: 0.05 });
    expect(useViewStore.getState().zooms[zKey]).toEqual({ minGauss: 3310, maxGauss: 3340 });
  });
});

describe('clarified parameter group titles and sub-labels', () => {
  it('renders clear Russian EPR group headers (g-фактор, Lorentz, A-тензор (СТС)) while keeping gxx/Wxx intact', () => {
    const html = renderToStaticMarkup(createElement(ParameterPanel, {
      par: samplePar(),
      first: null,
      odf: null,
      spectrum: 0,
      language: 'ru',
      t: texts.ru,
      readOnly: false,
      editPar: () => {},
      editOdf: () => {},
      editSites: () => {},
      theme: 'dark',
      navigation: null,
      onNavigationComplete: () => {},
      resultLabel: '',
      canPromote: false,
      onPromote: () => {},
      startFractions: [100],
      finishFractions: [100],
    }));
    expect(html).toContain('Основные параметры');
    expect(html).toContain('Gauss');
    expect(html).toContain('Lorentz');
    expect(html).toContain('g-фактор');
    expect(html).toContain('A-тензор (СТС)');
    expect(html).toContain('gₓₓ');
    expect(html).toContain('gᵧᵧ');
    expect(html).toContain('g𝑧𝑧');
    expect(html).toContain('Wₓₓ');
    expect(html).toContain('Lbl (свёртка)');
    expect(html).toContain('Gib0 (изо)');
    expect(html).toContain('GibX (⊥)');
    expect(html).not.toContain('GibX (ромб.)');
    expect(html).toContain('Параметры оседлости (pm)');
    expect(html).not.toContain('Время оседлости');
    expect(html).toContain('Сдвиг (Shift)');
    expect(html).toContain('Наклон магнитных осей (A → g)');
    expect(html).toContain('α (alm)');
    expect(html).toContain('Углы образца (отн. B₀)');
    expect(html).toContain('ψ (psi)');
    expect(html).toContain('Амплитуды либраций (°)');
    expect(html).toContain('Ориентация осей либраций (°)');
    expect(html).toContain('Доп. ядро #1');
    expect(getParameterTooltip('gibX', 'ru')?.formula).toContain('sin²ψ');
  });

  it('renders clear English EPR group headers (g-factor, Lorentz, A-tensor (hyperfine))', () => {
    const html = renderToStaticMarkup(createElement(ParameterPanel, {
      par: samplePar(),
      first: null,
      odf: null,
      spectrum: 0,
      language: 'en',
      t: texts.en,
      readOnly: false,
      editPar: () => {},
      editOdf: () => {},
      editSites: () => {},
      theme: 'light',
      navigation: null,
      onNavigationComplete: () => {},
      resultLabel: '',
      canPromote: false,
      onPromote: () => {},
      startFractions: [100],
      finishFractions: [100],
    }));
    expect(html).toContain('Core parameters');
    expect(html).toContain('Gauss');
    expect(html).toContain('Lorentz');
    expect(html).toContain('g-factor');
    expect(html).toContain('A-tensor (hyperfine)');
    expect(html).toContain('gₓₓ');
    expect(html).toContain('Wₓₓ');
    expect(html).toContain('GibX (⊥)');
    expect(html).not.toContain('GibX (rh)');
    expect(html).toContain('Residence parameters (pm)');
    expect(html).not.toContain('Residence time');
    expect(html).toContain('Magnetic tilt (A → g)');
    expect(html).toContain('Sample angles (vs B₀)');
    expect(html).toContain('Libration amplitudes (°)');
    expect(getParameterTooltip('gibX', 'en')?.formula).toContain('sin²ψ');
  });
});
