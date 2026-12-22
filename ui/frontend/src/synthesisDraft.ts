import type { ParFile, Param, Site, SynthesisDistortions, SyntheticPreset } from './api';
import { DEFAULT_CENTER_FIELD } from './synthetic';

export const maxSynthesisPoints = 4096;

const param = (value = 0): Param => ({ value, flag: 0 });
const tensor = (...values: number[]) => values.map(param);
const zeroTensor = () => tensor(0, 0, 0);

// Keep the physical presets aligned with starterSite in internal/workspace/synthetic.go.
export function synthesisPreset(preset: SyntheticPreset): Site {
  const in2 = preset === 'nitroxide' ? 2 : preset === 'doublet' ? 1 : 0;
  return {
    siteType: 0, in2, gamman: 0, nort: 1, keyLib: 0, ipdf: 0, ipt: 0, itw: 0, ist: 0,
    cgtol: 1e-5, nstep: in2 ? 1000 : 0, basis: [20, 11, 10, 4, in2], nonBrownian: [0, 0, 0],
    shift: param(), phase: param(), content: param(1), gib0: param(1), gib2: param(), gibX: param(),
    lbg: param(), lbl: param(), w: tensor(1.5, 1.5, 1.5), d: tensor(1e8, 1e8, 1e8),
    g: preset === 'nitroxide' ? tensor(2.0088, 2.0061, 2.0022) : tensor(2.006, 2.006, 2.006),
    a: preset === 'nitroxide' ? tensor(6, 6, 34) : preset === 'doublet' ? tensor(15, 15, 15) : zeroTensor(),
    magTilt: zeroTensor(), diffTilt: zeroTensor(), pm: zeroTensor(), jumps: zeroTensor(),
    pot1: zeroTensor(), pot2: zeroTensor(), lib1: zeroTensor(), lib2: zeroTensor(), angles: zeroTensor(),
    addNuclei: null,
  };
}

export function synthesisSinglet(b0 = DEFAULT_CENTER_FIELD): ParFile {
  return {
    path: '', kcontrol: 2, keyIparm: 0, keyCov: 0, fileNprm: 0, nfld: 1024, naver: 1,
    keySpExp: 1, keySpCalc: 1, shiftExp: 0, rmsn: 1, iwflag: 0,
    b0, fieldI: -50, fieldF: 50,
    xtol: 1e-5, ftol: 1e-5, gtol: 1e-6, sites: [synthesisPreset('singlet')],
  };
}

export function validSynthesisGrid(par: ParFile): boolean {
  const low = par.b0 + par.fieldI;
  const high = par.b0 + par.fieldF;
  return Number.isFinite(par.b0) && par.b0 > 0 && Number.isFinite(low) && Number.isFinite(high) && high > low && Number.isFinite(high - low) &&
    Number.isSafeInteger(par.nfld) && par.nfld >= 2 && par.nfld <= maxSynthesisPoints && par.sites.length >= 1 && par.sites.length <= 4;
}

export const DEFAULT_SYNTHESIS_SEED = '42';

export function newSynthesisSeed(): string {
  const [high, low] = crypto.getRandomValues(new Uint32Array(2));
  return String(BigInt(high) << 32n | BigInt(low));
}

export function initialSynthesisDistortions(): SynthesisDistortions {
  return {
    noiseMode: 'none', noiseSNR: 50, noiseSigma: 0, seed: DEFAULT_SYNTHESIS_SEED,
    baselineC0: 0, baselineC1: 0, baselineC2: 0,
  };
}
