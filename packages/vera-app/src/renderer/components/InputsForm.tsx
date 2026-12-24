import Form from '@rjsf/core';
import type {
  ArrayFieldItemTemplateProps,
  ArrayFieldTemplateProps,
  FieldTemplateProps,
  ObjectFieldTemplateProps,
  RJSFSchema,
  WidgetProps,
} from '@rjsf/utils';
import validator from '@rjsf/validator-ajv8';
import { ChevronRight, ChevronDown, ChevronUp, Plus, X } from 'lucide-react';
import { createContext, useContext, useState, type ReactNode } from 'react';
import type { JsonValue, PipelineDescriptor, PipelineFieldDescriptor, PipelineOptions } from '../../shared/contracts';

const SCHEMA_DIALECT = 'https://json-schema.org/draft/2020-12/schema';

function defaultFor(field: PipelineFieldDescriptor): JsonValue {
  if (field.default === undefined) {
    if (field.type === 'boolean') return false;
    if (field.type === 'integer' || field.type === 'number') return 0;
    return '';
  }
  return field.default;
}

export function mergePipelineFieldValues(
  descriptor: PipelineDescriptor | null | undefined,
  saved: PipelineOptions | null | undefined,
): PipelineOptions {
  if (!descriptor) return { ...(saved || {}) };
  const merged: PipelineOptions = {};
  for (const field of descriptor.fields) {
    const savedValue = saved?.[field.key];
    merged[field.key] = savedValue === undefined ? defaultFor(field) : savedValue;
  }
  if (descriptor.capabilities?.extraction_supported && saved?.plugin_config !== undefined) {
    merged.plugin_config = saved.plugin_config;
  }
  return merged;
}

function isRecord(value: unknown): value is Record<string, JsonValue> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function hasDeclaredPluginSchema(descriptor: PipelineDescriptor | null | undefined): boolean {
  if (!descriptor) return false;
  for (const template of descriptor.extraction_templates ?? []) {
    const manifest = template.manifest;
    if (isRecord(manifest) && typeof manifest.$schema === 'string' && isRecord(manifest.$defs)) {
      return true;
    }
  }
  return false;
}

export function pluginInputsSchema(descriptor: PipelineDescriptor | null | undefined): RJSFSchema | null {
  if (!descriptor) return null;
  for (const template of descriptor.extraction_templates ?? []) {
    const manifest = template.manifest;
    if (isRecord(manifest) && typeof manifest.$schema === 'string' && isRecord(manifest.$defs)) {
      return manifest as RJSFSchema;
    }
  }
  if (!descriptor.fields.length) return null;
  return schemaFromFields(descriptor);
}

function schemaFromFields(descriptor: PipelineDescriptor): RJSFSchema {
  const properties: Record<string, RJSFSchema> = {};
  for (const field of descriptor.fields) {
    properties[field.key] = fieldSchema(field);
  }
  return {
    $schema: SCHEMA_DIALECT,
    title: descriptor.label,
    type: 'object',
    properties,
  };
}

function fieldSchema(field: PipelineFieldDescriptor): RJSFSchema {
  const title = field.unit ? `${field.label} (${field.unit})` : field.label;
  const description = field.description || undefined;
  if (field.type === 'boolean') {
    return { type: 'boolean', title, description, default: field.default === undefined ? false : field.default };
  }
  if (field.type === 'integer' || field.type === 'number') {
    return {
      type: field.type,
      title,
      description,
      default: typeof field.default === 'number' ? field.default : 0,
      ...(field.minimum != null ? { minimum: field.minimum } : {}),
      ...(field.maximum != null ? { maximum: field.maximum } : {}),
      ...(field.step != null ? { multipleOf: field.step } : {}),
    };
  }
  if (field.type === 'enum' && field.choices?.length && !field.allow_custom) {
    return {
      type: 'string',
      title,
      description,
      default: typeof field.default === 'string' ? field.default : field.choices[0].value,
      oneOf: field.choices.map((choice) => ({ const: choice.value, title: choice.label })),
    };
  }
  return {
    type: 'string',
    title,
    description,
    default: typeof field.default === 'string' ? field.default : '',
  };
}

function cloneJson(value: JsonValue): JsonValue {
  if (value === null || typeof value !== 'object') return value;
  return JSON.parse(JSON.stringify(value)) as JsonValue;
}

function defaultExtract(schema: RJSFSchema): JsonValue {
  const extract = schema.$defs?.extract;
  const properties = extract && typeof extract === 'object' ? extract.properties : undefined;
  const documentLevel = properties && typeof properties.document === 'object' ? properties.document : undefined;
  if (documentLevel && 'default' in documentLevel) {
    return { document: cloneJson((documentLevel.default ?? { fields: [], sheets: [] }) as JsonValue) };
  }
  const fields = properties && typeof properties.fields === 'object' ? properties.fields.default : [];
  const regions = properties && typeof properties.regions === 'object' ? properties.regions.default : [];
  return {
    fields: cloneJson((fields ?? []) as JsonValue),
    regions: cloneJson((regions ?? []) as JsonValue),
  };
}

function schemaWantsDocument(schema: RJSFSchema): boolean {
  const extract = schema.$defs?.extract;
  const properties = extract && typeof extract === 'object' ? extract.properties : undefined;
  return Boolean(properties && typeof properties.document === 'object');
}

function documentLevel(scope: JsonValue): 'document' | 'sheet' | 'region' {
  if (scope === 'sheet' || scope === 'region') return scope;
  return 'document';
}

function retagField(field: JsonValue): JsonValue {
  if (!isRecord(field)) return field;
  const scope = documentLevel(field.scope === 'set' || field.scope === 'parent' ? 'document' : field.scope);
  return { ...field, scope };
}

/** A saved extract.parent object, rewritten to document with the new level names. */
function documentFromParent(parent: Record<string, JsonValue>): JsonValue {
  const sheets = Array.isArray(parent.sheets) ? parent.sheets : [];
  return {
    document: {
      fields: (Array.isArray(parent.fields) ? parent.fields : []).map(retagField),
      sheets: sheets.map((sheet) => {
        if (!isRecord(sheet)) return sheet;
        return {
          ...sheet,
          fields: Array.isArray(sheet.fields) ? sheet.fields.map(retagField) : [],
        };
      }),
    },
  };
}

/** Older templates stored one field list. Document fields stay on the set; the rest go on one sheet. */
function documentFromFlat(fields: JsonValue, regions: JsonValue): JsonValue {
  const documentFields: JsonValue[] = [];
  const sheetFields: JsonValue[] = [];
  for (const field of Array.isArray(fields) ? fields : []) {
    if (!isRecord(field)) {
      sheetFields.push(field);
      continue;
    }
    const tagged = retagField(field);
    if (isRecord(tagged) && tagged.scope === 'document') documentFields.push(tagged);
    else sheetFields.push(tagged);
  }
  return {
    document: {
      fields: documentFields,
      sheets: [{ name: 'sheet', title: 'Sheet', fields: sheetFields, regions: Array.isArray(regions) ? regions : [] }],
    },
  };
}

function savedExtract(value: JsonValue | undefined, schema: RJSFSchema): JsonValue {
  const nest = (fields: JsonValue, regions: JsonValue): JsonValue =>
    schemaWantsDocument(schema) ? documentFromFlat(fields, regions) : { fields, regions };
  if (isRecord(value) && isRecord(value.extract)) {
    if (isRecord(value.extract.document)) return { document: value.extract.document };
    if (isRecord(value.extract.parent)) return documentFromParent(value.extract.parent);
    return nest(value.extract.fields ?? [], value.extract.regions ?? []);
  }
  if (isRecord(value) && Array.isArray(value.attributes)) {
    return nest(
      value.attributes.map((item) => {
        if (!isRecord(item)) return item;
        return {
          name: item.name,
          title: item.title,
          kind: item.type,
          hint: item.hint,
          embed: item.embed === true,
          scope: item.scope,
          ...(Array.isArray(item.values) ? { values: item.values } : {}),
        };
      }) as JsonValue,
      Array.isArray(value.regions) ? value.regions : [],
    );
  }
  return defaultExtract(schema);
}

export function formDataForSchema(schema: RJSFSchema, options: PipelineOptions): Record<string, JsonValue> {
  const properties = schema.properties ?? {};
  if (properties.settings && properties.extract) {
    const settingProps = schema.$defs?.settings && typeof schema.$defs.settings === 'object'
      ? schema.$defs.settings.properties ?? {}
      : {};
    const settings: Record<string, JsonValue> = {};
    for (const [key, prop] of Object.entries(settingProps)) {
      if (!prop || typeof prop !== 'object') continue;
      settings[key] = options[key] !== undefined ? options[key] : ((prop.default ?? '') as JsonValue);
    }
    return { settings, extract: savedExtract(options.plugin_config, schema) };
  }
  const data: Record<string, JsonValue> = {};
  for (const key of Object.keys(properties)) {
    if (options[key] !== undefined) data[key] = options[key];
  }
  return data;
}

export function optionsFromFormData(
  schema: RJSFSchema,
  formData: Record<string, JsonValue> | undefined,
  previous: PipelineOptions,
): PipelineOptions {
  const data = formData ?? {};
  const properties = schema.properties ?? {};
  if (properties.settings && properties.extract) {
    const settings = isRecord(data.settings) ? data.settings : {};
    const extract = isRecord(data.extract) ? data.extract : savedExtract(previous.plugin_config, schema);
    return {
      ...previous,
      ...settings,
      plugin_config: { settings, extract },
    };
  }
  const next: PipelineOptions = { ...previous };
  for (const key of Object.keys(properties)) {
    if (data[key] !== undefined) next[key] = data[key];
  }
  return next;
}

function configSettings(value: JsonValue | undefined): PipelineOptions {
  if (!isRecord(value) || !isRecord(value.settings)) return {};
  return { ...value.settings };
}

/**
 * The reader's saved plugin config when one exists, otherwise the plugin defaults.
 * Saved values win, including fields the user added. The plugin schema is only read.
 */
export function optionsForPlugin(
  descriptor: PipelineDescriptor | null | undefined,
  saved: PipelineOptions | null | undefined,
): PipelineOptions {
  const defaults = mergePipelineFieldValues(descriptor, undefined);
  if (!saved || !Object.keys(saved).length) return defaults;
  return {
    ...defaults,
    ...configSettings(saved.plugin_config),
    ...saved,
  };
}

/** What saving a plugin config writes: the form's current inputs, not the plugin schema. */
export function pluginConfigToSave(
  descriptor: PipelineDescriptor | null | undefined,
  values: PipelineOptions,
): PipelineOptions {
  const resolved = optionsForPlugin(descriptor, values);
  const schema = pluginInputsSchema(descriptor);
  if (!schema) return resolved;
  return optionsFromFormData(schema, formDataForSchema(schema, resolved), resolved);
}

export function serializePluginConfig(options: PipelineOptions): string {
  return `${JSON.stringify(options, null, 2)}\n`;
}

/** A saved plugin config is pipeline options. A plugin schema file is refused. */
export function parsePluginConfig(
  text: string,
): { ok: true; options: PipelineOptions } | { ok: false; error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, error: 'That file is not valid JSON.' };
  }
  if (!isRecord(parsed)) return { ok: false, error: 'A plugin config file must be a JSON object.' };
  if (typeof parsed.$schema === 'string' && isRecord(parsed.$defs)) {
    return { ok: false, error: 'That file is the plugin schema, not a saved plugin config.' };
  }
  if (
    parsed.plugin_config !== undefined
    || (!isRecord(parsed.settings) && !isRecord(parsed.extract) && !Array.isArray(parsed.attributes) && !Array.isArray(parsed.regions))
  ) {
    return { ok: true, options: parsed };
  }
  return { ok: true, options: { plugin_config: parsed } };
}

/** Parse a plugin config JSON file and resolve it against the active plugin's defaults. */
export function resolvePluginConfigFromFile(
  descriptor: PipelineDescriptor | null | undefined,
  text: string,
): { ok: true; options: PipelineOptions } | { ok: false; error: string } {
  const parsed = parsePluginConfig(text);
  if (!parsed.ok) return parsed;
  return { ok: true, options: optionsForPlugin(descriptor, parsed.options) };
}

export type InputSection = {
  name: string;
  title: string;
  hasArrays: boolean;
};

type InputsFormContext = {
  sections: InputSection[];
  activeSection: string;
  onSelectSection: (name: string) => void;
  pluginName: string;
  schemaDriven: boolean;
};

function resolveSchemaNode(root: RJSFSchema, node: RJSFSchema): RJSFSchema {
  const ref = typeof node.$ref === 'string' ? node.$ref : '';
  if (!ref.startsWith('#/')) return node;
  let current: unknown = root;
  for (const part of ref.slice(2).split('/')) {
    if (!current || typeof current !== 'object') return node;
    current = (current as Record<string, unknown>)[part];
  }
  return current && typeof current === 'object' && !Array.isArray(current) ? current as RJSFSchema : node;
}

function nodeHasArray(root: RJSFSchema, node: RJSFSchema, seen = new Set<string>()): boolean {
  const ref = typeof node.$ref === 'string' ? node.$ref : '';
  if (ref) {
    if (seen.has(ref)) return false;
    seen.add(ref);
  }
  const resolved = resolveSchemaNode(root, node);
  if (resolved.type === 'array' || resolved.items) return true;
  const properties = resolved.properties;
  if (!properties) return false;
  return Object.values(properties).some((child) => (
    Boolean(child) && typeof child === 'object' && !Array.isArray(child) && nodeHasArray(root, child as RJSFSchema, seen)
  ));
}

function isObjectSchemaNode(root: RJSFSchema, node: RJSFSchema): boolean {
  const resolved = resolveSchemaNode(root, node);
  return resolved.type === 'object' || Boolean(resolved.properties);
}

/** Top-level object properties become sections. A flat field list stays one form. */
export function inputSections(schema: RJSFSchema): InputSection[] {
  const properties = schema.properties ?? {};
  const sections: InputSection[] = [];
  for (const [name, node] of Object.entries(properties)) {
    if (!node || typeof node !== 'object' || Array.isArray(node)) continue;
    const property = node as RJSFSchema;
    if (!isObjectSchemaNode(schema, property)) continue;
    const resolved = resolveSchemaNode(schema, property);
    const title = typeof property.title === 'string' && property.title
      ? property.title
      : typeof resolved.title === 'string' && resolved.title
        ? resolved.title
        : name;
    sections.push({ name, title, hasArrays: nodeHasArray(schema, property) });
  }
  return sections.length >= 2 ? sections : [];
}

/** The section that holds lists is the primary workflow. Otherwise the last group. */
export function defaultInputSection(sections: InputSection[]): string {
  return sections.find((section) => section.hasArrays)?.name ?? sections[sections.length - 1]?.name ?? '';
}

const SUMMARY_KEYS = ['title', 'label', 'name'] as const;

/** Card title for one array item. Prefer a human title, then the stored name. */
export function inputItemSummary(value: unknown, fallback: string, index: number): string {
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (isRecord(value)) {
    for (const key of SUMMARY_KEYS) {
      const candidate = value[key];
      if (typeof candidate === 'string' && candidate.trim()) return candidate.trim();
    }
  }
  const name = fallback.trim() || 'Item';
  return `${name} ${index + 1}`;
}

/** Short type chip, such as string or enum, when the item stores one. */
export function inputItemKind(value: unknown): string {
  if (!isRecord(value)) return '';
  const kind = value.kind;
  if (typeof kind !== 'string') return '';
  const trimmed = kind.trim();
  return trimmed.length > 0 && trimmed.length <= 16 ? trimmed : '';
}

/** "Fields" becomes "Add field". A missing title stays "Add". */
export function addButtonLabel(title: string | undefined): string {
  const trimmed = title?.trim();
  if (!trimmed) return 'Add';
  const lower = trimmed.toLowerCase();
  const singular = lower.endsWith('s') && !lower.endsWith('ss') ? lower.slice(0, -1) : lower;
  return `Add ${singular}`;
}

function isObjectItem(schema: RJSFSchema | undefined): boolean {
  if (!schema || Array.isArray(schema)) return false;
  return schema.type === 'object' || Boolean(schema.properties);
}

type ArrayListContextValue = {
  openIndex: number | null;
  toggle: (index: number) => void;
  relocate: (from: number, to: number) => void;
  removeAt: (index: number) => void;
  items: unknown[];
};

const ArrayListContext = createContext<ArrayListContextValue | null>(null);

function InputsFieldTemplate(props: FieldTemplateProps) {
  if (props.hidden) return <div hidden>{props.children}</div>;
  const error = props.hideError || !props.rawErrors?.length ? null : (
    <p className="inputsError">{props.rawErrors[0]}</p>
  );
  if (!props.displayLabel) {
    return (
      <div className="inputsBare">
        {props.children}
        {error}
        {props.help}
      </div>
    );
  }
  return (
    <div className="inputsField">
      <label className="inputsLabel" htmlFor={props.id}>{props.label}</label>
      {props.description}
      {props.children}
      {error}
      {props.help}
    </div>
  );
}

function CheckboxWidget(props: WidgetProps) {
  return (
    <label className="inputsCheck" htmlFor={props.id}>
      <input
        id={props.id}
        type="checkbox"
        checked={props.value === true}
        disabled={props.disabled || props.readonly}
        autoFocus={props.autofocus}
        onChange={(event) => props.onChange(event.target.checked)}
      />
      <span>{props.label}</span>
    </label>
  );
}

function CompactObjectTemplate(props: ObjectFieldTemplateProps) {
  const visible = props.properties.filter((property) => !property.hidden);
  const context = props.registry.formContext as InputsFormContext | undefined;
  const sections = context?.sections ?? [];
  const path = props.fieldPathId.path;
  if (sections.length >= 2 && path.length === 0) {
    const active = sections.some((section) => section.name === context?.activeSection)
      ? context?.activeSection
      : defaultInputSection(sections);
    return (
      <div className="inputsTabs" id={props.fieldPathId.$id}>
        <div className="inputsTabList" role="tablist">
          {sections.map((section) => (
            <button
              key={section.name}
              type="button"
              role="tab"
              aria-selected={section.name === active}
              className={section.name === active ? 'inputsTab is-active' : 'inputsTab'}
              onClick={() => context?.onSelectSection(section.name)}
            >
              {section.title}
            </button>
          ))}
        </div>
        {visible.map((property) => {
          const section = sections.find((item) => item.name === property.name);
          const showExtractNote = Boolean(
            context?.schemaDriven && (property.name === 'extract' || section?.hasArrays),
          );
          const pluginLabel = context?.pluginName || 'this plugin';
          return (
            <div key={property.name} role="tabpanel" hidden={property.name !== active} className="inputsTabPanel">
              {showExtractNote ? (
                <p className="inputsExtractNote">
                  Plugin config entries below follow {pluginLabel}&apos;s schema — add, edit, reorder, or remove fields, sheets, and regions to configure what is extracted.
                </p>
              ) : null}
              {property.content}
            </div>
          );
        })}
      </div>
    );
  }
  const arrayItem = typeof path[path.length - 1] === 'number';
  const sectionName = path.length === 1 ? String(path[0]) : '';
  const isSection = sections.some((section) => section.name === sectionName);
  return (
    <div className="inputsStack" id={props.fieldPathId.$id}>
      {!arrayItem && !isSection && path.length > 0 && props.title ? (
        <div className="inputsGroupLabel">{props.title}</div>
      ) : null}
      {!arrayItem && props.description ? <div className="inputsHint">{props.description}</div> : null}
      {visible.map((property) => <div key={property.name}>{property.content}</div>)}
    </div>
  );
}

function InputsIconButton({
  label,
  disabled,
  danger = false,
  onClick,
  children,
}: {
  label: string;
  disabled?: boolean;
  danger?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className={danger ? 'inputsIconButton is-remove' : 'inputsIconButton'}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

function CompactArrayItemTemplate(props: ArrayFieldItemTemplateProps) {
  const list = useContext(ArrayListContext);
  const buttons = props.buttonsProps;
  const locked = Boolean(props.disabled || props.readonly || buttons.disabled || buttons.readonly);
  const objectItem = isObjectItem(props.schema);
  const summary = inputItemSummary(list?.items[props.index], props.schema.title || 'Item', props.index);
  const kind = inputItemKind(list?.items[props.index]);
  const open = !objectItem || !list || list.openIndex === props.index;
  const tools = props.hasToolbar ? (
    <div className="inputsArrayTools">
      <InputsIconButton
        label="Move up"
        disabled={locked || !buttons.hasMoveUp}
        onClick={() => { list?.relocate(props.index, props.index - 1); buttons.onMoveUpItem(); }}
      >
        <ChevronUp size={14} />
      </InputsIconButton>
      <InputsIconButton
        label="Move down"
        disabled={locked || !buttons.hasMoveDown}
        onClick={() => { list?.relocate(props.index, props.index + 1); buttons.onMoveDownItem(); }}
      >
        <ChevronDown size={14} />
      </InputsIconButton>
      {buttons.hasRemove ? (
        <InputsIconButton label="Remove" danger disabled={locked} onClick={() => { list?.removeAt(props.index); buttons.onRemoveItem(); }}>
          <X size={14} />
        </InputsIconButton>
      ) : null}
    </div>
  ) : null;
  if (!objectItem) {
    return (
      <div className="inputsPrimitive">
        <div className="inputsPrimitiveBody">{props.children}</div>
        {tools}
      </div>
    );
  }
  return (
    <div className={open ? 'inputsArrayItem is-open' : 'inputsArrayItem'}>
      <div className="inputsCardHead">
        <button
          type="button"
          className="inputsCardToggle"
          aria-expanded={open}
          title={summary}
          onClick={() => list?.toggle(props.index)}
        >
          <ChevronRight size={14} />
          <span className="inputsCardTitle">{summary}</span>
          {kind ? <span className="inputsCardMeta">{kind}</span> : null}
        </button>
        {tools}
      </div>
      <div className="inputsArrayBody" hidden={!open}>{props.children}</div>
    </div>
  );
}

function CompactArrayTemplate(props: ArrayFieldTemplateProps) {
  const items = Array.isArray(props.formData) ? props.formData as unknown[] : [];
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const [trackedLength, setTrackedLength] = useState(items.length);
  if (items.length !== trackedLength) {
    setTrackedLength(items.length);
    if (items.length > trackedLength) setOpenIndex(items.length - 1);
    else if (openIndex != null && openIndex >= items.length) setOpenIndex(items.length > 0 ? items.length - 1 : null);
  }
  const list: ArrayListContextValue = {
    openIndex,
    items,
    toggle: (index) => setOpenIndex((current) => (current === index ? null : index)),
    relocate: (from, to) => setOpenIndex((current) => (current === from ? to : current)),
    removeAt: (index) => setOpenIndex((current) => {
      if (current == null) return null;
      if (current === index) return null;
      if (current > index) return current - 1;
      return current;
    }),
  };
  return (
    <ArrayListContext.Provider value={list}>
      <fieldset className="inputsArray" id={props.fieldPathId.$id}>
        {props.title ? (
          <div className="inputsArrayHead">
            <legend>{props.title}</legend>
            <span className="inputsCount">{items.length}</span>
          </div>
        ) : null}
        <div className="inputsArrayList">{props.items}</div>
        {props.canAdd ? (
          <button type="button" className="inputsAdd" disabled={props.disabled || props.readonly} onClick={props.onAddClick}>
            <Plus size={13} />
            {addButtonLabel(props.title)}
          </button>
        ) : null}
      </fieldset>
    </ArrayListContext.Provider>
  );
}

export function InputsForm({
  descriptor,
  schema,
  values,
  disabled = false,
  headerSlot,
  onChange,
}: {
  descriptor?: PipelineDescriptor | null;
  schema?: RJSFSchema | null;
  values: PipelineOptions;
  disabled?: boolean;
  headerSlot?: ReactNode;
  onChange: (next: PipelineOptions) => void;
}) {
  const resolved = schema ?? pluginInputsSchema(descriptor);
  if (!resolved) {
    const notes = descriptor?.notes?.filter(Boolean) ?? [];
    if (!notes.length) return null;
    return <p className="sideMuted">{notes.join(' ')}</p>;
  }
  const { $schema: _dialect, ...formSchema } = resolved;
  const formData = formDataForSchema(resolved, values);
  const sections = inputSections(formSchema);
  const preferred = defaultInputSection(sections);
  const [selected, setSelected] = useState(preferred);
  const activeSection = sections.some((section) => section.name === selected) ? selected : preferred;
  const pluginName = descriptor?.label || descriptor?.spec || descriptor?.provider || '';
  const schemaDriven = hasDeclaredPluginSchema(descriptor);
  return (
    <div className={descriptor ? 'inputsForm has-config-sections' : 'inputsForm'}>
      {descriptor ? (
        <div className="inputsConfigBanner" role="region" aria-label="Plugin config editor">
          <div className="inputsConfigBannerHead">
            <span className="inputsConfigTitle">Plugin config editor</span>
            {pluginName ? <span className="inputsConfigPluginBadge">{pluginName}</span> : null}
          </div>
          <p className="inputsConfigSubtitle">
            {schemaDriven
              ? `Building the plugin config for ${pluginName}. Every field follows ${pluginName}'s declared schema.`
              : `Editing plugin config options for ${pluginName}, driven by ${pluginName}'s declared schema.`}
          </p>
        </div>
      ) : null}
      {headerSlot ? <div className="inputsConfigSourceSlot">{headerSlot}</div> : null}
      <div className={descriptor && sections.length < 2 ? 'inputsFlatPanel' : 'inputsFormBody'}>
        <Form
          schema={formSchema}
          validator={validator}
          formData={formData}
          disabled={disabled}
          liveValidate={false}
          noHtml5Validate
          idPrefix={descriptor?.spec || 'inputs'}
          formContext={{
            sections,
            activeSection,
            onSelectSection: setSelected,
            pluginName,
            schemaDriven,
          } satisfies InputsFormContext}
          widgets={{ CheckboxWidget }}
          templates={{
            FieldTemplate: InputsFieldTemplate,
            ObjectFieldTemplate: CompactObjectTemplate,
            ArrayFieldTemplate: CompactArrayTemplate,
            ArrayFieldItemTemplate: CompactArrayItemTemplate,
          }}
          onChange={(event) => {
            onChange(optionsFromFormData(resolved, event.formData as Record<string, JsonValue>, values));
          }}
        >
          <span />
        </Form>
      </div>
      {descriptor?.notes?.length ? <p className="sideMuted">{descriptor.notes.join(' ')}</p> : null}
    </div>
  );
}
