import { useEffect, useState, type ReactNode } from 'react';
import type { JsonValue, PipelineFieldDescriptor, PipelineOptions } from '../../shared/contracts';

const CUSTOM = '__custom__';
const GROUP_ORDER = ['text', 'ocr', 'other'] as const;

type InputGroupId = (typeof GROUP_ORDER)[number];

const GROUP_LABEL: Record<Exclude<InputGroupId, 'other'>, string> = {
  text: 'Chunking',
  ocr: 'OCR',
};

const GROUP_HINT: Record<Exclude<InputGroupId, 'other'>, string> = {
  text: 'How pages are divided into searchable chunks.',
  ocr: 'How image-based or scanned pages are read.',
};

/** Chunking, OCR, and everything else stay in their own groups. */
export function pipelineInputGroup(key: string): InputGroupId {
  if (key === 'chunk_size' || key === 'overlap' || key.startsWith('chunk_')) return 'text';
  if (key.startsWith('ocr_')) return 'ocr';
  return 'other';
}

/** A handful of short choices is a segmented control. A long list stays a menu. */
export function usesSegmentedChoices(field: PipelineFieldDescriptor): boolean {
  if (field.type !== 'enum' || field.allow_custom) return false;
  const choices = field.choices ?? [];
  if (choices.length < 2 || choices.length > 4) return false;
  return choices.every((choice) => {
    const label = choice.label.trim();
    return label.length > 0 && label.length <= 16;
  });
}

/**
 * Flat pipeline settings, grouped by concern, with input controls matched to
 * each field's type (steppers + range for sizes, segmented controls for short
 * enums, menus for long lists, switches for booleans).
 * Complex extract schemas stay on InputsForm.
 */
export function PipelineInputs({
  fields,
  values,
  disabled = false,
  ocrExtra = null,
  onChange,
}: {
  fields: PipelineFieldDescriptor[];
  values: PipelineOptions;
  disabled?: boolean;
  ocrExtra?: ReactNode;
  onChange: (next: PipelineOptions) => void;
}) {
  const groups = new Map<InputGroupId, PipelineFieldDescriptor[]>();
  for (const field of fields) {
    const id = pipelineInputGroup(field.key);
    const list = groups.get(id) ?? [];
    list.push(field);
    groups.set(id, list);
  }
  const ocrModeField = fields.find((field) => field.key === 'ocr_mode');
  const ocrMode = ocrModeField ? String(shownValue(ocrModeField, values)) : '';
  const ocrOff = ocrMode === 'off';

  function update(key: string, value: JsonValue) {
    onChange({ ...values, [key]: value });
  }

  const ordered = GROUP_ORDER.filter((id) => (groups.get(id)?.length ?? 0) > 0 || (id === 'ocr' && ocrExtra));
  if (ordered.length === 0) return null;

  return (
    <div className={disabled ? 'pipelineInputs is-readonly' : 'pipelineInputs'}>
      {ordered.map((id) => {
        const groupFields = groups.get(id) ?? [];
        const label = id === 'other'
          ? (ordered.length > 1 ? 'More options' : '')
          : GROUP_LABEL[id];
        return (
          <fieldset key={id} className="pipelineInputGroup">
            {label ? <legend>{label}</legend> : null}
            {label && id !== 'other' ? <p className="pipelineInputGroupHint">{GROUP_HINT[id]}</p> : null}
            <div className="pipelineInputRows">
              {groupFields.map((field) => {
                const muted = id === 'ocr' && field.key !== 'ocr_mode' && ocrOff;
                const value = shownValue(field, values);
                const modified = isModifiedFromDefault(field, value);
                return (
                  <FieldControl
                    key={field.key}
                    field={field}
                    value={value}
                    disabled={disabled || muted}
                    muted={muted}
                    modified={modified}
                    onChange={(next) => update(field.key, next)}
                  />
                );
              })}
            </div>
            {id === 'ocr' && ocrExtra ? <div className="pipelineInputExtra">{ocrExtra}</div> : null}
          </fieldset>
        );
      })}
    </div>
  );
}

function shownValue(field: PipelineFieldDescriptor, values: PipelineOptions): JsonValue {
  const current = values[field.key];
  if (current !== undefined) return current;
  if (field.default !== undefined && field.default !== null) return field.default;
  if (field.type === 'boolean') return false;
  if (field.type === 'integer' || field.type === 'number') return field.minimum ?? 0;
  return field.choices?.[0]?.value ?? '';
}

function isModifiedFromDefault(field: PipelineFieldDescriptor, value: JsonValue): boolean {
  if (field.default === undefined || field.default === null) return false;
  return value !== field.default;
}

function FieldLabel({
  id,
  label,
  description,
  modified,
}: {
  id?: string;
  label: string;
  description?: string;
  modified: boolean;
}) {
  return (
    <span className="pipelineSettingCopy">
      <span className="pipelineSettingLabelRow">
        <span className="pipelineSettingLabel" id={id}>{label}</span>
        {modified ? <span className="pipelineModifiedBadge">Custom</span> : null}
      </span>
      {description ? <span className="pipelineSettingHint">{description}</span> : null}
    </span>
  );
}

function FieldControl({
  field,
  value,
  disabled,
  muted,
  modified,
  onChange,
}: {
  field: PipelineFieldDescriptor;
  value: JsonValue;
  disabled: boolean;
  muted: boolean;
  modified: boolean;
  onChange: (next: JsonValue) => void;
}) {
  const rowState = muted ? ' is-muted' : '';
  if (field.type === 'boolean') {
    return (
      <label className={`pipelineSettingRow pipelineSettingRow--switch${rowState}`}>
        <FieldLabel label={field.label} description={field.description} modified={modified} />
        <input
          type="checkbox"
          role="switch"
          className="pipelineSwitch"
          aria-label={field.label}
          checked={value === true}
          disabled={disabled}
          onChange={(event) => onChange(event.target.checked)}
        />
      </label>
    );
  }
  if (field.type === 'integer' || field.type === 'number') {
    return (
      <QuantitySetting
        field={field}
        value={value}
        disabled={disabled}
        muted={muted}
        modified={modified}
        onChange={onChange}
      />
    );
  }
  if (field.type === 'enum' && usesSegmentedChoices(field)) {
    const selected = String(value ?? '');
    return (
      <div className={`pipelineSettingRow pipelineSettingRow--stack${rowState}`}>
        <FieldLabel
          id={`${field.key}-label`}
          label={field.label}
          description={field.description}
          modified={modified}
        />
        <div className="pipelineSegmented" role="radiogroup" aria-labelledby={`${field.key}-label`}>
          {(field.choices ?? []).map((choice) => (
            <label key={choice.value} className={selected === choice.value ? 'is-selected' : ''}>
              <input
                type="radio"
                name={`pipeline-input-${field.key}`}
                value={choice.value}
                checked={selected === choice.value}
                disabled={disabled}
                onChange={() => onChange(choice.value)}
              />
              <span>{choice.label}</span>
            </label>
          ))}
        </div>
      </div>
    );
  }
  if (field.type === 'enum' && (field.choices?.length ?? 0) > 0) {
    return (
      <EnumSetting
        field={field}
        value={value}
        disabled={disabled}
        muted={muted}
        modified={modified}
        onChange={onChange}
      />
    );
  }
  return (
    <label className={`pipelineSettingRow pipelineSettingRow--stack${rowState}`}>
      <FieldLabel label={field.label} description={field.description} modified={modified} />
      <input
        type="text"
        aria-label={field.label}
        value={typeof value === 'string' ? value : ''}
        placeholder={field.placeholder ?? undefined}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}

function EnumSetting({
  field,
  value,
  disabled,
  muted,
  modified,
  onChange,
}: {
  field: PipelineFieldDescriptor;
  value: JsonValue;
  disabled: boolean;
  muted: boolean;
  modified: boolean;
  onChange: (next: JsonValue) => void;
}) {
  const choices = field.choices ?? [];
  const current = String(value ?? '');
  const known = choices.some((choice) => choice.value === current);
  const custom = Boolean(field.allow_custom) && !known;
  return (
    <label className={`pipelineSettingRow pipelineSettingRow--stack${muted ? ' is-muted' : ''}`}>
      <FieldLabel label={field.label} description={field.description} modified={modified} />
      <select
        aria-label={field.label}
        value={custom ? CUSTOM : current}
        disabled={disabled}
        onChange={(event) => {
          const next = event.target.value;
          if (next === CUSTOM) {
            if (!known) return;
            onChange('');
            return;
          }
          onChange(next);
        }}
      >
        {choices.map((choice) => (
          <option key={choice.value} value={choice.value}>{choice.label}</option>
        ))}
        {field.allow_custom ? <option value={CUSTOM}>Custom…</option> : null}
      </select>
      {custom ? (
        <input
          type="text"
          aria-label={`${field.label} custom value`}
          value={current}
          placeholder={field.placeholder || 'Code'}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
        />
      ) : null}
    </label>
  );
}

function QuantitySetting({
  field,
  value,
  disabled,
  muted,
  modified,
  onChange,
}: {
  field: PipelineFieldDescriptor;
  value: JsonValue;
  disabled: boolean;
  muted: boolean;
  modified: boolean;
  onChange: (next: JsonValue) => void;
}) {
  const numeric = typeof value === 'number' && Number.isFinite(value) ? value : Number(field.default ?? field.minimum ?? 0);
  const [text, setText] = useState(String(numeric));
  useEffect(() => {
    setText(String(numeric));
  }, [numeric]);

  const step = field.step != null && field.step > 0 ? field.step : 1;
  const atMin = field.minimum != null && numeric <= field.minimum;
  const atMax = field.maximum != null && numeric >= field.maximum;
  const hasRange = field.minimum != null && field.maximum != null && field.maximum > field.minimum;

  function commit(next: number) {
    const clamped = clampNumber(field, next);
    setText(String(clamped));
    if (clamped !== numeric) onChange(clamped);
  }

  function commitText() {
    const parsed = field.type === 'integer' ? parseInt(text, 10) : Number(text);
    if (!Number.isFinite(parsed)) {
      setText(String(numeric));
      return;
    }
    commit(parsed);
  }

  return (
    <div className={`pipelineSettingRow pipelineSettingRow--quantity${muted ? ' is-muted' : ''}`}>
      <div className="pipelineQuantityHead">
        <FieldLabel
          id={`${field.key}-label`}
          label={field.label}
          description={field.description}
          modified={modified}
        />
        <span className="pipelineStepper">
          <button
            type="button"
            className="pipelineStepperBtn"
            aria-label={`Decrease ${field.label}`}
            disabled={disabled || atMin}
            onClick={() => commit(numeric - step)}
          >
            −
          </button>
          <input
            type="number"
            className="pipelineStepperInput"
            aria-labelledby={`${field.key}-label`}
            min={field.minimum ?? undefined}
            max={field.maximum ?? undefined}
            step={step}
            value={text}
            disabled={disabled}
            onChange={(event) => setText(event.target.value)}
            onBlur={commitText}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                commitText();
              } else if (event.key === 'Escape') {
                setText(String(numeric));
              }
            }}
          />
          {field.unit ? <span className="pipelineStepperUnit">{field.unit}</span> : null}
          <button
            type="button"
            className="pipelineStepperBtn"
            aria-label={`Increase ${field.label}`}
            disabled={disabled || atMax}
            onClick={() => commit(numeric + step)}
          >
            +
          </button>
        </span>
      </div>
      {hasRange && !disabled ? (
        <div className="pipelineRangeRow">
          <span className="pipelineRangeBound">{field.minimum}</span>
          <input
            type="range"
            className="pipelineRange"
            aria-label={`${field.label} range`}
            min={field.minimum as number}
            max={field.maximum as number}
            step={step}
            value={clampNumber(field, numeric)}
            disabled={disabled}
            onChange={(event) => commit(Number(event.target.value))}
          />
          <span className="pipelineRangeBound">{field.maximum}</span>
        </div>
      ) : null}
    </div>
  );
}

function clampNumber(field: PipelineFieldDescriptor, value: number): number {
  let next = field.type === 'integer' ? Math.round(value) : value;
  if (field.minimum != null) next = Math.max(field.minimum, next);
  if (field.maximum != null) next = Math.min(field.maximum, next);
  return next;
}
