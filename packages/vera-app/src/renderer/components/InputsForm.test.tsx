import type { RJSFSchema } from '@rjsf/utils';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { PipelineDescriptor } from '../../shared/contracts';
import { addButtonLabel, defaultInputSection, formDataForSchema, inputItemKind, inputItemSummary, inputSections, InputsForm, mergePipelineFieldValues, optionsForPlugin, optionsFromFormData, parsePluginConfig, pluginConfigToSave, pluginInputsSchema, resolvePluginConfigFromFile, serializePluginConfig } from './InputsForm';

const pymupdfDescriptor: PipelineDescriptor = {
  provider: 'pymupdf',
  variant: '',
  spec: 'pymupdf',
  label: 'pymupdf',
  description: 'Built-in',
  installed: true,
  capabilities: {},
  fields: [
    {
      key: 'chunk_size',
      label: 'Chunk size',
      type: 'integer',
      default: 500,
      unit: 'words',
      minimum: 100,
      maximum: 3000,
      step: 50,
    },
    {
      key: 'overlap',
      label: 'Overlap',
      type: 'integer',
      default: 75,
      unit: 'words',
    },
    {
      key: 'ocr_mode',
      label: 'OCR mode',
      type: 'enum',
      default: 'auto',
      choices: [
        { value: 'auto', label: 'Auto' },
        { value: 'off', label: 'Off' },
        { value: 'force', label: 'Force' },
      ],
    },
    {
      key: 'ocr_language',
      label: 'OCR language',
      type: 'enum',
      default: 'eng',
      allow_custom: true,
      placeholder: 'eng',
      choices: [
        { value: 'eng', label: 'English (eng)' },
        { value: 'spa', label: 'Spanish (spa)' },
        { value: 'fra', label: 'French (fra)' },
      ],
    },
  ],
};

const doclingDescriptor: PipelineDescriptor = {
  provider: 'docling',
  variant: 'hybrid',
  spec: 'docling',
  label: 'docling',
  description: 'Docling',
  installed: true,
  capabilities: { overlap_supported: false, ocr_dpi_supported: false },
  fields: [
    {
      key: 'chunk_size',
      label: 'Chunk size',
      type: 'integer',
      default: 500,
      unit: 'tokens',
    },
    {
      key: 'ocr_language',
      label: 'OCR language',
      type: 'string',
      default: 'en',
      placeholder: 'en',
    },
  ],
  notes: ['Overlap is not applied by Docling HybridChunker.'],
};

const plansheetSchema = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  title: 'Plansheet inputs',
  type: 'object',
  properties: {
    settings: { $ref: '#/$defs/settings' },
    extract: { $ref: '#/$defs/extract' },
  },
  $defs: {
    settings: {
      type: 'object',
      title: 'Settings',
      properties: {
        vlm_model: { type: 'string', title: 'Default vision model', default: 'google/gemini-3-flash-preview' },
        vlm_backend: { type: 'string', title: 'Vision backend', enum: ['openai_compatible', 'ollama'], default: 'openai_compatible' },
        vlm_base_url: { type: 'string', title: 'Vision base URL', default: 'https://openrouter.ai/api/v1' },
        tile_px: { type: 'integer', title: 'Sheet image size', default: 2048 },
        layout_dpi: { type: 'integer', title: 'Layout render DPI', default: 72 },
        crop_dpi: { type: 'integer', title: 'Detail crop DPI', default: 150 },
        ocr_dpi: { type: 'integer', title: 'Drawn-text OCR DPI', default: 200 },
      },
    },
    fieldCard: {
      type: 'object',
      title: 'Field',
      properties: {
        name: { type: 'string', title: 'Name' },
        kind: { type: 'string', title: 'Kind', enum: ['string', 'number', 'enum'] },
        hint: { type: 'string', title: 'What to look for' },
        embed: { type: 'boolean', title: 'Include the value in search text' },
      },
      required: ['name', 'kind', 'hint', 'embed'],
    },
    regionCard: {
      type: 'object',
      title: 'Region',
      properties: {
        name: { type: 'string', title: 'Name' },
        hint: { type: 'string', title: 'What it is' },
        crop: { type: 'boolean', title: 'Keep an image of this region' },
      },
    },
    extract: {
      type: 'object',
      title: 'Extract',
      properties: {
        fields: {
          type: 'array',
          title: 'Fields',
          items: { $ref: '#/$defs/fieldCard' },
          default: [
            { name: 'cd_sheet_number', title: 'Sheet number', kind: 'string', hint: 'Sheet id.', embed: false, scope: 'region' },
            { name: 'scale', title: 'Scale', kind: 'string', hint: 'Drawing scale.', embed: false, scope: 'region' },
            { name: 'cd_sheet_title', title: 'Title', kind: 'string', hint: 'Sheet title.', embed: false, scope: 'region' },
          ],
        },
        regions: {
          type: 'array',
          title: 'Regions',
          items: { $ref: '#/$defs/regionCard' },
          default: [{ name: 'detail', hint: 'A detail drawing.', crop: true }],
        },
      },
    },
  },
} as unknown as Record<string, import('../../shared/contracts').JsonValue>;

const plansheetDescriptor: PipelineDescriptor = {
  provider: 'plansheet',
  variant: '',
  spec: 'plansheet',
  label: 'plansheet',
  description: 'Plansheet',
  installed: true,
  capabilities: { extraction_supported: true, extraction_regions_supported: true },
  fields: [],
  extraction_templates: [
    { id: 'construction', label: 'Construction plan set', manifest: plansheetSchema },
  ],
};

describe('InputsForm', () => {
  it('merges saved values over descriptor defaults', () => {
    expect(mergePipelineFieldValues(pymupdfDescriptor, { chunk_size: 800 })).toEqual({
      chunk_size: 800,
      overlap: 75,
      ocr_mode: 'auto',
      ocr_language: 'eng',
    });
  });

  it('renders descriptor fields from generated JSON Schema with a plugin config editor header', () => {
    const html = renderToStaticMarkup(
      <InputsForm
        descriptor={pymupdfDescriptor}
        values={mergePipelineFieldValues(pymupdfDescriptor, {})}
        onChange={() => undefined}
      />,
    );
    expect(html).toContain('Plugin config editor');
    expect(html).toContain('>pymupdf<');
    expect(html).toContain('Editing plugin config options for pymupdf');
    expect(html).toContain('declared schema');
    expect(html).not.toContain('Plugin config entries below');
    expect(html).toContain('Chunk size (words)');
    expect(html).toContain('Overlap (words)');
    expect(html).not.toContain('role="tablist"');
    expect(html).not.toContain('aria-expanded');
    expect(html).toContain('OCR mode');
    expect(html).toContain('OCR language');
    expect(html).toContain('value="500"');
    expect(html).toContain('value="75"');
  });

  it('omits the plugin config editor banner when rendering a standalone schema without a descriptor', () => {
    const html = renderToStaticMarkup(
      <InputsForm
        schema={{ type: 'object', properties: { batch_size: { type: 'integer', title: 'Batch size' } } }}
        values={{ batch_size: 32 }}
        onChange={() => undefined}
      />,
    );
    expect(html).not.toContain('Plugin config editor');
    expect(html).toContain('Batch size');
  });

  it('keeps a custom OCR language string in the schema form', () => {
    const html = renderToStaticMarkup(
      <InputsForm
        descriptor={pymupdfDescriptor}
        values={mergePipelineFieldValues(pymupdfDescriptor, { ocr_language: 'eng+spa' })}
        onChange={() => undefined}
      />,
    );
    expect(html).toContain('value="eng+spa"');
  });

  it('omits overlap for Docling and shows notes', () => {
    const html = renderToStaticMarkup(
      <InputsForm
        descriptor={doclingDescriptor}
        values={mergePipelineFieldValues(doclingDescriptor, {})}
        onChange={() => undefined}
      />,
    );
    expect(html).toContain('Chunk size (tokens)');
    expect(html).not.toContain('Overlap (words)');
    expect(html).toContain('Overlap is not applied by Docling HybridChunker.');
  });

  it('renders plansheet settings and extract cards from the plugin schema', () => {
    const schema = pluginInputsSchema(plansheetDescriptor);
    expect(schema?.title).toBe('Plansheet inputs');
    const formData = formDataForSchema(schema!, {});
    expect(formData.settings).toMatchObject({ vlm_model: 'google/gemini-3-flash-preview', tile_px: 2048 });
    const extract = formData.extract as { fields: { title: string }[] };
    expect(extract.fields.map((field) => field.title)).toEqual(['Sheet number', 'Scale', 'Title']);
    const sections = inputSections(schema!);
    expect(sections.map((section) => section.name)).toEqual(['settings', 'extract']);
    expect(defaultInputSection(sections)).toBe('extract');
    const html = renderToStaticMarkup(
      <InputsForm descriptor={plansheetDescriptor} values={{}} onChange={() => undefined} />,
    );
    expect(html).toContain('Plugin config editor');
    expect(html).toContain('>plansheet<');
    expect(html).toContain('Building the plugin config for plansheet.');
    expect(html).toContain('declared schema');
    expect(html).toContain('role="tablist"');
    expect(html).toMatch(/aria-selected="false"[^>]*>Settings</);
    expect(html).toMatch(/aria-selected="true"[^>]*>Extract</);
    const hiddenPanel = html.slice(html.indexOf('hidden=""'), html.lastIndexOf('role="tabpanel"'));
    expect(hiddenPanel).toContain('Default vision model');
    expect(hiddenPanel).toContain('Layout render DPI');
    const extractPanel = html.slice(html.lastIndexOf('role="tabpanel"'));
    expect(extractPanel).toContain('Plugin config entries below follow plansheet');
    expect(extractPanel).toContain('add, edit, reorder, or remove fields, sheets, and regions');
    expect(extractPanel).toContain('What to look for');
    expect(html).toContain('Include the value in search text');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('>Sheet number<');
    expect(html).toContain('Add field');
    expect(html).toContain('Add region');
    expect(html).toContain('aria-label="Remove"');
    expect(html).toContain('value="cd_sheet_number"');
    expect(html).toContain('value="scale"');
    expect(html).toContain('value="cd_sheet_title"');
    const saved = optionsFromFormData(schema!, formData, {});
    expect(saved.vlm_model).toBe('google/gemini-3-flash-preview');
    expect(saved.plugin_config).toMatchObject({
      settings: { vlm_model: 'google/gemini-3-flash-preview' },
      extract: { fields: extract.fields },
    });
  });

  it('loads a saved plugin config for the plugin and otherwise uses the plugin default', () => {
    const shipped = JSON.stringify(plansheetDescriptor.extraction_templates?.[0]?.manifest);
    expect(optionsForPlugin(plansheetDescriptor, undefined)).toEqual({});
    expect(optionsForPlugin(pymupdfDescriptor, undefined).chunk_size).toBe(500);
    const saved = pluginConfigToSave(plansheetDescriptor, {
      vlm_model: 'local/model',
      plugin_config: {
        settings: { vlm_model: 'local/model' },
        extract: {
          fields: [{ name: 'city', title: 'City', kind: 'string', hint: 'City.', embed: false }],
          regions: [],
        },
      },
    });
    expect(saved.vlm_model).toBe('local/model');
    const extract = (saved.plugin_config as { extract: { fields: { name: string }[] } }).extract;
    expect(extract.fields.map((field) => field.name)).toEqual(['city']);
    expect(JSON.stringify(plansheetDescriptor.extraction_templates?.[0]?.manifest)).toBe(shipped);
    const loaded = optionsForPlugin(plansheetDescriptor, saved);
    expect(loaded.vlm_model).toBe('local/model');
    expect(optionsForPlugin(pymupdfDescriptor, { chunk_size: 800 }).chunk_size).toBe(800);
    expect(optionsForPlugin(pymupdfDescriptor, { chunk_size: 800 }).overlap).toBe(75);
  });

  it('reads a saved plugin config file and refuses the plugin schema', () => {
    const saved = pluginConfigToSave(plansheetDescriptor, {
      plugin_config: {
        extract: {
          fields: [{ name: 'city', title: 'City', kind: 'string', hint: 'City.', embed: false }],
          regions: [],
        },
      },
    });
    const parsed = parsePluginConfig(serializePluginConfig(saved));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.options.vlm_model).toBe('google/gemini-3-flash-preview');
    const wrapped = parsePluginConfig(JSON.stringify({
      settings: { vlm_model: 'local/model' },
      extract: { fields: [], regions: [] },
    }));
    expect(wrapped.ok).toBe(true);
    if (wrapped.ok) {
      expect(optionsForPlugin(plansheetDescriptor, wrapped.options).vlm_model).toBe('local/model');
    }
    const resolved = resolvePluginConfigFromFile(
      plansheetDescriptor,
      JSON.stringify({ settings: { vlm_model: 'attached/model' }, extract: { fields: [], regions: [] } }),
    );
    expect(resolved.ok).toBe(true);
    if (resolved.ok) {
      expect(resolved.options.vlm_model).toBe('attached/model');
      expect(resolved.options.plugin_config).toEqual({
        settings: { vlm_model: 'attached/model' },
        extract: { fields: [], regions: [] },
      });
    }
    const schemaFile = parsePluginConfig(JSON.stringify(plansheetSchema));
    expect(schemaFile).toEqual({ ok: false, error: 'That file is the plugin schema, not a saved plugin config.' });
    expect(parsePluginConfig('{')).toEqual({ ok: false, error: 'That file is not valid JSON.' });
    expect(JSON.stringify(plansheetDescriptor.extraction_templates?.[0]?.manifest)).toBe(JSON.stringify(plansheetSchema));
  });

  it('names a card from its title and a list button from the array title', () => {
    expect(inputItemSummary({ title: 'Sheet number', name: 'cd_sheet_number' }, 'Field', 0)).toBe('Sheet number');
    expect(inputItemSummary({ name: 'city' }, 'Field', 2)).toBe('city');
    expect(inputItemSummary({}, 'Field', 0)).toBe('Field 1');
    expect(inputItemKind({ kind: 'enum' })).toBe('enum');
    expect(inputItemKind({ kind: 'a much longer kind name' })).toBe('');
    expect(addButtonLabel('Fields')).toBe('Add field');
    expect(addButtonLabel(undefined)).toBe('Add');
  });

  it('opens the list section for any plugin schema with two object groups', () => {
    const schema = {
      type: 'object',
      properties: {
        reader: { type: 'object', title: 'Reader', properties: { dpi: { type: 'integer' } } },
        records: {
          type: 'object',
          title: 'Records',
          properties: { rows: { type: 'array', items: { type: 'string' } } },
        },
      },
    } as const;
    const sections = inputSections(schema);
    expect(sections.map((section) => section.title)).toEqual(['Reader', 'Records']);
    expect(defaultInputSection(sections)).toBe('records');
  });

  it('wraps a flat saved extract under document when the schema is hierarchical', () => {
    const schema = {
      type: 'object',
      properties: {
        settings: { $ref: '#/$defs/settings' },
        extract: { $ref: '#/$defs/extract' },
      },
      $defs: {
        settings: { type: 'object', properties: {} },
        extract: {
          type: 'object',
          properties: {
            document: { type: 'object', default: { fields: [], sheets: [] } },
          },
        },
      },
    } as RJSFSchema;
    const form = formDataForSchema(schema, {
      plugin_config: {
        settings: {},
        extract: {
          fields: [
            { name: 'city', scope: 'set' },
            { name: 'scale', scope: 'region' },
          ],
          regions: [{ name: 'detail' }],
        },
      },
    });
    const document = (form.extract as { document: { fields: { name: string; scope: string }[]; sheets: { fields: { name: string }[]; regions: { name: string }[] }[] } }).document;
    expect(document.fields.map((field) => field.name)).toEqual(['city']);
    expect(document.fields[0]?.scope).toBe('document');
    expect(document.sheets[0]?.fields.map((field) => field.name)).toEqual(['scale']);
    expect(document.sheets[0]?.regions.map((region) => region.name)).toEqual(['detail']);
  });
});
