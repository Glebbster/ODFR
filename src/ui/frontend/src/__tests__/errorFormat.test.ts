import { describe, expect, it } from 'vitest';
import type { CodedError } from '../api';
import { formatAppError, parseCodedErrorMessage } from '../errorFormat';

const FORBIDDEN_RU = /\b(прогон\p{L}*|синтез\p{L}*|автопересч[её]т\p{L}*|базлайн\p{L}*|кроп\p{L}*|слайдер\p{L}*|фиттинг\p{L}*)\b/iu;

function encodeWireEnvelope(payload: unknown, humanMessage = 'raw diagnostic'): string {
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  const b64url = btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  return `[ODFR_ERR:${b64url}] ${humanMessage}`;
}

describe('parseCodedErrorMessage', () => {
  it('decodes unpadded base64url JSON including Unicode/Cyrillic paths and brackets', () => {
    const payload: CodedError = {
      code: 'workspace_busy',
      message: 'open workspace: the workspace is in use',
      params: { dir: 'C:\\Работа\\спектры\\mix ] "A" ~?_>' },
    };
    const wire = encodeWireEnvelope(payload, payload.message);
    expect(wire.startsWith('[ODFR_ERR:')).toBe(true);
    expect(wire).not.toContain('=');

    const parsed = parseCodedErrorMessage(wire);
    expect(parsed.coded).toEqual(payload);
    expect(parsed.cleanMessage).toBe(payload.message);
  });

  it('decodes URL-safe characters (- and _) across all unpadded lengths', () => {
    for (const suffix of ['a', 'ab', 'abc', 'abcd', 'юя?~>']) {
      const payload: CodedError = {
        code: 'invalid_label',
        message: `invalid run label "${suffix}"`,
        params: { label: suffix },
      };
      const wire = encodeWireEnvelope(payload, payload.message);
      const parsed = parseCodedErrorMessage(wire);
      expect(parsed.coded).toEqual(payload);
      expect(parsed.cleanMessage).toBe(payload.message);
    }
  });

  it('falls back to text after bracket when JSON message is empty', () => {
    const wire = encodeWireEnvelope({ code: 'workspace_busy', message: '' }, 'fallback diagnostic');
    const parsed = parseCodedErrorMessage(wire);
    expect(parsed.coded).toEqual({ code: 'workspace_busy', message: 'fallback diagnostic' });
    expect(parsed.cleanMessage).toBe('fallback diagnostic');
  });

  it('strips malformed [ODFR_ERR:...] envelopes so raw base64 never leaks', () => {
    const cases = [
      ['[ODFR_ERR:???] readable fallback', 'readable fallback'],
      ['[ODFR_ERR:bm90LWpzb24] invalid json payload', 'invalid json payload'],
      ['[ODFR_ERR:e30] missing code field', 'missing code field'],
      ['[ODFR_ERR:] empty payload', 'empty payload'],
      ['[ODFR_ERR:a] bad base64 length', 'bad base64 length'],
    ] as const;

    for (const [wire, expectedClean] of cases) {
      const parsed = parseCodedErrorMessage(wire);
      expect(parsed.coded).toBeNull();
      expect(parsed.cleanMessage).toBe(expectedClean);
      expect(parsed.cleanMessage).not.toContain('[ODFR_ERR:');

      const formatted = formatAppError(new Error(wire), 'ru');
      expect(formatted).toEqual({ message: expectedClean });
    }
  });

  it('returns plain strings unchanged when no envelope is present', () => {
    expect(parseCodedErrorMessage('ordinary error')).toEqual({
      coded: null,
      cleanMessage: 'ordinary error',
    });
    expect(parseCodedErrorMessage('[ODFR_ERR:unclosed')).toEqual({
      coded: null,
      cleanMessage: '[ODFR_ERR:unclosed',
    });
  });
});

describe('formatAppError', () => {
  const allCodes: Array<{
    coded: CodedError;
    expectedAction?: string;
    ruContains: string[];
    enContains: string[];
  }> = [
    {
      coded: {
        code: 'missing_input',
        message: 'missing solver inputs',
        params: { task: '1', spectrum: '2', role: 'specIn', path: 'данные/exp.esr' },
      },
      expectedAction: 'openWorkspace',
      ruContains: ['Не найден входной файл ESR вход «данные/exp.esr» (задание 1, спектр 2).'],
      enContains: ['Missing input file ESR input "данные/exp.esr" (job 1, spectrum 2).'],
    },
    {
      coded: {
        code: 'reversed_field',
        message: 'experimental field must increase',
        params: { task: '1', spectrum: '1', path: 'exp.esr' },
      },
      expectedAction: 'openWorkspace',
      ruContains: ['Поле в файле спектра «exp.esr» (задание 1, спектр 1) не возрастает.', '«Обработать»'],
      enContains: ['Field values in "exp.esr" (job 1, spectrum 1) must increase monotonically.', 'Prepare ESR'],
    },
    {
      coded: {
        code: 'empty_outputs',
        message: 'output paths are empty',
        params: { task: '2', spectrum: '1', kind: 'ParOut/SpecOut' },
      },
      expectedAction: 'fillOutputs',
      ruContains: ['Не заданы выходные пути (ParOut/SpecOut) в файле задания (задание 2, спектр 1).'],
      enContains: ['Output paths (ParOut/SpecOut) are empty in the job file (job 2, spectrum 1).'],
    },
    {
      coded: {
        code: 'invalid_fit_kcontrol',
        message: 'start.par has Kcontrol=2',
        params: { task: '1', path: 'start.par', kcontrol: '2' },
      },
      ruContains: ['Для подгонки в «start.par» (задание 1) нужен Kcontrol = 3 (NL2SOL) или 0 (MINPACK), сейчас указано 2.'],
      enContains: ['Fitting requires Kcontrol = 3 (NL2SOL) or 0 (MINPACK) in "start.par" (job 1), currently 2.'],
    },
    {
      coded: {
        code: 'revision_conflict',
        message: 'workspace changed on disk',
        params: { path: 'namODFR.nam' },
      },
      expectedAction: 'reloadWorkspace',
      ruContains: ['Файлы на диске изменились с момента открытия («namODFR.nam»). Перечитайте рабочую папку перед сохранением.'],
      enContains: ['Files on disk changed since loading ("namODFR.nam"). Reload the workspace before saving.'],
    },
    {
      coded: {
        code: 'workspace_busy',
        message: 'workspace is busy',
        params: { dir: 'C:\\work' },
      },
      ruContains: ['Рабочая папка сейчас занята другим расчётом.'],
      enContains: ['Workspace is busy with another calculation.'],
    },
    {
      coded: {
        code: 'solver_not_found',
        message: 'executable file not found',
        params: { binary: 'C:\\bin\\ODFR_serial.exe' },
      },
      expectedAction: 'openSettings',
      ruContains: ['Не найден исполняемый файл решателя «C:\\bin\\ODFR_serial.exe». Укажите путь в «Настройках».'],
      enContains: ['Solver executable not found "C:\\bin\\ODFR_serial.exe". Configure its path in Settings.'],
    },
    {
      coded: {
        code: 'invalid_label',
        message: 'invalid run label "bad/label"',
        params: { label: 'bad/label' },
      },
      expectedAction: 'focusLabel',
      ruContains: ['Недопустимое имя результата «bad/label».'],
      enContains: ['Invalid output name "bad/label".'],
    },
  ];

  it('formats all 8 coded errors cleanly in RU and EN with expected actions and no forbidden RU words', () => {
    for (const item of allCodes) {
      const wire = encodeWireEnvelope(item.coded, item.coded.message);

      const ru = formatAppError(new Error(wire), 'ru');
      const en = formatAppError(wire, 'en');

      expect(ru.code).toBe(item.coded.code);
      expect(en.code).toBe(item.coded.code);

      for (const fragment of item.ruContains) {
        expect(ru.message).toContain(fragment);
      }
      for (const fragment of item.enContains) {
        expect(en.message).toContain(fragment);
      }

      if (item.expectedAction) {
        expect(ru.action?.kind).toBe(item.expectedAction);
        expect(en.action?.kind).toBe(item.expectedAction);
        expect(ru.action?.label.trim().length).toBeGreaterThan(0);
        expect(en.action?.label.trim().length).toBeGreaterThan(0);
        expect(ru.action?.label).not.toMatch(FORBIDDEN_RU);
      } else {
        expect(ru.action).toBeUndefined();
        expect(en.action).toBeUndefined();
      }

      expect(ru.message, `RU message for ${item.coded.code}`).not.toMatch(FORBIDDEN_RU);
    }
  });

  it('handles task-wide missing_input (spectrum=0), parIn/odfIn roles, and optional params', () => {
    const odfMissing = formatAppError(
      '',
      'ru',
      { code: 'missing_input', message: 'missing', params: { task: '2', spectrum: '0', role: 'odfIn', path: 'ODF.par' } },
    );
    expect(odfMissing.message).toBe('Не найден входной файл ODF вход «ODF.par» (задание 2).');

    const parMissing = formatAppError(
      '',
      'en',
      { code: 'missing_input', message: 'missing', params: { task: '1', spectrum: '1', role: 'parIn', path: 'start.par' } },
    );
    expect(parMissing.message).toBe('Missing input file PAR input "start.par" (job 1, spectrum 1).');

    const emptyDefaults = formatAppError('', 'ru', { code: 'empty_outputs', message: 'empty' });
    expect(emptyDefaults.message).toBe('Не заданы выходные пути (PAR / DAT) в файле задания. Задайте их на вкладке «Рабочая папка».');
    expect(emptyDefaults.action).toEqual({ kind: 'fillOutputs', label: 'Заполнить по шаблону' });

    const odfOutEmpty = formatAppError('', 'en', {
      code: 'empty_outputs',
      message: 'empty',
      params: { task: '1', spectrum: '0', kind: 'OdfOut' },
    });
    expect(odfOutEmpty.message).toBe('Output paths (OdfOut) are empty in the job file (job 1). Set them on the Workspace tab.');

    const noPathConflict = formatAppError('', 'en', { code: 'revision_conflict', message: 'conflict' });
    expect(noPathConflict.message).toBe('Files on disk changed since loading. Reload the workspace before saving.');

    const noBinSolver = formatAppError('', 'ru', { code: 'solver_not_found', message: 'not found' });
    expect(noBinSolver.message).toBe('Не найден исполняемый файл решателя. Укажите путь в «Настройках».');
  });

  it('gives codedOverride precedence over raw error message and embedded envelopes', () => {
    const embedded: CodedError = {
      code: 'workspace_busy',
      message: 'busy',
    };
    const override: CodedError = {
      code: 'solver_not_found',
      message: 'missing binary',
      params: { binary: 'ODFR_mpi.exe' },
    };

    const result = formatAppError(new Error(encodeWireEnvelope(embedded, 'busy')), 'en', override);
    expect(result.code).toBe('solver_not_found');
    expect(result.message).toContain('ODFR_mpi.exe');
    expect(result.action).toEqual({ kind: 'openSettings', label: 'Open settings' });
  });

  it('formats plain Error, string, object, and unknown reasons safely', () => {
    expect(formatAppError(new Error('disk full'), 'en')).toEqual({ message: 'disk full' });
    expect(formatAppError('network timeout', 'ru')).toEqual({ message: 'network timeout' });
    expect(formatAppError({ message: 'plain object error' }, 'en')).toEqual({ message: 'plain object error' });
    expect(formatAppError(null, 'en')).toEqual({ message: '' });
    expect(formatAppError(42, 'en')).toEqual({ message: '42' });
  });
});

it('points to Microsoft MPI and the Serial fallback', () => {
  const wire = encodeWireEnvelope({ code: 'solver_not_found', message: 'missing', params: { binary: 'mpiexec' } });
  for (const language of ['ru', 'en'] as const) {
    expect(formatAppError(wire, language).message).toMatch(/Microsoft MPI.*Serial/);
  }
});
