import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { FolderPipelineModal, type FolderPipelinePrompt } from './FolderPipelineModal';

const choices = [
  { spec: 'pymupdf', label: 'PyMuPDF', description: 'Default PDF pipeline', alsoReads: [] },
  { spec: 'plans', label: 'Plans', description: 'Drawing sets', alsoReads: [] },
];

function prompt(extra: Partial<FolderPipelinePrompt> = {}): FolderPipelinePrompt {
  return {
    title: 'How should this library convert PDFs?',
    subtitle: 'C:\\Jobs',
    choices,
    selected: 'pymupdf',
    saveLabel: 'Continue',
    cancelLabel: 'Use default',
    note: 'You can set inputs in the library panel.',
    ...extra,
  };
}

describe('FolderPipelineModal', () => {
  it('asks for the library pipeline and points inputs at the library panel', () => {
    const html = renderToStaticMarkup(
      <FolderPipelineModal prompt={prompt()} onSave={() => undefined} onCancel={() => undefined} />,
    );
    expect(html).toContain('How should this library convert PDFs?');
    expect(html).toContain('PyMuPDF');
    expect(html).toContain('Plans');
    expect(html).toContain('You can set inputs in the library panel.');
    expect(html).not.toContain('Different folders use a different pipeline');
  });
});
