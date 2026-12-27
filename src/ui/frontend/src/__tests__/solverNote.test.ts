import { expect, it } from 'vitest';
import { solverNote } from '../solverNote';

it('keeps calculation modes separate from solver termination', () => {
  expect(solverNote('forward', '', 'ru')).toBe('Расчёт без подгонки');
  expect(solverNote('nl2sno', undefined, 'en')).toContain('no matched status');
  expect(solverNote('nl2sno', 'False convergence.', 'en')).toContain('False convergence.');
  expect(solverNote('minpack', 'X vector convergence', 'en')).toBe('X vector convergence');
  expect(solverNote(undefined, undefined, 'ru')).toBe('');
});
