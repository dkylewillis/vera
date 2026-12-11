import { useEffect, useState, type ReactNode } from 'react';
import type { EmbedderDescriptor, PipelineDescriptor, PipelineOptions } from '../../shared/contracts';
import { EmbedderConfigForm } from './EmbedderConfigForm';
import { InputsForm, optionsForPlugin } from './InputsForm';
import { OcrLanguagePackManager } from './OcrLanguagePackManager';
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
      <InputsForm
        descriptor={activeDescriptor}
        values={options}
        disabled={saving || selected === INHERIT}
        onChange={setOptions}
      />
      {selected === INHERIT ? (
        <p className="sideMuted">Choose a pipeline for this folder to change its inputs.</p>
      ) : null}
      {activeDescriptor?.capabilities?.ocr_engine === 'tesseract' ? (
        <OcrLanguagePackManager
          language={String(options.ocr_language ?? 'eng')}
          disabled={saving || selected === INHERIT}
        />
      ) : null}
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
