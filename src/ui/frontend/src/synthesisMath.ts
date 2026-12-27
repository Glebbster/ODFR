export interface SynthesisDistortions {
  noiseMode: string;
  noiseSNR: number;
  noiseSigma: number;
  seed: string;
  baselineC0: number;
  baselineC1: number;
  baselineC2: number;
}

interface SynthesisPreview {
  signal: number[];
  baseline: number[];
  peak: number;
  sigma: number;
  baselineSpan: number;
}

const uint64Mask = 0xffffffffffffffffn;
const twoTo53 = 2 ** 53;

export function parseSynthesisSeed(value: string): string | undefined {
  const input = value.trim();
  if (!/^[0-9]+$/.test(input)) return undefined;
  const seed = BigInt(input);
  return seed <= uint64Mask ? String(seed) : undefined;
}

function splitMix64(seed: bigint): () => bigint {
  let state = seed;
  return () => {
    state = (state + 0x9e3779b97f4a7c15n) & uint64Mask;
    let z = state;
    z = ((z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n) & uint64Mask;
    z = ((z ^ (z >> 27n)) * 0x94d049bb133111ebn) & uint64Mask;
    return z ^ (z >> 31n);
  };
}

export function synthesizePreview(
  h: readonly number[], clean: readonly number[], d: SynthesisDistortions,
): SynthesisPreview {
  if (h.length === 0 || h.length !== clean.length) {
    throw new Error('Synthesis field and signal must have the same nonzero length.');
  }
  let low = h[0];
  let high = h[0];
  let peak = 0;
  for (let i = 0; i < h.length; i++) {
    if (!Number.isFinite(h[i]) || !Number.isFinite(clean[i])) {
      throw new Error(`Synthesis field and signal must be finite at point ${i + 1}.`);
    }
    low = Math.min(low, h[i]);
    high = Math.max(high, h[i]);
    peak = Math.max(peak, Math.abs(clean[i]));
  }
  const span = high - low;
  if (![span, d.baselineC0, d.baselineC1, d.baselineC2].every(Number.isFinite)) {
    throw new Error('Synthesis field range and baseline coefficients must be finite.');
  }
  let sigma = 0;
  switch (d.noiseMode) {
    case '':
    case 'none':
      break;
    case 'snr':
      if (!Number.isFinite(d.noiseSNR) || d.noiseSNR <= 0) {
        throw new Error('Synthesis SNR must be positive and finite.');
      }
      sigma = peak / d.noiseSNR;
      break;
    case 'sigma':
      if (!Number.isFinite(d.noiseSigma) || d.noiseSigma < 0) {
        throw new Error('Synthesis sigma must be nonnegative and finite.');
      }
      sigma = d.noiseSigma;
      break;
    default:
      throw new Error(`Unknown synthesis noise mode ${d.noiseMode}.`);
  }
  if (!Number.isFinite(sigma)) throw new Error('Synthesis sigma is out of range.');

  let seed = '0';
  if (d.seed.trim() || (d.noiseMode !== '' && d.noiseMode !== 'none')) {
    const parsed = parseSynthesisSeed(d.seed);
    if (parsed === undefined) throw new Error('Synthesis seed must be a decimal uint64.');
    seed = parsed;
  }
  const nextUint64 = splitMix64(BigInt(seed));
  const c0 = d.baselineC0 / 100;
  const c1 = d.baselineC1 / 100;
  const c2 = d.baselineC2 / 100;
  const baseline: number[] = [];
  const signal: number[] = [];
  let z1 = 0;
  let lowBaseline = Infinity;
  let highBaseline = -Infinity;
  for (let i = 0; i < h.length; i++) {
    const u = span === 0 ? 0 : 2 * ((h[i] - low) / span) - 1;
    const offset = peak * (c0 + c1 * u + c2 * (u * u - 1 / 3));
    baseline.push(offset);
    lowBaseline = Math.min(lowBaseline, offset);
    highBaseline = Math.max(highBaseline, offset);
    let value = clean[i] + offset;
    if (sigma !== 0) {
      if (i % 2 === 0) {
        const u1 = Math.max(Number(nextUint64() >> 11n) / twoTo53, 1e-16);
        const u2 = Number(nextUint64() >> 11n) / twoTo53;
        const radius = Math.sqrt(-2 * Math.log(u1));
        const angle = 2 * Math.PI * u2;
        value += sigma * (radius * Math.cos(angle));
        z1 = radius * Math.sin(angle);
      } else {
        value += sigma * z1;
      }
    }
    if (!Number.isFinite(value)) throw new Error(`Synthesis signal is out of range at point ${i + 1}.`);
    signal.push(value);
  }
  return { signal, baseline, peak, sigma, baselineSpan: highBaseline - lowBaseline };
}
