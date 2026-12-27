export function solverNote(mode: unknown, status: unknown, language: string) {
  const ru = language === 'ru';
  const text = typeof status === 'string' ? status.trim() : '';
  if (mode === 'forward') return ru ? 'Расчёт без подгонки' : 'Forward calculation (no fit)';
  if (mode === 'nl2sno') {
    const message = text || (ru ? 'нет подтверждённого статуса в журнале' : 'no matched status in history');
    return 'NL2SNO · ' + message;
  }
  return text;
}
