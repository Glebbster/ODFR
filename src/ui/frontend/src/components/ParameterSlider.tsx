import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import type { Language } from '../api';
import { parameterSliderStrings } from '../i18n/parameterSliderStrings';
import {
  DEFAULT_PRESET_INDEX,
  PARAMETER_SLIDER_STEPS,
  parameterPresets,
  parameterScale,
  type ParameterBounds,
  type ParameterEditOptions,
  type ParameterKind,
} from '../parameterStep';
import './parameterSlider.css';

export type ActiveSliderField = {
  id: string;
  label: string;
  siteLabel?: string;
  kind: ParameterKind;
  value: number;
  bounds?: ParameterBounds;
  inherited?: boolean;
  disabled?: boolean;
  apply(value: number, options?: ParameterEditOptions): void;
};

export type ParameterSliderProps = {
  field: ActiveSliderField | null;
  language: Language;
  locked?: boolean;
  onDraggingChange?(dragging: boolean): void;
};

function formatCompactExponent(value: number, fractionDigits: number): string {
  const exp = value.toExponential(fractionDigits);
  const [mantissa, rawExponent] = exp.split('e');
  const trimmedMantissa = mantissa.replace(/\.?0+$/, '');
  const cleanExp = rawExponent.replace(/^\+/, '').replace('-', '−');
  return `${trimmedMantissa.replace('-', '−')}*10^${cleanExp}`;
}

export function formatSliderBound(value: number, kind: ParameterKind): string {
  if (!Number.isFinite(value)) return '—';
  if (value === 0) return '0';
  if (kind === 'integer') return String(Math.round(value)).replace('-', '−');
  const abs = Math.abs(value);
  if (kind === 'd' && (abs >= 1e4 || abs < 1e-2)) {
    return formatCompactExponent(value, 2);
  }
  if (abs >= 1e5 || abs < 1e-3) {
    return formatCompactExponent(value, 2);
  }
  return Number(value.toPrecision(6)).toString().replace('-', '−');
}

export function formatSliderValue(value: number, kind: ParameterKind): string {
  if (!Number.isFinite(value)) return '—';
  if (value === 0) return '0';
  if (kind === 'integer') return String(Math.round(value)).replace('-', '−');
  const abs = Math.abs(value);
  if (abs >= 1e5 || abs < 1e-3) {
    return formatCompactExponent(value, 4);
  }
  return Number(value.toPrecision(7)).toString().replace('-', '−');
}

export function ParameterSlider({ field, language, locked = false, onDraggingChange }: ParameterSliderProps) {
  const text = parameterSliderStrings[language];
  const [anchorState, setAnchorState] = useState<{ id: string; value: number } | null>(null);
  const [presetState, setPresetState] = useState<{ id: string; index: number }>({ id: '', index: DEFAULT_PRESET_INDEX });
  const dragRef = useRef<{ pointerId: number; changed: boolean; value: number } | null>(null);
  const onDraggingChangeRef = useRef(onDraggingChange);
  onDraggingChangeRef.current = onDraggingChange;

  const endDrag = useCallback(() => {
    if (!dragRef.current) return;
    dragRef.current = null;
    onDraggingChangeRef.current?.(false);
  }, []);

  const anchor = !field || !Number.isFinite(field.value)
    ? undefined
    : anchorState?.id === field.id
      ? anchorState.value
      : field.value;

  const presetIndex = field && presetState.id === field.id ? presetState.index : DEFAULT_PRESET_INDEX;

  const presets = useMemo(
    () => (field && anchor !== undefined ? parameterPresets(field.kind, anchor) : []),
    [field, anchor],
  );

  const scale = useMemo(
    () => (field && anchor !== undefined
      ? parameterScale(field.kind, anchor, presets[presetIndex] ?? presetIndex, field.bounds)
      : null),
    [field, anchor, presets, presetIndex],
  );

  const disabled = locked || !field || !!field.disabled || !!field.inherited;

  // Initialize anchor and default preset whenever the active field identity changes.
  useEffect(() => {
    endDrag();
    if (!field || !Number.isFinite(field.value)) {
      setAnchorState(null);
      setPresetState({ id: '', index: DEFAULT_PRESET_INDEX });
      return;
    }
    setAnchorState({ id: field.id, value: field.value });
    setPresetState({ id: field.id, index: DEFAULT_PRESET_INDEX });
  }, [field?.id, endDrag]);

  // If external edits (typed input, undo/redo, keyboard step) move the value strictly outside
  // the active slider bounds while not dragging, recenter the anchor cleanly.
  useEffect(() => {
    if (!field || !scale || dragRef.current || !Number.isFinite(field.value)) return;
    if (field.value < scale.lower || field.value > scale.upper) {
      setAnchorState({ id: field.id, value: field.value });
    }
  }, [field?.id, field?.value, scale]);

  useEffect(() => {
    if (disabled) endDrag();
  }, [disabled, endDrag]);

  useEffect(() => () => { endDrag(); }, [endDrag]);

  if (!field || anchor === undefined || !scale) {
    return (
      <div className="par-slider-bar" data-testid="par-slider-bar" role="region" aria-label={text.sliderTitle}>
        <span className="par-slider-hint">{text.sliderHint}</span>
      </div>
    );
  }

  const title = field.siteLabel ? `${field.siteLabel} · ${field.label}` : field.label;
  const position = scale.position(field.value);
  const canReset = !disabled && field.value !== anchor;

  return (
    <div className="par-slider-bar" data-testid="par-slider-bar" role="region" aria-label={text.sliderTitle}>
      <div className="par-slider-head">
        <strong className="par-slider-name" title={title}>{title}</strong>
        <output className="par-slider-value mono" data-testid="par-slider-value">
          {formatSliderValue(field.value, field.kind)}
        </output>
        {field.inherited && (
          <span className="par-slider-badge" data-testid="par-slider-inherited">
            {text.sliderInherited}
          </span>
        )}
        <div className="par-slider-controls">
          <div className="segmented" aria-label={text.sliderRange}>
            {presets.map((preset, idx) => (
              <button
                key={preset.id}
                type="button"
                aria-pressed={presetIndex === idx}
                disabled={disabled}
                onClick={() => setPresetState({ id: field.id, index: idx })}
              >
                {preset.label[language]}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="icon-btn par-slider-reset"
            data-testid="par-slider-reset"
            title={text.sliderReset}
            aria-label={text.sliderReset}
            disabled={!canReset}
            onClick={() => {
              if (!canReset) return;
              field.apply(anchor, { replaceHistory: false });
            }}
          >
            <RotateCcw size={13} />
          </button>
        </div>
      </div>

      <div className="par-slider-track">
        <span className="par-slider-bound mono" data-testid="par-slider-min">
          {formatSliderBound(scale.lower, field.kind)}
        </span>
        <input
          type="range"
          className="par-slider-range"
          data-testid="par-slider-range"
          aria-label={title}
          aria-valuetext={formatSliderValue(field.value, field.kind)}
          min={0}
          max={PARAMETER_SLIDER_STEPS}
          step={1}
          value={position}
          disabled={disabled}
          onPointerDown={(e) => {
            if (disabled || e.button !== 0) return;
            e.currentTarget.focus({ preventScroll: true });
            try {
              e.currentTarget.setPointerCapture(e.pointerId);
            } catch {
              // Synthetic pointer events in tests may not register a pointerId.
            }
            dragRef.current = { pointerId: e.pointerId, changed: false, value: field.value };
            onDraggingChangeRef.current?.(true);
          }}
          onChange={(e) => {
            if (disabled) return;
            const next = scale.valueAt(Number(e.target.value));
            if (next === field.value) return;
            const drag = dragRef.current;
            if (drag) {
              const replaceHistory = drag.changed;
              drag.changed = true;
              drag.value = next;
              field.apply(next, { replaceHistory });
            } else {
              field.apply(next, { replaceHistory: false });
            }
          }}
          onPointerUp={(e) => {
            if (dragRef.current?.pointerId === e.pointerId) {
              try {
                if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
                  e.currentTarget.releasePointerCapture(e.pointerId);
                }
              } catch {
                // Ignore capture release errors on detached elements.
              }
              endDrag();
            }
          }}
          onPointerCancel={endDrag}
          onLostPointerCapture={endDrag}
          onBlur={endDrag}
        />
        <span className="par-slider-bound mono" data-testid="par-slider-max">
          {formatSliderBound(scale.upper, field.kind)}
        </span>
      </div>
    </div>
  );
}
