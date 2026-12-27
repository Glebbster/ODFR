import { describe, expect, it } from 'vitest';
import { formatSolverLogLine } from '../runHistory';

describe('solver log display', () => {
  const replacement = 'нечисловое значение';
  const display = (line: string) => formatSolverLogLine(line, replacement);

  it('marks unavailable loss values in Fortran summaries and spectrum contributions', () => {
    expect(display('   SSE_W=          NaN  SSE_UNW= 1.391044E-02')).toBe(
      '   SSE_W=          нечисловое значение  SSE_UNW= 1.391044E-02');
    expect(display('   RED_W=          -Inf RED_UNW= +Infinity')).toBe(
      '   RED_W=          нечисловое значение RED_UNW= нечисловое значение');
    expect(display('     1    1024            NaN   1.391044E-02            NaN   1.358442E-05   0.0000E+00')).toBe(
      '     1    1024            нечисловое значение   1.391044E-02            нечисловое значение   1.358442E-05   0.0000E+00');
    expect(display('    1  1024 ************* 1.2D-02 0.0 0.0 0.0')).toBe(
      '    1  1024 нечисловое значение 1.2D-02 0.0 0.0 0.0');
  });

  it('retains blank solver log rows omitted from the event payload', () => {
    expect(formatSolverLogLine(undefined, replacement)).toBe('');
  });

  it('retains finite zeros, paths, and free-form diagnostics', () => {
    for (const line of ['SSE_W= 0 SSE_UNW= 1.391044E-02', '   files : nan.esr path/Infinity/abcd.par',
      'SSE_W= NaN.dat', 'unknown parameter NaN', '1 1024 NaN Infinity/log 0 0 0']) {
      expect(display(line)).toBe(line);
    }
  });
});
