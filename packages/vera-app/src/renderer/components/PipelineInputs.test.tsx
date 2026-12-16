import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { PipelineFieldDescriptor } from '../../shared/contracts';
import { PipelineInputs, usesSegmentedChoices } from './PipelineInputs';

const fields: PipelineFieldDescriptor[] = [
  {
    key: 'chunk_size',
    label: 'Chunk size',
    type: 'integer',
    default: 500,
    unit: 'words',
    minimum: 100,
    maximum: 3000,
    step: 50,
    description: 'Target size.',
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
    choices: [
      { value: 'eng', label: 'English (eng)' },
      { value: 'spa', label: 'Spanish (spa)' },
    ],
  },
  {
    key: 'ocr_download',
    label: 'Allow OCR language download',
    type: 'boolean',
    default: false,
  },
  {
    key: 'pdf_backend',
    label: 'PDF backend',
    type: 'enum',
    default: 'docling_parse',
    choices: [
      { value: 'docling_parse', label: 'docling-parse (default)' },
      { value: 'pypdfium2', label: 'pypdfium2 (low memory)' },
    ],
  },
];

describe('PipelineInputs', () => {
  it('keeps a short choice list as buttons and a long one as a menu', () => {
    expect(usesSegmentedChoices(fields[1])).toBe(true);
    expect(usesSegmentedChoices(fields[4])).toBe(false);
    const html = renderToStaticMarkup(
      <PipelineInputs fields={fields} values={{ chunk_size: 500, ocr_mode: 'auto', ocr_language: 'eng' }} onChange={() => undefined} />,
    );
    expect(html).toContain('>Chunking<');
    expect(html).toContain('>OCR<');
    expect(html).toContain('words');
    expect(html).toContain('aria-label="Decrease Chunk size"');
    expect(html).toContain('aria-label="Chunk size range"');
    expect(html).toContain('role="radiogroup"');
    expect(html).toContain('>Auto<');
    expect(html).toContain('role="switch"');
    expect(html).toContain('aria-label="OCR language"');
    expect(html).toContain('aria-label="PDF backend"');
    expect(html).toContain('Custom…');
    const backend = html.slice(html.indexOf('aria-label="PDF backend"'));
    expect(backend.includes('role="radiogroup"')).toBe(false);
  });

  it('hides range sliders when read-only and marks values that differ from defaults', () => {
    const html = renderToStaticMarkup(
      <PipelineInputs
        fields={fields}
        values={{ chunk_size: 800, ocr_mode: 'auto', ocr_language: 'eng' }}
        disabled
        onChange={() => undefined}
      />,
    );
    expect(html).not.toContain('aria-label="Chunk size range"');
    expect(html).toContain('value="800"');
    expect(html).toContain('Custom');
  });

  it('turns the other OCR settings off when OCR mode is off', () => {
    const html = renderToStaticMarkup(
      <PipelineInputs fields={fields} values={{ ocr_mode: 'off', ocr_language: 'eng' }} onChange={() => undefined} />,
    );
    const language = html.slice(html.indexOf('aria-label="OCR language"'), html.indexOf('aria-label="PDF backend"'));
    expect(language).toContain('disabled=""');
    const mode = html.slice(html.indexOf('role="radiogroup"'), html.indexOf('aria-label="OCR language"'));
    expect(mode).not.toContain('disabled=""');
  });

  it('shows a text field when the language is a custom code', () => {
    const html = renderToStaticMarkup(
      <PipelineInputs fields={fields} values={{ ocr_language: 'eng+spa' }} onChange={() => undefined} />,
    );
    expect(html).toContain('value="eng+spa"');
    expect(html).toContain('aria-label="OCR language custom value"');
  });
});
