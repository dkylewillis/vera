import {
  AlertTriangle,
  FilePlus,
  FileText,
  Folder,
  FolderPlus,
  RefreshCw,
  SkipForward,
  Square,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { EmbedderConfigForm } from './EmbedderConfigForm';
import {
  InputsForm,
  pluginConfigToSave,
  pluginInputsSchema,
  resolvePluginConfigFromFile,
  serializePluginConfig,
} from './InputsForm';
import { OcrLanguagePackManager } from './OcrLanguagePackManager';
import {
  CUSTOM_EMBEDDING_VALUE,
  DEFAULT_EMBEDDING_MODEL,
  EMBEDDING_MODEL_PRESETS,
  embeddingModelLabel,
  embeddingModelsMatch,
  embeddingProviderFromSpec,
  embeddingSelectValue,
  pipelineInstallHint,
  pipelineSelectOptions,
  presetOptionAvailable,
} from '../lib/convertPresets';
import { fileName } from '../lib/formatting';
import type {
  BatchConvertResult,
  EmbedderDescriptor,
  PipelineDescriptor,
  PipelineOptions,
} from '../types';

const MAX_LISTED_FILES = 6;

export function ConvertPanel({
  convertMode,
  selectedPdfs,
  batchDirectory,
  batchRecursive,
  batchOverwrite,
  storeOriginal,
  embeddingModel,
  embeddingProviders,
  embeddingDescriptors,
  embedderOptions,
  ingestPipeline,
  ingestPipelineDescriptors,
  pipelineOptions,
  attachedPluginConfigPath = '',
  pluginConfigNotice = '',
  pluginConfigNoticeError = false,
  libraryModel,
  libraryPolicyNote = null,
  busy,
  convertLocked,
  librarySyncing = false,
  conversionInProgress,
  modelsPreparing,
  reconvertBusy,
  reconvertNotice,
  conversionStatus,
  conversionError,
  batchConvertResult,
  onSelectedPdfsChange,
  onBatchDirectoryChange,
  onBatchRecursiveChange,
  onBatchOverwriteChange,
  onStoreOriginalChange,
  onEmbeddingModelChange,
  onSaveEmbeddingModel,
  onSaveEmbedderOptions,
  onSaveIngestPipeline,
  onSavePipelineOptions,
  onAttachPluginConfig,
  onDetachPluginConfig,
  onReloadPluginConfig,
  onChoosePdfs,
  onChooseDirectory,
  onToggleSelectedPdf,
  onConvert,
  onSkip,
  onStop,
}: {
  convertMode: 'batch' | 'selected';
  selectedPdfs: string[];
  batchDirectory: string;
  batchRecursive: boolean;
  batchOverwrite: boolean;
  storeOriginal: boolean;
  embeddingModel: string;
  embeddingProviders: string[];
  embeddingDescriptors: EmbedderDescriptor[];
  embedderOptions: PipelineOptions;
  ingestPipeline: string;
  ingestPipelineDescriptors: PipelineDescriptor[];
  pipelineOptions: PipelineOptions;
  /** Attached JSON plugin config file acting as live source of truth, if any. */
  attachedPluginConfigPath?: string;
  pluginConfigNotice?: string;
  pluginConfigNoticeError?: boolean;
  /** Model already used by the library the target belongs to. */
  libraryModel: { library: string; model: string } | null;
  /** Shown when Convert will sync a library instead of using the options below. */
  libraryPolicyNote?: string | null;
  busy: boolean;
  convertLocked: boolean;
  /** This Convert target's library is already syncing. */
  librarySyncing?: boolean;
  conversionInProgress: boolean;
  modelsPreparing?: boolean;
  reconvertBusy: boolean;
  reconvertNotice: string | null;
  conversionStatus: string | null;
  conversionError: string | null;
  batchConvertResult: BatchConvertResult | null;
  onSelectedPdfsChange: (paths: string[]) => void;
  onBatchDirectoryChange: (value: string) => void;
  onBatchRecursiveChange: (value: boolean) => void;
  onBatchOverwriteChange: (value: boolean) => void;
  onStoreOriginalChange: (value: boolean) => void;
  onEmbeddingModelChange: (value: string) => void;
  onSaveEmbeddingModel: (model: string) => void;
  onSaveEmbedderOptions: (next: PipelineOptions) => void;
  onSaveIngestPipeline: (pipeline: string) => void;
  onSavePipelineOptions: (next: PipelineOptions) => void;
  onAttachPluginConfig?: (filePath: string, options: PipelineOptions) => void;
  onDetachPluginConfig?: () => void;
  onReloadPluginConfig?: () => void;
  onChoosePdfs: () => void;
  onChooseDirectory: () => void;
  onToggleSelectedPdf: (pdfPath: string) => void;
  onConvert: () => void;
  onSkip: () => void;
  onStop: () => void;
}) {
  const activePipelineDescriptor = ingestPipelineDescriptors.find(
    (item) => item.spec === ingestPipeline || item.provider === ingestPipeline,
  ) ?? null;
  const [localConfigNotice, setLocalConfigNotice] = useState('');
  const [localConfigNoticeError, setLocalConfigNoticeError] = useState(false);
  useEffect(() => {
    setLocalConfigNotice('');
    setLocalConfigNoticeError(false);
  }, [ingestPipeline, attachedPluginConfigPath]);
  const activeEmbedderProvider = embeddingProviderFromSpec(embeddingModel);
  const activeEmbedderDescriptor = embeddingDescriptors.find(
    (item) => item.provider === activeEmbedderProvider,
  ) ?? null;
  const pipelineOptionsForSelect = pipelineSelectOptions(ingestPipelineDescriptors);
  const installedPipelineProviders = ingestPipelineDescriptors
    .filter((item) => item.installed)
    .map((item) => item.provider);
  const showPipelineSelect = pipelineOptionsForSelect.length > 1;
  const isCustomModel = embeddingSelectValue(embeddingModel) === CUSTOM_EMBEDDING_VALUE;
  const modelMismatch = Boolean(
    libraryModel && embeddingModel.trim() && !embeddingModelsMatch(libraryModel.model, embeddingModel),
  );
  // A non-default model is otherwise hidden inside the collapsed Advanced section.
  const customizedModel = !embeddingModelsMatch(embeddingModel, DEFAULT_EMBEDDING_MODEL);
  const visionModel = activePipelineDescriptor?.fields.some((field) => field.key === 'vlm_model')
    ? String(pipelineOptions.vlm_model || '').split('/').pop()
    : '';
  const hasTarget = convertMode === 'selected' ? selectedPdfs.length > 0 : Boolean(batchDirectory.trim());
  const listedFiles = selectedPdfs.slice(0, MAX_LISTED_FILES);
  const unlistedFiles = selectedPdfs.length - listedFiles.length;

  async function attachPluginConfig() {
    const picked = await window.vera.pickPluginConfigFile();
    if (!picked) return;
    const resolved = resolvePluginConfigFromFile(activePipelineDescriptor, picked.text);
    if (!resolved.ok) {
      setLocalConfigNotice(resolved.error);
      setLocalConfigNoticeError(true);
      return;
    }
    if (onAttachPluginConfig) {
      onAttachPluginConfig(picked.path, resolved.options);
    } else {
      onSavePipelineOptions(resolved.options);
    }
    setLocalConfigNotice(`Attached ${fileName(picked.path)}.`);
    setLocalConfigNoticeError(false);
  }

  async function savePluginConfigAs() {
    const options = pluginConfigToSave(activePipelineDescriptor, pipelineOptions);
    const name = `${activePipelineDescriptor?.spec || ingestPipeline || 'pipeline'}-plugin-config.json`;
    const savedPath = await window.vera.saveTextFile(name, serializePluginConfig(options));
    if (!savedPath) return;
    if (onAttachPluginConfig) {
      onAttachPluginConfig(savedPath, options);
    } else {
      onSavePipelineOptions(options);
    }
    setLocalConfigNotice(`Saved and attached ${fileName(savedPath)}.`);
    setLocalConfigNoticeError(false);
  }

  const activeConfigNotice = localConfigNotice || pluginConfigNotice;
  const activeConfigNoticeError = localConfigNotice ? localConfigNoticeError : pluginConfigNoticeError;

  const convertLabel = conversionInProgress
    ? 'Converting…'
    : librarySyncing
      ? 'Syncing…'
      : modelsPreparing
      ? 'Downloading models…'
      : reconvertBusy
        ? 'Preparing…'
        : convertMode === 'batch'
          ? 'Convert folder'
          : selectedPdfs.length
            ? `Convert ${selectedPdfs.length} file${selectedPdfs.length === 1 ? '' : 's'}`
            : 'Convert';

  return (
    <div className="convertView">
      <section className="convertTarget" aria-label="What to convert">
        <span className="fieldLabel">What to convert</span>
        {convertMode === 'batch' && batchDirectory.trim() ? (
          <div className="convertTargetItem" title={batchDirectory}>
            <Folder size={14} aria-hidden="true" />
            <span className="convertTargetName">
              {fileName(batchDirectory) || batchDirectory}
              <span className="convertTargetHint">{batchRecursive ? ' and subfolders' : ''}</span>
            </span>
            <button
              type="button"
              className="ghostIcon tiny visible"
              onClick={() => onBatchDirectoryChange('')}
              disabled={convertLocked}
              title="Clear folder"
              aria-label="Clear folder"
            >
              <X size={12} />
            </button>
          </div>
        ) : convertMode === 'selected' && selectedPdfs.length > 0 ? (
          <ul className="convertTargetList">
            {listedFiles.map((filePath) => (
              <li key={filePath} className="convertTargetItem" title={filePath}>
                <FileText size={14} aria-hidden="true" />
                <span className="convertTargetName">{fileName(filePath)}</span>
                <button
                  type="button"
                  className="ghostIcon tiny visible"
                  onClick={() => onToggleSelectedPdf(filePath)}
                  disabled={convertLocked}
                  title="Remove from selection"
                  aria-label={`Remove ${filePath}`}
                >
                  <X size={12} />
                </button>
              </li>
            ))}
            {unlistedFiles > 0 ? (
              <li className="convertTargetMore">
                and {unlistedFiles} more ·{' '}
                <button type="button" className="sideLink" onClick={() => onSelectedPdfsChange([])} disabled={convertLocked}>
                  Clear
                </button>
              </li>
            ) : null}
          </ul>
        ) : (
          <p className="sideMuted">
            Choose files or a folder, or right-click in Explorer and choose Convert to start right away.
          </p>
        )}
        <div className="convertTargetActions">
          <button type="button" className="secondaryAction" onClick={() => void onChoosePdfs()} disabled={busy || convertLocked}>
            <FilePlus size={15} />
            Add files…
          </button>
          <button type="button" className="secondaryAction" onClick={() => void onChooseDirectory()} disabled={busy || convertLocked}>
            <FolderPlus size={15} />
            Choose folder…
          </button>
        </div>
      </section>

      {libraryPolicyNote ? (
        <div className="convertWarning" role="note">
          <AlertTriangle size={14} aria-hidden="true" />
          <span>{libraryPolicyNote}</span>
        </div>
      ) : null}
      {modelMismatch && libraryModel && !libraryPolicyNote ? (
        <div className="convertWarning" role="note">
          <AlertTriangle size={14} aria-hidden="true" />
          <span>
            {fileName(libraryModel.library)} uses {embeddingModelLabel(libraryModel.model)}, but this conversion uses {embeddingModelLabel(embeddingModel)}. Mixing models leaves some documents out of semantic search.{' '}
            <button
              type="button"
              className="sideLink"
              disabled={convertLocked}
              onClick={() => void onSaveEmbeddingModel(libraryModel.model)}
            >
              Use {embeddingModelLabel(libraryModel.model)}
            </button>
          </span>
        </div>
      ) : null}

      {reconvertNotice ? (
        <p className="sideMuted reconvertStatus" role="status">
          {reconvertBusy ? <RefreshCw size={12} className="spinning" aria-hidden="true" /> : null}
          <span>{reconvertNotice}</span>
        </p>
      ) : null}
      <div className="convertActions">
        <button
          className="sidePrimary"
          onClick={onConvert}
          disabled={!hasTarget || busy || convertLocked || Boolean(modelsPreparing)}
        >
          <RefreshCw size={16} className={convertLocked || modelsPreparing ? 'spinning' : undefined} />
          {convertLabel}
        </button>
        {conversionInProgress ? (
          <button
            type="button"
            className="secondaryAction convertStop"
            onClick={onSkip}
            disabled={conversionStatus === 'Stopping…'}
            title="Skip current file and continue"
            aria-label="Skip current file"
          >
            <SkipForward size={14} />
            Skip
          </button>
        ) : null}
        {conversionInProgress || modelsPreparing ? (
          <button
            type="button"
            className="secondaryAction convertStop"
            onClick={onStop}
            disabled={conversionStatus === 'Stopping…'}
            title="Stop conversion"
            aria-label="Stop conversion"
          >
            <Square size={12} fill="currentColor" />
            Stop
          </button>
        ) : null}
      </div>
      {conversionError ? <p className="sideMuted" role="alert">{conversionError}</p> : null}
      {batchConvertResult ? <ConvertResult result={batchConvertResult} /> : null}

      <details className="convertAdvanced">
        <summary>
          Options
          {customizedModel ? <span className="convertAdvancedHint"> · {embeddingModelLabel(embeddingModel) || 'custom model'}</span> : null}
          {visionModel ? <span className="convertAdvancedHint"> · vision {visionModel}</span> : null}
        </summary>
        <section className="convertOptionGroup">
          <span className="fieldLabel">Saving</span>
          <label className="miniCheck">
            <input type="checkbox" checked={batchOverwrite} onChange={(event) => onBatchOverwriteChange(event.target.checked)} />
            <span>Replace existing .vera files</span>
          </label>
          {convertMode === 'batch' ? (
            <label className="miniCheck">
              <input type="checkbox" checked={batchRecursive} onChange={(event) => onBatchRecursiveChange(event.target.checked)} />
              <span>Include subfolders</span>
            </label>
          ) : null}
          <label
            className="miniCheck"
            title="Makes each .vera self-contained, so you can share it or preview it without the source file."
          >
            <input type="checkbox" checked={storeOriginal} onChange={(event) => onStoreOriginalChange(event.target.checked)} />
            <span>Keep a copy of the original file inside the .vera</span>
          </label>
          <p className="sideMuted">Each .vera is saved next to its source (Report.pdf becomes Report.pdf.vera). Files that are already converted are skipped unless you replace them.</p>
        </section>
        <section className="convertOptionGroup">
        <label className="field">
          <span>Embedding model</span>
          <p className="sideMuted">
            Stored with each file so Search can match similar wording later.
            It does not read the page, and it is not the model that answers in Chat.
            Use the same one for every file in a library.
          </p>
          <select
            value={embeddingSelectValue(embeddingModel)}
            onChange={(event) => {
              const next = event.target.value;
              if (next === CUSTOM_EMBEDDING_VALUE) {
                if (!isCustomModel) onEmbeddingModelChange('');
                return;
              }
              void onSaveEmbeddingModel(next);
            }}
            disabled={convertLocked}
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
                const spec = item.default_model_id
                  ? `${item.provider}:${item.default_model_id}`
                  : item.provider;
                return (
                  <option key={item.provider} value={spec}>
                    {item.label || spec}
                  </option>
                );
              })}
            <option value={CUSTOM_EMBEDDING_VALUE}>Custom provider:model-id…</option>
          </select>
        </label>
        {isCustomModel ? (
          <label className="field">
            <span>Custom embedding spec</span>
            <input
              list="embedding-provider-specs"
              value={embeddingModel}
              onChange={(event) => onEmbeddingModelChange(event.target.value)}
              onBlur={() => void onSaveEmbeddingModel(embeddingModel)}
              placeholder="provider:model-id"
              disabled={convertLocked}
            />
            <datalist id="embedding-provider-specs">
              <option value="hashing" />
              <option value="sentence-transformers:all-MiniLM-L6-v2" />
              {embeddingDescriptors.map((item) => (
                <option
                  key={item.provider}
                  value={item.default_model_id ? `${item.provider}:${item.default_model_id}` : `${item.provider}:`}
                />
              ))}
            </datalist>
          </label>
        ) : null}
        {activeEmbedderProvider === 'openai' ? (
          <p className="sideMuted">Needs an OpenAI API key (File &gt; Settings → Embeddings) and bills per conversion. Someone else needs that same key to search these files by meaning.</p>
        ) : !embeddingProviders.includes('sentence-transformers') && activeEmbedderProvider === 'sentence-transformers' ? (
          <p className="sideMuted">MiniLM is not available in this sidecar. Run <code>uv sync --extra app</code> and restart the app, or choose another model.</p>
        ) : null}
        <EmbedderConfigForm
          descriptor={activeEmbedderDescriptor}
          values={embedderOptions}
          disabled={convertLocked}
          onChange={(next) => { void onSaveEmbedderOptions(next); }}
        />
        </section>
        <section className="convertOptionGroup">
          <span className="fieldLabel">Ingest pipeline</span>
          <p className="sideMuted">
            How each page is split into searchable pieces. Reports use the PDF pipeline.
            Construction drawings use a vision model, which sends sheet images to that provider.
          </p>
        {showPipelineSelect ? (
          <>
            <label className="field">
              <select
                aria-label="Ingest pipeline"
                value={
                  pipelineOptionsForSelect.some((option) => option.value === ingestPipeline)
                    ? ingestPipeline
                    : ingestPipeline || 'pymupdf'
                }
                onChange={(event) => void onSaveIngestPipeline(event.target.value)}
                disabled={convertLocked}
              >
                {pipelineOptionsForSelect.map((option) => {
                  const available = presetOptionAvailable(option, installedPipelineProviders);
                  return (
                    <option key={option.value} value={option.value} disabled={!available}>
                      {available ? option.label : `${option.label} (not installed)`}
                    </option>
                  );
                })}
                {!pipelineOptionsForSelect.some((option) => option.value === ingestPipeline)
                  && ingestPipeline
                  ? <option value={ingestPipeline}>{ingestPipeline}</option>
                  : null}
              </select>
            </label>
            {!activePipelineDescriptor?.installed ? (
              <p className="sideMuted">{pipelineInstallHint(ingestPipeline, ingestPipelineDescriptors) || 'Choose an ingest pipeline.'}</p>
            ) : null}
          </>
        ) : null}
        <InputsForm
          descriptor={activePipelineDescriptor}
          values={pipelineOptions}
          disabled={convertLocked}
          headerSlot={pluginInputsSchema(activePipelineDescriptor) ? (
            <div className="inputsPluginConfig" role="region" aria-label="Plugin config source">
              <div className="inputsPluginConfigHead">
                <span className="inputsPluginConfigLabel">Config source</span>
                <span className="inputsPluginConfigMode">
                  {attachedPluginConfigPath ? 'Attached file' : 'App settings'}
                </span>
              </div>
              {attachedPluginConfigPath ? (
                <div className="convertTargetItem" title={attachedPluginConfigPath}>
                  <FileText size={14} aria-hidden="true" />
                  <span className="convertTargetName">
                    {fileName(attachedPluginConfigPath)}
                    <span className="convertTargetHint"> · live plugin config</span>
                  </span>
                  {onDetachPluginConfig ? (
                    <button
                      type="button"
                      className="ghostIcon tiny visible"
                      onClick={onDetachPluginConfig}
                      disabled={convertLocked}
                      title="Detach plugin config file"
                      aria-label="Detach plugin config file"
                    >
                      <X size={12} />
                    </button>
                  ) : null}
                </div>
              ) : null}
              <div className="inputsPluginConfigActions">
                <button
                  type="button"
                  className="sideLink"
                  disabled={convertLocked}
                  onClick={() => { void attachPluginConfig(); }}
                >
                  {attachedPluginConfigPath ? 'Change plugin config' : 'Attach plugin config'}
                </button>
                {attachedPluginConfigPath && onReloadPluginConfig ? (
                  <button
                    type="button"
                    className="sideLink"
                    disabled={convertLocked}
                    onClick={onReloadPluginConfig}
                  >
                    Reload
                  </button>
                ) : null}
                <button
                  type="button"
                  className="sideLink"
                  disabled={convertLocked}
                  onClick={() => { void savePluginConfigAs(); }}
                >
                  {attachedPluginConfigPath ? 'Save plugin config as…' : 'Save plugin config'}
                </button>
              </div>
              {activeConfigNotice ? (
                <p className={activeConfigNoticeError ? 'inputsPluginConfigNotice is-error' : 'inputsPluginConfigNotice'}>
                  {activeConfigNotice}
                </p>
              ) : attachedPluginConfigPath ? (
                <p className="inputsPluginConfigNotice">
                  Form edits save directly to {fileName(attachedPluginConfigPath)}.
                </p>
              ) : null}
            </div>
          ) : null}
          onChange={(next) => { void onSavePipelineOptions(next); }}
        />
        {activePipelineDescriptor?.capabilities?.ocr_engine === 'tesseract' ? (
          <OcrLanguagePackManager
            language={String(pipelineOptions.ocr_language ?? 'eng')}
            disabled={convertLocked}
          />
        ) : null}
        </section>
        <button
          type="button"
          className="sideLink"
          onClick={() => { void window.vera.openConvertLog(); }}
        >
          Open convert log
        </button>
      </details>
    </div>
  );
}

function ConvertResult({ result }: { result: BatchConvertResult }) {
  const upToDate = result.skipped;
  const problems = result.failed + result.malformed;
  const warningCount = result.warnings?.length ?? 0;
  const parts = [
    upToDate ? `${upToDate} already up to date` : '',
    result.user_skipped ? `${result.user_skipped} skipped by you` : '',
    warningCount ? `${warningCount} with warnings` : '',
    result.renamed ? `${result.renamed} renamed` : '',
    result.failed ? `${result.failed} failed` : '',
    result.malformed ? `${result.malformed} damaged .vera file${result.malformed === 1 ? '' : 's'}` : '',
  ].filter(Boolean);
  const details = [
    ...result.errors.map((entry) => ({ key: entry.input, text: `${fileName(entry.input)}: ${entry.error}`, title: entry.error, tone: 'error' as const })),
    ...result.malformed_existing.map((entry) => ({ key: entry.output, text: `${fileName(entry.output)}: ${entry.issues.join('; ')}`, title: entry.issues.join('; '), tone: 'error' as const })),
    ...(result.warnings ?? []).flatMap((entry) => entry.warnings.map((message, index) => ({
      key: `${entry.input}:${index}`,
      text: `${fileName(entry.input)}: ${message}`,
      title: message,
      tone: 'warning' as const,
    }))),
    ...(result.notes ?? []).flatMap((entry) => entry.notes.map((message, index) => ({
      key: `${entry.input}:note:${index}`,
      text: `${fileName(entry.input)}: ${message}`,
      title: message,
      tone: 'muted' as const,
    }))),
    ...(result.renamed_existing ?? []).map((entry) => ({
      key: `renamed:${entry.from}`,
      text: `${fileName(entry.from)} renamed to ${fileName(entry.to)}`,
      title: `${entry.from} → ${entry.to}`,
      tone: 'muted' as const,
    })),
    ...(result.skipped_by_user || []).map((filePath) => ({ key: filePath, text: `${fileName(filePath)}: skipped`, title: filePath, tone: 'muted' as const })),
  ];
  return (
    <div className={problems ? 'batchConvertReport hasProblems' : 'batchConvertReport'} role="status">
      <strong>
        {result.converted === 0 && problems === 0 && upToDate > 0
          ? 'Everything is already converted'
          : `${result.converted} converted`}
      </strong>
      {parts.length ? <span>{parts.join(' · ')}</span> : null}
      {details.length ? (
        <details>
          <summary>Show details</summary>
          {details.map((entry) => (
            <div
              className={entry.tone === 'error' ? 'batchConvertError' : entry.tone === 'warning' ? 'batchConvertWarning' : 'batchConvertSkipped'}
              key={entry.key}
              title={entry.title}
            >
              {entry.text}
            </div>
          ))}
        </details>
      ) : null}
    </div>
  );
}
