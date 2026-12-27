import { useMemo, useState } from 'react';
import type { ActiveVariable, RunResult, TaskInputs } from '../api';
import type { Text } from '../i18n';
import { covarianceForVariables, quickFlag, taskParameter, type QuickFlag } from '../fitVariables';
import { odfCoefficientOrder } from '../parameters';
import { formatScientific } from '../runHistory';
import { flagTone } from './Fields';

type Row = { variable: ActiveVariable; toggle?: QuickFlag; enabled: boolean };
type Remembered = { variable: ActiveVariable; toggle: QuickFlag };

function variableTarget(variable: ActiveVariable, t: Text) {
  return `${variable.path.startsWith('odf.') ? 'ODF' : `${t.spectrum} ${variable.spectrum}`} · ${t.site} ${variable.site}`;
}

function finalValue(task: TaskInputs | undefined, result: TaskInputs, variable: ActiveVariable) {
  const path = variable.path;
  if (!path.startsWith('odf.')) return taskParameter(result, path)?.value;
  if (!task?.odf || !result.odf || task.odf.odfType !== result.odf.odfType) return undefined;
  const [, , site, , rowIndex, , coefficientIndex] = path.split('.');
  const rank = task.odf.sites[Number(site)]?.rows?.[Number(rowIndex)]?.rank;
  const order = Number(coefficientIndex) * odfCoefficientOrder(task.odf) / odfCoefficientOrder(result.odf);
  return result.odf.sites[Number(site)]?.rows?.find((row) => row.rank === rank)?.coefficients[order]?.value;
}

export function VariablesPanel({ t, task, variables, result, readOnly, loading, onNavigate, onFlag }: {
  t: Text; task: TaskInputs | undefined; variables: readonly ActiveVariable[]; result: RunResult | null;
  readOnly: boolean; loading: boolean;
  onNavigate(variable: ActiveVariable): void;
  onFlag(variable: ActiveVariable, previousFlag: number, flag: number): void;
}) {
  const [remembered, setRemembered] = useState<Record<string, Remembered>>({});
  const covariance = useMemo(() => covarianceForVariables(result?.covariance, result?.variables), [result]);
  const resultVariables = useMemo(() => new Map(result?.variables?.map((variable) => [variable.path, variable])), [result]);
  const resultTask = { pars: result?.resultPars ?? [], odf: result?.resultOdf ?? null };
  const enabledPaths = new Set(variables.map((variable) => variable.path));
  const rows: Row[] = variables.map((variable) => ({
    variable, toggle: quickFlag(variable, taskParameter(task, variable.path)), enabled: true,
  }));
  for (const { variable, toggle } of Object.values(remembered)) {
    const field = taskParameter(task, variable.path);
    if (!enabledPaths.has(variable.path) && field?.flag === toggle.off) {
      rows.push({ variable: { ...variable, flag: field.flag, value: field.value }, toggle, enabled: false });
    }
  }

  return <div className="fit-panel" aria-label={t.variables}>
    {result?.summary.hasFinish && !covariance.size && <p className="fit-empty-meta">{t.noCovariance}</p>}
    {!rows.length ? <p className="empty-inline muted">{loading ? t.busy : t.noVariables}</p>
      : <div className="fit-table-scroll"><table className="fit-table variables-table" aria-label={t.variables} aria-busy={loading}>
        <thead><tr>
          <th scope="col">{t.parameter}</th>
          <th scope="col">{t.flag}</th>
          <th className="numeric-col" scope="col">{t.start}</th>
          <th className="numeric-col" scope="col">{t.finish}</th>
          <th className="numeric-col" scope="col">Δ</th>
          <th className="numeric-col" scope="col">±σ</th>
          <th scope="col" title={t.correlations}>{t.correlationShort}</th>
        </tr></thead>
        <tbody>{rows.map(({ variable, toggle, enabled }) => {
          const fitted = finalValue(task, resultTask, variable);
          const fittedVariable = resultVariables.get(variable.path);
          const matched = fittedVariable?.transform === variable.transform && fittedVariable?.label === variable.label;
          const stats = matched ? covariance.get(variable.path) : undefined;
          const location = variableTarget(variable, t);
          const correlations = stats?.correlations.map(({ variable: other, r }) => (
            `${other.label} · ${variableTarget(other, t)} · r = ${formatScientific(r, 4)}`
          )).join('\n');
          return <tr key={variable.path} data-inactive={!enabled || undefined} onClick={() => onNavigate(variable)}>
            <th scope="row">
              <button type="button" className="fit-row-target" title={variable.path}
                onClick={(event) => { event.stopPropagation(); onNavigate(variable); }}>{variable.label}</button>
              <small>{location}</small>
            </th>
            <td data-label={t.flag}>
              {toggle ? <button type="button" className="fit-flag" data-tone={flagTone(variable.flag)} aria-pressed={enabled} disabled={readOnly || loading}
                aria-label={`${enabled ? t.fixVariable : t.varyVariable} · ${variable.label} · ${location}`}
                title={enabled ? t.fixVariable : t.varyVariable} onClick={(event) => {
                  event.stopPropagation();
                  if (enabled) setRemembered((current) => ({ ...current, [variable.path]: { variable, toggle } }));
                  onFlag(variable, enabled ? toggle.on : toggle.off, enabled ? toggle.off : toggle.on);
                }}>{variable.flag}</button> :
                <span className="fit-flag" data-tone={flagTone(variable.sourceFlag ?? variable.flag)} title={t.combinedFlag}>{variable.sourceFlag ?? variable.flag}</span>}
            </td>
            <td className="numeric-col" data-label={t.start} title={String(variable.value)}>{formatScientific(variable.value)}</td>
            <td className="numeric-col" data-label={t.finish} title={fitted == null ? undefined : String(fitted)}>{formatScientific(fitted)}</td>
            <td className="numeric-col" data-label="Δ">{formatScientific(fitted === undefined ? undefined : fitted - variable.value)}</td>
            <td className="numeric-col" data-label="±σ">
              {formatScientific(stats?.sigma)}
              {stats?.sigma !== undefined && stats.transform === 'log10' && <small>σ(log₁₀)</small>}
            </td>
            <td data-label={t.correlationShort}>{correlations ? <span className="fit-correlation" tabIndex={0} title={correlations}
              aria-label={`${t.correlations}: ${correlations}`}>{stats!.correlations.length}</span> : t.none}</td>
          </tr>;
        })}</tbody>
      </table></div>}
  </div>;
}
