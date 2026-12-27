import type { Language, Param, RunResult, Site, TaskInputs, View } from './api';
import { covarianceForVariables } from './fitVariables';
import { odfCoefficientOrder } from './parameters';
import { metric } from './spectrum';

export type TableFormat = 'csv' | 'md' | 'tex';
export type Cell = string | number | null;
export type Table = Cell[][];
type Fractions = readonly (number | null | undefined)[];
export interface ExportModel {
  inputs?: TaskInputs | null;
  result?: RunResult | null;
  spectrum: number;
  view: View | null;
  startFractions: Fractions;
  finishFractions: Fractions;
}

function siteFields(site?: Site) {
  const values = new Map<string, number>();
  function visit(path: string, value: unknown) {
    if (value == null || typeof value !== 'object') return;
    if ('flag' in value && 'value' in value) {
      const field = value as Param;
      if (Number.isFinite(field.value)) values.set(path, field.value);
      return;
    }
    for (const [part, child] of Object.entries(value)) visit(path ? path + '.' + part : part, child);
  }
  visit('', site);
  return values;
}

export function parameterTable(model: ExportModel, language: Language): Table {
  const ru = language === 'ru';
  const table: Table = [ru
    ? ['Сайт', 'Параметр', 'Старт', 'Финал', 'Δ', '±σ', 'Шкала σ']
    : ['Site', 'Parameter', 'Start', 'Final', 'Δ', '±σ', 'σ scale']];
  const { spectrum, inputs, result, view } = model;
  const stats = covarianceForVariables(result?.covariance, result?.variables);
  const vars = new Map(result?.variables?.map(v => [v.path, v.label]));
  const add = (site: number | null, label: string, start?: number | null, end?: number | null, path = '') => {
    const stat = stats.get(path);
    table.push([site, label, start ?? null, end ?? null, start != null && end != null ? end - start : null,
      stat?.sigma ?? null, stat?.sigma == null ? null : stat.transform === 'log10' ? 'log10' : ru ? 'линейная' : 'linear']);
  };
  const initial = inputs?.pars[spectrum];
  const final = result?.resultPars?.[spectrum] ?? view?.resultPar;
  for (let site = 0; site < Math.max(initial?.sites.length ?? 0, final?.sites.length ?? 0); site++) {
    const start = siteFields(initial?.sites[site]);
    const end = siteFields(final?.sites[site]);
    for (const field of new Set([...start.keys(), ...end.keys()])) {
      const path = 'pars.' + spectrum + '.sites.' + site + '.' + field + '.value';
      add(site + 1, vars.get(path) ?? field, start.get(field), end.get(field), path);
    }
    add(site + 1, ru ? 'Доля спинов (%)' : 'Spin fraction (%)', model.startFractions[site], model.finishFractions[site]);
  }
  const odf = (file: TaskInputs['odf'] | undefined, site: number) => {
    const values = new Map<string, {value: number; path: string}>();
    file?.sites[site]?.rows?.forEach((row, i) => row.coefficients.forEach((v, j) => {
      const label = 'A(' + row.rank + ',' + (j * odfCoefficientOrder(file)) + ',0)';
      values.set(label, {value:v.value, path:'odf.sites.'+site+'.rows.'+i+'.coefficients.'+j+'.value'});
    }));
    return values;
  };
  const finalOdf = result?.resultOdf ?? view?.resultOdf;
  for (let site=0; site < Math.max(inputs?.odf?.sites.length ?? 0, finalOdf?.sites.length ?? 0); site++) {
    const start = odf(inputs?.odf, site), end = odf(finalOdf, site);
    for (const key of new Set([...start.keys(), ...end.keys()])) {
      add(site+1, key, start.get(key)?.value, end.get(key)?.value, end.get(key)?.path);
    }
  }
  add(null, 'Loss weighted', metric(view?.start, 'sse_w'), metric(view?.finish, 'sse_w'));
  add(null, 'Loss', metric(view?.start, 'sse_unw'), metric(view?.finish, 'sse_unw'));
  return table;
}

const latexEscapes: Record<string, string> = {
  '\\': '\\textbackslash{}', '&': '\\&', '%': '\\%', '$': '\\$', '#': '\\#', '_': '\\_', '{':'\\{', '}':'\\}',
  '~':'\\textasciitilde{}', '^':'\\textasciicircum{}', 'Δ':'$\\Delta$', '±':'$\\pm$', 'σ':'$\\sigma$',
};
export function formatTable(table: Table, format: TableFormat): string {
  const str = (v: Cell) => v == null ? '' : typeof v === 'number' ? String(Number(v.toPrecision(12))) : v;
  if (format === 'csv') return table.map(row => row.map(value => {
    const cell = str(value);
    return /[",\r\n]/.test(cell) ? '"' + cell.replaceAll('"','""') + '"' : cell;
  }).join(',')).join('\r\n') + '\r\n';
  if (!table.length) return '';
  if (format === 'md') {
    const rows = table.map(row => '| ' + row.map(v => str(v).replaceAll('\\','\\\\').replaceAll('|','\\|').replace(/\r?\n/g, '<br>')).join(' | ') + ' |');
    rows.splice(1, 0, '| ' + table[0].map(() => '---').join(' | ') + ' |');
    return rows.join('\n') + '\n';
  }
  const rows = table.map(row => row.map(v => str(v).replace(/[\\&%$#_{}~^Δ±σ]/g, c => latexEscapes[c]))
    .join(' & ') + ' \\\\');
  rows.splice(1, 0, '\\hline');
  return ['\\begin{tabular}{' + table[0].map((_,i) => i===1 ? 'l' : 'r').join('') + '}', '\\hline',
    ...rows, '\\hline', '\\end{tabular}', ''].join('\n');
}
