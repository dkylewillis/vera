import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { AgentServiceStatus, PipelineDescriptor } from '../../shared/contracts';
import { buildExplorerTree } from '../lib/explorer';
import type { LibraryHealth } from '../lib/libraryHealth';
import type { LibraryPipelines } from '../lib/libraryPipelines';
import type { FolderEntry } from '../types';
import { LibraryFolderPanel, libraryPanelStatsFrom, type LibraryPanelStats } from './LibraryFolderPanel';
import { libraryAgentSummary, shareLibraryServiceUpdate } from './LibraryAgentAccessTab';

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

const sampleStats: LibraryPanelStats = {
  indexedDocuments: 86,
  discoveredDocuments: 90,
  skippedDocuments: 2,
  pages: 1200,
  indexedChunks: 800,
  sourceChunks: 1000,
  indexExists: true,
  indexFresh: true,
  indexBytes: 12000,
};

const sampleTree = buildExplorerTree<FolderEntry>({
  path: 'C:\\Jobs',
  name: 'Jobs',
  entries: [
    { name: 'Manual.pdf', path: 'C:\\Jobs\\Manual.pdf', relativePath: 'Manual.pdf', type: 'pdf' },
    { name: 'Manual.pdf.vera', path: 'C:\\Jobs\\.vera\\archives\\Manual.pdf.vera', relativePath: 'Manual.pdf.vera', type: 'vera' },
    { name: 'Sheet1.pdf', path: 'C:\\Jobs\\Plans\\Sheet1.pdf', relativePath: 'Plans/Sheet1.pdf', type: 'pdf' },
    { name: 'Sheet1.pdf.vera', path: 'C:\\Jobs\\.vera\\archives\\Plans\\Sheet1.pdf.vera', relativePath: 'Plans/Sheet1.pdf.vera', type: 'vera' },
    { name: 'Notes.md', path: 'C:\\Jobs\\Plans\\Notes.md', relativePath: 'Plans/Notes.md', type: 'md' },
  ],
});

const sampleAgentStatus: AgentServiceStatus = {
  state: 'running',
  enabled: true,
  libraryRoots: ['C:\\Jobs'],
  libraryNames: { 'C:\\Jobs': 'JobsLib' },
  port: 41932,
  url: 'http://127.0.0.1:41932/mcp',
  connectFile: '',
  command: 'vera',
  args: ['mcp'],
  token: 'tok',
  message: 'Ready',
  portChanged: false,
  cloudEnabled: true,
  cloud: {
    state: 'connected',
    message: 'Connected',
    connectorUrl: 'https://relay.vera.app/mcp/test',
    device: { id: 'dev1', name: 'Work-Laptop' },
    routing: { mode: 'auto' },
    current: 'dev1',
    devices: [],
  },
  snippets: {
    http: '{"url":"http://127.0.0.1:41932/mcp"}',
    stdio: '{"command":"vera-mcp"}',
    note: '',
  },
};

describe('LibraryFolderPanel (Three-tab Library Hub)', () => {
  it('renders the Overview tab by default with summary stats, agent status, subfolders, and attention items', () => {
    const attentionHealth: LibraryHealth = {
      state: 'attention',
      label: 'Needs attention (1)',
      title: 'Needs attention (1)',
      items: [
        {
          kind: 'failedFile',
          text: 'Scan.pdf',
          detail: 'No text found after OCR',
          path: 'C:\\Jobs\\Plans\\Scan.pdf',
          actions: ['retry', 'convertWithOptions'],
        },
      ],
    };

    const html = renderToStaticMarkup(
      <LibraryFolderPanel
        rootPath={'C:\\Jobs'}
        folderPath={'C:\\Jobs'}
        pipelines={pipelines}
        descriptors={[pymupdf, plans]}
        pipelineConfigs={{}}
        embeddingProviders={['hashing']}
        embeddingDescriptors={[]}
        stats={sampleStats}
        health={attentionHealth}
        folderTree={sampleTree}
        agentStatus={sampleAgentStatus}
        onSavePipeline={() => undefined}
        onSaveEmbedding={() => undefined}
        onSync={() => undefined}
        onHealthAction={() => undefined}
      />,
    );

    expect(html).toContain('role="tablist"');
    expect(html).toContain('Overview');
    expect(html).toContain('Agent Access');
    expect(html).toContain('Processing');
    expect(html).toContain('Needs attention (1)');
    expect(html).toContain('Scan.pdf');
    expect(html).toContain('Retry');
    expect(html).toContain('>90<');
    expect(html).toContain('86 searchable');
    expect(html).toContain('1,200');
    expect(html).toContain('Cloud &amp; Local AI Agents On');
    expect(html).toContain('JobsLib');
    expect(html).toContain('Folders &amp; overrides');
    expect(html).toContain('Plans');
    expect(html).toContain('1 folder override');
    expect(html).not.toContain('Save &amp; Sync');
  });

  it('renders breadcrumbs and subfolder files on Overview for a subfolder', () => {
    const html = renderToStaticMarkup(
      <LibraryFolderPanel
        rootPath={'C:\\Jobs'}
        folderPath={'C:\\Jobs\\Plans'}
        pipelines={pipelines}
        descriptors={[pymupdf, plans]}
        pipelineConfigs={{}}
        embeddingProviders={['hashing']}
        embeddingDescriptors={[]}
        folderTree={sampleTree}
        agentStatus={sampleAgentStatus}
        onSavePipeline={() => undefined}
        onSaveEmbedding={() => undefined}
        onNavigateFolder={() => undefined}
      />,
    );

    expect(html).toContain('aria-label="Folder breadcrumb"');
    expect(html).toContain('Jobs');
    expect(html).toContain('Plans');
    expect(html).toContain('Folder override');
    expect(html).toContain('Files in Plans');
    expect(html).toContain('Sheet1');
    expect(html).toContain('Notes.md');
  });

  it('renders only the per-library share control, alias input, and Settings guidance on the Agent Access tab', () => {
    const html = renderToStaticMarkup(
      <LibraryFolderPanel
        rootPath={'C:\\Jobs'}
        folderPath={'C:\\Jobs'}
        pipelines={pipelines}
        descriptors={[pymupdf, plans]}
        pipelineConfigs={{}}
        embeddingProviders={['hashing']}
        embeddingDescriptors={[]}
        initialTab="agents"
        agentStatus={sampleAgentStatus}
        onSavePipeline={() => undefined}
        onSaveEmbedding={() => undefined}
        onOpenAgentSettings={() => undefined}
      />,
    );

    expect(html).toContain('Library Agent Access');
    expect(html).toContain('Share this library with AI agents');
    expect(html).toContain('Short name for AI agents');
    expect(html).toContain('JobsLib');
    expect(html).toContain('Settings → Agent Access');
    expect(html).toContain('Open Agent Access settings…');
    expect(html).not.toContain('aria-label="Allow Cloud Agents"');
    expect(html).not.toContain('aria-label="Allow apps on this computer (MCP)"');
  });

  it('shows inherited sharing context on the Agent Access tab for a subfolder', () => {
    const html = renderToStaticMarkup(
      <LibraryFolderPanel
        rootPath={'C:\\Jobs'}
        folderPath={'C:\\Jobs\\Plans'}
        pipelines={pipelines}
        descriptors={[pymupdf, plans]}
        pipelineConfigs={{}}
        embeddingProviders={['hashing']}
        embeddingDescriptors={[]}
        initialTab="agents"
        agentStatus={sampleAgentStatus}
        onSavePipeline={() => undefined}
        onSaveEmbedding={() => undefined}
        onNavigateFolder={() => undefined}
      />,
    );

    expect(html).toContain('Inherited from Jobs');
    expect(html).toContain('Plans/**');
    expect(html).toContain('Manage library sharing');
  });

  it('renders Ingestion Pipeline stages with parser presets and collapsed options & output disclosures on the Processing tab', () => {
    const html = renderToStaticMarkup(
      <LibraryFolderPanel
        rootPath={'C:\\Jobs'}
        folderPath={'C:\\Jobs'}
        pipelines={{
          ...pipelines,
          rules: [{ folder: '', parser: 'pymupdf', pipeline_options: { ocr_mode: 'auto' } }],
        }}
        descriptors={[
          {
            ...pymupdf,
            fields: [{ key: 'ocr_mode', label: 'OCR mode', type: 'string', default: 'auto' }],
          },
          plans,
        ]}
        pipelineConfigs={{}}
        embeddingProviders={['hashing']}
        embeddingDescriptors={[]}
        stats={sampleStats}
        indexDetails={<p>Index status</p>}
        initialTab="processing"
        onSavePipeline={() => undefined}
        onSaveEmbedding={() => undefined}
      />,
    );

    expect(html).toContain('Ingestion Pipeline');
    expect(html).toContain('1 · Parse');
    expect(html).toContain('Parser preset');
    expect(html).toContain('PyMuPDF');
    expect(html).toContain('Plans');
    expect(html).toContain('2 · Configure');
    expect(html).toContain('Pipeline options · Chunking, OCR &amp; Embeddings');
    expect(html).toContain('PyMuPDF pipeline inputs');
    expect(html).toContain('OCR mode');
    expect(html).toContain('Library embedding model');
    expect(html).toContain('3 · Index');
    expect(html).toContain('Ingestion output · Index &amp; Diagnostics');
    expect(html).toContain('Index status');
    expect(html).not.toContain('Save &amp; Sync');
  });

  it('shows a clean inheritance box with Customize instead of a wall of disabled inputs on an inherited subfolder', () => {
    const html = renderToStaticMarkup(
      <LibraryFolderPanel
        rootPath={'C:\\Jobs'}
        folderPath={'C:\\Jobs\\Plans'}
        pipelines={{ ...pipelines, rules: [] }}
        descriptors={[{
          ...pymupdf,
          fields: [{ key: 'ocr_mode', label: 'OCR mode', type: 'string', default: 'auto' }],
        }]}
        pipelineConfigs={{}}
        embeddingProviders={['hashing']}
        embeddingDescriptors={[]}
        initialTab="processing"
        onSavePipeline={() => undefined}
        onSaveEmbedding={() => undefined}
      />,
    );

    expect(html).toContain('Following the library default');
    expect(html).toContain('PDFs here use PyMuPDF.');
    expect(html).toContain('>Customize<');
    expect(html).not.toContain('Index &amp; Diagnostics');
  });

  it('keeps fixed chrome outside the scrollable tab body and enforces CSS scroll bounds for the Processing tab', async () => {
    const html = renderToStaticMarkup(
      <LibraryFolderPanel
        rootPath={'C:\\Jobs'}
        folderPath={'C:\\Jobs'}
        pipelines={pipelines}
        descriptors={[pymupdf, plans]}
        pipelineConfigs={{}}
        embeddingProviders={['hashing']}
        embeddingDescriptors={[]}
        stats={sampleStats}
        indexDetails={<p>Index status</p>}
        initialTab="processing"
        onSync={() => undefined}
        onSavePipeline={() => undefined}
        onSaveEmbedding={() => undefined}
      />,
    );

    const chromeIndex = html.indexOf('class="libraryHubChrome"');
    const heroIndex = html.indexOf('class="libraryHubHero"');
    const tabsIndex = html.indexOf('class="libraryHubTabs"');
    const bodyIndex = html.indexOf('class="libraryHubBody"');
    const disclosureIndex = html.indexOf('class="libraryHubDisclosure"');
    expect(chromeIndex).toBeGreaterThan(-1);
    expect(heroIndex).toBeGreaterThan(chromeIndex);
    expect(tabsIndex).toBeGreaterThan(heroIndex);
    expect(bodyIndex).toBeGreaterThan(tabsIndex);
    expect(disclosureIndex).toBeGreaterThan(bodyIndex);

    const fsSpecifier = 'node:fs';
    const { readFileSync } = (await import(/* @vite-ignore */ fsSpecifier)) as {
      readFileSync: (path: URL, encoding: 'utf8') => string;
    };
    const stylesCss = readFileSync(new URL('../styles.css', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    const block = (selector: string): string => {
      const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const match = stylesCss.match(new RegExp(`^${escaped}\\s*\\{([\\s\\S]*?)^\\}`, 'm'));
      expect(match, `expected CSS rule for ${selector}`).not.toBeNull();
      return match![1];
    };

    expect(block('.appBody')).toContain('grid-template-rows: minmax(0, 1fr);');
    expect(block('.viewerPane')).toContain('grid-template-rows: var(--header-height) minmax(0, 1fr);');
    expect(block('.viewerPane')).toContain('overflow: hidden;');

    const hub = block('.libraryFolderPanel.libraryHub');
    expect(hub).toContain('display: flex;');
    expect(hub).toContain('flex-direction: column;');
    expect(hub).toContain('overflow: hidden;');
    expect(hub).toContain('min-height: 0;');
    expect(hub).toContain('height: 100%;');

    expect(block('.libraryHubChrome')).toContain('flex-shrink: 0;');
    expect(block('.libraryHubHero')).toContain('flex-shrink: 0;');
    expect(block('.libraryHubTabs')).toContain('flex-shrink: 0;');
    expect(block('.libraryHubSaveBar')).toContain('flex-shrink: 0;');

    const body = block('.libraryHubBody');
    expect(body).toContain('flex: 1 1 0;');
    expect(body).toContain('min-height: 0;');
    expect(body).toContain('overflow-y: auto;');
    expect(block('.libraryHubBody > *')).toContain('flex-shrink: 0;');
    expect(block('.libraryHubDisclosure')).not.toContain('overflow: hidden;');
  });
});

describe('shareLibraryServiceUpdate', () => {
  it('shares a library independently without altering cloudEnabled or other libraries', () => {
    const existing: AgentServiceStatus = {
      ...sampleAgentStatus,
      enabled: true,
      cloudEnabled: false,
      libraryRoots: ['C:\\Archive'],
      libraryNames: { 'C:\\Archive': 'archive' },
    };

    const next = shareLibraryServiceUpdate(existing, 'C:\\Jobs', true);
    expect(next).toEqual({
      enabled: true,
      cloudEnabled: false,
      libraryRoots: ['C:\\Archive', 'C:\\Jobs'],
      libraryNames: { 'C:\\Archive': 'archive' },
    });

    const summary = libraryAgentSummary({ ...existing, ...next }, 'C:\\Jobs');
    expect(summary.shared).toBe(true);
    expect(summary.localOn).toBe(true);
    expect(summary.cloudOn).toBe(false);
  });

  it('unshares only this library while keeping other libraries and capability settings intact', () => {
    const both: AgentServiceStatus = {
      ...sampleAgentStatus,
      enabled: true,
      cloudEnabled: true,
      libraryRoots: ['C:\\Archive', 'C:\\Jobs'],
      libraryNames: { 'C:\\Archive': 'archive', 'C:\\Jobs': 'JobsLib' },
    };

    const next = shareLibraryServiceUpdate(both, 'C:\\Jobs', false);
    expect(next).toEqual({
      enabled: true,
      cloudEnabled: true,
      libraryRoots: ['C:\\Archive'],
      libraryNames: { 'C:\\Archive': 'archive' },
    });

    const summary = libraryAgentSummary({ ...both, ...next }, 'C:\\Jobs');
    expect(summary.shared).toBe(false);
    expect(summary.localOn).toBe(false);
    expect(summary.cloudOn).toBe(false);
  });
});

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
