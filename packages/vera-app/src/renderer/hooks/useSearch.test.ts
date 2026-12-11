import { afterEach, describe, expect, it, vi } from 'vitest';
import { SIDECAR_ACTIONS } from '../../shared/protocol';
import { createSearchController, type SearchHost } from './useSearch';

function host(overrides: Partial<SearchHost> = {}): SearchHost {
  return {
    hasSearchableScope: true,
    searchScopePath: 'C:\\lib',
    selectedFiles: [],
    activeLibraryPath: 'C:\\lib',
    folderScopePath: '',
    searchQuery: 'detention',
    mode: 'hybrid',
    topK: 8,
    contextChunks: 0,
    includeFigures: true,
    path: 'C:\\lib',
    sourceDocument: null,
    sourceDocumentPath: '',
    results: [],
    call: async () => null,
    cancelActionScope: () => undefined,
    loadSourceDocument: async () => undefined,
    nextSourceLoadId: () => 1,
    currentSourceLoadId: () => 1,
    setErrorMessage: () => undefined,
    setSubmittedSearchQuery: () => undefined,
    setResults: () => undefined,
    setSkippedSemanticModelGroups: () => undefined,
    setSelected: () => undefined,
    setCenterView: () => undefined,
    setCitationJumpVersion: () => undefined,
    setViewerMode: () => undefined,
    setPendingSourcePath: () => undefined,
    ...overrides,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('createSearchController', () => {
  it('blocks search when the library has no VERA documents', async () => {
    const setErrorMessage = vi.fn();
    const call = vi.fn();
    const controller = createSearchController(() => host({
      hasSearchableScope: false,
      setErrorMessage,
      call,
    }));

    await controller.searchTarget();

    expect(setErrorMessage).toHaveBeenCalledWith('This library does not contain any VERA documents yet.');
    expect(call).not.toHaveBeenCalled();
  });

  it('sends a hybrid search payload and selects the first hit', async () => {
    const first = {
      chunk_id: 'chunk-1',
      score: 1,
      text: 'hit',
      page_start: 1,
      page_end: 1,
      heading_path: null,
      source_filename: 'manual.pdf',
      document_id: 'document-1',
      file: 'C:\\lib\\manual.vera',
    };
    const call = vi.fn(async () => ({
      results: [first],
      skipped_semantic_model_groups: [{ model_name: 'openai:text-embedding-3-small', dimension: 1536, error: 'missing key' }],
    })) as SearchHost['call'];
    const setResults = vi.fn();
    const setSkippedSemanticModelGroups = vi.fn();
    const setSelected = vi.fn();
    const setCenterView = vi.fn();
    const loadSourceDocument = vi.fn(async () => undefined);
    const controller = createSearchController(() => host({
      call,
      setResults,
      setSkippedSemanticModelGroups,
      setSelected,
      setCenterView,
      loadSourceDocument,
      setSubmittedSearchQuery: vi.fn(),
    }));

    await controller.searchTarget();

    expect(call).toHaveBeenCalledWith(
      expect.objectContaining({
        action: SIDECAR_ACTIONS.search,
        path: 'C:\\lib',
        query: 'detention',
        mode: 'hybrid',
        include_figure_data: false,
      }),
      'Searching',
    );
    expect(setResults).toHaveBeenCalledWith([first]);
    expect(setSkippedSemanticModelGroups).toHaveBeenCalledWith([
      { model_name: 'openai:text-embedding-3-small', dimension: 1536, error: 'missing key' },
    ]);
    expect(setSelected).toHaveBeenCalledWith(first);
    expect(setCenterView).toHaveBeenCalledWith('search');
    expect(loadSourceDocument).toHaveBeenCalledWith('C:\\lib\\manual.vera', false, 1, { quiet: true });
  });

  it('searches a stale index without waiting for a rebuild', async () => {
    const call = vi.fn(async () => ({ results: [] })) as SearchHost['call'];
    const controller = createSearchController(() => host({
      call,
      activeIndexStatus: {
        directory: 'C:\\lib',
        index: 'C:\\lib\\.vera\\index',
        exists: true,
        fresh: false,
        reasons: ['file changed: manual.vera'],
      },
    }));

    await controller.searchTarget();

    expect(call).toHaveBeenCalledWith(
      expect.objectContaining({ action: SIDECAR_ACTIONS.search, path: 'C:\\lib' }),
      'Searching',
    );
  });

  it('shows the chunk view when a passage has no displayable source', async () => {
    const setViewerMode = vi.fn();
    const controller = createSearchController(() => host({
      loadSourceDocument: vi.fn(async () => false),
      setViewerMode,
    }));
    controller.selectSearchResult({
      chunk_id: 'chunk_0001',
      score: 1,
      text: 'Pond volume.',
      page_start: 1,
      page_end: 1,
      heading_path: null,
      source_filename: 'notes.md',
      document_id: 'document_0001',
      file: 'C:\\cache\\notes.vera',
    });
    await vi.waitFor(() => expect(setViewerMode).toHaveBeenCalledWith('selection'));
  });
});
