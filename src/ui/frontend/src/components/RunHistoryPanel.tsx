import { solverNote } from '../solverNote';
import { useMemo, useState } from 'react';
import { AlertTriangle, ArrowDownToLine, CheckCircle2, GitCompareArrows, HelpCircle, X } from 'lucide-react';
import type { ConditionsComparison, Language, RunSummary } from '../api';
import type { Text } from '../i18n';
import { compareStrings, type CompareStrings } from '../i18n/compareStrings';
import { modelingStrings } from '../i18n/modelingStrings';
import { uiStrings } from '../i18n/uiStrings';
import { comparisonPercent, valuesDiffer, type RunComparison } from '../runCompare';
import { formatScientific, sortRuns, type RunSort } from '../runHistory';
import './runCompare.css';

function formatSigned(value: number | undefined, digits = 5): string {
  if (value === undefined || !Number.isFinite(value)) return '—';
  if (value === 0) return '0';
  const formatted = formatScientific(value, digits);
  return value > 0 ? `+${formatted}` : formatted;
}

function formatSignedInt(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value)) return '—';
  if (value === 0) return '0';
  return value > 0 ? `+${Math.round(value)}` : `−${Math.abs(Math.round(value))}`;
}

function formatSignedPercent(value: number | undefined, formatter: Intl.NumberFormat): string | undefined {
  if (value === undefined || !Number.isFinite(value)) return undefined;
  const formatted = formatter.format(Math.abs(value));
  if (value === 0) return '0%';
  return `${value > 0 ? '+' : '−'}${formatted}%`;
}

function lossTones(a: number | undefined, b: number | undefined): {
  toneA?: 'better' | 'worse';
  toneB?: 'better' | 'worse';
  toneDelta?: 'better' | 'worse';
} {
  if (a === undefined || b === undefined || !Number.isFinite(a) || !Number.isFinite(b) || !valuesDiffer(a, b)) {
    return {};
  }
  if (b < a) return { toneA: 'worse', toneB: 'better', toneDelta: 'better' };
  return { toneA: 'better', toneB: 'worse', toneDelta: 'worse' };
}

export function RunHistoryPanel({
  runs, active, activeEditableLabel, language, t, loading, readOnly, canPromote, issues, onSelect, onPromote,
  compareLabel = null, onCompare, comparison = null, comparisonLoading = false, comparisonError,
}: {
  runs: RunSummary[];
  active: string;
  activeEditableLabel?: string;
  language: Language;
  t: Text;
  loading: boolean;
  readOnly: boolean;
  canPromote: boolean;
  issues?: readonly string[] | null;
  onSelect(label: string): void;
  onPromote(): void;
  compareLabel?: string | null;
  onCompare?(label: string | null): void;
  comparison?: RunComparison | null;
  comparisonLoading?: boolean;
  comparisonError?: string;
}) {
  const [sort, setSort] = useState<RunSort>('recent');
  const list = useMemo(() => sortRuns(runs, sort, language), [runs, sort, language]);
  const date = useMemo(() => new Intl.DateTimeFormat(language, { dateStyle: 'short', timeStyle: 'short' }), [language]);
  const percent = useMemo(() => new Intl.NumberFormat(language, { maximumFractionDigits: 1 }), [language]);
  const c = compareStrings[language] ?? compareStrings.en;
  const m = modelingStrings[language] ?? modelingStrings.en;
  const u = uiStrings[language] ?? uiStrings.en;
  const showCompareCol = runs.length >= 2 && !!onCompare;
  const comparing = compareLabel != null && compareLabel !== active;
  const activeRunEntry = useMemo(() => runs.find((entry) => entry.label === active), [runs, active]);
  const activeHasOutputs = !activeRunEntry || activeRunEntry.hasStart || activeRunEntry.hasFinish;

  return <div className="fit-panel" aria-label={t.runs}>
    <div className="fit-panel-actions">
      <label>{t.sortRuns}
        <select value={sort} onChange={(event) => setSort(event.target.value as RunSort)}>
          <option value="recent">{t.byDate}</option>
          <option value="name">{t.byName}</option>
          <option value="loss">{t.lossWeighted}</option>
        </select>
      </label>
      <button type="button" className="button subtle" disabled={readOnly || !canPromote} onClick={onPromote}
        title={t.useFinalHint}><ArrowDownToLine size={14} />{t.useFinal}</button>
    </div>
    {!!issues?.length && <ul className="notice-list">{issues.map((issue, index) => <li key={index}>{issue}</li>)}</ul>}
    {!list.length ? <p className="empty-inline muted">{loading ? t.busy : t.noRuns}</p>
      : <div className="fit-table-scroll"><table className="fit-table run-table" aria-label={t.runs}>
        <thead><tr>
          <th scope="col">{t.runColumn}<small>{t.modified}</small></th>
          <th className="numeric-col" scope="col">{t.start}<small>{t.lossWeighted}</small></th>
          <th className="numeric-col" scope="col">{t.finish}<small>{t.lossWeighted}</small></th>
          <th className="numeric-col" scope="col">Δ<small>{t.lossWeighted}</small></th>
          {showCompareCol && <th className="run-compare-col" scope="col"><span className="sr-only">{c.comparison}</span></th>}
        </tr></thead>
        <tbody>{list.map((run) => {
          const label = run.label || m.baseShort;
          const timestamp = Date.parse(run.modifiedAt);
          const isActive = run.label === active;
          const isEditableActive = activeEditableLabel !== undefined && !run.legacy && run.label === activeEditableLabel;
          const isCompared = compareLabel != null && run.label === compareLabel && !isActive;
          const hasOutputs = run.hasStart || run.hasFinish;
          const compareDisabled = readOnly || (!isCompared && (!hasOutputs || !activeHasOutputs));
          const originSource = run.origin?.sourceLabel ? run.origin.sourceLabel : m.baseShort;
          return <tr
            key={run.label}
            data-run-label={run.label || 'default'}
            data-managed={run.managed ? 'true' : undefined}
            data-selected={isActive || undefined}
            data-compared={isCompared ? 'true' : undefined}
          >
            <th scope="row" data-metric={t.lossWeighted}>
              <div className="run-row-head">
                <button type="button" className="fit-row-target" aria-pressed={isActive} disabled={readOnly}
                  onClick={() => onSelect(run.label)} title={run.managed ? `runs/${run.label}/` : label}>{label}</button>
                {isEditableActive && <span className="run-badge run-badge-active" data-testid="run-active-badge">{m.activeEditBadge}</span>}
                {run.startStale && <span className="run-badge run-badge-stale" data-testid="run-stale-badge" title={m.startStaleHint}>{m.startStaleBadge}</span>}
                {run.legacy && <span className="run-badge run-badge-legacy" data-testid="run-legacy-badge" title={m.legacyHint}>{m.legacyBadge}</span>}
              </div>
              <small>
                {Number.isFinite(timestamp) ? date.format(timestamp) : t.none}
                {run.managed && run.origin && <> · <span>{m.originFrom} {originSource}</span></>}
                {run.solverMode && <> · {solverNote(run.solverMode, run.solverStatus, language)}</>}
                {run.cpuSeconds != null && <> · <span title={t.cpuTime}>{formatScientific(run.cpuSeconds, 4)} {t.seconds}</span></>}
                {run.hasCovariance && <> · <span title={t.covariance}>±σ</span></>}
              </small>
            </th>
            <td className="numeric-col" data-label={t.start}>{formatScientific(run.startSSEW, 5)}</td>
            <td className="numeric-col" data-label={t.finish} title={run.finishSSEUnw === undefined
              ? undefined : `${t.loss} ${formatScientific(run.finishSSEUnw)}`}>{formatScientific(run.finishSSEW, 5)}</td>
            <td className="numeric-col" data-label="Δ">{formatScientific(run.deltaSSEW, 5)}</td>
            {showCompareCol && <td className="run-compare-col">
              {!isActive && <button
                type="button"
                className="button subtle run-compare-btn"
                data-testid={`run-compare-${run.label || 'default'}`}
                aria-pressed={isCompared}
                disabled={compareDisabled}
                title={compareDisabled && !readOnly ? m.noOutputsCompareHint : (isCompared ? c.clearCompare : c.compare)}
                onClick={() => onCompare(isCompared ? null : run.label)}
              >
                <GitCompareArrows size={13} />
                <span>{c.compare}</span>
              </button>}
            </td>}
          </tr>;
        })}</tbody>
      </table></div>}
    {comparing && (comparison ? (
      <RunCompareCard
        comparison={comparison}
        t={t}
        c={c}
        baseLabel={m.baseShort}
        percent={percent}
        onClear={() => onCompare?.(null)}
      />
    ) : comparisonLoading ? (
      <section className="run-compare-card" data-testid="run-compare-card" aria-label={c.comparison}>
        <RunCompareHeader
          labelA={active || m.baseShort}
          labelB={compareLabel || m.baseShort}
          c={c}
          onClear={() => onCompare?.(null)}
        />
        <p className="run-compare-note muted" role="status">{u.loadingComparison}</p>
      </section>
    ) : comparisonError ? (
      <section className="run-compare-card" data-testid="run-compare-card" aria-label={c.comparison}>
        <RunCompareHeader
          labelA={active || m.baseShort}
          labelB={compareLabel || m.baseShort}
          c={c}
          onClear={() => onCompare?.(null)}
        />
        <ul className="notice-list" role="alert"><li>{comparisonError}</li></ul>
      </section>
    ) : null)}
  </div>;
}

function RunCompareHeader({ labelA, labelB, c, onClear }: {
  labelA: string;
  labelB: string;
  c: CompareStrings;
  onClear(): void;
}) {
  return <header className="run-compare-head">
    <div className="run-compare-title">
      <strong>{c.comparison}</strong>
      <span className="run-compare-pair">
        <span className="run-compare-pill" data-role="a" title={labelA}>
          <span className="run-compare-tag">A</span>
          <span>{labelA}</span>
        </span>
        <span className="run-compare-vs">↔</span>
        <span className="run-compare-pill" data-role="b" title={labelB}>
          <span className="run-compare-tag">B</span>
          <span>{labelB}</span>
        </span>
      </span>
    </div>
    <button
      type="button"
      className="icon-btn compare-dismiss"
      data-testid="clear-compare-card"
      aria-label={c.clearCompare}
      title={c.clearCompare}
      onClick={onClear}
    >
      <X size={14} />
    </button>
  </header>;
}

function formatConditionReason(code: NonNullable<ConditionsComparison['differences']>[number], c: CompareStrings): string {
  switch (code) {
    case 'data': return c.condData;
    case 'weights': return c.condWeights;
    case 'field_window': return c.condFieldWindow;
    case 'solver': return c.condSolver;
    case 'odf_inputs': return c.condOdfInputs;
  }
}

function RunCompareConditions({ conditions, c }: { conditions: ConditionsComparison; c: CompareStrings }) {
  const status = conditions.status;
  const reasons = (conditions.differences ?? []).map((code) => formatConditionReason(code, c));
  const detail = status === 'match'
    ? c.conditionsMatch
    : status === 'differ'
      ? (reasons.length ? `${c.conditionsDiffer}: ${reasons.join(', ')}` : c.conditionsDiffer)
      : c.conditionsUnknown;
  const Icon = status === 'match' ? CheckCircle2 : status === 'differ' ? AlertTriangle : HelpCircle;
  return <div
    className="run-compare-conditions"
    data-testid="run-compare-conditions"
    data-status={status}
    title={status === 'unknown' ? c.conditionsUnknownHint : undefined}
  >
    <Icon size={13} aria-hidden="true" />
    <span><strong>{c.conditionsLabel}:</strong> {detail}</span>
  </div>;
}

function RunCompareCard({ comparison, t, c, baseLabel, percent, onClear }: {
  comparison: RunComparison;
  t: Text;
  c: CompareStrings;
  baseLabel: string;
  percent: Intl.NumberFormat;
  onClear(): void;
}) {
  const labelA = comparison.labelA || baseLabel;
  const labelB = comparison.labelB || baseLabel;
  const fractions = comparison.fractions ?? [];
  const paramDiffs = comparison.paramDiffs ?? [];
  const issues = Array.from(new Set([...(comparison.issuesA ?? []), ...(comparison.issuesB ?? [])].filter(Boolean)));
  const sseWTones = lossTones(comparison.sseWA, comparison.sseWB);
  const sseWSpTones = lossTones(comparison.sseWSpA, comparison.sseWSpB);
  const sseUnwTones = lossTones(comparison.sseUnwA, comparison.sseUnwB);
  const sseWPct = formatSignedPercent(comparisonPercent(comparison.sseWA, comparison.sseWB), percent);
  const sseWSpPct = formatSignedPercent(comparisonPercent(comparison.sseWSpA, comparison.sseWSpB), percent);
  const sseUnwPct = formatSignedPercent(comparisonPercent(comparison.sseUnwA, comparison.sseUnwB), percent);

  return <section className="run-compare-card" data-testid="run-compare-card" aria-label={c.comparison}>
    <RunCompareHeader labelA={labelA} labelB={labelB} c={c} onClear={onClear} />
    {comparison.conditions && <RunCompareConditions conditions={comparison.conditions} c={c} />}
    <div className="fit-table-scroll">
      <table className="fit-table run-compare-table" aria-label={c.comparison}>
        <thead>
          <tr>
            <th scope="col">{c.metric}</th>
            <th className="numeric-col" scope="col" data-role="a" title={labelA}>A</th>
            <th className="numeric-col" scope="col" data-role="b" title={labelB}>B</th>
            <th className="numeric-col" scope="col" title="B − A">Δ</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">{c.lossWeighted}</th>
            <td className="numeric-col" data-tone={sseWTones.toneA}>{formatScientific(comparison.sseWA, 5)}</td>
            <td className="numeric-col" data-tone={sseWTones.toneB}>{formatScientific(comparison.sseWB, 5)}</td>
            <td className="numeric-col" data-tone={sseWTones.toneDelta}>
              {formatSigned(comparison.deltaSseW, 4)}
              {sseWPct && <small>{sseWPct}</small>}
            </td>
          </tr>
          {comparison.hasDistinctSpectrumLoss && (
            <tr data-testid="compare-row-sse-w-sp">
              <th scope="row">{c.lossWeightedSpectrum}</th>
              <td className="numeric-col" data-tone={sseWSpTones.toneA}>{formatScientific(comparison.sseWSpA, 5)}</td>
              <td className="numeric-col" data-tone={sseWSpTones.toneB}>{formatScientific(comparison.sseWSpB, 5)}</td>
              <td className="numeric-col" data-tone={sseWSpTones.toneDelta}>
                {formatSigned(comparison.deltaSseWSp, 4)}
                {sseWSpPct && <small>{sseWSpPct}</small>}
              </td>
            </tr>
          )}
          {(comparison.sseUnwA !== undefined || comparison.sseUnwB !== undefined) && (
            <tr>
              <th scope="row">{c.lossUnweighted}</th>
              <td className="numeric-col" data-tone={sseUnwTones.toneA}>{formatScientific(comparison.sseUnwA, 5)}</td>
              <td className="numeric-col" data-tone={sseUnwTones.toneB}>{formatScientific(comparison.sseUnwB, 5)}</td>
              <td className="numeric-col" data-tone={sseUnwTones.toneDelta}>
                {formatSigned(comparison.deltaSseUnw, 4)}
                {sseUnwPct && <small>{sseUnwPct}</small>}
              </td>
            </tr>
          )}
          {(comparison.nprmA !== undefined || comparison.nprmB !== undefined) && (
            <tr>
              <th scope="row">{c.nprm}</th>
              <td className="numeric-col">{comparison.nprmA ?? '—'}</td>
              <td className="numeric-col">{comparison.nprmB ?? '—'}</td>
              <td className="numeric-col">{formatSignedInt(comparison.deltaNprm)}</td>
            </tr>
          )}
          {(comparison.cpuA !== undefined || comparison.cpuB !== undefined) && (
            <tr>
              <th scope="row">{c.cpuSeconds}</th>
              <td className="numeric-col">{formatScientific(comparison.cpuA, 4)}</td>
              <td className="numeric-col">{formatScientific(comparison.cpuB, 4)}</td>
              <td className="numeric-col">{formatSigned(comparison.deltaCpu, 4)}</td>
            </tr>
          )}
          {fractions.map((row) => (
            <tr key={`fraction-${row.site}`}>
              <th scope="row">{c.fraction} · {t.site} {row.site}</th>
              <td className="numeric-col">{row.a === undefined ? '—' : `${percent.format(row.a)}%`}</td>
              <td className="numeric-col">{row.b === undefined ? '—' : `${percent.format(row.b)}%`}</td>
              <td className="numeric-col">{formatSignedPercent(row.delta, percent) ?? '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    {!comparison.hasParComparison ? (
      <p className="run-compare-note muted">{c.missingResultPar}</p>
    ) : paramDiffs.length === 0 ? (
      <p className="run-compare-note muted">{c.parametersMatch}</p>
    ) : (
      <details
        key={`${comparison.labelA}|${comparison.labelB}`}
        className="run-compare-params"
        open={paramDiffs.length >= 1 && paramDiffs.length <= 10}
      >
        <summary>
          <span>{c.changedParameters}</span>
          <span className="code">{paramDiffs.length}</span>
        </summary>
        <div className="fit-table-scroll">
          <table className="fit-table run-compare-table run-compare-param-table" aria-label={c.changedParameters}>
            <thead>
              <tr>
                <th scope="col">{c.parameter}</th>
                <th className="numeric-col" scope="col" data-role="a" title={labelA}>A</th>
                <th className="numeric-col" scope="col" data-role="b" title={labelB}>B</th>
                <th className="numeric-col" scope="col" title="B − A">Δ</th>
              </tr>
            </thead>
            <tbody>
              {paramDiffs.map((diff) => {
                const prefix = diff.source === 'odf'
                  ? (comparison.siteCount > 1 && diff.site ? `ODF · ${t.site} ${diff.site} · ` : 'ODF · ')
                  : (comparison.siteCount > 1 && diff.site ? `${t.site} ${diff.site} · ` : '');
                return (
                  <tr key={diff.key}>
                    <th scope="row" className="mono">{prefix}{diff.label}</th>
                    <td className="numeric-col" title={String(diff.a)}>{formatScientific(diff.a, 5)}</td>
                    <td className="numeric-col" title={String(diff.b)}>{formatScientific(diff.b, 5)}</td>
                    <td className="numeric-col" title={String(diff.delta)}>{formatSigned(diff.delta, 4)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </details>
    )}
    {issues.length > 0 && (
      <ul className="notice-list" style={{ borderTop: '1px solid var(--line)', fontSize: '13px' }}>
        {issues.map((issue, index) => <li key={index}>{issue}</li>)}
      </ul>
    )}
  </section>;
}
