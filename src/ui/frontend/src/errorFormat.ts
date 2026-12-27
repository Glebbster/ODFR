import type { CodedError, Language } from './api';

export type ErrorActionKind =
  | 'openWorkspace'
  | 'fillOutputs'
  | 'reloadWorkspace'
  | 'openSettings'
  | 'focusLabel';

export type FormattedError = {
  message: string;
  code?: string;
  action?: { kind: ErrorActionKind; label: string };
};

const ERROR_PREFIX = '[ODFR_ERR:';
const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;

function decodeBase64UrlUtf8(encoded: string): string | null {
  if (!encoded || encoded.length % 4 === 1 || !BASE64URL_RE.test(encoded)) return null;
  const standard = encoded.replace(/-/g, '+').replace(/_/g, '/');
  const padded = standard + '='.repeat((4 - (standard.length % 4)) % 4);
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

function parseCodedPayload(jsonText: string, fallbackMessage: string): CodedError | null {
  try {
    const parsed: unknown = JSON.parse(jsonText);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const record = parsed as Record<string, unknown>;
    if (typeof record.code !== 'string' || !record.code.trim()) return null;
    const message = typeof record.message === 'string' && record.message ? record.message : fallbackMessage;
    let params: Record<string, string> | undefined;
    if (record.params && typeof record.params === 'object' && !Array.isArray(record.params)) {
      const entries = Object.entries(record.params as Record<string, unknown>)
        .filter((entry): entry is [string, string] => typeof entry[1] === 'string');
      if (entries.length > 0) params = Object.fromEntries(entries);
    }
    return params
      ? { code: record.code as CodedError['code'], message, params }
      : { code: record.code as CodedError['code'], message };
  } catch {
    return null;
  }
}

export function parseCodedErrorMessage(raw: string): { coded: CodedError | null; cleanMessage: string } {
  if (!raw.startsWith(ERROR_PREFIX)) {
    return { coded: null, cleanMessage: raw };
  }
  const rest = raw.slice(ERROR_PREFIX.length);
  const sep = rest.indexOf('] ');
  if (sep === -1) {
    return { coded: null, cleanMessage: raw };
  }
  const encoded = rest.slice(0, sep);
  const afterBracket = rest.slice(sep + 2);
  const jsonText = decodeBase64UrlUtf8(encoded);
  if (jsonText === null) {
    return { coded: null, cleanMessage: afterBracket };
  }
  const coded = parseCodedPayload(jsonText, afterBracket);
  if (!coded) {
    return { coded: null, cleanMessage: afterBracket };
  }
  return { coded, cleanMessage: coded.message || afterBracket };
}

function rawErrorString(reason: unknown): string {
  if (reason instanceof Error) return reason.message;
  if (typeof reason === 'string') return reason;
  if (reason && typeof reason === 'object' && 'message' in reason && typeof (reason as { message?: unknown }).message === 'string') {
    return (reason as { message: string }).message;
  }
  return reason == null ? '' : String(reason);
}

function roleDisplayName(role: string, language: Language): string {
  switch (role) {
    case 'specIn': return language === 'ru' ? 'ESR вход' : 'ESR input';
    case 'parIn': return language === 'ru' ? 'PAR вход' : 'PAR input';
    case 'odfIn': return language === 'ru' ? 'ODF вход' : 'ODF input';
    default: return role;
  }
}

function formatCodedError(coded: CodedError, language: Language, fallbackMessage: string): FormattedError {
  const params = coded.params ?? {};
  const ru = language === 'ru';
  switch (coded.code) {
    case 'missing_input': {
      const roleLabel = roleDisplayName(params.role ?? '', language);
      const rolePrefix = roleLabel ? `${roleLabel} ` : '';
      const path = params.path ?? '';
      const task = params.task || '1';
      const hasSpectrum = Boolean(params.spectrum && params.spectrum !== '0');
      const specPart = hasSpectrum
        ? (ru ? `, спектр ${params.spectrum}` : `, spectrum ${params.spectrum}`)
        : '';
      return {
        code: coded.code,
        message: ru
          ? `Не найден входной файл ${rolePrefix}«${path}» (задание ${task}${specPart}).`
          : `Missing input file ${rolePrefix}"${path}" (job ${task}${specPart}).`,
        action: {
          kind: 'openWorkspace',
          label: ru ? 'Открыть рабочую папку' : 'Open workspace',
        },
      };
    }
    case 'reversed_field': {
      const path = params.path ?? '';
      const task = params.task || '1';
      const spectrum = params.spectrum || '1';
      return {
        code: coded.code,
        message: ru
          ? `Поле в файле спектра «${path}» (задание ${task}, спектр ${spectrum}) не возрастает. Переупорядочите точки или откройте «Обработать» на вкладке «Рабочая папка».`
          : `Field values in "${path}" (job ${task}, spectrum ${spectrum}) must increase monotonically. Reorder rows or use Prepare ESR on the Workspace tab.`,
        action: {
          kind: 'openWorkspace',
          label: ru ? 'Открыть рабочую папку' : 'Open workspace',
        },
      };
    }
    case 'empty_outputs': {
      const kind = params.kind || 'PAR / DAT';
      const hasTask = Boolean(params.task);
      const hasSpectrum = Boolean(params.spectrum && params.spectrum !== '0');
      const taskPart = hasTask
        ? (ru
          ? ` (задание ${params.task}${hasSpectrum ? `, спектр ${params.spectrum}` : ''})`
          : ` (job ${params.task}${hasSpectrum ? `, spectrum ${params.spectrum}` : ''})`)
        : '';
      return {
        code: coded.code,
        message: ru
          ? `Не заданы выходные пути (${kind}) в файле задания${taskPart}. Задайте их на вкладке «Рабочая папка».`
          : `Output paths (${kind}) are empty in the job file${taskPart}. Set them on the Workspace tab.`,
        action: {
          kind: 'fillOutputs',
          label: ru ? 'Заполнить по шаблону' : 'Fill default outputs',
        },
      };
    }
    case 'invalid_fit_kcontrol': {
      const path = params.path ?? '';
      const task = params.task || '1';
      const kcontrol = params.kcontrol ?? '?';
      return {
        code: coded.code,
        message: ru
          ? `Для подгонки в «${path}» (задание ${task}) нужен Kcontrol = 3 (NL2SOL) или 0 (MINPACK), сейчас указано ${kcontrol}.`
          : `Fitting requires Kcontrol = 3 (NL2SOL) or 0 (MINPACK) in "${path}" (job ${task}), currently ${kcontrol}.`,
      };
    }
    case 'revision_conflict': {
      const pathPart = params.path
        ? (ru ? ` («${params.path}»)` : ` ("${params.path}")`)
        : '';
      return {
        code: coded.code,
        message: ru
          ? `Файлы на диске изменились с момента открытия${pathPart}. Перечитайте рабочую папку перед сохранением.`
          : `Files on disk changed since loading${pathPart}. Reload the workspace before saving.`,
        action: {
          kind: 'reloadWorkspace',
          label: ru ? 'Перечитать папку' : 'Reload workspace',
        },
      };
    }
    case 'workspace_busy':
      return {
        code: coded.code,
        message: ru
          ? 'Рабочая папка сейчас занята другим расчётом. Дождитесь завершения или остановите активный расчёт.'
          : 'Workspace is busy with another calculation. Wait for completion or stop the active run.',
      };
    case 'solver_not_found': {
      if (/mpiexec(?:\.exe)?$/i.test(params.binary ?? '') || coded.message?.includes('MPI launcher unavailable')) {
        return {
          code: coded.code,
          message: ru
            ? 'Не найден mpiexec. В Windows установите Microsoft MPI, укажите путь к mpiexec в настройках или выберите Serial.'
            : 'Cannot find mpiexec. On Windows, install Microsoft MPI, set the mpiexec path in Settings or select Serial.',
          action: { kind: 'openSettings', label: ru ? 'Настройки' : 'Settings' },
        };
      }
      const binPart = params.binary
        ? (ru ? ` «${params.binary}»` : ` "${params.binary}"`)
        : '';
      return {
        code: coded.code,
        message: ru
          ? `Не найден исполняемый файл решателя${binPart}. Укажите путь в «Настройках».`
          : `Solver executable not found${binPart}. Configure its path in Settings.`,
        action: {
          kind: 'openSettings',
          label: ru ? 'Открыть настройки' : 'Open settings',
        },
      };
    }
    case 'invalid_label': {
      const label = params.label ?? '';
      return {
        code: coded.code,
        message: ru
          ? `Недопустимое имя результата «${label}». Используйте буквы, цифры, дефис или подчёркивание без спецсимволов пути.`
          : `Invalid output name "${label}". Use letters, digits, hyphens, or underscores without path characters.`,
        action: {
          kind: 'focusLabel',
          label: ru ? 'Исправить имя' : 'Edit output name',
        },
      };
    }
    case 'modeling_exists': {
      const label = params.label ?? '';
      return {
        code: coded.code,
        message: ru
          ? `Моделирование «${label}» уже существует. Выберите другое имя.`
          : `Modeling "${label}" already exists. Choose a different name.`,
      };
    }
    case 'modeling_not_found': {
      const label = params.label ?? '';
      return {
        code: coded.code,
        message: ru
          ? `Моделирование «${label}» не найдено. Возможно, его папка была удалена.`
          : `Modeling "${label}" was not found. Its folder may have been removed.`,
        action: {
          kind: 'reloadWorkspace',
          label: ru ? 'Перечитать папку' : 'Reload workspace',
        },
      };
    }
    default:
      return {
        code: coded.code,
        message: coded.message || fallbackMessage,
      };
  }
}

export function formatAppError(
  reason: unknown,
  language: Language,
  codedOverride?: CodedError | null,
): FormattedError {
  const raw = rawErrorString(reason);
  const parsed = parseCodedErrorMessage(raw);
  const coded = codedOverride && codedOverride.code ? codedOverride : parsed.coded;
  const fallbackMessage = parsed.cleanMessage || codedOverride?.message || '';
  if (coded) {
    return formatCodedError(coded, language, fallbackMessage);
  }
  return { message: fallbackMessage };
}
