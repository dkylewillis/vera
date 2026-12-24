import type { StreamEventName } from './protocol';

export type { StreamEventName } from './protocol';
export { IPC_CHANNELS, SIDECAR_ACTIONS, STREAM_EVENTS } from './protocol';

export type ContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } };

export interface TraceMessage {
  role: string;
  content?: string | ContentPart[] | null;
  name?: string;
  tool_call_id?: string;
  tool_calls?: { id?: string; type?: string; function?: { name?: string; arguments?: string } }[];
}

export interface TraceToolCall {
  id?: string;
  name?: string;
  arguments?: Record<string, unknown>;
}

export interface StreamEvent {
  id: string;
  event: StreamEventName;
  turn?: number;
  query?: string;
  mode?: string;
  top_k?: number;
  hits?: number;
  model?: string;
  tools?: string[];
  messages?: TraceMessage[];
  content?: string;
  tool_calls?: TraceToolCall[];
  usage?: Record<string, unknown> | null;
  name?: string;
  arguments?: Record<string, unknown>;
  output?: unknown;
  unresolved?: string[];
  text?: string;
  completed?: number;
  total?: number;
  input?: string;
  phase?: string;
  chunks?: number;
  skipped?: number;
  /** `ocr_download_progress` payload. */
  language?: string;
  downloaded?: number;
}

export interface FigureResult {
  page_number: number;
  bbox?: number[];
  page_width?: number;
  page_height?: number;
  asset_id?: string;
  mime_type?: string;
  filename?: string;
  caption?: string | null;
  data_url?: string;
  included_in_context?: boolean;
}

export interface RegionResult {
  kind?: string;
  block_id?: string;
  page_number?: number;
  bbox?: number[];
  page_width?: number;
  page_height?: number;
  start?: { line?: number; column?: number };
  end?: { line?: number; column?: number };
  slide?: number;
  shape_index?: number;
  sheet?: string;
  range?: string;
}

export interface ContextChunkResult {
  chunk_id: string;
  text: string;
  page_start: number | null;
  page_end: number | null;
  heading_path: string | null;
}

export interface SearchResult {
  chunk_id: string;
  score: number;
  text: string;
  page_start: number | null;
  page_end: number | null;
  heading_path: string | null;
  source_filename: string | null;
  document_id: string;
  regions?: RegionResult[];
  figures?: FigureResult[];
  before_chunks?: ContextChunkResult[];
  after_chunks?: ContextChunkResult[];
  file?: string;
  /**
   * Optional group key from chunk metadata. Search hits flatten it here.
   * Filter rows nest it under `metadata` instead.
   */
  parent?: string;
  /** Present when the chunk was listed by filter. Search hits flatten these keys instead. */
  metadata?: Record<string, unknown>;
}

export interface SkippedSemanticModelGroup {
  model_name: string;
  dimension: number;
  error: string;
}

export interface SearchReport {
  results: SearchResult[];
  skipped_semantic_model_groups?: SkippedSemanticModelGroup[];
}

export interface ChatCitationResult {
  id: string;
  label: string;
  result: SearchResult;
}

export interface ChatAttachment {
  id: string;
  name: string;
  mime_type: string;
  data_url: string;
}

export interface ChatFileAttachment {
  id: string;
  name: string;
  source_path: string;
  vera_path: string;
  token_estimate: number;
  chunk_count: number;
  page_count: number;
  outline?: string[];
  /** Size of the dropped file, shown on its chip. */
  size_bytes?: number;
  /** First `[A#]` number for this file's chunks; fixed for the life of the chat. */
  label_start?: number;
  /** True until the first answer after the file was attached. */
  fresh?: boolean;
}

export interface AttachmentUsage {
  delivery: 'full' | 'searchable';
  searches: number;
  cited: number;
}

export interface SessionTurn {
  role: 'user' | 'assistant';
  content: string;
  citations?: ChatCitationResult[];
  attachments?: ChatAttachment[];
  searches?: { query: string; mode: string; top_k: number; hits: number; scope?: string }[];
  attachment_usage?: Record<string, AttachmentUsage>;
  drafts?: { path: string; filename: string; title: string; version: number }[];
  selected_paths?: string[];
  answer_mode?: 'retrieval' | 'agent';
  answered_from?: 'prior_evidence' | 'search' | 'attachments' | 'none';
  mode_label?: string;
  trace?: StreamEvent[];
  images_sent?: number;
  vision_fallback?: boolean;
  llm?: { provider: string; model: string; usage?: Record<string, unknown> | null };
  timestamp: number;
}

export interface Session {
  id: string;
  title: string;
  source_path: string;
  selected_paths?: string[];
  file_attachments?: ChatFileAttachment[];
  image_attachments?: ChatAttachment[];
  turns: SessionTurn[];
  created_at: number;
  updated_at: number;
}

export interface ProviderProfile {
  id: string;
  preset_key?: string;
  label: string;
  provider: string;
  base_url: string;
  api_key_env: string;
  auth_type: string;
  temperature: number;
  models: string[];
  available_models?: string[];
  models_refreshed_at?: number;
  model_options?: Record<string, {
    reasoning_effort?: string;
    fast?: boolean;
  }>;
  has_api_key?: boolean;
  /** Optional context window. Empty uses the provider default. */
  context_tokens?: number;
}

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

export type PipelineFieldType = 'string' | 'enum' | 'integer' | 'number' | 'boolean';

export interface PipelineFieldChoice {
  value: string;
  label: string;
}

export interface PipelineFieldDescriptor {
  key: string;
  label: string;
  type: PipelineFieldType;
  default?: JsonValue | null;
  description?: string;
  unit?: string | null;
  choices?: PipelineFieldChoice[];
  minimum?: number | null;
  maximum?: number | null;
  step?: number | null;
  placeholder?: string | null;
  /** When true on enum fields, GUIs may accept values outside `choices`. */
  allow_custom?: boolean;
}

export interface ExtractionTemplate {
  id: string;
  label: string;
  description?: string;
  manifest: Record<string, JsonValue>;
}

export interface PipelineCapabilities {
  chunk_unit?: 'characters' | 'tokens' | 'words';
  overlap_supported?: boolean;
  ocr_supported?: boolean;
  ocr_engine?: string | null;
  ocr_dpi_supported?: boolean;
  store_original_supported?: boolean;
  source_formats?: string[];
  requires_api_key?: boolean;
  credential_env?: string;
  extraction_supported?: boolean;
  extraction_regions_supported?: boolean;
  extraction_preview_supported?: boolean;
}

export type PipelineRuntimeSource = 'bundled' | 'external';

export interface EmbedderCapabilities {
  requires_network?: boolean;
  requires_api_key?: boolean;
  credential_env?: string;
  local_model?: boolean;
  configurable_dimension?: boolean;
  supports_model_listing?: boolean;
}

export interface EmbedderDescriptor {
  provider: string;
  label: string;
  description: string;
  installed: boolean;
  default_model_id?: string;
  example_specs?: string[];
  capabilities?: EmbedderCapabilities;
  fields: PipelineFieldDescriptor[];
  notes?: string[];
  source?: PipelineRuntimeSource;
}

export interface PipelineDescriptor {
  provider: string;
  variant: string;
  spec: string;
  label: string;
  description: string;
  installed: boolean;
  capabilities: PipelineCapabilities;
  fields: PipelineFieldDescriptor[];
  notes?: string[];
  extraction_templates?: ExtractionTemplate[];
  source?: PipelineRuntimeSource;
}

/** Opaque JSON-compatible options owned by the selected ingest pipeline. */
export type PipelineOptions = Record<string, JsonValue>;

export interface AppSettings {
  providers: ProviderProfile[];
  active_provider_id: string;
  active_model: string;
  active_mode_id: string;
  /** Model spec used to embed converted documents, independent of chat models. */
  embedding_model: string;
  /** Ingest pipeline spec (`provider[:variant]`) for PDF conversion. */
  ingest_pipeline: string;
  /** Per-pipeline Convert settings keyed by pipeline spec. */
  ingest_pipeline_configs: Record<string, PipelineOptions>;
  /** Per-pipeline attached JSON plugin config file paths keyed by pipeline spec. */
  plugin_config_files?: Record<string, string>;
  /** Per-provider Convert embedder options keyed by provider name. */
  embedder_configs?: Record<string, PipelineOptions>;
  /**
   * Runtime-only: true when a Hugging Face token is available from secure
   * storage or the process environment (`HF_TOKEN` / `HUGGING_FACE_HUB_TOKEN`).
   * Not persisted in settings.json.
   */
  has_hf_token?: boolean;
  /** Runtime-only: env var names that have a stored embedder/plugin secret. */
  has_env_secrets?: Record<string, boolean>;
  /** Local agent service. The bearer token stays in safeStorage, not here. */
  agent_service?: AgentServiceSettings;
  /** Folder where right-click Layout report writes vera-lab HTML. Empty when unset. */
  layout_lab_dir?: string;
  /**
   * When true, update checks offer GitHub prereleases. Absent or false stays on
   * stable releases.
   */
  allow_prerelease_updates?: boolean;
}

/** Progress and completion for an in-app installer download. */
export type UpdateEvent =
  | { type: 'checking' }
  | { type: 'unavailable'; message: string; detail?: string }
  | { type: 'not-available'; version: string }
  | { type: 'available'; version: string }
  | {
    type: 'progress';
    version: string;
    percent: number;
    bytesPerSecond: number;
    transferred: number;
    total: number;
  }
  | { type: 'downloaded'; version: string }
  | { type: 'error'; message: string };

export interface AgentServiceSettings {
  enabled?: boolean;
  library_roots?: string[];
  /** Explicit short names keyed by library folder. Missing keys use the folder name. */
  library_names?: Record<string, string>;
  port?: number;
  /** When true, a signed-in Pro desktop connects to the cloud relay. */
  cloud_enabled?: boolean;
}

export type RelayCloudState = 'off' | 'connecting' | 'connected' | 'standby' | 'error' | 'not_pro';

export interface RelayDevice {
  id: string;
  name: string;
  online: boolean;
  lastSeen: number;
  appVersion: string;
}

export interface RelayRouting {
  mode: 'auto' | 'pinned';
  pinned?: string;
}

export interface RelayCloudStatus {
  state: RelayCloudState;
  message: string;
  connectorUrl: string;
  device: { id: string; name: string };
  routing: RelayRouting;
  current: string | null;
  devices: RelayDevice[];
}

export type AgentServiceState = 'disabled' | 'starting' | 'running' | 'error';

export interface AgentServiceStatus {
  state: AgentServiceState;
  enabled: boolean;
  libraryRoots: string[];
  /** Explicit names only. Agents also see a fallback derived from the folder name. */
  libraryNames: Record<string, string>;
  port: number;
  url: string;
  connectFile: string;
  command: string;
  args: string[];
  token: string;
  message: string;
  lastError?: string;
  portChanged: boolean;
  cloudEnabled: boolean;
  cloud: RelayCloudStatus;
  snippets: {
    http: string;
    stdio: string;
    note: string;
  };
}

export interface CredentialResult {
  ok: boolean;
  has_api_key: boolean;
  error?: string;
}
