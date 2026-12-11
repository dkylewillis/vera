import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { PipelineDescriptor } from '../../shared/contracts';
import { LibraryFolderPanel } from './LibraryFolderPanel';
import type { LibraryPipelines } from '../lib/libraryPipelines';

const pymupdf: PipelineDescriptor = {
  provider: 'pymupdf',
  variant: '',
  spec: 'pymupdf',
  label: 'PyMuPDF',
  description: 'Reports and specs',
  installed: true,
  capabilities: { source_formats: ['pdf'] },
  fields: [],
};

const plans: PipelineDescriptor = {
  ...pymupdf,
  provider: 'plans',
  spec: 'plans',
  label: 'Plans',
  description: 'Drawing sets',
};

const pipelines: LibraryPipelines = {
  directory: 'C:\\Jobs',
  parser: null,
  model: 'hashing',
  embedder_options: {},
  rules: [{ folder: 'Plans', parser: 'plans', pipeline_options: { vlm_model: 'sheet' } }],
};

describe('LibraryFolderPanel', () => {
  it('shows the pipeline this folder uses and where it was set', () => {
    const html = renderToStaticMarkup(
      <LibraryFolderPanel
        rootPath="C:\\Jobs"
        folderPath="C:\\Jobs\\Plans"
        pipelines={pipelines}
        descriptors={[pymupdf, plans]}
        pipelineConfigs={{}}
        embeddingProviders={['hashing']}
        embeddingDescriptors={[]}
        onSavePipeline={() => undefined}
        onSaveEmbedding={() => undefined}
      />,
    );
    expect(html).toContain('PDFs here use');
    expect(html).toContain('Plans');
    expect(html).toContain('This folder sets it.');
    expect(html).toContain('Same as parent folder');
    expect(html).toContain('Save and sync');
    expect(html).not.toContain('Embedding');
  });

  it('includes the embedding model and index on the library root', () => {
    const html = renderToStaticMarkup(
      <LibraryFolderPanel
        rootPath="C:\\Jobs"
        folderPath="C:\\Jobs"
        pipelines={{ ...pipelines, rules: [] }}
        descriptors={[pymupdf, plans]}
        pipelineConfigs={{}}
        embeddingProviders={['hashing']}
        embeddingDescriptors={[]}
        indexDetails={<p>Index status</p>}
        onSavePipeline={() => undefined}
        onSaveEmbedding={() => undefined}
      />,
    );
    expect(html).toContain('Library default');
    expect(html).toContain('Set by the library default.');
    expect(html).toContain('Embedding');
    expect(html).toContain('Save embedding');
    expect(html).toContain('Index status');
  });
});
