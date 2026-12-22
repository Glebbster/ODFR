export type WeightRegions = {
  borders: number[];
  regionWeights: number[];
};

export type WeightFileState = {
  path: string;
  exists: boolean;
  expectedPoints: number;
  actualPoints: number;
  valid: boolean;
  spectra: number[][] | null;
  issues?: string[] | null;
};

export type WeightParGrid = {
  nfld: number;
  keyIparm: number;
  b0: number;
  fieldI: number;
  fieldF: number;
};

const maxFieldPoints = 4096;

/** Reproduce ODFR4.f's Field array on the model grid, in file order. */
export function weightModelGrids(pars: readonly (WeightParGrid | null)[]): number[][] {
  return pars.map((par, index) => {
    if (!par) return [];
    const source = index > 0 && par.keyIparm === 0 ? pars[0] : par;
    if (!source || !Number.isInteger(source.nfld) || source.nfld < 1 ||
        ![source.b0, source.fieldI, source.fieldF].every(Number.isFinite)) return [];
    const count = Math.min(source.nfld, maxFieldPoints);
    const start = source.b0 + source.fieldI;
    const step = count > 1 ? (source.fieldF - source.fieldI) / (count - 1) : 0;
    if (!Number.isFinite(start) || !Number.isFinite(step)) return [];
    const grid = Array.from({ length: count }, (_, i) => start + i * step);
    return grid.every(Number.isFinite) ? grid : [];
  });
}

export function unitWeightRegions(): WeightRegions {
  return { borders: [], regionWeights: [1] };
}

function isDescending(grid: readonly number[]) {
  return grid.length > 1 && grid[0] > grid[grid.length - 1];
}

function cutIndex(values: readonly number[], field: number): number {
  let low = 0;
  let high = values.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (values[mid] < field) low = mid + 1;
    else high = mid;
  }
  return low;
}

function regionIndex(borders: readonly number[], field: number): number {
  let low = 0;
  let high = borders.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (borders[mid] <= field) low = mid + 1;
    else high = mid;
  }
  return low;
}

function borderBetween(left: number, right: number) {
  const middle = left / 2 + right / 2;
  return middle > left ? middle : right;
}

function fieldInCut(grid: readonly number[], cut: number, preferred?: number) {
  const left = grid[cut - 1];
  const right = grid[cut];
  return preferred !== undefined && left < preferred && preferred <= right
    ? preferred : borderBetween(left, right);
}

/** Build a piecewise-constant profile without changing any sampled weight. */
export function weightsToRegions(hGrid: readonly number[], weights: readonly number[]): WeightRegions {
  if (hGrid.length !== weights.length) throw new RangeError('Field grid and weight lengths differ.');
  if (!hGrid.every(Number.isFinite) || !weights.every(Number.isFinite)) {
    throw new RangeError('The field grid and weights must contain finite values.');
  }
  if (!hGrid.length) return unitWeightRegions();
  const reverse = isDescending(hGrid);
  const at = (i: number) => reverse ? hGrid.length - 1 - i : i;
  const borders: number[] = [];
  const regionWeights = [weights[at(0)]];
  for (let i = 1; i < hGrid.length; i++) {
    const previous = at(i - 1);
    const current = at(i);
    if (hGrid[current] < hGrid[previous]) throw new RangeError('The field grid must be monotonic.');
    if (weights[current] === weights[previous]) continue;
    if (hGrid[current] === hGrid[previous]) {
      throw new RangeError('Different weights at the same field cannot be edited as regions.');
    }
    borders.push(borderBetween(hGrid[previous], hGrid[current]));
    regionWeights.push(weights[current]);
  }
  return { borders, regionWeights };
}

/** An exact boundary point belongs to the region on its high-field side. */
export function regionsToWeights(
  hGrid: readonly number[],
  borders: readonly number[],
  regionWeights: readonly number[],
): number[] {
  if (regionWeights.length !== borders.length + 1 || !regionWeights.every(Number.isFinite) ||
      !borders.every((value, i) => Number.isFinite(value) && (i === 0 || value > borders[i - 1])) ||
      !hGrid.every(Number.isFinite)) {
    throw new RangeError('Weights require finite values and one region more than ordered boundaries.');
  }
  return hGrid.map((field) => regionWeights[regionIndex(borders, field)]);
}

export function mergedWeightGrid(grids: readonly (readonly number[])[]): number[] {
  return [...new Set(grids.flat())].sort((a, b) => a - b);
}

/** Move through neighboring borders, with one distinct cut per sampled region. */
export function moveWeightBorder(
  profile: WeightRegions,
  ascendingGrid: readonly number[],
  index: number,
  field: number,
): { profile: WeightRegions; index: number } {
  if (!Number.isFinite(field) || !Number.isInteger(index) || index < 0 || index >= profile.borders.length || ascendingGrid.length < 2) {
    return { profile, index };
  }
  const borders = [...profile.borders];
  const [previous] = borders.splice(index, 1);
  const occupied = new Set(borders.map((border) => cutIndex(ascendingGrid, border)));
  const last = ascendingGrid.length - 1;
  const target = Math.min(last, Math.max(1, cutIndex(ascendingGrid, field)));
  const direction = field < previous ? -1 : 1;
  let cut = target;
  // If the pointer lands on an occupied cut, continue in the drag direction.
  while (cut >= 1 && cut <= last && occupied.has(cut)) cut += direction;
  if (cut < 1 || cut > last) {
    cut = target;
    while (cut >= 1 && cut <= last && occupied.has(cut)) cut -= direction;
  }
  if (cut < 1 || cut > last) return { profile, index };

  const value = fieldInCut(ascendingGrid, cut, field);
  if (value === previous) return { profile, index };
  const active = cutIndex(borders, value);
  borders.splice(active, 0, value);
  return { profile: { borders, regionWeights: profile.regionWeights }, index: active };
}

export function addWeightBorder(
  profile: WeightRegions,
  ascendingGrid: readonly number[],
  preferred?: number,
): { profile: WeightRegions; index: number } | null {
  if (ascendingGrid.length < 2 || (preferred !== undefined && !Number.isFinite(preferred))) return null;
  const cuts = [0, ...profile.borders.map((value) => cutIndex(ascendingGrid, value)), ascendingGrid.length];
  let best: { score: number; index: number; field: number } | undefined;
  for (let region = 0; region + 1 < cuts.length; region++) {
    const start = cuts[region];
    const end = cuts[region + 1];
    if (end - start < 2) continue;
    const cut = preferred === undefined
      ? Math.floor((start + end) / 2)
      : Math.min(end - 1, Math.max(start + 1, cutIndex(ascendingGrid, preferred)));
    const field = fieldInCut(ascendingGrid, cut, preferred);
    const score = preferred === undefined ? start - end : Math.abs(field - preferred);
    if (!best || score < best.score) best = { score, index: region, field };
  }
  if (!best) return null;
  const borders = [...profile.borders];
  const regionWeights = [...profile.regionWeights];
  borders.splice(best.index, 0, best.field);
  regionWeights.splice(best.index + 1, 0, regionWeights[best.index]);
  return { profile: { borders, regionWeights }, index: best.index };
}

export function removeWeightBorder(profile: WeightRegions, index: number): WeightRegions {
  if (index < 0 || index >= profile.borders.length) return profile;
  return {
    borders: profile.borders.filter((_, i) => i !== index),
    regionWeights: profile.regionWeights.filter((_, i) => i !== index + 1),
  };
}
