import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  ChevronRight,
  Folder,
  Library,
  RefreshCw,
  RotateCcw,
  Workflow,
} from 'lucide-react';
import type { EmbedderDescriptor, PipelineDescriptor, PipelineOptions } from '../../shared/contracts';
import type { ExplorerDocument, ExplorerTreeFolder } from '../lib/explorer';
import { fileName, formatBytes, isPathInsideFolder, sameFsPath } from '../lib/formatting';
import type { LibraryHealth, LibraryHealthAction, LibraryHealthItem } from '../lib/libraryHealth';
import {
  CUSTOM_EMBEDDING_VALUE,
  DEFAULT_EMBEDDING_MODEL,
  EMBEDDING_MODEL_PRESETS,
  embeddingModelLabel,
  embeddingProviderFromSpec,
  embeddingSelectValue,
  presetOptionAvailable,
} from '../lib/convertPresets';
import {
  folderPipelineState,
  inheritedPipelineOptions,
  libraryRelativeFolder,
  ownPdfRule,
  pdfPipelineChoices,
  pipelineDisplayName,
  pipelineSourceLabel,
  type LibraryPipelines,
} from '../lib/libraryPipelines';
import type { AgentServiceStatus, FolderEntry, InspectResult, LibraryIndexStatus } from '../types';
import { EmbedderConfigForm } from './EmbedderConfigForm';
import { InputsForm, optionsForPlugin, pluginInputsSchema } from './InputsForm';
import {
  LibraryAgentAccessTab,
  libraryAgentSummary,
  useAgentServiceStatus,
} from './LibraryAgentAccessTab';
import { OcrLanguagePackManager } from './OcrLanguagePackManager';
import { PipelineInputs } from './PipelineInputs';

const INHERIT = '';

export type LibraryHubTab = 'overview' | 'agents' | 'processing';

function usesExtractSchema(descriptor: PipelineDescriptor | null): boolean {
  const properties = pluginInputsSchema(descriptor)?.properties;
  return Boolean(properties && typeof properties === 'object' && 'settings' in properties && 'extract' in properties);
}

export type LibraryPanelStats = {
  indexedDocuments: number | null;
  discoveredDocuments: number | null;
  skippedDocuments: number | null;
  pages: number | null;
  indexedChunks: number | null;
  sourceChunks: number | null;
  indexExists: boolean | null;
  indexFresh: boolean | null;
  indexBytes: number | null;
};

/** Counts for the library summary. Inspect fills pages; index status fills coverage. */
export function libraryPanelStatsFrom(
  status: LibraryIndexStatus | null | undefined,
  report: Pick<InspectResult, 'file_count' | 'discovered_file_count' | 'skipped' | 'pages'> | null | undefined,
): LibraryPanelStats {
  return {
    indexedDocuments: report?.file_count ?? status?.file_count ?? null,
    discoveredDocuments: report?.discovered_file_count ?? status?.discovered ?? null,
    skippedDocuments: report?.skipped ?? status?.skipped ?? null,
    pages: report?.pages ?? null,
    indexedChunks: status?.indexed_chunks ?? null,
    sourceChunks: status?.source_chunks ?? null,
    indexExists: status ? status.exists : null,
    indexFresh: status ? status.fresh : null,
    indexBytes: status?.index_size_bytes ?? null,
  };
}

function sameSpec(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

function findDescriptor(spec: string, descriptors: PipelineDescriptor[]): PipelineDescriptor | null {
  return descriptors.find((descriptor) => sameSpec(descriptor.spec, spec)) ?? null;
}

function stableOptions(value: PipelineOptions | Record<string, unknown>): string {
  const record = value as Record<string, unknown>;
  return JSON.stringify(Object.keys(record).sort().map((key) => [key, record[key]]));
}

function sameOptions(left: PipelineOptions | Record<string, unknown>, right: PipelineOptions | Record<string, unknown>): boolean {
  return stableOptions(left) === stableOptions(right);
}

function asPipelineOptions(value: Record<string, unknown> | undefined): PipelineOptions {
  return { ...(value ?? {}) } as PipelineOptions;
}

function savedInputs(
  pipelines: LibraryPipelines,
  folder: string,
  spec: string,
  descriptors: PipelineDescriptor[],
  pipelineConfigs: Record<string, PipelineOptions>,
): PipelineOptions {
  const descriptor = findDescriptor(spec, descriptors);
  const own = ownPdfRule(pipelines, folder, descriptors);
  if (own && sameSpec(own.parser, spec)) return optionsForPlugin(descriptor, asPipelineOptions(own.pipeline_options));
  const inherited = folderPipelineState(pipelines, folder, descriptors).inherited;
  if (sameSpec(inherited.parser, spec)) {
    return optionsForPlugin(descriptor, asPipelineOptions(inheritedPipelineOptions(pipelines, folder, descriptors)));
  }
  return optionsForPlugin(descriptor, pipelineConfigs[spec]);
}

function initialOptionsFor(
  pipelines: LibraryPipelines,
  folder: string,
  spec: string,
  descriptors: PipelineDescriptor[],
  pipelineConfigs: Record<string, PipelineOptions>,
): PipelineOptions {
  if (spec) return savedInputs(pipelines, folder, spec, descriptors, pipelineConfigs);
  const inherited = folderPipelineState(pipelines, folder, descriptors).inherited;
  return optionsForPlugin(
    findDescriptor(inherited.parser, descriptors),
    asPipelineOptions(inheritedPipelineOptions(pipelines, folder, descriptors)),
  );
}

function findFolderNode(
  root: ExplorerTreeFolder<FolderEntry> | null | undefined,
  targetPath: string,
): ExplorerTreeFolder<FolderEntry> | null {
  if (!root) return null;
  if (sameFsPath(root.path, targetPath)) return root;
  for (const child of root.folders) {
    const found = findFolderNode(child, targetPath);
    if (found) return found;
  }
  return null;
}

function collectFormats(node: ExplorerTreeFolder<FolderEntry> | null): Array<{ label: string; count: number }> {
  if (!node) return [];
  const counts = new Map<string, number>();
  const walk = (folder: ExplorerTreeFolder<FolderEntry>) => {
    for (const doc of folder.documents) {
      const rawType = (doc.source?.type ?? doc.type).toUpperCase();
      counts.set(rawType, (counts.get(rawType) ?? 0) + 1);
    }
    for (const child of folder.folders) walk(child);
  };
  walk(node);
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([label, count]) => ({ label, count }));
}

function formatCount(value: number | null): string {
  if (value == null) return '—';
  return value.toLocaleString();
}

const HEALTH_ACTION_LABELS: Record<LibraryHealthAction, string> = {
  retry: 'Retry',
  convertWithOptions: 'Options…',
  showInFolder: 'Show',
  tryAgain: 'Try again',
  openConvertLog: 'Open log',
  review: 'Review',
  viewReport: 'View report',
  convertNow: 'Convert now',
  updateIndex: 'Update index',
  buildIndex: 'Build index',
  checkNow: 'Check now',
  libraryInfo: 'Library settings',
};

const ATTENTION_KINDS = new Set<LibraryHealthItem['kind']>([
  'failedFile',
  'moreFailures',
  'syncError',
  'needsConfirmation',
  'skippedIndex',
  'pendingFiles',
  'heldConversions',
]);

function summarizeAdvancedLine(
  options: PipelineOptions,
  descriptor: PipelineDescriptor | null,
  modelLabel: string,
  isRoot: boolean,
): string {
  const parts: string[] = [];
  const chunkSize = options.chunk_size ?? descriptor?.fields.find((field) => field.key === 'chunk_size')?.default;
  const overlap = options.overlap ?? descriptor?.fields.find((field) => field.key === 'overlap')?.default;
  if (typeof chunkSize === 'number') {
    parts.push(typeof overlap === 'number' ? `${chunkSize} words (${overlap} overlap)` : `${chunkSize} words`);
  }
  const ocrMode = options.ocr_mode ?? descriptor?.fields.find((field) => field.key === 'ocr_mode')?.default;
  const ocrDpi = options.ocr_dpi ?? descriptor?.fields.find((field) => field.key === 'ocr_dpi')?.default;
  if (typeof ocrMode === 'string' && ocrMode) {
    if (ocrMode === 'off') parts.push('OCR off');
    else if (typeof ocrDpi === 'number') parts.push(`OCR ${ocrMode} · ${ocrDpi} DPI`);
    else parts.push(`OCR ${ocrMode}`);
  }
  if (isRoot && modelLabel) parts.push(modelLabel);
  return parts.join(' · ') || 'Pipeline inputs and runtime options';
}

function buildBreadcrumbs(rootPath: string, relative: string): Array<{ label: string; path: string; current: boolean }> {
  const rootLabel = fileName(rootPath) || rootPath;
  if (!relative) return [{ label: rootLabel, path: rootPath, current: true }];
  const sep = rootPath.includes('\\') ? '\\' : '/';
  const cleanRoot = rootPath.replace(/[\\/]+$/, '');
  const parts = relative.split('/').filter(Boolean);
  const crumbs: Array<{ label: string; path: string; current: boolean }> = [
    { label: rootLabel, path: rootPath, current: false },
  ];
  let acc = cleanRoot;
  parts.forEach((part, index) => {
    acc = `${acc}${sep}${part}`;
    crumbs.push({ label: part, path: acc, current: index === parts.length - 1 });
  });
  return crumbs;
}

/**
 * Three-tab Library Hub (Overview · Agent Access · Processing) in the right pane.
 */
export function LibraryFolderPanel({
  rootPath,
  folderPath,
  pipelines,
  descriptors,
  pipelineConfigs,
  embeddingProviders,
  embeddingDescriptors,
  saving = false,
  syncing = false,
  stats = null,
  health = null,
  folderTree = null,
  indexDetails = null,
  initialTab = 'overview',
  agentStatus: providedAgentStatus,
  onSavePipeline,
  onSaveEmbedding,
  onSync,
  onHealthAction,
  onNavigateFolder,
  onPreviewDocument,
  onOpenAgentSettings,
  onOpenTrash,
  onManageIndex,
  onInspectLibrary,
}: {
  rootPath: string;
  folderPath: string;
  pipelines: LibraryPipelines | null;
  descriptors: PipelineDescriptor[];
  pipelineConfigs: Record<string, PipelineOptions>;
  embeddingProviders: string[];
  embeddingDescriptors: EmbedderDescriptor[];
  saving?: boolean;
  syncing?: boolean;
  /** Library totals. Shown on the library root. */
  stats?: LibraryPanelStats | null;
  /** Live library health from `libraryHealth()`. */
  health?: LibraryHealth | null;
  /** Explorer tree rooted at `rootPath`, used for subfolder & document listing. */
  folderTree?: ExplorerTreeFolder<FolderEntry> | null;
  /** Full corpus index report, tucked inside Index & Diagnostics on the library root. */
  indexDetails?: ReactNode;
  initialTab?: LibraryHubTab;
  /** Optional injected Agent Service status (useful for tests/SSR). */
  agentStatus?: AgentServiceStatus | null;
  onSavePipeline: (folderPath: string, parser: string | null, pipelineOptions?: PipelineOptions) => void;
  onSaveEmbedding: (rootPath: string, model: string, embedderOptions: PipelineOptions) => void;
  onSync?: (rootPath: string) => void;
  onHealthAction?: (action: LibraryHealthAction, item: LibraryHealthItem | null) => void;
  onNavigateFolder?: (folderPath: string, tab?: LibraryHubTab) => void;
  onPreviewDocument?: (entry: FolderEntry) => void;
  onOpenAgentSettings?: () => void;
  onOpenTrash?: (rootPath: string) => void;
  onManageIndex?: (rootPath: string) => void;
  onInspectLibrary?: (rootPath: string) => void;
}) {
  const relative = libraryRelativeFolder(rootPath, folderPath) ?? '';
  const isRoot = relative === '';
  const [activeTab, setActiveTab] = useState<LibraryHubTab>(initialTab);
  const { status: agentStatus, setStatus: setAgentStatus } = useAgentServiceStatus(providedAgentStatus);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab, folderPath]);

  const initialSpec = pipelines
    ? (ownPdfRule(pipelines, relative, descriptors)?.parser ?? INHERIT)
    : INHERIT;
  const [selected, setSelected] = useState(initialSpec);
  const [options, setOptions] = useState<PipelineOptions>(() => (
    pipelines ? initialOptionsFor(pipelines, relative, initialSpec, descriptors, pipelineConfigs) : {}
  ));
  const [model, setModel] = useState(pipelines?.model || DEFAULT_EMBEDDING_MODEL);
  const [customModel, setCustomModel] = useState('');
  const [embedderOptions, setEmbedderOptions] = useState<PipelineOptions>(() => asPipelineOptions(pipelines?.embedder_options));

  const loadedKey = pipelines
    ? `${folderPath}\n${JSON.stringify(pipelines.rules)}\n${pipelines.model ?? ''}\n${stableOptions(pipelines.embedder_options ?? {})}\n${descriptors.map((item) => item.spec).join('|')}`
    : '';

  useEffect(() => {
    if (!pipelines) return;
    const folder = libraryRelativeFolder(rootPath, folderPath) ?? '';
    const own = ownPdfRule(pipelines, folder, descriptors);
    const initial = own?.parser ?? INHERIT;
    setSelected(initial);
    setOptions(initialOptionsFor(pipelines, folder, initial, descriptors, pipelineConfigs));
    const nextModel = pipelines.model || DEFAULT_EMBEDDING_MODEL;
    setModel(nextModel);
    setCustomModel(embeddingSelectValue(nextModel) === CUSTOM_EMBEDDING_VALUE ? nextModel : '');
    setEmbedderOptions(asPipelineOptions(pipelines.embedder_options));
  }, [loadedKey, pipelines, rootPath, folderPath, descriptors, pipelineConfigs]);

  const currentNode = useMemo(
    () => findFolderNode(folderTree, folderPath),
    [folderTree, folderPath],
  );
  const formats = useMemo(() => collectFormats(currentNode), [currentNode]);

  if (!pipelines) {
    return (
      <article className="viewerInfoView infoView libraryFolderPanel libraryHub">
        <p className="sideMuted">Reading library settings…</p>
      </article>
    );
  }

  const state = folderPipelineState(pipelines, relative, descriptors);
  const own = ownPdfRule(pipelines, relative, descriptors);
  const choices = pdfPipelineChoices(descriptors);
  const activeSpec = selected || state.inherited.parser;
  const activeDescriptor = findDescriptor(activeSpec, descriptors);
  const activeName = pipelineDisplayName(activeSpec, descriptors);
  const builtName = pipelineDisplayName(state.effective.parser, descriptors);
  const builtSource = state.own
    ? (isRoot ? 'Library override' : 'Folder override')
    : `From ${pipelineSourceLabel(state.effective.ruleFolder)}`;
  const inheritedName = pipelineDisplayName(state.inherited.parser, descriptors);
  const savedSpec = own?.parser ?? INHERIT;
  const pipelineDirty = selected !== savedSpec || (
    selected !== INHERIT && !sameOptions(options, savedInputs(pipelines, relative, selected, descriptors, pipelineConfigs))
  );

  const modelValue = embeddingSelectValue(model) === CUSTOM_EMBEDDING_VALUE ? customModel.trim() : model;
  const savedModel = pipelines.model || DEFAULT_EMBEDDING_MODEL;
  const savedModelShort = embeddingModelLabel(savedModel);
  const embeddingDirty = isRoot && (
    modelValue !== savedModel || !sameOptions(embedderOptions, asPipelineOptions(pipelines.embedder_options))
  );
  const anyDirty = pipelineDirty || embeddingDirty;
  const customSelected = embeddingSelectValue(model) === CUSTOM_EMBEDDING_VALUE;

  const complexInputs = usesExtractSchema(activeDescriptor);
  const flatFields = complexInputs ? [] : (activeDescriptor?.fields ?? []);
  const showOcrPacks = activeDescriptor?.capabilities?.ocr_engine === 'tesseract';
  const showInputs = complexInputs
    || flatFields.length > 0
    || Boolean(activeDescriptor?.notes?.some((note) => note.trim()))
    || showOcrPacks;
  const inputsInherited = selected === INHERIT;
  const inputsLocked = saving || inputsInherited;
  const defaultOptions = optionsForPlugin(activeDescriptor, {});
  const differsFromDefaults = !inputsInherited && !sameOptions(options, defaultOptions);

  const agentSummary = libraryAgentSummary(agentStatus, rootPath);
  const breadcrumbs = buildBreadcrumbs(rootPath, relative);
  const attentionItems = (health?.items ?? []).filter((item) => ATTENTION_KINDS.has(item.kind));
  const statusBadge = resolveStatusBadge(health, stats, syncing);

  const subtreeTotal = currentNode ? currentNode.readyCount + currentNode.pendingCount : null;
  const docTotal = isRoot
    ? (stats?.discoveredDocuments ?? stats?.indexedDocuments ?? subtreeTotal)
    : subtreeTotal;
  const docSearchable = isRoot
    ? (stats?.indexedDocuments ?? currentNode?.readyCount ?? null)
    : (currentNode?.readyCount ?? null);
  const docSubLabel = docTotal != null && docSearchable != null
    ? (docSearchable >= docTotal ? 'All searchable' : `${docSearchable.toLocaleString()} searchable`)
    : (docTotal === 0 ? 'No files yet' : 'Checking…');
  const avgPages = stats?.pages != null && docTotal && docTotal > 0
    ? Math.max(1, Math.round(stats.pages / docTotal))
    : null;

  const overrideCount = currentNode
    ? currentNode.folders.filter((child) => {
      const rel = libraryRelativeFolder(rootPath, child.path);
      return rel !== null && Boolean(ownPdfRule(pipelines, rel, descriptors));
    }).length
    : 0;

  const advancedSummary = summarizeAdvancedLine(options, activeDescriptor, savedModelShort, isRoot);
  const indexSummaryLine = buildIndexSummary(stats);

  function choose(spec: string) {
    setSelected(spec);
    setOptions(initialOptionsFor(pipelines as LibraryPipelines, relative, spec, descriptors, pipelineConfigs));
  }

  function discardAll() {
    setSelected(savedSpec);
    setOptions(initialOptionsFor(pipelines as LibraryPipelines, relative, savedSpec, descriptors, pipelineConfigs));
    setModel(savedModel);
    setCustomModel(embeddingSelectValue(savedModel) === CUSTOM_EMBEDDING_VALUE ? savedModel : '');
    setEmbedderOptions(asPipelineOptions(pipelines?.embedder_options));
  }

  function saveAll() {
    if (pipelineDirty) {
      onSavePipeline(folderPath, selected || null, selected ? options : undefined);
    }
    if (embeddingDirty && modelValue) {
      onSaveEmbedding(rootPath, modelValue, embedderOptions);
    }
  }

  function renderSubfolderRow(child: ExplorerTreeFolder<FolderEntry>) {
    const childRel = libraryRelativeFolder(rootPath, child.path) ?? '';
    const childOwn = ownPdfRule(pipelines as LibraryPipelines, childRel, descriptors);
    const childDocs = child.readyCount + child.pendingCount;
    const hasFailed = attentionItems.some(
      (item) => item.kind === 'failedFile' && item.path && isPathInsideFolder(item.path, child.path),
    );
    const dotTone = hasFailed ? 'error' : child.pendingCount > 0 ? 'pending' : 'ready';
    return (
      <button
        type="button"
        key={child.path}
        className="libraryHubItemRow"
        onClick={() => onNavigateFolder?.(child.path)}
      >
        <span className="libraryHubItemLeft">
          <span className={`libraryHubStatusDot libraryHubStatusDot--${dotTone}`} aria-hidden="true" />
          <Folder size={13} className="libraryHubItemIcon" aria-hidden="true" />
          <span className="libraryHubItemName">{child.name}</span>
        </span>
        <span className="libraryHubItemRight">
          {childOwn ? (
            <span className="libraryHubPill libraryHubPill--accent">
              {pipelineDisplayName(childOwn.parser, descriptors)}
            </span>
          ) : null}
          <span>{childDocs} {childDocs === 1 ? 'doc' : 'docs'}</span>
        </span>
      </button>
    );
  }

  function renderDocumentRow(doc: ExplorerDocument<FolderEntry>) {
    const primary = (doc.archive ?? doc.source) as FolderEntry;
    const fileType = (doc.source?.type ?? doc.type).toUpperCase();
    const isFailed = attentionItems.some(
      (item) => item.kind === 'failedFile' && item.path && sameFsPath(item.path, doc.source?.path ?? doc.path),
    );
    const dotTone = isFailed ? 'error' : doc.archive ? 'ready' : 'pending';
    return (
      <button
        type="button"
        key={doc.path}
        className="libraryHubItemRow"
        onClick={() => onPreviewDocument?.(primary)}
      >
        <span className="libraryHubItemLeft">
          <span className={`libraryHubStatusDot libraryHubStatusDot--${dotTone}`} aria-hidden="true" />
          <span className="libraryHubItemName">{doc.label}</span>
        </span>
        <span className="libraryHubItemRight">
          <span className="libraryHubFmtChip">{fileType}</span>
        </span>
      </button>
    );
  }

  return (
    <article className="viewerInfoView infoView libraryFolderPanel libraryHub">
      {/* Persistent Chrome Bar: Breadcrumb + Sync */}
      <div className="libraryHubChrome">
        <nav className="libraryHubCrumbs" aria-label="Folder breadcrumb">
          {isRoot ? (
            <span className="libraryHubCrumbCurrent">Library</span>
          ) : (
            breadcrumbs.map((crumb, index) => (
              <span key={crumb.path} className="libraryHubCrumbGroup">
                {index > 0 ? <span className="libraryHubCrumbSep" aria-hidden="true">›</span> : null}
                {crumb.current || !onNavigateFolder ? (
                  <span className="libraryHubCrumbCurrent">{crumb.label}</span>
                ) : (
                  <button
                    type="button"
                    className="libraryHubCrumbBtn"
                    onClick={() => onNavigateFolder(crumb.path)}
                  >
                    {crumb.label}
                  </button>
                )}
              </span>
            ))
          )}
        </nav>
        {onSync ? (
          <button
            type="button"
            className="libraryHubBtn"
            disabled={saving || syncing}
            onClick={() => onSync(rootPath)}
            title="Check for changed files and sync this library"
          >
            <RefreshCw size={12} className={syncing ? 'spinning' : undefined} aria-hidden="true" />
            {syncing ? 'Syncing…' : 'Sync'}
          </button>
        ) : null}
      </div>

      {/* Persistent Hero */}
      <header className="libraryHubHero">
        <div className="libraryHubHeroId">
          <span className="libraryHeroIcon" aria-hidden="true">
            {isRoot ? <Library size={16} /> : <Folder size={16} />}
          </span>
          <div className="libraryHubHeroText">
            <div className="libraryHubHeroHeading">
              <h3>{fileName(folderPath) || folderPath}</h3>
              <span className={`libraryHubPill libraryHubPill--${statusBadge.tone}`}>
                <span className="libraryHubDot" aria-hidden="true" />
                {statusBadge.label}
              </span>
            </div>
            <p className="libraryHeroPath" title={folderPath}>{folderPath}</p>
          </div>
        </div>
      </header>

      {/* Three-Tab Bar */}
      <nav className="libraryHubTabs" role="tablist" aria-label="Library sections">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'overview'}
          className={activeTab === 'overview' ? 'libraryHubTab active' : 'libraryHubTab'}
          onClick={() => setActiveTab('overview')}
        >
          Overview
          {attentionItems.length > 0 ? <span className="libraryHubTabDot libraryHubTabDot--warn" aria-hidden="true" /> : null}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'agents'}
          className={activeTab === 'agents' ? 'libraryHubTab active' : 'libraryHubTab'}
          onClick={() => setActiveTab('agents')}
        >
          Agent Access
          {agentSummary.cloudOn || agentSummary.localOn ? (
            <span className="libraryHubTabDot libraryHubTabDot--good" aria-hidden="true" />
          ) : null}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'processing'}
          className={activeTab === 'processing' ? 'libraryHubTab active' : 'libraryHubTab'}
          onClick={() => setActiveTab('processing')}
        >
          Processing
          {anyDirty ? <span className="libraryHubTabDot libraryHubTabDot--accent" aria-hidden="true" /> : null}
        </button>
      </nav>

      {/* Tab Body */}
      <div className="libraryHubBody" role="tabpanel">
        {activeTab === 'overview' ? (
          <>
            {attentionItems.length > 0 ? (
              <section className="libraryHubAlert" role="status" aria-label="Items needing attention">
                <div className="libraryHubAlertHead">
                  <span>
                    {attentionItems.length} {attentionItems.length === 1 ? 'item needs' : 'items need'} attention
                  </span>
                </div>
                {attentionItems.map((item, index) => (
                  <div key={`${item.kind}-${item.path ?? item.text}-${index}`} className="libraryHubAlertRow">
                    <div className="libraryHubAlertText">
                      <strong>{item.text}</strong>
                      {item.detail ? <small title={item.detail}>{item.detail}</small> : null}
                    </div>
                    {onHealthAction && item.actions.length > 0 ? (
                      <div className="libraryHubAlertActions">
                        {item.actions.slice(0, 2).map((action) => (
                          <button
                            key={action}
                            type="button"
                            className={action === 'convertNow' ? 'libraryHubBtn libraryHubBtn--primary' : 'libraryHubBtn'}
                            disabled={syncing || saving}
                            onClick={() => onHealthAction(action, item)}
                          >
                            {HEALTH_ACTION_LABELS[action]}
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ))}
              </section>
            ) : null}

            <section className="libraryHubCard" aria-label="Library summary">
              <div className="libraryHubStatRow">
                <div className="libraryHubStatBox">
                  <span className="libraryHubStatLabel">Documents</span>
                  <strong className="libraryHubStatVal">{formatCount(docTotal)}</strong>
                  <span className="libraryHubStatSub">{docSubLabel}</span>
                </div>
                {isRoot ? (
                  <div className="libraryHubStatBox">
                    <span className="libraryHubStatLabel">Pages</span>
                    <strong className="libraryHubStatVal">{formatCount(stats?.pages ?? null)}</strong>
                    <span className="libraryHubStatSub">
                      {avgPages != null ? `~${avgPages.toLocaleString()}/doc` : (stats ? 'Inspect for pages' : '—')}
                    </span>
                  </div>
                ) : (
                  <div className="libraryHubStatBox">
                    <span className="libraryHubStatLabel">Searchable</span>
                    <strong className="libraryHubStatVal">{formatCount(docSearchable)}</strong>
                    <span className="libraryHubStatSub">
                      {currentNode?.pendingCount ? `${currentNode.pendingCount} pending` : 'Up to date'}
                    </span>
                  </div>
                )}
                <div className="libraryHubStatBox">
                  <span className="libraryHubStatLabel">Handling</span>
                  <strong className="libraryHubStatVal libraryHubStatVal--sm" title={builtName}>{builtName}</strong>
                  <span className="libraryHubStatSub">{builtSource}</span>
                </div>
              </div>
              {formats.length > 0 ? (
                <div className="libraryHubFormats" aria-label="File types">
                  {formats.map((entry) => (
                    <span key={entry.label} className="libraryHubFmtChip">
                      <strong>{entry.count}</strong> {entry.label}
                    </span>
                  ))}
                </div>
              ) : null}
              {isRoot && docTotal == null && stats && stats.indexExists == null ? (
                <p className="libraryHubCardSub">Totals show here once this library has been checked.</p>
              ) : null}
            </section>

            <section className={agentSummary.cloudOn || agentSummary.localOn ? 'libraryHubAgentBanner is-on' : 'libraryHubAgentBanner'}>
              <div className="libraryHubAgentBannerCopy">
                <strong>
                  {agentSummary.cloudOn
                    ? 'Cloud & Local AI Agents On'
                    : agentSummary.localOn
                      ? 'Local AI Agents On'
                      : 'Not shared with AI Agents'}
                </strong>
                <span>
                  {agentSummary.cloudOn
                    ? `ChatGPT, Claude & Grok can search “${agentSummary.alias}” · ${agentSummary.deviceName}`
                    : agentSummary.localOn
                      ? `Cursor & Claude Desktop can search “${agentSummary.alias}”`
                      : 'Share this library with ChatGPT, Claude, Grok, or Cursor.'}
                </span>
              </div>
              <button
                type="button"
                className={agentSummary.cloudOn || agentSummary.localOn ? 'libraryHubBtn' : 'libraryHubBtn libraryHubBtn--primary'}
                onClick={() => setActiveTab('agents')}
              >
                {agentSummary.cloudOn || agentSummary.localOn ? 'Manage →' : 'Share →'}
              </button>
            </section>

            {currentNode && currentNode.folders.length > 0 ? (
              <section className="libraryHubCard" aria-label="Subfolders">
                <div className="libraryHubCardHead">
                  <span className="libraryHubCardTitle">Folders &amp; overrides</span>
                  <span className="libraryHubFieldHint">
                    {overrideCount > 0
                      ? `${overrideCount} folder ${overrideCount === 1 ? 'override' : 'overrides'}`
                      : `${currentNode.folders.length} ${currentNode.folders.length === 1 ? 'folder' : 'folders'}`}
                  </span>
                </div>
                <div className="libraryHubItemList">
                  {currentNode.folders.map(renderSubfolderRow)}
                </div>
              </section>
            ) : null}

            {currentNode && currentNode.documents.length > 0 ? (
              <section className="libraryHubCard" aria-label="Documents">
                <div className="libraryHubCardHead">
                  <span className="libraryHubCardTitle">
                    {isRoot && currentNode.folders.length > 0
                      ? 'Root documents'
                      : `Files in ${fileName(folderPath) || folderPath}`}
                  </span>
                  <span className="libraryHubFieldHint">
                    {currentNode.documents.length} {currentNode.documents.length === 1 ? 'file' : 'files'}
                  </span>
                </div>
                <div className="libraryHubItemList">
                  {currentNode.documents.slice(0, 24).map(renderDocumentRow)}
                  {currentNode.documents.length > 24 ? (
                    <p className="libraryHubCardSub">
                      and {(currentNode.documents.length - 24).toLocaleString()} more in Explorer.
                    </p>
                  ) : null}
                </div>
              </section>
            ) : null}
          </>
        ) : null}

        {activeTab === 'agents' ? (
          <LibraryAgentAccessTab
            rootPath={rootPath}
            relativeFolder={relative}
            status={agentStatus}
            onStatusChange={setAgentStatus}
            onNavigateRootAgents={onNavigateFolder ? () => onNavigateFolder(rootPath, 'agents') : undefined}
            onOpenAgentSettings={onOpenAgentSettings}
          />
        ) : null}

        {activeTab === 'processing' ? (
          <section className="libraryHubPipelineGroup" aria-labelledby="library-ingestion-pipeline-heading">
            <header className="libraryHubPipelineHeader">
              <div className="libraryHubPipelineHeaderRow">
                <h4 className="libraryHubPipelineTitle" id="library-ingestion-pipeline-heading">
                  <Workflow size={13} aria-hidden="true" />
                  Ingestion Pipeline
                </h4>
                <span className="libraryHubPill libraryHubPill--accent">{activeName}</span>
              </div>
              <p className="libraryHubPipelineSub">
                {isRoot
                  ? 'Controls how source files in this library are parsed, chunked, embedded, and indexed into VERA archives.'
                  : 'Controls how source files in this folder are parsed and chunked into VERA archives.'}
              </p>
            </header>

            <div className="libraryHubPipelineStages">
              <section className="libraryHubCard" aria-labelledby="library-handling-heading">
                <div className="libraryHubCardHead">
                  <span className="libraryHubCardTitle" id="library-handling-heading">
                    <span className="libraryHubStageTag">1 · Parse</span>
                    Parser preset
                  </span>
                  <span className="libraryHubFieldHint">PDFs</span>
                </div>

                {!isRoot && inputsInherited ? (
                  <div className="libraryHubInheritBox">
                    <div className="libraryHubInheritCopy">
                      <strong>Following {pipelineSourceLabel(state.inherited.ruleFolder)}</strong>
                      <span>PDFs here use {inheritedName}. Set a custom pipeline rule only when this folder needs different parsing.</span>
                    </div>
                    <button
                      type="button"
                      className="libraryHubBtn libraryHubBtn--soft"
                      disabled={saving}
                      onClick={() => choose(activeSpec)}
                    >
                      Customize
                    </button>
                  </div>
                ) : (
                  <>
                    {!isRoot ? (
                      <div className="libraryHubInheritBox">
                        <div className="libraryHubInheritCopy">
                          <strong>Custom pipeline rule for {fileName(folderPath)}</strong>
                          <span>Overrides {pipelineSourceLabel(state.inherited.ruleFolder)} for PDFs in this folder.</span>
                        </div>
                        <button
                          type="button"
                          className="libraryHubBtn"
                          disabled={saving}
                          onClick={() => choose(INHERIT)}
                        >
                          Use parent
                        </button>
                      </div>
                    ) : (
                      <div className="libraryHubHandlingSubRow">
                        <p className="libraryHubCardSub">
                          Choose the parser preset used to ingest PDFs here. Word, PowerPoint, Excel, and Markdown are ingested automatically.
                        </p>
                        {selected !== INHERIT ? (
                          <button
                            type="button"
                            className="libraryHubGhostBtn"
                            disabled={saving}
                            onClick={() => choose(INHERIT)}
                          >
                            Use default
                          </button>
                        ) : null}
                      </div>
                    )}

                    <div className="libraryHubPresetGrid" role="radiogroup" aria-label="Ingestion pipeline parser presets">
                      {choices.map((choice) => {
                        const isActive = sameSpec(activeSpec, choice.spec);
                        return (
                          <button
                            type="button"
                            role="radio"
                            aria-checked={isActive}
                            key={choice.spec}
                            disabled={saving}
                            className={isActive ? 'libraryHubPresetBtn active' : 'libraryHubPresetBtn'}
                            onClick={() => {
                              if (isRoot && !own && sameSpec(choice.spec, state.inherited.parser)) {
                                choose(INHERIT);
                              } else {
                                choose(choice.spec);
                              }
                            }}
                          >
                            <strong>{choice.label}</strong>
                            {choice.description ? <small>{choice.description}</small> : null}
                            {choice.alsoReads.length ? (
                              <small>Also converts {choice.alsoReads.join(', ')}</small>
                            ) : null}
                          </button>
                        );
                      })}
                    </div>
                  </>
                )}
              </section>

              {showInputs || isRoot ? (
                <details className="libraryHubDisclosure">
                  <summary className="libraryHubDisclosureSummary">
                    <span className="libraryHubDisclosureText">
                      <span className="libraryHubDisclosureTitle">
                        <span className="libraryHubStageTag">2 · Configure</span>
                        {isRoot ? 'Pipeline options · Chunking, OCR & Embeddings' : 'Pipeline options · Chunking & OCR'}
                      </span>
                      <span className="libraryHubDisclosureSub">{advancedSummary}</span>
                    </span>
                    <ChevronRight size={14} className="libraryHubDisclosureChev" aria-hidden="true" />
                  </summary>
                  <div className="libraryHubDisclosureBody">
                    {showInputs ? (
                      <>
                        <div className="libraryHubAdvHeader">
                          <span className="libraryHubFieldLabel">{activeName} pipeline inputs</span>
                          <div className="libraryHubBtnRow">
                            {differsFromDefaults ? (
                              <button
                                type="button"
                                className="libraryHubGhostBtn"
                                disabled={saving}
                                onClick={() => setOptions(defaultOptions)}
                              >
                                <RotateCcw size={11} aria-hidden="true" />
                                Defaults
                              </button>
                            ) : null}
                            {inputsInherited ? (
                              <button
                                type="button"
                                className="libraryHubBtn libraryHubBtn--soft"
                                disabled={saving}
                                onClick={() => choose(activeSpec)}
                              >
                                Customize
                              </button>
                            ) : null}
                          </div>
                        </div>
                        {complexInputs ? (
                          <InputsForm
                            descriptor={activeDescriptor}
                            values={options}
                            disabled={inputsLocked}
                            onChange={setOptions}
                          />
                        ) : (
                          <PipelineInputs
                            fields={flatFields}
                            values={options}
                            disabled={inputsLocked}
                            onChange={setOptions}
                            ocrExtra={showOcrPacks ? (
                              <OcrLanguagePackManager
                                language={String(options.ocr_language ?? 'eng')}
                                disabled={inputsLocked}
                              />
                            ) : null}
                          />
                        )}
                        {complexInputs && showOcrPacks ? (
                          <OcrLanguagePackManager
                            language={String(options.ocr_language ?? 'eng')}
                            disabled={inputsLocked}
                          />
                        ) : null}
                      </>
                    ) : null}

                    {isRoot ? (
                      <>
                        {showInputs ? <div className="libraryHubDivider" /> : null}
                        <div className="libraryHubFieldBlock">
                          <div className="libraryHubFieldLabel">
                            <label htmlFor="library-embedding-select">Embedding model</label>
                            <span className="libraryHubFieldHint">Changing reconverts the library</span>
                          </div>
                          <select
                            id="library-embedding-select"
                            aria-label="Library embedding model"
                            className="libraryHubSelect"
                            value={embeddingSelectValue(model)}
                            disabled={saving}
                            onChange={(event) => {
                              const next = event.target.value;
                              if (next === CUSTOM_EMBEDDING_VALUE) {
                                setModel(customModel || CUSTOM_EMBEDDING_VALUE);
                                return;
                              }
                              setModel(next);
                              setCustomModel('');
                            }}
                          >
                            {EMBEDDING_MODEL_PRESETS.map((option) => {
                              const available = presetOptionAvailable(option, embeddingProviders);
                              return (
                                <option key={option.value} value={option.value} disabled={!available}>
                                  {available ? option.label : `${option.label} (not installed)`}
                                </option>
                              );
                            })}
                            {embeddingDescriptors
                              .filter((item) => {
                                const covered = new Set(
                                  EMBEDDING_MODEL_PRESETS.map((preset) => preset.requiresProvider || embeddingProviderFromSpec(preset.value)),
                                );
                                return !covered.has(item.provider);
                              })
                              .map((item) => {
                                const spec = item.default_model_id ? `${item.provider}:${item.default_model_id}` : item.provider;
                                return <option key={item.provider} value={spec}>{item.label || spec}</option>;
                              })}
                            <option value={CUSTOM_EMBEDDING_VALUE}>Custom provider:model-id…</option>
                          </select>
                        </div>
                        {customSelected ? (
                          <div className="libraryHubFieldBlock">
                            <div className="libraryHubFieldLabel">
                              <label htmlFor="library-custom-embedding">Custom embedding spec</label>
                            </div>
                            <input
                              id="library-custom-embedding"
                              className="libraryHubTextInput"
                              value={customModel}
                              disabled={saving}
                              placeholder="provider:model-id"
                              onChange={(event) => {
                                setCustomModel(event.target.value);
                                setModel(event.target.value);
                              }}
                            />
                          </div>
                        ) : null}
                        <EmbedderConfigForm
                          descriptor={embeddingDescriptors.find((item) => item.provider === embeddingProviderFromSpec(modelValue || model)) ?? null}
                          values={embedderOptions}
                          disabled={saving}
                          onChange={setEmbedderOptions}
                        />
                      </>
                    ) : null}
                  </div>
                </details>
              ) : null}

              {isRoot && (stats || indexDetails) ? (
                <details className="libraryHubDisclosure">
                  <summary className="libraryHubDisclosureSummary">
                    <span className="libraryHubDisclosureText">
                      <span className="libraryHubDisclosureTitle">
                        <span className="libraryHubStageTag">3 · Index</span>
                        Ingestion output · Index &amp; Diagnostics
                      </span>
                      <span className="libraryHubDisclosureSub">{indexSummaryLine}</span>
                    </span>
                    <ChevronRight size={14} className="libraryHubDisclosureChev" aria-hidden="true" />
                  </summary>
                  <div className="libraryHubDisclosureBody">
                    <div className="libraryHubKvList">
                      <div className="libraryHubKvItem">
                        <span>Searchable chunks</span>
                        <strong>
                          {stats?.indexedChunks != null
                            ? stats.sourceChunks != null && stats.sourceChunks !== stats.indexedChunks
                              ? `${stats.indexedChunks.toLocaleString()} / ${stats.sourceChunks.toLocaleString()}`
                              : stats.indexedChunks.toLocaleString()
                            : formatCount(stats?.sourceChunks ?? null)}
                        </strong>
                      </div>
                      <div className="libraryHubKvItem">
                        <span>Index status</span>
                        <strong>
                          {stats?.indexExists == null
                            ? 'Checking'
                            : !stats.indexExists
                              ? 'Not built'
                              : stats.indexFresh
                                ? `Fresh${stats.indexBytes != null ? ` · ${formatBytes(stats.indexBytes)}` : ''}`
                                : `Out of date${stats.indexBytes != null ? ` · ${formatBytes(stats.indexBytes)}` : ''}`}
                        </strong>
                      </div>
                      <div className="libraryHubKvItem">
                        <span>Embedding model</span>
                        <strong>{savedModelShort}</strong>
                      </div>
                      <div className="libraryHubKvItem">
                        <span>Pages</span>
                        <strong>{formatCount(stats?.pages ?? null)}</strong>
                      </div>
                    </div>
                    {(onInspectLibrary || onManageIndex || onOpenTrash) ? (
                      <div className="libraryHubBtnRow">
                        {onInspectLibrary ? (
                          <button type="button" className="libraryHubBtn" onClick={() => onInspectLibrary(rootPath)}>
                            Inspect archives
                          </button>
                        ) : null}
                        {onManageIndex ? (
                          <button type="button" className="libraryHubBtn" onClick={() => onManageIndex(rootPath)}>
                            {stats?.indexExists ? 'Update index' : 'Build index'}
                          </button>
                        ) : null}
                        {onOpenTrash ? (
                          <button type="button" className="libraryHubBtn" onClick={() => onOpenTrash(rootPath)}>
                            Library trash…
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                    {indexDetails ? (
                      <details className="libraryHubSubDisclosure">
                        <summary>
                          <span>Full index report</span>
                          <ChevronRight size={13} className="libraryHubDisclosureChev" aria-hidden="true" />
                        </summary>
                        <div className="libraryHubSubDisclosureBody">
                          {indexDetails}
                        </div>
                      </details>
                    ) : null}
                  </div>
                </details>
              ) : null}
            </div>
          </section>
        ) : null}
      </div>

      {/* Unified Sticky Save Bar (visible only when dirty) */}
      {anyDirty ? (
        <div className="libraryHubSaveBar" role="region" aria-label="Unsaved changes">
          <span className="libraryHubSaveMsg">
            <span className="libraryDirtyDot" aria-hidden="true" />
            {pipelineDirty && embeddingDirty
              ? 'Unsaved processing & embedding changes'
              : embeddingDirty
                ? 'Unsaved embedding changes'
                : 'Unsaved processing changes'}
          </span>
          <div className="libraryHubBtnRow">
            <button type="button" className="libraryHubBtn" disabled={saving} onClick={discardAll}>
              Discard
            </button>
            <button
              type="button"
              className="libraryHubBtn libraryHubBtn--primary"
              disabled={saving || (embeddingDirty && !modelValue)}
              onClick={saveAll}
            >
              {saving ? 'Saving…' : 'Save & Sync'}
            </button>
          </div>
        </div>
      ) : null}
    </article>
  );
}

function resolveStatusBadge(
  health: LibraryHealth | null,
  stats: LibraryPanelStats | null,
  syncing: boolean,
): { label: string; tone: 'good' | 'warn' | 'accent' | 'neutral' } {
  if (syncing) return { label: 'Syncing…', tone: 'accent' };
  if (health) {
    if (health.state === 'ready') return { label: health.label, tone: 'good' };
    if (health.state === 'attention') return { label: health.label, tone: 'warn' };
    if (health.state === 'working') return { label: health.label, tone: 'accent' };
    return { label: health.label, tone: 'neutral' };
  }
  if (stats?.indexExists === false) return { label: 'Not indexed', tone: 'neutral' };
  if (stats?.indexFresh === true) return { label: 'Ready', tone: 'good' };
  if (stats?.indexFresh === false) return { label: 'Out of date', tone: 'warn' };
  return { label: 'Ready', tone: 'good' };
}

function buildIndexSummary(stats: LibraryPanelStats | null): string {
  if (!stats) return 'Index & archive diagnostics';
  const parts: string[] = [];
  const chunks = stats.indexedChunks ?? stats.sourceChunks;
  if (chunks != null) parts.push(`${chunks.toLocaleString()} chunks`);
  if (stats.indexBytes != null) parts.push(formatBytes(stats.indexBytes));
  if (stats.indexExists === false) parts.push('Not built');
  else if (stats.indexFresh === true) parts.push('Fresh');
  else if (stats.indexFresh === false) parts.push('Out of date');
  return parts.join(' · ') || 'Index & archive diagnostics';
}
