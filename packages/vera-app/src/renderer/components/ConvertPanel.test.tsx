import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { JsonValue, PipelineDescriptor } from '../../shared/contracts';
import { ConvertPanel } from './ConvertPanel';

const visionSchema = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  title: 'Vision inputs',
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
      },
    },
    fieldCard: {
      type: 'object',
      title: 'Field',
      properties: {
        name: { type: 'string', title: 'Name' },
        title: { type: 'string', title: 'Label' },
        kind: { type: 'string', title: 'Kind', enum: ['string', 'number', 'enum'] },
        hint: { type: 'string', title: 'What to look for' },
        embed: { type: 'boolean', title: 'Include the value in search text' },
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
          default: [{ name: 'city', title: 'City', kind: 'string', hint: 'Site city.', embed: false }],
        },
      },
    },
  },
} as unknown as Record<string, JsonValue>;

const visionDescriptor: PipelineDescriptor = {
  provider: 'vision',
  variant: '',
  spec: 'vision',
  label: 'Vision',
  description: 'Vision reader',
  installed: true,
  capabilities: { source_formats: ['pdf'], extraction_supported: true },
  fields: [],
  extraction_templates: [
    { id: 'construction', label: 'Construction', manifest: visionSchema },
  ],
};

function renderPanel(overrides: Partial<Parameters<typeof ConvertPanel>[0]> = {}): string {
  return renderToStaticMarkup(
    <ConvertPanel
      convertMode="selected"
      selectedPdfs={[]}
      batchDirectory=""
      batchRecursive
      batchOverwrite={false}
      storeOriginal
      embeddingModel="sentence-transformers:all-MiniLM-L6-v2"
      embeddingProviders={['sentence-transformers']}
      embeddingDescriptors={[]}
      embedderOptions={{}}
      ingestPipeline="vision"
      ingestPipelineDescriptors={[visionDescriptor]}
      pipelineOptions={{}}
      libraryModel={null}
      busy={false}
      convertLocked={false}
      conversionInProgress={false}
      reconvertBusy={false}
      reconvertNotice={null}
      conversionStatus={null}
      conversionError={null}
      batchConvertResult={null}
      onSelectedPdfsChange={() => undefined}
      onBatchDirectoryChange={() => undefined}
      onBatchRecursiveChange={() => undefined}
      onBatchOverwriteChange={() => undefined}
      onStoreOriginalChange={() => undefined}
      onEmbeddingModelChange={() => undefined}
      onSaveEmbeddingModel={() => undefined}
      onSaveEmbedderOptions={() => undefined}
      onSaveIngestPipeline={() => undefined}
      onSavePipelineOptions={() => undefined}
      onAttachPluginConfig={() => undefined}
      onDetachPluginConfig={() => undefined}
      onReloadPluginConfig={() => undefined}
      onChoosePdfs={() => undefined}
      onChooseDirectory={() => undefined}
      onToggleSelectedPdf={() => undefined}
      onConvert={() => undefined}
      onSkip={() => undefined}
      onStop={() => undefined}
      {...overrides}
    />,
  );
}

describe('ConvertPanel plugin config attachment', () => {
  it('offers Attach plugin config and Save plugin config inside the plugin config editor when unattached', () => {
    const html = renderPanel();
    expect(html).toContain('Plugin config editor');
    expect(html).toContain('>Vision<');
    expect(html).toContain('Config source');
    expect(html).toContain('App settings');
    expect(html).toContain('Building the plugin config for Vision.');
    expect(html).toContain('Plugin config entries below follow Vision');
    expect(html).toContain('Attach plugin config');
    expect(html).toContain('Save plugin config');
    expect(html).not.toContain('live plugin config');
    expect(html).not.toContain('Detach plugin config file');
    expect(html.toLowerCase()).not.toContain('template');
    expect(html.toLowerCase()).not.toContain('extraction manifest');
  });

  it('shows the attached plugin config file as live source of truth and renders its fields', () => {
    const html = renderPanel({
      attachedPluginConfigPath: 'C:\\configs\\site-fields.json',
      pipelineOptions: {
        vlm_model: 'attached/model',
        plugin_config: {
          settings: { vlm_model: 'attached/model' },
          extract: {
            fields: [
              { name: 'parcel_id', title: 'Parcel ID', kind: 'string', hint: 'Parcel number.', embed: true },
            ],
            regions: [],
          },
        },
      },
    });
    expect(html).toContain('Plugin config editor');
    expect(html).toContain('>Vision<');
    expect(html).toContain('Config source');
    expect(html).toContain('Attached file');
    expect(html).toContain('site-fields.json');
    expect(html).toContain('live plugin config');
    expect(html).toContain('Change plugin config');
    expect(html).toContain('Reload');
    expect(html).toContain('Save plugin config as');
    expect(html).toContain('Detach plugin config file');
    expect(html).toContain('Form edits save directly to site-fields.json.');
    expect(html).toContain('Parcel ID');
    expect(html).toContain('value="parcel_id"');
  });

  it('renders the simpler plugin config editor header for flat plugins synthesized from fields', () => {
    const pymupdfDescriptor: PipelineDescriptor = {
      provider: 'pymupdf',
      variant: '',
      spec: 'pymupdf',
      label: 'PyMuPDF',
      description: 'Built-in PDF reader',
      installed: true,
      capabilities: { source_formats: ['pdf'] },
      fields: [
        { key: 'chunk_size', label: 'Chunk size', type: 'integer', default: 500, unit: 'words' },
      ],
    };
    const html = renderPanel({
      ingestPipeline: 'pymupdf',
      ingestPipelineDescriptors: [pymupdfDescriptor],
      pipelineOptions: { chunk_size: 500 },
    });
    expect(html).toContain('Plugin config editor');
    expect(html).toContain('>PyMuPDF<');
    expect(html).toContain('Editing plugin config options for PyMuPDF');
    expect(html).not.toContain('Plugin config entries below');
  });
});
