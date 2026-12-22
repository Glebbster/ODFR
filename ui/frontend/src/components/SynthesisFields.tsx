import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { Language } from '../api';
import type { Text } from '../i18n';
import { parseNumericDraft } from '../parameters';
import { getParameterTooltip } from '../tooltips';
import { InfoTooltip } from './InfoTooltip';

export const SynthesisValidity = createContext<(id: string, invalid: boolean) => void>(() => {});

type ValueProps<T> = {
  id: string;
  label: ReactNode;
  value: T;
  change: (value: T) => void;
  parse: (text: string) => T | undefined;
  invalidHint: string;
  inputMode: 'numeric' | 'decimal';
};

export function SynthesisValue<T extends string | number>({
  id, label, value, change, parse, invalidHint, inputMode,
}: ValueProps<T>) {
  const instance = useId();
  const notifyValidity = useContext(SynthesisValidity);
  const [text, setText] = useState(String(value));
  const latest = useRef(value);
  const parsed = parse(text);
  const invalid = parsed === undefined;
  useEffect(() => {
    if (latest.current !== value) {
      latest.current = value;
      setText(String(value));
    }
  }, [value]);
  useEffect(() => {
    notifyValidity(instance, invalid);
    return () => notifyValidity(instance, false);
  }, [instance, invalid, notifyValidity]);
  return <label className="synth-value">
    <span>{label}</span>
    <input className="number" data-testid={id} value={text} inputMode={inputMode}
      aria-invalid={invalid || undefined} title={invalid ? invalidHint : undefined}
      onChange={event => {
        const nextText = event.target.value;
        const next = parse(nextText);
        setText(nextText);
        if (next !== undefined && next !== latest.current) {
          latest.current = next;
          change(next);
        }
      }}
      onBlur={() => { if (!invalid) setText(String(value)); }}
      onKeyDown={event => {
        if (event.key === 'Enter') event.currentTarget.blur();
        if (event.key === 'Escape') setText(String(value));
      }} />
  </label>;
}

export function SynthesisNumber({
  id, name, value, change, language, t, path, integer = false, min, max,
}: {
  id: string; name: string; value: number; change: (value: number) => void; language: Language; t: Text;
  path?: string; integer?: boolean; min?: number; max?: number;
}) {
  const tooltip = path && getParameterTooltip(path, language);
  return <SynthesisValue id={id} value={value}
    label={tooltip ? <InfoTooltip entry={tooltip} focusable={false} openDelayMs={160}>{name}</InfoTooltip> : name}
    change={change} parse={text => parseNumericDraft(text, integer, min, max)}
    invalidHint={integer ? t.integer : t.numeric} inputMode={integer ? 'numeric' : 'decimal'} />;
}
