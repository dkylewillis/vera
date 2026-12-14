import { useEffect, useState, type ReactNode } from 'react';
import type { JsonValue, PipelineFieldDescriptor, PipelineOptions } from '../../shared/contracts';

const CUSTOM = '__custom__';
const GROUP_ORDER = ['text', 'ocr', 'other'] as const;

type InputGroupId = (typeof GROUP_ORDER)[number];

const GROUP_LABEL: Record<Exclude<InputGroupId, 'other'>, string> = {
  text: 'Text',
  ocr: 'OCR',
};

const GROUP_HINT: Record<Exclude<InputGroupId, 'other'>, string> = {
  text: 'How much of a page stays together in one searchable piece.',
  ocr: 'How scanned pages are read.',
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
 * Flat pipeline settings, grouped by what they change.
 * A complex extract schema stays on InputsForm; this is the field list.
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
  const ocrMode = fields.some((field) => field.key === 'ocr_mode')
    ? String(shownValue(fields.find((field) => field.key === 'ocr_mode') as PipelineFieldDescriptor, values))
    : '';
  const ocrOff = ocrMode === 'off';

  function update(key: string, value: JsonValue) {
    onChange({ ...values, [key]: value });
  }

  const ordered = GROUP_ORDER.filter((id) => (groups.get(id)?.length ?? 0) > 0 || (id === 'ocr' && ocrExtra));
  if (ordered.length === 0) return null;

  return (
    <div className="pipelineInputs">
      {ordered.map((id) => {
        const groupFields = groups.get(id) ?? [];
        const label = id === 'other'
          ? (groupFields.length > 1 ? 'More' : '')
          : GROUP_LABEL[id];
        return (
          <fieldset key={id} className="inputGroup">
            {label ? <legend>{label}</legend> : null}
            {id !== 'other' ? <p className="inputGroupHint">{GROUP_HINT[id]}</p> : null}
            {groupFields.map((field) => (
              <FieldControl
                key={field.key}
                field={field}
                value={shownValue(field, values)}
                disabled={disabled || (id === 'ocr' && field.key !== 'ocr_mode' && ocrOff)}
                onChange={(next) => update(field.key, next)}
              />
            ))}
            {id === 'ocr' ? ocrExtra : null}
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

function FieldControl({
  field,
  value,
  disabled,
  onChange,
}: {
  field: PipelineFieldDescriptor;
  value: JsonValue;
  disabled: boolean;
  onChange: (next: JsonValue) => void;
}) {
  if (field.type === 'boolean') {
    return (
      <label className="settingRow settingRow--switch">
        <span className="settingCopy">
          <span className="settingLabel">{field.label}</span>
          {field.description ? <span className="settingHint">{field.description}</span> : null}
        </span>
        <input
          type="checkbox"
          role="switch"
          className="switch"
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
      <QuantitySetting field={field} value={value} disabled={disabled} onChange={onChange} />
    );
  }
  if (field.type === 'enum' && usesSegmentedChoices(field)) {
    const selected = String(value ?? '');
    return (
      <div className="settingRow settingRow--stack">
        <span className="settingCopy">
          <span className="settingLabel" id={`${field.key}-label`}>{field.label}</span>
          {field.description ? <span className="settingHint">{field.description}</span> : null}
        </span>
        <div className="segmented" role="radiogroup" aria-labelledby={`${field.key}-label`}>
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
      <EnumSetting field={field} value={value} disabled={disabled} onChange={onChange} />
    );
  }
  return (
    <label className="settingRow settingRow--stack">
      <span className="settingLabel">{field.label}</span>
      {field.description ? <span className="settingHint">{field.description}</span> : null}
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
  onChange,
}: {
  field: PipelineFieldDescriptor;
  value: JsonValue;
  disabled: boolean;
  onChange: (next: JsonValue) => void;
}) {
  const choices = field.choices ?? [];
  const current = String(value ?? '');
  const known = choices.some((choice) => choice.value === current);
  const custom = Boolean(field.allow_custom) && !known;
  return (
    <label className="settingRow settingRow--stack">
      <span className="settingCopy">
        <span className="settingLabel">{field.label}</span>
        {field.description ? <span className="settingHint">{field.description}</span> : null}
      </span>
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
  onChange,
}: {
  field: PipelineFieldDescriptor;
  value: JsonValue;
  disabled: boolean;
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

  function commit(next: number) {
    const clamped = clampNumber(field, next);
    setText(String(clamped));
    if (clamped !== numeric) onChange(clamped);
  }

  return (
    <div className="settingRow">
      <span className="settingCopy">
        <span className="settingLabel" id={`${field.key}-label`}>{field.label}</span>
        {field.description ? <span className="settingHint">{field.description}</span> : null}
      </span>
      <span className="quantityControl">
        <button
          type="button"
          aria-label={`Decrease ${field.label}`}
          disabled={disabled || atMin}
          onClick={() => commit(numeric - step)}
        >
          −
        </button>
        <input
          type="number"
          aria-labelledby={`${field.key}-label`}
          min={field.minimum ?? undefined}
          max={field.maximum ?? undefined}
          step={step}
          value={text}
          disabled={disabled}
          onChange={(event) => setText(event.target.value)}
          onBlur={() => {
            const parsed = field.type === 'integer' ? parseInt(text, 10) : Number(text);
            if (!Number.isFinite(parsed)) {
              setText(String(numeric));
              return;
            }
            commit(parsed);
          }}
        />
        <button
          type="button"
          aria-label={`Increase ${field.label}`}
          disabled={disabled || atMax}
          onClick={() => commit(numeric + step)}
        >
          +
        </button>
        {field.unit ? <span className="quantityUnit">{field.unit}</span> : null}
      </span>
    </div>
  );
}

function clampNumber(field: PipelineFieldDescriptor, value: number): number {
  let next = field.type === 'integer' ? Math.round(value) : value;
  if (field.minimum != null) next = Math.max(field.minimum, next);
  if (field.maximum != null) next = Math.min(field.maximum, next);
  return next;
}
