import type { ActiveVariable, CovarianceSummary, Param, TaskInputs } from './api';

export type ParameterNavigation =
  | { mode: 'par'; path: string; spectrum: number; site: number; field: string }
  | { mode: 'odf'; path: string; site: number };

export function variableNavigation(path: string): ParameterNavigation | undefined {
  const par = /^pars\.(\d+)\.sites\.(\d+)\.(\w+)(?:\.\w+)*\.value$/.exec(path);
  if (par) return { mode: 'par', path, spectrum: Number(par[1]), site: Number(par[2]), field: par[3] };
  const odf = /^odf\.sites\.(\d+)\.rows\.\d+\.coefficients\.\d+\.value$/.exec(path);
  if (odf) return { mode: 'odf', path, site: Number(odf[1]) };
}

export function taskParameter(task: TaskInputs | undefined, variablePath: string): Param | undefined {
  if (!task || !variableNavigation(variablePath)) return undefined;
  const path = variablePath.slice(0, -6);
  let node: unknown = task;
  for (const part of path.split('.')) {
    if (node == null || typeof node !== 'object' || !Object.hasOwn(node, part)) return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  if (node == null || typeof node !== 'object' || !('value' in node) || !('flag' in node)) return undefined;
  return typeof node.value === 'number' && typeof node.flag === 'number' ? node as Param : undefined;
}

export type QuickFlag = { on: number; off: number };

export function quickFlag(variable: ActiveVariable, raw: Param | undefined): QuickFlag | undefined {
  if (!raw || variable.generated || raw.flag !== variable.flag) return undefined;
  if (variable.path.startsWith('odf.') && raw.flag > 0) return { on: raw.flag, off: 0 };
  if (raw.flag === 1 || raw.flag === 2) return { on: raw.flag, off: 0 };
  if (raw.flag === 11 || raw.flag === 12) return { on: raw.flag, off: 10 };
  return undefined;
}

type VariableStatistics = {
  sigma?: number;
  transform: ActiveVariable['transform'];
  correlations: { variable: ActiveVariable; r: number }[];
};

export function covarianceForVariables(
  covariance: CovarianceSummary | null | undefined, variables: readonly ActiveVariable[] | null | undefined,
): Map<string, VariableStatistics> {
  if (!covariance || !variables || covariance.nprm !== variables.length ||
      covariance.sigmas.length !== variables.length ||
      variables.some((variable, i) => variable.index !== i + 1)) return new Map();
  return new Map(variables.map((variable) => {
    const raw = covariance.sigmas[variable.index - 1];
    const sigma = raw != null && Number.isFinite(raw) && raw >= 0
      ? raw / (variable.transform === 'g_milli' ? 1000 : 1)
      : undefined;
    const correlations = (covariance.strongCorrelations ?? []).flatMap((pair) => {
      const other = pair.i === variable.index ? pair.j : pair.j === variable.index ? pair.i : 0;
      const item = variables[other - 1];
      return item && Number.isFinite(pair.r) && Math.abs(pair.r) >= 0.85 ? [{ variable: item, r: pair.r }] : [];
    });
    return [variable.path, { sigma, transform: variable.transform, correlations }] as const;
  }));
}
