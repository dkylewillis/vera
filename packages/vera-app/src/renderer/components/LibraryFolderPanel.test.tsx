import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { PipelineDescriptor } from '../../shared/contracts';
import { LibraryFolderPanel, libraryPanelStatsFrom, type LibraryPanelStats } from './LibraryFolderPanel';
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
    expect(html).toContain('Pipeline');
    expect(html).not.toContain('Ingestion pipeline inputs');
    expect(html).toContain('PDFs here use');
    expect(html).toContain('Plans');
    expect(html).toContain('This folder sets it.');
    expect(html).toContain('Same as parent folder');
    expect(html).toContain('Save and sync');
    expect(html).not.toContain('Embedding');
    expect(html).not.toContain('Library stats');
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
        stats={{
          indexedDocuments: null,
          discoveredDocuments: null,
          skippedDocuments: null,
          pages: null,
          indexedChunks: null,
          sourceChunks: null,
          indexExists: null,
          indexFresh: null,
          indexBytes: null,
        }}
        onSavePipeline={() => undefined}
        onSaveEmbedding={() => undefined}
      />,
    );
    expect(html).toContain('Pipeline');
    expect(html).not.toContain('Ingestion pipeline inputs');
    expect(html).toContain('Library default');
    expect(html).toContain('Set by the library default.');
    expect(html).toContain('Embedding');
    expect(html).toContain('Save embedding');
    expect(html).toContain('Index status');
    expect(html).toContain('Totals show here once this library has been checked.');
  });

  it('draws library totals and names the pipeline options', () => {
    const html = renderToStaticMarkup(
      <LibraryFolderPanel
        rootPath="C:\\Jobs"
        folderPath="C:\\Jobs"
        pipelines={{
          ...pipelines,
          rules: [{ folder: '', parser: 'pymupdf', pipeline_options: { ocr_mode: 'auto' } }],
        }}
        descriptors={[{
          ...pymupdf,
          fields: [{ key: 'ocr_mode', label: 'OCR mode', type: 'string', default: 'auto' }],
        }]}
        pipelineConfigs={{}}
        embeddingProviders={['hashing']}
        embeddingDescriptors={[]}
        stats={sampleStats}
        onSavePipeline={() => undefined}
        onSaveEmbedding={() => undefined}
      />,
    );
    expect(html).toContain('aria-label="Library stats"');
    expect(html).toContain('>90<');
    expect(html).toContain('86 searchable');
    expect(html).toContain('2 skipped');
    expect(html).toContain('>12<');
    expect(html).toContain('>80%<');
    expect(html).toContain('80 of 100 chunks');
    expect(html).toContain('Fresh');
    expect(html).toContain('role="meter"');
    expect(html).toContain('86 of 90 documents searchable');
    expect(html).toContain('Ingestion pipeline inputs');
    expect(html).toContain('These settings belong to PyMuPDF');
    expect(html).toContain('OCR mode');
  });

  it('explains inherited pipeline options instead of offering edits', () => {
    const html = renderToStaticMarkup(
      <LibraryFolderPanel
        rootPath="C:\\Jobs"
        folderPath="C:\\Jobs\\Plans"
        pipelines={{ ...pipelines, rules: [] }}
        descriptors={[{
          ...pymupdf,
          fields: [{ key: 'ocr_mode', label: 'OCR mode', type: 'string', default: 'auto' }],
        }]}
        pipelineConfigs={{}}
        embeddingProviders={['hashing']}
        embeddingDescriptors={[]}
        stats={sampleStats}
        onSavePipeline={() => undefined}
        onSaveEmbedding={() => undefined}
      />,
    );
    expect(html).toContain('PyMuPDF is using these settings, set by the library default.');
    expect(html).toContain('Choose a pipeline for this folder to change them.');
    expect(html).not.toContain('Library stats');
  });
});

const sampleStats: LibraryPanelStats = {
  indexedDocuments: 86,
  discoveredDocuments: 90,
  skippedDocuments: 2,
  pages: 12,
  indexedChunks: 80,
  sourceChunks: 100,
  indexExists: true,
  indexFresh: true,
  indexBytes: 12000,
};

describe('libraryPanelStatsFrom', () => {
  it('prefers an inspect report for document counts and the index for coverage', () => {
    expect(libraryPanelStatsFrom(
      {
        directory: 'C:\\Jobs',
        index: 'C:\\Jobs\\.vera\\index',
        exists: true,
        fresh: false,
        reasons: [],
        file_count: 1,
        discovered: 2,
        skipped: 0,
        indexed_chunks: 80,
        source_chunks: 100,
        index_size_bytes: 12000,
      },
      { file_count: 86, discovered_file_count: 90, skipped: 2, pages: 12 },
    )).toMatchObject({
      indexedDocuments: 86,
      discoveredDocuments: 90,
      skippedDocuments: 2,
      pages: 12,
      indexedChunks: 80,
      sourceChunks: 100,
      indexExists: true,
      indexFresh: false,
      indexBytes: 12000,
    });
  });
});
