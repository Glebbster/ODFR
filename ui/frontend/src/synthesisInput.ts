import type { Inheritance, ParFile } from './api';

// The backend marks the fields ODFR reads from the first spectrum in this job.
export function synthesisInput(par: ParFile | null, first?: ParFile | null, inherited?: Inheritance): ParFile | null {
  if (!par || !first || !inherited || par === first) return par;
  function resolve(value: unknown, source: unknown, path: string): unknown {
    if (inherited?.[path] && source !== undefined) return structuredClone(source);
    if (!value || typeof value !== 'object' || !source || typeof source !== 'object') return value;
    if (Array.isArray(value) && Array.isArray(source)) {
      return value.map((item, index) => resolve(item, source[index], path + '.' + index));
    }
    const base = source as Record<string, unknown>;
    return Object.fromEntries(Object.entries(value).map(([key, item]) =>
      [key, resolve(item, base[key], path ? path + '.' + key : key)]));
  }
  return resolve(par, first, '') as ParFile;
}
