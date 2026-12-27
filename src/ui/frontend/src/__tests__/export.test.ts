import { describe, expect, it } from 'vitest';
import { formatTable, parameterTable, type Table } from '../export';
import type { ParFile, RunResult, Site, View } from '../api';

describe('table export', () => {
  const values: Table = [['Site', 'field', '±σ'], [1, 'A(2,0,0)', null], [2, 'g_x|y% "a"', 0.0001]];
  it('quotes CSV and keeps missing values empty and actual zero numeric', () => {
    expect(formatTable(values, 'csv')).toContain('1,"A(2,0,0)",\r\n2,"g_x|y% ""a""",0.0001');
    expect(formatTable([[0, null]], 'csv')).toBe('0,\r\n');
  });
  it('escapes Markdown pipes and LaTeX control characters', () => {
    expect(formatTable(values, 'md')).toContain('g_x\\|y%');
    const tex = formatTable(values, 'tex');
    expect(tex).toContain('\\begin{tabular}');
    expect(tex).toContain('g\\_x|y\\%');
    expect(tex).toContain('$\\pm$$\\sigma$');
    expect(tex).toContain('\\end{tabular}');
  });
  it('includes fixed parameters, both sites, spin fractions and both global losses', () => {
    const site = (value: number) => ({ g:[{value,flag:0}], content:{value:0,flag:0} }) as Site;
    const par = (g: number) => ({ sites:[site(g),site(2.1)] }) as ParFile;
    const view = {start:{metadata:{sse_w:12,sse_unw:8}},finish:{metadata:{sse_w:7,sse_unw:6}}} as unknown as View;
    const result = {resultPars:[par(2.005)],variables:[{index:1,site:1,path:'pars.0.sites.0.g.0.value',label:'gxx',transform:'g_milli'}],
      covariance:{nprm:1,sigmas:[2],strongCorrelations:[]}} as unknown as RunResult;
    const rows = parameterTable({inputs:{pars:[par(2)],odf:null},result,spectrum:0,view,
      startFractions:[60,40],finishFractions:[65,35]}, 'en');
    expect(rows.find(r => r[1]==='gxx')?.slice(4)).toEqual([2.005-2,0.002,'linear']);
    expect(rows).toContainEqual([2,'Spin fraction (%)',40,35,-5,null,null]);
    expect(rows).toContainEqual([null,'Loss weighted',12,7,-5,null,null]);
    expect(rows).toContainEqual([null,'Loss',8,6,-2,null,null]);
    expect(rows).toContainEqual([2,'content',0,0,0,null,null]);
  });
});
