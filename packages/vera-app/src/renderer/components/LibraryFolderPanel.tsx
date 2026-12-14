import { useEffect, useState, type ReactNode } from 'react';
import type { EmbedderDescriptor, PipelineDescriptor, PipelineOptions } from '../../shared/contracts';
import { formatBytes } from '../lib/formatting';
import type { InspectResult, LibraryIndexStatus } from '../types';
import { EmbedderConfigForm } from './EmbedderConfigForm';
import { InputsForm, optionsForPlugin, pluginInputsSchema } from './InputsForm';
import { OcrLanguagePackManager } from './OcrLanguagePackManager';
import { PipelineInputs } from './PipelineInputs';
import {
  CUSTOM_EMBEDDING_VALUE,
  DEFAULT_EMBEDDING_MODEL,
  EMBEDDING_MODEL_PRESETS,
  embeddingProviderFromSpec,
  embeddingSelectValue,
  presetOptionAvailable,
} from '../lib/convertPresets';
import { fileName } from '../lib/formatting';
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

const INHERIT = '';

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

/**
 * Conversion settings for the library folder selected in the right pane.
 * A document that is already open stays in the viewer; this panel is what
 * the pane shows when it is not showing that document.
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
  stats = null,
  indexDetails = null,
  onSavePipeline,
  onSaveEmbedding,
}: {
  rootPath: string;
  folderPath: string;
  pipelines: LibraryPipelines | null;
  descriptors: PipelineDescriptor[];
  pipelineConfigs: Record<string, PipelineOptions>;
  embeddingProviders: string[];
  embeddingDescriptors: EmbedderDescriptor[];
  saving?: boolean;
  /** Library totals. Shown on the library root. */
  stats?: LibraryPanelStats | null;
  /** Index report, shown only for the library root. */
  indexDetails?: ReactNode;
  onSavePipeline: (folderPath: string, parser: string | null, pipelineOptions?: PipelineOptions) => void;
  onSaveEmbedding: (rootPath: string, model: string, embedderOptions: PipelineOptions) => void;
}) {
  const relative = libraryRelativeFolder(rootPath, folderPath) ?? '';
  const isRoot = relative === '';
  const initialFolder = libraryRelativeFolder(rootPath, folderPath) ?? '';
  const initialSpec = pipelines
    ? (ownPdfRule(pipelines, initialFolder, descriptors)?.parser ?? INHERIT)
    : INHERIT;
  const [selected, setSelected] = useState(initialSpec);
  const [options, setOptions] = useState<PipelineOptions>(() => {
    if (!pipelines) return {};
    if (initialSpec) return savedInputs(pipelines, initialFolder, initialSpec, descriptors, pipelineConfigs);
    const inherited = folderPipelineState(pipelines, initialFolder, descriptors).inherited;
    return optionsForPlugin(
      findDescriptor(inherited.parser, descriptors),
      asPipelineOptions(inheritedPipelineOptions(pipelines, initialFolder, descriptors)),
    );
  });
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
    const shown = initial
      ? savedInputs(pipelines, folder, initial, descriptors, pipelineConfigs)
      : optionsForPlugin(
        findDescriptor(folderPipelineState(pipelines, folder, descriptors).inherited.parser, descriptors),
        asPipelineOptions(inheritedPipelineOptions(pipelines, folder, descriptors)),
      );
    setOptions(shown);
    const nextModel = pipelines.model || DEFAULT_EMBEDDING_MODEL;
    setModel(nextModel);
    setCustomModel(embeddingSelectValue(nextModel) === CUSTOM_EMBEDDING_VALUE ? nextModel : '');
    setEmbedderOptions(asPipelineOptions(pipelines.embedder_options));
  }, [loadedKey, pipelines, rootPath, folderPath, descriptors, pipelineConfigs]);

  if (!pipelines) {
    return (
      <article className="viewerInfoView infoView libraryFolderPanel">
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
  const sourceLine = selected
    ? 'This folder sets it.'
    : `Set by ${pipelineSourceLabel(state.inherited.ruleFolder)}.`;
  const inheritedName = pipelineDisplayName(state.inherited.parser, descriptors);
  const savedSpec = own?.parser ?? INHERIT;
  const pipelineDirty = selected !== savedSpec || (
    selected !== INHERIT && !sameOptions(options, savedInputs(pipelines, relative, selected, descriptors, pipelineConfigs))
  );
  const modelValue = embeddingSelectValue(model) === CUSTOM_EMBEDDING_VALUE ? customModel.trim() : model;
  const savedModel = pipelines.model || DEFAULT_EMBEDDING_MODEL;
  const embeddingDirty = modelValue !== savedModel || !sameOptions(embedderOptions, asPipelineOptions(pipelines.embedder_options));
  const customSelected = embeddingSelectValue(model) === CUSTOM_EMBEDDING_VALUE;
  const complexInputs = usesExtractSchema(activeDescriptor);
  const flatFields = complexInputs ? [] : (activeDescriptor?.fields ?? []);
  const showOcrPacks = activeDescriptor?.capabilities?.ocr_engine === 'tesseract';
  const showInputs = complexInputs
    || flatFields.length > 0
    || Boolean(activeDescriptor?.notes?.some((note) => note.trim()))
    || showOcrPacks;
  const inputsLocked = saving || selected === INHERIT;
  const optionsNote = selected === INHERIT
    ? `${activeName} is using these settings, set by ${pipelineSourceLabel(state.inherited.ruleFolder)}. Choose a pipeline for this folder to change them.`
    : `These settings belong to ${activeName}. They change how that pipeline splits pages and reads scanned text.`;

  function choose(spec: string) {
    setSelected(spec);
    if (!spec) {
      setOptions(optionsForPlugin(
        findDescriptor(state.inherited.parser, descriptors),
        asPipelineOptions(inheritedPipelineOptions(pipelines as LibraryPipelines, relative, descriptors)),
      ));
      return;
    }
    setOptions(savedInputs(pipelines as LibraryPipelines, relative, spec, descriptors, pipelineConfigs));
  }

  return (
    <article className="viewerInfoView infoView libraryFolderPanel">
      <header className="libraryFolderHead">
        <h3>{isRoot ? 'Library' : fileName(folderPath)}</h3>
        <p className="sideMuted" title={folderPath}>{folderPath}</p>
      </header>
      {isRoot && stats ? <LibraryStats stats={stats} /> : null}
      <section className="librarySection" aria-labelledby="library-pipeline-heading">
        <h3 id="library-pipeline-heading">Pipeline</h3>
        <p className="libraryFolderSummary">
          PDFs here use <strong>{activeName}</strong>. {sourceLine}
        </p>
        <div className="folderPipelineChoices" role="radiogroup" aria-label="PDF pipeline">
        <label className={`folderPipelineChoice${selected === INHERIT ? ' selected' : ''}`}>
          <input
            type="radio"
            name="library-folder-pipeline"
            value={INHERIT}
            checked={selected === INHERIT}
            disabled={saving}
            onChange={() => choose(INHERIT)}
          />
          <span>
            <strong>{isRoot ? 'Library default' : 'Same as parent folder'}</strong>
            <small>
              {state.inherited.ruleFolder === null
                ? `Uses ${inheritedName}.`
                : `Uses ${inheritedName}, set by ${pipelineSourceLabel(state.inherited.ruleFolder)}.`}
            </small>
          </span>
        </label>
        {choices.map((choice) => (
          <label key={choice.spec} className={`folderPipelineChoice${selected === choice.spec ? ' selected' : ''}`}>
            <input
              type="radio"
              name="library-folder-pipeline"
              value={choice.spec}
              checked={selected === choice.spec}
              disabled={saving}
              onChange={() => choose(choice.spec)}
            />
            <span>
              <strong>{choice.label}</strong>
              {choice.description ? <small>{choice.description}</small> : null}
              {choice.alsoReads.length ? <small>Also converts {choice.alsoReads.join(', ')} files here.</small> : null}
            </span>
          </label>
        ))}
        </div>
      </section>
      {showInputs ? (
        <section className="librarySection" aria-labelledby="library-inputs-heading">
          <h3 id="library-inputs-heading">Ingestion pipeline inputs</h3>
          <p className="sideMuted">{optionsNote}</p>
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
        </section>
      ) : null}
      <div className="libraryCommit">
        <p className="sideMuted">
          Saving reconverts PDFs here whose pipeline or inputs changed. Subfolders follow this choice unless they set their own.
        </p>
        <div className="libraryFolderActions">
          <button
            type="button"
            className="primaryAction"
            disabled={saving || !pipelineDirty}
            onClick={() => onSavePipeline(folderPath, selected || null, selected ? options : undefined)}
          >
            {saving ? 'Saving…' : 'Save and sync'}
          </button>
        </div>
      </div>
      {isRoot ? (
        <section className="libraryEmbedding">
          <h3>Embedding</h3>
          <p className="sideMuted">
            Every document in this library uses one embedding model. Changing it reconverts the library.
          </p>
          <label className="field">
            <span>Embedding model</span>
            <select
              aria-label="Library embedding model"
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
          </label>
          {customSelected ? (
            <label className="field">
              <span>Custom embedding spec</span>
              <input
                value={customModel}
                disabled={saving}
                placeholder="provider:model-id"
                onChange={(event) => {
                  setCustomModel(event.target.value);
                  setModel(event.target.value);
                }}
              />
            </label>
          ) : null}
          <EmbedderConfigForm
            descriptor={embeddingDescriptors.find((item) => item.provider === embeddingProviderFromSpec(modelValue || model)) ?? null}
            values={embedderOptions}
            disabled={saving}
            onChange={setEmbedderOptions}
          />
          <div className="libraryFolderActions">
            <button
              type="button"
              className="primaryAction"
              disabled={saving || !embeddingDirty || !modelValue}
              onClick={() => onSaveEmbedding(rootPath, modelValue, embedderOptions)}
            >
              {saving ? 'Saving…' : 'Save embedding'}
            </button>
          </div>
        </section>
      ) : null}
      {isRoot && indexDetails ? (
        <details className="libraryIndexDetails">
          <summary>Index</summary>
          {indexDetails}
        </details>
      ) : null}
    </article>
  );
}

function sameOptions(left: PipelineOptions | Record<string, unknown>, right: PipelineOptions | Record<string, unknown>): boolean {
  return stableOptions(left) === stableOptions(right);
}

function formatCount(value: number | null): string {
  if (value == null) return '-';
  return value.toLocaleString();
}

type StatBar = { value: number; max: number; label: string };

function LibraryStats({ stats }: { stats: LibraryPanelStats }) {
  const known = stats.indexedDocuments != null
    || stats.discoveredDocuments != null
    || stats.pages != null
    || stats.sourceChunks != null
    || stats.indexExists != null;
  if (!known) {
    return (
      <section className="libraryStats libraryStats--pending" aria-label="Library stats">
        <p className="sideMuted">Totals show here once this library has been checked.</p>
      </section>
    );
  }

  const documents = documentsPresentation(stats);
  const coverage = coveragePresentation(stats);
  const index = indexPresentation(stats);
  return (
    <section className="libraryStats" aria-label="Library stats">
      <StatCard label="Documents" value={documents.value} detail={documents.detail} bar={documents.bar} />
      <StatCard label="Pages" value={formatCount(stats.pages)} />
      <StatCard label="Coverage" value={coverage.value} detail={coverage.detail} bar={coverage.bar} />
      <StatCard label="Index" value={index.text} detail={index.detail} tone={index.tone} />
    </section>
  );
}

function StatCard({
  label,
  value,
  detail = '',
  bar = null,
  tone = '',
}: {
  label: string;
  value: string;
  detail?: string;
  bar?: StatBar | null;
  tone?: '' | 'good' | 'warn';
}) {
  return (
    <article className="libraryStat">
      <span className={tone ? `libraryStatValue libraryStatValue--${tone}` : 'libraryStatValue'}>{value}</span>
      <span className="libraryStatLabel">{label}</span>
      {detail ? <span className="libraryStatDetail">{detail}</span> : null}
      {bar ? <StatMeter bar={bar} /> : null}
    </article>
  );
}

function StatMeter({ bar }: { bar: StatBar }) {
  const width = bar.max > 0 ? Math.max(0, Math.min(100, (bar.value / bar.max) * 100)) : 0;
  return (
    <div
      className="libraryStatBar"
      role="meter"
      aria-label={bar.label}
      aria-valuemin={0}
      aria-valuemax={bar.max}
      aria-valuenow={bar.value}
    >
      <span style={{ width: `${width}%` }} />
    </div>
  );
}

function documentsPresentation(stats: LibraryPanelStats): { value: string; detail: string; bar: StatBar | null } {
  const indexed = stats.indexedDocuments;
  const found = stats.discoveredDocuments;
  const skipped = stats.skippedDocuments;
  const parts: string[] = [];
  if (indexed != null && found != null) {
    if (found === 0) parts.push('None yet');
    else if (indexed >= found) parts.push('All searchable');
    else parts.push(`${formatCount(indexed)} searchable`);
  } else if (indexed != null) {
    parts.push('Searchable');
  }
  if (skipped != null && skipped > 0) parts.push(`${formatCount(skipped)} skipped`);
  const bar = indexed != null && found != null && found > 0
    ? {
      value: Math.min(indexed, found),
      max: found,
      label: `${formatCount(Math.min(indexed, found))} of ${formatCount(found)} documents searchable`,
    }
    : null;
  return { value: formatCount(found ?? indexed), detail: parts.join(' · '), bar };
}

function coveragePresentation(stats: LibraryPanelStats): { value: string; detail: string; bar: StatBar | null } {
  const indexed = stats.indexedChunks;
  const source = stats.sourceChunks;
  if (source == null || indexed == null || source <= 0) {
    return { value: '-', detail: source === 0 ? 'No chunks yet' : '', bar: null };
  }
  const shown = Math.min(indexed, source);
  const pct = Math.round((shown / source) * 100);
  return {
    value: `${pct}%`,
    detail: `${formatCount(shown)} of ${formatCount(source)} chunks`,
    bar: {
      value: shown,
      max: source,
      label: `${formatCount(shown)} of ${formatCount(source)} chunks in the index`,
    },
  };
}

function indexPresentation(stats: LibraryPanelStats): { text: string; detail: string; tone: '' | 'good' | 'warn' } {
  if (stats.indexExists == null) return { text: '-', detail: '', tone: '' };
  if (!stats.indexExists) return { text: 'Missing', detail: 'Not built yet', tone: 'warn' };
  const size = stats.indexBytes == null ? '' : formatBytes(stats.indexBytes);
  if (stats.indexFresh) return { text: 'Fresh', detail: size, tone: 'good' };
  return { text: 'Stale', detail: size, tone: 'warn' };
}
