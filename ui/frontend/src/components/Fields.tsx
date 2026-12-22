import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ClipboardPaste, Copy, Link2 } from 'lucide-react';
import type { Param } from '../api';
import { formatParameterValue } from '../parameterFormat';
import { FLAGS, parseNumericDraft } from '../parameters';
import type { ParameterKind, StepMode } from '../parameterStep';
import type { Text } from '../i18n';
import type { TooltipEntry } from '../tooltips';
import { InfoTooltip } from './InfoTooltip';

const flagLabels: Record<number, keyof Text> = {
  0: 'flagFixed',
  1: 'flagVary',
  2: 'flagTransform',
  3: 'flagTrace',
  4: 'flagAxial',
  5: 'flagIsotropic',
  6: 'flagBroadcastVary',
  7: 'flagBroadcastShared',
  8: 'flagBroadcastFix',
  10: 'flagLocalFixed',
  11: 'flagEach',
  12: 'flagTransformEach',
  13: 'flagTraceEach',
  14: 'flagAxialEach',
  15: 'flagIsoEach',
};

export type FlagTone = 'fixed' | 'vary' | 'link' | 'broadcast';

export function flagLabel(code: number, t: Text): string {
  if (code >= 91 && code <= 95) return `${t.flagSite} ${code - 90}`;
  return t[flagLabels[code] ?? 'flagOther'];
}

export function flagTone(code: number): FlagTone {
  if (code === 1 || code === 2 || code === 11 || code === 12) return 'vary';
  if (code === 6 || code === 7 || code === 8) return 'broadcast';
  if ((code >= 3 && code <= 5) || (code >= 13 && code <= 15) || (code >= 91 && code <= 95)) return 'link';
  return 'fixed';
}

const badgeToneClass: Record<FlagTone, string> = {
  fixed: 'text-[var(--muted)] bg-[var(--control)] border-[var(--line)]',
  vary: 'text-[var(--accent)] bg-[var(--accent-bg)] border-[color-mix(in_srgb,var(--accent)_45%,var(--line))]',
  link: 'text-[color-mix(in_srgb,#5b82f6_65%,var(--text))] bg-[color-mix(in_srgb,#5b82f6_14%,transparent)] border-[color-mix(in_srgb,#5b82f6_38%,var(--line))]',
  broadcast: 'text-[var(--warn)] bg-[color-mix(in_srgb,var(--warn)_14%,transparent)] border-[color-mix(in_srgb,var(--warn)_42%,var(--line))]',
};

export type SliderInput = {
  active: boolean;
  onFocus(): void;
  onStep(direction: 1 | -1, mode: StepMode, currentValue: number): void;
};

type NumberInputCommonProps = {
  label: string;
  t: Text;
  integer?: boolean;
  formatKind?: ParameterKind;
  disabled?: boolean;
  min?: number;
  max?: number;
  placeholder?: string;
  onRawPaste?(text: string): boolean;
  onFocus?(): void;
  onStep?(direction: 1 | -1, mode: StepMode, currentValue: number): void;
  onValidityChange?(valid: boolean): void;
  className?: string;
  testId?: string;
};

export type NumberInputProps =
  | (NumberInputCommonProps & {
      nullable?: false;
      value: number;
      onChange(value: number): void;
    })
  | (NumberInputCommonProps & {
      nullable: true;
      value: number | null;
      onChange(value: number | null): void;
    });

export function NumberInput(props: NumberInputProps) {
  const {
    value, label, onChange, t, integer, formatKind, disabled, min, max, nullable, placeholder,
    onRawPaste, onFocus, onStep, onValidityChange, className, testId,
  } = props;
  const formatted = formatParameterValue(value, formatKind);
  const [text, setText] = useState(() => formatted);
  const [edited, setEdited] = useState(false);
  const [stepSeq, setStepSeq] = useState(0);
  useEffect(() => {
    setText(formatParameterValue(value, formatKind));
    setEdited(false);
  }, [value, formatKind, disabled, stepSeq]);

  const emptyNullable = !!nullable && text.trim() === '';
  const parsed = emptyNullable ? null : parseNumericDraft(text, integer, min, max);
  const untouchedValid = value === null
    ? !!nullable
    : Number.isFinite(value)
      && (!integer || Number.isInteger(value))
      && (min === undefined || value >= min)
      && (max === undefined || value <= max);
  const valid = !edited ? untouchedValid : (emptyNullable || parsed !== undefined);

  const validityRef = useRef(onValidityChange);
  validityRef.current = onValidityChange;
  useEffect(() => {
    validityRef.current?.(valid);
  }, [valid]);
  useEffect(() => () => { validityRef.current?.(true); }, []);

  const exactTitle = value !== null && formatted !== String(value) ? `${label}: ${String(value)}` : label;

  return <input
    className={className ? `number ${className}` : 'number'}
    data-testid={testId}
    data-raw-value={value === null ? undefined : String(value)}
    aria-label={label}
    aria-invalid={!valid || undefined}
    title={!valid ? (integer ? t.integer : t.numeric) : exactTitle}
    placeholder={placeholder}
    value={text}
    inputMode={integer ? 'numeric' : 'decimal'}
    disabled={disabled}
    onFocus={onFocus}
    onChange={(e) => {
      const nextText = e.target.value;
      setText(nextText);
      setEdited(nextText !== formatted);
    }}
    onPaste={onRawPaste ? (e) => {
      const pasted = e.clipboardData?.getData('text/plain') ?? '';
      if (pasted && onRawPaste(pasted)) {
        e.preventDefault();
        setText(formatted);
        setEdited(false);
      }
    } : undefined}
    onBlur={() => {
      if (!edited) return;
      if (emptyNullable) {
        setEdited(false);
        if (value !== null) (onChange as (next: number | null) => void)(null);
      } else if (typeof parsed === 'number') {
        setEdited(false);
        if (parsed !== value) {
          (onChange as (next: number) => void)(parsed);
        } else {
          setText(formatted);
        }
      }
    }}
    onKeyDown={(e) => {
      if (e.key === 'Enter') {
        e.currentTarget.blur();
        return;
      }
      if (e.key === 'Escape') {
        setText(formatted);
        setEdited(false);
        return;
      }
      if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && onStep && !disabled) {
        e.preventDefault();
        const direction: 1 | -1 = e.key === 'ArrowUp' ? 1 : -1;
        const mode: StepMode = e.shiftKey ? 'coarse' : e.altKey ? 'fine' : 'normal';
        const base = edited && typeof parsed === 'number'
          ? parsed
          : (typeof value === 'number' ? value : 0);
        onStep(direction, mode, base);
        setEdited(false);
        setStepSeq((seq) => seq + 1);
        e.currentTarget.dispatchEvent(new CustomEvent('odfr:number-committed', { bubbles: true }));
      }
    }} />;
}

export function Section({ title, hint, children, active = false, expanded = false }: {
  title: string; hint?: string; children: ReactNode; active?: boolean; expanded?: boolean;
}) {
  const [open, setOpen] = useState(expanded || active);
  useEffect(() => { if (active || expanded) setOpen(true); }, [active, expanded]);
  return <details className="parameter-section" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
    <summary>
      {title}
      {hint && <span className="section-hint">{hint}</span>}
      {active && <span className="activity-dot" aria-label="●" />}
    </summary>
    {open && <div className="section-fields">{children}</div>}
  </details>;
}

export function FlagBadgeSelect({ value, label, onChange, t, disabled = false, options = FLAGS }: {
  value: number; label: string; onChange(flag: number): void; t: Text; disabled?: boolean; options?: number[];
}) {
  const codes = options.includes(value) ? options : [...options, value];
  const tone = flagTone(value);
  const title = `${value} — ${flagLabel(value, t)}`;
  return <span
    className={`flag-badge relative inline-flex items-center justify-center shrink-0 min-w-[33px] h-[32px] rounded border tabular-nums text-[13px] font-semibold leading-none select-none overflow-hidden focus-within:outline-2 focus-within:outline-[var(--accent)] focus-within:outline-offset-1 ${badgeToneClass[tone]} ${disabled ? 'opacity-60' : 'hover:brightness-110'}`}
    data-tone={tone}
    title={title}>
    <span className="flag-badge-code pointer-events-none inline-flex items-center gap-[1px] px-1">
      {value}
      <span className="flag-badge-caret text-[10px] opacity-70" aria-hidden="true">▾</span>
    </span>
    <select
      className="flag-badge-select absolute inset-0 w-full h-full min-h-0! p-0! border-0! opacity-0!"
      aria-label={label}
      title={title}
      value={value}
      disabled={disabled}
      onChange={(event) => onChange(Number(event.target.value))}>
      {codes.map((code) => (
        <option key={code} value={code}>{`${code} — ${flagLabel(code, t)}`}</option>
      ))}
    </select>
  </span>;
}

export type ParamLineCell = {
  key: string;
  parameterPath?: string;
  label: string;
  ariaLabel?: string;
  value: Param;
  formatKind?: ParameterKind;
  inherited?: boolean;
  onChange(value: Param): void;
  onDetach?(): void;
  options?: number[];
  tooltip?: TooltipEntry;
  slider?: SliderInput;
};

export function ParamLineRow({
  title,
  titleTooltip,
  cells,
  t,
  extras,
  disabled = false,
  hideFlags = false,
  onCopyRow,
  onPasteRow,
  onRawPaste,
  pasteDisabled = false,
}: {
  title: string;
  titleTooltip?: TooltipEntry;
  cells: ParamLineCell[];
  t: Text;
  extras?: ReactNode;
  disabled?: boolean;
  hideFlags?: boolean;
  onCopyRow?(): void;
  onPasteRow?(): void;
  onRawPaste?(text: string): boolean;
  pasteDisabled?: boolean;
}) {
  return <div className="param-line group border-t border-[var(--line)] first:border-t-0 pt-2 first:pt-0 grid gap-1.5 min-w-0">
    <div className="param-line-head flex items-center gap-1.5 flex-wrap min-h-[26px]">
      <strong className="param-line-title mr-auto">
        {titleTooltip ? <InfoTooltip entry={titleTooltip} focusable={false} openDelayMs={160}>{title}</InfoTooltip> : title}
      </strong>
      {extras}
      {(onCopyRow || onPasteRow) && <span className="param-line-actions inline-flex items-center gap-0.5 opacity-45 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity">
        {onCopyRow && <button type="button" className="icon-btn w-[26px]! h-[26px]!" title={t.copyRow}
          aria-label={`${t.copyRow}: ${title}`} onClick={onCopyRow}><Copy size={14} /></button>}
        {onPasteRow && <button type="button" className="icon-btn w-[26px]! h-[26px]!" title={t.pasteRow}
          aria-label={`${t.pasteRow}: ${title}`} disabled={disabled || pasteDisabled} onClick={onPasteRow}><ClipboardPaste size={14} /></button>}
      </span>}
    </div>
    <div className="param-line-cells min-w-0">
      {cells.map((cell, cellIndex) => {
        const cellDisabled = disabled || !!cell.inherited;
        const fieldLabel = cell.ariaLabel ?? cell.label;
        return <div key={cell.key} className={cell.inherited ? 'param-cell inherited grid gap-1 min-w-0' : 'param-cell grid gap-1 min-w-0'}
          data-parameter-path={cell.parameterPath} data-slider-active={cell.slider?.active || undefined}
          tabIndex={cell.parameterPath ? -1 : undefined}
          onClick={cell.inherited ? cell.slider?.onFocus : undefined}>
          <div className="param-cell-head flex items-center gap-1 min-h-[18px] min-w-0">
            {cell.tooltip ? (
              <InfoTooltip entry={cell.tooltip} focusable={false} openDelayMs={160} className="min-w-0 max-w-full">
                <span className="param-cell-label">{cell.label}</span>
              </InfoTooltip>
            ) : (
              <span className="param-cell-label" title={fieldLabel}>{cell.label}</span>
            )}
            {cell.inherited && <span className="param-cell-link inline-flex items-center gap-0.5 text-[var(--accent)] ml-auto shrink-0" title={t.inherited}>
              <Link2 size={12} />
              {cell.onDetach && !disabled && <button type="button" className="tiny h-[21px]! px-1.5! text-[12px]! leading-none"
                title={t.detach} onClick={cell.onDetach}>+10</button>}
            </span>}
          </div>
          <div className="param-cell-control flex items-center gap-1 min-w-0">
            <NumberInput
              label={fieldLabel}
              value={cell.value.value}
              formatKind={cell.formatKind}
              onChange={(next) => cell.onChange({ ...cell.value, value: next })}
              t={t}
              disabled={cellDisabled}
              onFocus={cell.slider?.onFocus}
              onStep={cell.slider?.onStep}
              onRawPaste={cellIndex === 0 && !cellDisabled ? onRawPaste : undefined}
            />
            {!hideFlags && <FlagBadgeSelect
              value={cell.value.flag}
              label={`${fieldLabel} · ${t.flagOther}`}
              onChange={(flag) => cell.onChange({ ...cell.value, flag })}
              t={t}
              disabled={cellDisabled}
              options={cell.options}
            />}
          </div>
        </div>;
      })}
    </div>
  </div>;
}

export function ParameterField({ label, value, onChange, t, formatKind, inherited = false, disabled = false, onDetach, options = FLAGS, tooltip, parameterPath }: {
  label: string; value: Param; onChange(value: Param): void; t: Text; formatKind?: ParameterKind; inherited?: boolean; disabled?: boolean; onDetach?(): void; options?: number[]; tooltip?: TooltipEntry;
  parameterPath?: string;
}) {
  const codes = options.includes(value.flag) ? options : [...options, value.flag];
  const isDisabled = disabled || inherited;
  return <div className={inherited ? 'param-row inherited' : 'param-row'} data-parameter-path={parameterPath}
    tabIndex={parameterPath ? -1 : undefined}>
    <label className="param-name">
      {tooltip ? <InfoTooltip entry={tooltip} focusable={false} openDelayMs={160}>{label}</InfoTooltip> : label}
    </label>
    <NumberInput label={label} value={value.value} formatKind={formatKind} onChange={(next) => onChange({ ...value, value: next })} t={t} disabled={isDisabled} />
    <div className="flag-select">
      <span className="code" data-tone={flagTone(value.flag)}>{value.flag}</span>
      <select aria-label={`${label} · ${t.flagOther}`} title={`${value.flag} — ${flagLabel(value.flag, t)}`} value={value.flag} disabled={isDisabled}
        onChange={(event) => onChange({ ...value, flag: Number(event.target.value) })}>
        {codes.map((code) => <option key={code} value={code}>{`${code} — ${flagLabel(code, t)}`}</option>)}
      </select>
    </div>
    {inherited && <span className="inherited-note"><Link2 size={12} />{t.inherited}
      {onDetach && !disabled && <button type="button" className="tiny" title={t.detach} onClick={onDetach}>+10</button>}
    </span>}
  </div>;
}

export function ScalarField({ label, value, onChange, t, integer = true, formatKind, inherited = false, disabled = false, choices, tooltip, min, max, testId, slider }: {
  label: string; value: number; onChange(next: number): void; t: Text; integer?: boolean; formatKind?: ParameterKind;
  inherited?: boolean; disabled?: boolean; choices?: readonly number[]; tooltip?: TooltipEntry; min?: number; max?: number; testId?: string;
  slider?: SliderInput;
}) {
  const options = choices && (choices.includes(value) ? choices : [...choices, value]);
  const isDisabled = disabled || inherited;
  return <div className={inherited ? 'scalar inherited' : 'scalar'}
    data-slider-active={slider?.active || undefined}
    onClick={inherited ? slider?.onFocus : undefined}>
    <label>{tooltip ? <InfoTooltip entry={tooltip} focusable={false} openDelayMs={160}>{label}</InfoTooltip> : label}</label>
    {options ? <select aria-label={label} data-testid={testId} className="number" value={value} disabled={isDisabled} onChange={(e) => onChange(Number(e.target.value))}>
      {options.map((choice) => <option key={choice} value={choice}>{choice}</option>)}
    </select> : <NumberInput label={label} value={value} onChange={onChange} t={t} integer={integer} formatKind={formatKind} disabled={isDisabled} min={min} max={max} testId={testId}
      onFocus={slider?.onFocus} onStep={slider?.onStep} />}
    {inherited && <span className="inherited-note"><Link2 size={12} />{t.inherited}</span>}
  </div>;
}
