import type { NamFile, OdfFile } from './api';
import { odfCoefficientOrder } from './parameters';

// Reindex a view without modifying the source. Coefficients at shared orders
// retain their value and flag; newly available odd orders start at zero.
export function odfForType(source: OdfFile, odfType: number, siteCount = source.sites.length): OdfFile {
  if (source.odfType === odfType && (odfType < 2 || source.sites.length >= siteCount)) return source;
  const previousStep = odfCoefficientOrder(source);
  const next = { ...source, odfType };
  const step = odfCoefficientOrder(next);
  const sites = source.sites.map(site => ({ ...site, rows: site.rows?.map(row => ({
    ...row, coefficients: Array.from({ length: Math.floor(row.rank / step) + 1 }, (_, index) => {
      const oldIndex = index * step / previousStep;
      return row.coefficients[oldIndex] ?? { value: row.rank === 0 ? 1 : 0, flag: 0 };
    }),
  })) ?? site.rows }));
  if (odfType >= 2) while (sites.length < siteCount) sites.push({ jmx: 0, keyOdf: 0, rows: [{ rank: 0, coefficients: [{ value: 1, flag: 0 }] }] });
  return { ...next, sites };
}

export function odfConversionLosesData(source: OdfFile, odfType: number): boolean {
  if (odfCoefficientOrder(source) !== 1 || odfCoefficientOrder({ ...source, odfType }) !== 2) return false;
  return source.sites.some(site => site.rows?.some(row => row.coefficients.some((value, index) =>
    index % 2 === 1 && (value.value !== 0 || value.flag !== 0))));
}

export function showSpectrumPicker(nam: NamFile | null | undefined, task: number): boolean {
  return !!nam && (nam.tasks.length > 1 || (nam.tasks[task]?.spectra.length ?? 0) > 1);
}

export function isotropicTask(nam: NamFile | null | undefined, task: number): boolean {
  const spectra = nam?.tasks[task]?.spectra;
  return !!spectra?.length && spectra.every(row => row.odfType === 0);
}
