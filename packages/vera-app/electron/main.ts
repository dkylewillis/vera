import { app, BrowserWindow, dialog, ipcMain, Menu, net, powerMonitor, protocol, safeStorage, shell } from 'electron';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, unlinkSync, watch, writeFileSync, type FSWatcher } from 'node:fs';
import { basename, delimiter, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type {
  AgentServiceSettings,
  AppSettings,
  JsonValue,
  PipelineOptions,
  CredentialResult,
  ProviderProfile,
  Session,
} from '../src/shared/contracts.js';
import { IPC_CHANNELS, SIDECAR_ACTIONS, type FolderPickPurpose } from '../src/shared/protocol.js';
import {
  LIBRARY_STARTUP_SYNC_DELAY_MS,
  LIBRARY_SYNC_INTERVAL_MS,
  claimLibrarySync,
  isManagedLibraryEvent,
  librarySyncDecision,
  librarySyncIsPaused,
  librarySyncTouchedLibrary,
  pauseLibrarySync,
  resumeLibrarySync,
  type LibrarySyncAbort,
} from './folder-watch.js';
import { DEFAULT_AGENT_SERVICE_PORT } from '../src/shared/agent-snippets.js';
import { namesForRoots } from '../src/shared/library-names.js';
import { DESKTOP_DEFAULT_EMBEDDING_MODEL } from '../src/shared/desktop-defaults.js';
import { helpLinkUrl } from '../src/shared/help-links.js';
import { pdfjsWasmFilename } from '../src/shared/pdfjs.js';
import {
  PRO_KEY_SECRET,
  PRO_PKCE_SECRET,
  PRO_PRESET_KEY,
  PRO_SESSION_SECRET,
  ensureProProviderPresent,
  parseVeraAuthCallback,
  providerCredentialKey,
  veraAuthCallbackFromArgs,
  withProProvider,
  type ProAccount,
  type ProActionResult,
  type ProSession,
} from '../src/shared/pro.js';
import { ServiceManager, type ServiceStatus } from './service-manager.js';
import { listFolderEntries } from './folder-listing.js';
import { visionRulesToUpdate, type LibraryPipelineRule } from './library-model-settings.js';
import { folderEntryType, sourceOpenDialogExtensions } from '../src/shared/source-types.js';
import { veraArchivePathFromArgs } from './file-open.js';
import { type JsonLineEvent } from './json-line-process.js';
import {
  claimProKey,
  proKeyWasRejected,
  createPkcePair,
  emptyProAccount,
  exchangeDesktopCode,
  fetchProUsage,
  mergeProCloudConfig,
  parseStoredPkce,
  parseStoredSession,
  proCloudConfigFromEnv,
  proCloudConfigFromFile,
  proCloudConfigured,
  proPageUrl,
  proSignInUrl,
  proSubscriptionActive,
  refreshProSession,
  sessionNeedsRefresh,
  type ProCloudConfig,
} from './pro-account.js';
import { loadDevice, regenerateDevice, renameDevice, type DeviceIdentity } from './device-identity.js';
import { RelayClient } from './relay-client.js';
import { RelayControl } from './relay-control.js';
import type { RelayCloudStatus } from '../src/shared/contracts.js';
import { parseSidecarJsonLine } from './sidecar-json.js';
import {
  checkForUpdatesManually,
  configureAutoUpdate,
  currentUpdateEvent,
  installDownloadedUpdate,
  setAllowPrereleaseUpdates,
  setUpdatePublisher,
} from './updates.js';
import {
  configureSidecarLogFile,
  ensureSidecarLogFile,
  formatSidecarTimingLine,
  logSidecarMessage,
  logSidecarStderr,
  sidecarLogFilePath,
} from './sidecar-log.js';

/** Source runs read the repo-root `.env`. Packaged builds use pro-cloud.json. */
function loadDevDotenv(): void {
  if (app.isPackaged) return;
  const moduleDir = dirname(fileURLToPath(import.meta.url));
  const repoRoot = resolve(moduleDir, '..', '..', '..', '..');
  const loaderPath = join(repoRoot, 'scripts', 'load-dotenv.cjs');
  if (!existsSync(loaderPath)) return;
  const { loadRepoEnv } = createRequire(import.meta.url)(loaderPath) as {
    loadRepoEnv: (env: NodeJS.ProcessEnv, root: string) => void;
  };
  loadRepoEnv(process.env, repoRoot);
}

loadDevDotenv();

/** Prefer the workspace uv venv so bundled sidecar packages resolve in source-run. */
function resolveDevPython(): string {
  if (process.env.VERA_APP_PYTHON?.trim()) {
    return process.env.VERA_APP_PYTHON.trim();
  }
  const repoRoot = resolve(process.cwd(), '..', '..');
  const candidates = [
    join(repoRoot, '.venv', 'Scripts', 'python.exe'),
    join(repoRoot, '.venv', 'bin', 'python'),
    join(process.cwd(), '.venv', 'Scripts', 'python.exe'),
    join(process.cwd(), '.venv', 'bin', 'python'),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  return 'python';
}

interface FolderEntry {
  path: string;
  name: string;
  relativePath: string;
  type: 'vera' | 'pdf' | 'md' | 'docx' | 'pptx' | 'xlsx';
}

interface WorkspaceFolderResult {
  path: string;
  name: string;
  entries: FolderEntry[];
  truncated?: boolean;
}

interface FolderWatcher {
  path: string;
  watcher: FSWatcher;
}

interface SidecarRequest {
  id?: string;
  action: string;
  [key: string]: unknown;
}

interface SidecarPayload {
  action: string;
  [key: string]: unknown;
}

interface SidecarResponse {
  id?: string;
  ok: boolean;
  result?: unknown;
  error?: string;
  traceback?: string;
  provider_error_detail?: string;
  cancelled?: boolean;
}

interface SidecarEvent {
  id: string;
  event: string;
  [key: string]: unknown;
}

interface SessionStore {
  sessions: Session[];
}

const DEFAULT_SETTINGS: AppSettings = {
  providers: [],
  active_provider_id: '',
  active_model: '',
  active_mode_id: '',
  embedding_model: DESKTOP_DEFAULT_EMBEDDING_MODEL,
  ingest_pipeline: 'pymupdf',
  ingest_pipeline_configs: {},
  plugin_config_files: {},
  embedder_configs: {},
  agent_service: { enabled: false, library_roots: [], port: DEFAULT_AGENT_SERVICE_PORT, cloud_enabled: false },
  layout_lab_dir: '',
  allow_prerelease_updates: false,
};

function isJsonPrimitive(value: unknown): value is string | number | boolean | null {
  return value === null
    || typeof value === 'string'
    || typeof value === 'number'
    || typeof value === 'boolean';
}

function sanitizeJsonValue(value: unknown, depth = 0): JsonValue | undefined {
  if (depth > 8) return undefined;
  if (isJsonPrimitive(value)) return value;
  if (Array.isArray(value)) {
    const items: JsonValue[] = [];
    for (const item of value) {
      const clean = sanitizeJsonValue(item, depth + 1);
      if (clean !== undefined) items.push(clean);
    }
    return items;
  }
  if (value && typeof value === 'object') {
    const obj: { [key: string]: JsonValue } = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (!key.trim()) continue;
      const clean = sanitizeJsonValue(item, depth + 1);
      if (clean !== undefined) obj[key] = clean;
    }
    return obj;
  }
  return undefined;
}

function normalizePipelineOptions(raw: unknown): PipelineOptions {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const options: PipelineOptions = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!key.trim()) continue;
    const clean = sanitizeJsonValue(value);
    if (clean !== undefined) options[key] = clean;
  }
  return options;
}

function normalizePipelineConfigs(raw: unknown): Record<string, PipelineOptions> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const configs: Record<string, PipelineOptions> = {};
  for (const [spec, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!spec.trim()) continue;
    configs[spec] = normalizePipelineOptions(value);
  }
  return configs;
}

function normalizePluginConfigFiles(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const files: Record<string, string> = {};
  for (const [spec, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!spec.trim() || typeof value !== 'string') continue;
    const trimmed = value.trim();
    if (trimmed) files[spec] = trimmed;
  }
  return files;
}

function assertPluginConfigJsonPath(rawPath: unknown): string {
  const filePath = typeof rawPath === 'string' ? rawPath.trim() : '';
  if (!filePath || !filePath.toLowerCase().endsWith('.json')) {
    throw new Error('Plugin config path must be a .json file.');
  }
  return filePath;
}

// Serve materialized source PDFs without shipping base64 through JSON IPC.
// Must be registered before app.ready so fetch()/PDF.js can use the scheme.
const PRIVILEGED_SCHEME = {
  standard: true,
  secure: true,
  supportFetchAPI: true,
  stream: true,
  bypassCSP: true,
  corsEnabled: true,
} as const;

protocol.registerSchemesAsPrivileged([
  { scheme: 'vera-source', privileges: { ...PRIVILEGED_SCHEME } },
  // PDF.js wasm decoders (JBIG2, JPEG2000, CCITT). Registered with vera-source
  // because a second registerSchemesAsPrivileged call replaces the first.
  { scheme: 'vera-pdfjs', privileges: { ...PRIVILEGED_SCHEME } },
]);

function sourceCacheDir(): string {
  return join(app.getPath('userData'), 'source-cache');
}

function pdfjsWasmDir(): string {
  if (app.isPackaged) return join(app.getAppPath(), 'dist', 'pdfjs', 'wasm');
  return join(app.getAppPath(), 'node_modules', 'pdfjs-dist', 'wasm');
}

function pdfjsWasmMediaType(name: string): string {
  if (name.endsWith('.wasm')) return 'application/wasm';
  if (name.endsWith('.js')) return 'text/javascript';
  return 'application/octet-stream';
}

function chatAttachmentsDir(): string {
  return join(app.getPath('userData'), 'chat-attachments');
}

function chatDraftsDir(): string {
  return join(app.getPath('userData'), 'drafts');
}

function isPathInsideDir(filePath: string, dirPath: string): boolean {
  const resolvedFile = resolve(filePath);
  const resolvedDir = resolve(dirPath);
  const rel = relative(resolvedDir, resolvedFile);
  return rel !== '' && !rel.startsWith(`..${sep}`) && !rel.startsWith('..') && !isAbsolute(rel);
}

function sourceCacheUrl(cachePath: string): string {
  const resolved = resolve(cachePath);
  const root = resolve(sourceCacheDir());
  if (!isPathInsideDir(resolved, root)) {
    throw new Error('Source cache path escaped the cache directory');
  }
  const rel = relative(root, resolved).split(/[/\\]/).map(encodeURIComponent).join('/');
  return `vera-source://cache/${rel}`;
}

function toSourceViewerResult(result: Record<string, unknown>): Record<string, unknown> {
  const cachePath = typeof result.cache_path === 'string' ? result.cache_path : '';
  if (!cachePath) {
    return result;
  }
  const htmlCachePath = typeof result.html_cache_path === 'string' ? result.html_cache_path : '';
  const { cache_path: _cachePath, html_cache_path: _htmlCachePath, ...rest } = result;
  return {
    ...rest,
    url: sourceCacheUrl(cachePath),
    ...(htmlCachePath ? { html_url: sourceCacheUrl(htmlCachePath) } : {}),
  };
}

function packagedSidecarExecutable(): string {
  const dir = join(process.resourcesPath, 'python', 'sidecar');
  const preferred = process.platform === 'win32' ? 'vera-sidecar.exe' : 'vera-sidecar';
  const fallback = process.platform === 'win32' ? 'vera-sidecar' : 'vera-sidecar.exe';
  const preferredPath = join(dir, preferred);
  if (existsSync(preferredPath)) return preferredPath;
  return join(dir, fallback);
}

function looksLikeOnnxMinilmHome(home: string): boolean {
  const nested = join(home, 'all-MiniLM-L6-v2');
  return [nested, home].some(
    (dir) => existsSync(join(dir, 'model.onnx')) && existsSync(join(dir, 'tokenizer.json')),
  );
}

function minilmHome(): string | undefined {
  const onnxEnv = process.env.VERA_ONNX_MINILM_HOME?.trim();
  if (onnxEnv && looksLikeOnnxMinilmHome(onnxEnv)) return onnxEnv;
  const fromEnv = process.env.VERA_SENTENCE_TRANSFORMERS_HOME?.trim();
  if (fromEnv && looksLikeOnnxMinilmHome(fromEnv)) return fromEnv;
  if (!app.isPackaged) {
    const devVendor = join(process.cwd(), 'build', 'minilm');
    if (looksLikeOnnxMinilmHome(devVendor)) {
      return devVendor;
    }
    console.warn(
      'MiniLM ONNX snapshot missing at packages/vera-app/build/minilm/all-MiniLM-L6-v2/model.onnx. ' +
        'Ask/Convert MiniLM will not use ONNX. `npm run app:dev` vendors this graph before launch.',
    );
    return undefined;
  }
  const sidecarDir = dirname(packagedSidecarExecutable());
  const candidates = [
    join(sidecarDir, 'sentence_transformers_models'),
    join(sidecarDir, '_internal', 'sentence_transformers_models'),
  ];
  return candidates.find((candidate) => looksLikeOnnxMinilmHome(candidate));
}

function userDataHfHome(): string {
  return join(app.getPath('userData'), 'hf-home');
}

function applyHfHomeEnv(env: NodeJS.ProcessEnv): void {
  if ((env.HF_HOME || '').trim()) return;
  // Packaged sidecar needs a writable Hub cache. app:dev leaves HF_HOME unset
  // so the user's existing Hugging Face cache is used.
  if (!app.isPackaged) return;
  env.HF_HOME = userDataHfHome();
  mkdirSync(env.HF_HOME, { recursive: true });
}

class PythonSidecar {
  private child: ChildProcessWithoutNullStreams | null = null;
  private pending = new Map<string, {
    child: ChildProcessWithoutNullStreams;
    resolve: (value: SidecarResponse) => void;
    reject: (reason?: unknown) => void;
    onEvent?: (e: SidecarEvent) => void;
  }>();
  private nextId = 1;
  private stdoutBuffer = '';
  private restartWhenIdle = false;
  private restartWaiters: Array<() => void> = [];

  request(
    payload: SidecarPayload,
    onEvent?: (e: SidecarEvent) => void,
    requestId?: string,
  ): Promise<SidecarResponse> {
    const child = this.ensureStarted();
    const id = requestId || String(this.nextId++);
    const message: SidecarRequest = { ...payload, id };
    return new Promise((resolve, reject) => {
      this.pending.set(id, { child, resolve, reject, onEvent });
      const failWrite = (error: unknown) => {
        this.pending.delete(id);
        reject(error);
      };
      try {
        if (child.stdin.destroyed || !child.stdin.writable) {
          failWrite(new Error('VERA sidecar stdin is not writable'));
          return;
        }
        child.stdin.write(`${JSON.stringify(message)}\n`, (error) => {
          if (error) failWrite(error);
        });
      } catch (error) {
        failWrite(error);
      }
    });
  }

  stop(): void {
    this.restartWhenIdle = false;
    if (this.child) {
      this.child.kill();
      this.child = null;
    }
    this.rejectPending(new Error('VERA sidecar stopped'));
  }

  async cancelAnswer(requestId: string): Promise<{ cancelled: boolean }> {
    const response = await this.request({ action: SIDECAR_ACTIONS.cancel, target_id: requestId });
    const result = (response.result || {}) as { cancelled?: boolean };
    return { cancelled: Boolean(result.cancelled) };
  }

  async skipConversion(requestId: string): Promise<{ skipped: boolean }> {
    const response = await this.request({ action: SIDECAR_ACTIONS.skip, target_id: requestId });
    const result = (response.result || {}) as { skipped?: boolean };
    return { skipped: Boolean(result.skipped) };
  }

  async cancelRequest(requestId: string): Promise<boolean> {
    if (!this.pending.has(requestId)) return false;
    try {
      const { cancelled } = await this.cancelAnswer(requestId);
      return cancelled;
    } catch {
      return false;
    }
  }

  /** Kill the sidecar so the next request respawns with updated env (e.g. HF_TOKEN). */
  restart(): void {
    void this.restartAndWait();
  }

  /**
   * Resolve once the current sidecar process is gone.
   * A follow-up request sent before this settles still reaches the process
   * that started with the previous environment.
   */
  restartAndWait(): Promise<void> {
    if (this.pending.size > 0) {
      this.restartWhenIdle = true;
      return new Promise((resolve) => {
        this.restartWaiters.push(resolve);
      });
    }
    this.killChild('VERA sidecar restarted');
    return Promise.resolve();
  }

  private maybeRestartWhenIdle(): void {
    if (!this.restartWhenIdle || this.pending.size > 0) return;
    this.killChild('VERA sidecar restarted');
    this.resolveRestartWaiters();
  }

  private resolveRestartWaiters(): void {
    const waiters = this.restartWaiters.splice(0);
    for (const resolve of waiters) resolve();
  }

  private killChild(reason: string): void {
    this.restartWhenIdle = false;
    const child = this.child;
    if (!child) return;
    this.child = null;
    this.rejectPending(new Error(reason), child);
    child.kill();
  }

  private rejectPending(reason: Error, child?: ChildProcessWithoutNullStreams): void {
    for (const [id, entry] of this.pending) {
      if (child && entry.child !== child) continue;
      this.pending.delete(id);
      entry.reject(reason);
    }
  }

  private ensureStarted(): ChildProcessWithoutNullStreams {
    if (this.child) {
      return this.child;
    }

    const env = { ...process.env };
    applyHfTokenEnv(env);
    applyEmbedderSecretEnv(env);
    applyChatProviderCredentialEnv(env);
    applyHfHomeEnv(env);
    env.PYTHONUNBUFFERED = (env.PYTHONUNBUFFERED || '').trim() || '1';
    env.VERA_PLUGIN_DIRS = [pluginsDir(), env.VERA_PLUGIN_DIRS || ''].filter(Boolean).join(delimiter);
    const pipelineEnvironment = readPipelineEnvironment();
    if (pipelineEnvironment) env.VERA_PIPELINE_PYTHON = pipelineEnvironment;
    const bundledMinilm = minilmHome();
    if (bundledMinilm) {
      env.VERA_ONNX_MINILM_HOME = bundledMinilm;
      env.VERA_SENTENCE_TRANSFORMERS_HOME = bundledMinilm;
    }
    const executable = app.isPackaged ? packagedSidecarExecutable() : resolveDevPython();
    const args = app.isPackaged ? [] : ['-m', 'vera_app.sidecar'];
    if (!app.isPackaged) {
      const sourcePaths = [
        join(process.cwd(), 'src'),
        join(process.cwd(), '..', 'vera-doc', 'src'),
        join(process.cwd(), '..', 'vera-ingest', 'src'),
        join(process.cwd(), '..', 'vera-ingest-pymupdf', 'src'),
        join(process.cwd(), '..', 'vera-ingest-ooxml', 'src'),
        join(process.cwd(), '..', 'vera-embed-openai', 'src'),
      ];
      env.PYTHONPATH = [sourcePaths.join(delimiter), env.PYTHONPATH || ''].filter(Boolean).join(delimiter);
    }

    this.child = spawn(executable, args, {
      cwd: process.cwd(),
      env,
      windowsHide: true,
    });

    this.child.stdout.on('data', (chunk: Buffer) => this.handleStdout(chunk.toString('utf8')));
    this.child.stderr.on('data', (chunk: Buffer) => logSidecarStderr('vera-sidecar', chunk.toString('utf8')));
    logSidecarMessage('vera-sidecar', formatSidecarTimingLine('sidecar_spawn', {
      executable,
      isPackaged: app.isPackaged,
    }));
    const child = this.child;
    child.on('error', (error: Error) => {
      if (this.child === child) this.child = null;
      this.rejectPending(error, child);
      this.maybeRestartWhenIdle();
    });
    child.on('exit', () => {
      if (this.child === child) this.child = null;
      this.rejectPending(new Error('VERA sidecar exited'), child);
      this.maybeRestartWhenIdle();
    });

    return this.child;
  }

  private handleStdout(data: string): void {
    this.stdoutBuffer += data;
    const lines = this.stdoutBuffer.split('\n');
    this.stdoutBuffer = lines.pop() || '';
    for (const line of lines) {
      if (!line.trim()) {
        continue;
      }
      const parsed = parseSidecarJsonLine(line);
      if (!parsed.ok) {
        console.error(`[vera-sidecar] Ignoring invalid stdout line (${parsed.error}): ${line}`);
        continue;
      }
      const response = parsed.payload as unknown as SidecarResponse & { event?: string };
      if (!response.id) {
        continue;
      }
      const pending = this.pending.get(response.id);
      if (!pending) {
        continue;
      }
      // Intermediate event (no `ok` field — not a final response).
      if ('event' in response && !('ok' in response)) {
        pending.onEvent?.(response as unknown as SidecarEvent);
        continue;
      }
      this.pending.delete(response.id);
      pending.resolve(response as SidecarResponse);
      this.maybeRestartWhenIdle();
    }
  }
}

const sidecar = new PythonSidecar();

function serviceChildEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  if (!app.isPackaged) {
    const sourcePaths = [
      join(process.cwd(), 'src'),
      join(process.cwd(), '..', 'vera-doc', 'src'),
      join(process.cwd(), '..', 'vera-ingest', 'src'),
      join(process.cwd(), '..', 'vera-ingest-pymupdf', 'src'),
      join(process.cwd(), '..', 'vera-ingest-ooxml', 'src'),
      join(process.cwd(), '..', 'vera-embed-openai', 'src'),
      join(process.cwd(), '..', 'vera-mcp', 'src'),
    ];
    env.PYTHONPATH = [sourcePaths.join(delimiter), process.env.PYTHONPATH || '']
      .filter(Boolean)
      .join(delimiter);
  }
  const bundledMinilm = minilmHome();
  if (bundledMinilm) {
    env.VERA_ONNX_MINILM_HOME = bundledMinilm;
    env.VERA_SENTENCE_TRANSFORMERS_HOME = bundledMinilm;
  }
  return env;
}

function readServiceToken(): string {
  const value = readApiKeys()[SERVICE_TOKEN_SECRET];
  return typeof value === 'string' ? value.trim() : '';
}

function writeServiceToken(token: string): void {
  if (!safeStorage.isEncryptionAvailable()) return;
  const keys = readApiKeys();
  keys[SERVICE_TOKEN_SECRET] = token.trim();
  writeApiKeys(keys);
}

function publishServiceStatus(status: ServiceStatus): ServiceStatus {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(IPC_CHANNELS.serviceEvent, status);
  }
  return status;
}

function resolveServiceCommand(): { executable: string; args: string[] } {
  if (app.isPackaged) {
    return { executable: packagedSidecarExecutable(), args: ['mcp-service'] };
  }
  return {
    executable: resolveDevPython(),
    args: ['-m', 'vera_app.sidecar', 'mcp-service'],
  };
}

let serviceManager: ServiceManager;
const deviceHolder: { current: DeviceIdentity } = { current: loadDevice(app.getPath('userData')) };
const relayClient: RelayClient = new RelayClient({
  getConfig: () => proCloudConfig(),
  localMcpUrl: (): string => `http://127.0.0.1:${serviceManager.getStatus().port}/mcp`,
  readLocalToken: readServiceToken,
  readSession: readProSession,
  refreshSession: (session) => refreshProSession(proCloudConfig(), session, fetch).then((next) => {
    writeProSession(next);
    return next;
  }),
  isPro: async () => proSubscriptionActive((await currentProAccount()).agentAccessStatus),
  getDevice: () => deviceHolder.current,
  regenerateDevice: () => {
    deviceHolder.current = regenerateDevice(app.getPath('userData'), deviceHolder.current);
    return deviceHolder.current;
  },
  appVersion: app.getVersion(),
  log: (line) => logSidecarStderr('agent-relay', line),
  onStatus: (): void => {
    publishServiceStatus(serviceManager.getStatus());
  },
});

serviceManager = new ServiceManager({
  userDataDir: app.getPath('userData'),
  resolveCommand: resolveServiceCommand,
  readToken: readServiceToken,
  writeToken: writeServiceToken,
  encryptionAvailable: () => safeStorage.isEncryptionAvailable(),
  extraChildEnv: serviceChildEnv,
  logDiagnostic: (chunk) => logSidecarStderr('agent-service', chunk),
  cloudStatus: (): RelayCloudStatus => relayClient.getStatus(),
  readComputer: () => deviceHolder.current,
});

function syncAgentService(settings: AgentServiceSettings | undefined): void {
  const normalized = normalizeAgentServiceSettings(settings);
  serviceManager.updateConfig({
    enabled: Boolean(normalized.enabled),
    libraryRoots: normalized.library_roots || [],
    libraryNames: normalized.library_names || {},
    port: normalized.port || DEFAULT_AGENT_SERVICE_PORT,
    cloudEnabled: Boolean(normalized.cloud_enabled),
  });
}

function relayControl(): RelayControl {
  return new RelayControl({
    relayUrl: proCloudConfig().relayUrl,
    readSession: readProSession,
    refreshSession: (session) => refreshProSession(proCloudConfig(), session, fetch).then((next) => {
      writeProSession(next);
      return next;
    }),
  });
}

async function publishDirectory(directory: Awaited<ReturnType<RelayControl['devices']>>): Promise<ServiceStatus> {
  relayClient.applyDirectory({ ...directory, self: deviceHolder.current.id });
  return publishServiceStatus(serviceManager.getStatus());
}

async function syncRelay(): Promise<void> {
  const settings = normalizeAgentServiceSettings(readSettings().agent_service);
  if (!settings.cloud_enabled || serviceManager.getStatus().state !== 'running') {
    let notice = '';
    const cloud = relayClient.getStatus();
    if (!settings.cloud_enabled && cloud.routing.mode === 'pinned' && cloud.routing.pinned && cloud.routing.pinned === cloud.device.id) {
      try {
        await publishDirectory(await relayControl().setRouting('auto'));
        notice = 'Cloud agents are off on this computer. Automatic routing is on, so another computer can answer.';
      } catch (error) {
        notice = error instanceof Error ? error.message : 'Unable to switch cloud agents back to Automatic.';
      }
    }
    relayClient.stop(notice || undefined);
    publishServiceStatus(serviceManager.getStatus());
    return;
  }
  const account = await currentProAccount();
  if (!proSubscriptionActive(account.agentAccessStatus)) {
    relayClient.markNotPro();
    publishServiceStatus(serviceManager.getStatus());
    return;
  }
  relayClient.start();
  publishServiceStatus(serviceManager.getStatus());
}

function settingsPath(): string {
  return join(app.getPath('userData'), 'settings.json');
}

function sessionsPath(): string {
  return join(app.getPath('userData'), 'sessions.json');
}

function readSessions(): Session[] {
  try {
    const raw = JSON.parse(readFileSync(sessionsPath(), 'utf8')) as SessionStore;
    return Array.isArray(raw?.sessions) ? raw.sessions : [];
  } catch {
    return [];
  }
}

function writeSessions(sessions: Session[]): Session[] {
  mkdirSync(app.getPath('userData'), { recursive: true });
  const store: SessionStore = { sessions };
  const target = sessionsPath();
  const temp = `${target}.tmp`;
  writeFileSync(temp, JSON.stringify(store, null, 2), 'utf8');
  renameSync(temp, target);
  return sessions;
}

function upsertSession(session: Session): Session[] {
  const sessions = readSessions();
  const idx = sessions.findIndex((s) => s.id === session.id);
  if (idx >= 0) {
    sessions[idx] = session;
  } else {
    sessions.unshift(session);
  }
  return writeSessions(sessions);
}

function referencedAttachmentPaths(sessions: Session[]): Set<string> {
  const paths = new Set<string>();
  for (const session of sessions) {
    for (const file of session.file_attachments ?? []) {
      if (file.vera_path) paths.add(resolve(file.vera_path));
    }
  }
  return paths;
}

function cleanupSessionFiles(removed: Session, remaining: Session[]): void {
  const still = referencedAttachmentPaths(remaining);
  const root = resolve(chatAttachmentsDir());
  for (const file of removed.file_attachments ?? []) {
    if (!file.vera_path) continue;
    const target = resolve(file.vera_path);
    if (!isPathInsideDir(target, root) || still.has(target)) continue;
    rmSync(dirname(target), { recursive: true, force: true });
  }
  const drafts = join(chatDraftsDir(), removed.id);
  if (existsSync(drafts)) rmSync(drafts, { recursive: true, force: true });
}

function deleteSession(id: string): Session[] {
  const sessions = readSessions();
  const removed = sessions.find((session) => session.id === id);
  const next = sessions.filter((session) => session.id !== id);
  const saved = writeSessions(next);
  if (removed) cleanupSessionFiles(removed, next);
  return saved;
}

function commandsDir(): string {
  const dir = join(app.getPath('userData'), 'commands');
  mkdirSync(dir, { recursive: true });
  return dir;
}

function modesDir(): string {
  const dir = join(app.getPath('userData'), 'modes');
  mkdirSync(dir, { recursive: true });
  const bundledModesDir = app.isPackaged
    ? join(process.resourcesPath, 'python', 'vera_app', 'modes_builtin')
    : join(process.cwd(), 'src', 'vera_app', 'modes_builtin');
  for (const filename of ['ask.md', 'research.md']) {
    const source = join(bundledModesDir, filename);
    const target = join(dir, filename);
    if (!existsSync(target) && existsSync(source)) {
      copyFileSync(source, target);
    }
  }
  return dir;
}

function secretPath(): string {
  return join(app.getPath('userData'), 'llm-api-keys.bin');
}

/** Reserved key inside the encrypted credential store (not a provider base URL). */
const HF_TOKEN_SECRET_KEY = '__vera_hf_token__';
const SERVICE_TOKEN_SECRET = '__vera_service_token__';
const ENV_SECRET_PREFIX = 'env:';

function readApiKeys(): Record<string, string> {
  if (!safeStorage.isEncryptionAvailable() || !existsSync(secretPath())) {
    return {};
  }
  try {
    const decoded = safeStorage.decryptString(readFileSync(secretPath()));
    const parsed = JSON.parse(decoded) as Record<string, string>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeApiKeys(keys: Record<string, string>): void {
  mkdirSync(app.getPath('userData'), { recursive: true });
  const target = secretPath();
  const temp = `${target}.tmp`;
  writeFileSync(temp, safeStorage.encryptString(JSON.stringify(keys)));
  renameSync(temp, target);
}

function credentialKey(baseUrl: unknown): string {
  return typeof baseUrl === 'string' ? baseUrl.trim().replace(/\/+$/, '').toLowerCase() : '';
}

function storedHfToken(): string {
  const value = readApiKeys()[HF_TOKEN_SECRET_KEY];
  return typeof value === 'string' ? value.trim() : '';
}

function environmentHfToken(): string {
  return (process.env.HF_TOKEN || process.env.HUGGING_FACE_HUB_TOKEN || '').trim();
}

/** Prefer the app-stored token; fall back to process environment. */
function resolveHfToken(): string {
  return storedHfToken() || environmentHfToken();
}

function applyHfTokenEnv(env: NodeJS.ProcessEnv): void {
  const token = resolveHfToken();
  if (!token) return;
  env.HF_TOKEN = token;
  env.HUGGING_FACE_HUB_TOKEN = token;
}

function envSecretKey(name: string): string {
  return `${ENV_SECRET_PREFIX}${name.trim()}`;
}

function storedEnvSecrets(): Record<string, string> {
  const secrets: Record<string, string> = {};
  for (const [key, value] of Object.entries(readApiKeys())) {
    if (!key.startsWith(ENV_SECRET_PREFIX) || !value.trim()) continue;
    secrets[key.slice(ENV_SECRET_PREFIX.length)] = value.trim();
  }
  return secrets;
}

const KNOWN_EMBEDDER_ENV = ['OPENAI_API_KEY'];

function envSecretPresent(name: string): boolean {
  return Boolean(storedEnvSecrets()[name] || (process.env[name] || '').trim());
}

function applyEmbedderSecretEnv(env: NodeJS.ProcessEnv): void {
  for (const [name, value] of Object.entries(storedEnvSecrets())) {
    if ((env[name] || '').trim()) continue;
    env[name] = value;
  }
}

function applyChatProviderCredentialEnv(env: NodeJS.ProcessEnv): void {
  const keys = readApiKeys();
  for (const profile of readSettings().providers) {
    if (profile.preset_key === PRO_PRESET_KEY) continue;
    const envName = (profile.api_key_env || '').trim();
    if (!/^[A-Z][A-Z0-9_]*$/.test(envName)) continue;
    if ((env[envName] || '').trim()) continue;
    const value = (keys[providerCredentialKey(profile)] || '').trim();
    if (value) env[envName] = value;
  }
}

function saveEnvSecret(name: string, value: string): CredentialResult {
  if (!safeStorage.isEncryptionAvailable()) {
    return { ok: false, has_api_key: false, error: 'Secure credential storage is unavailable on this system.' };
  }
  const envName = name.trim();
  if (!/^[A-Z][A-Z0-9_]*$/.test(envName)) {
    return { ok: false, has_api_key: false, error: 'Enter a valid environment variable name.' };
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return { ok: false, has_api_key: false, error: 'Enter a secret value first.' };
  }
  const keys = readApiKeys();
  keys[envSecretKey(envName)] = trimmed;
  writeApiKeys(keys);
  sidecar.restart();
  return { ok: true, has_api_key: true };
}

function clearEnvSecret(name: string): CredentialResult {
  const envName = name.trim();
  const keys = readApiKeys();
  const key = envSecretKey(envName);
  if (key in keys) {
    delete keys[key];
    writeApiKeys(keys);
  }
  sidecar.restart();
  return { ok: true, has_api_key: envSecretPresent(envName) };
}

function withRuntime(settings: AppSettings): AppSettings {
  const keys = readApiKeys();
  return {
    ...settings,
    providers: settings.providers.map((profile) => ({
      ...profile,
      has_api_key: Boolean((keys[providerCredentialKey(profile)] || '').trim()),
    })),
    has_hf_token: Boolean(resolveHfToken()),
    has_env_secrets: Object.fromEntries(
      [...new Set([...Object.keys(storedEnvSecrets()), ...KNOWN_EMBEDDER_ENV])]
        .filter((name) => envSecretPresent(name))
        .map((name) => [name, true]),
    ),
  };
}

function normalizeAgentServiceSettings(raw: unknown): AgentServiceSettings {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { enabled: false, library_roots: [], library_names: {}, port: DEFAULT_AGENT_SERVICE_PORT, cloud_enabled: false };
  }
  const value = raw as Record<string, unknown>;
  const roots = Array.isArray(value.library_roots)
    ? value.library_roots.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).map((item) => item.trim())
    : [];
  const port = typeof value.port === 'number' && Number.isInteger(value.port) && value.port >= 1 && value.port <= 65535
    ? value.port
    : DEFAULT_AGENT_SERVICE_PORT;
  const libraryNames = namesForRoots(roots, rawLibraryNames(value.library_names));
  return {
    enabled: value.enabled === true,
    library_roots: roots,
    library_names: libraryNames,
    port,
    cloud_enabled: value.cloud_enabled === true,
  };
}

function rawLibraryNames(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const names: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value === 'string') names[key] = value;
  }
  return names;
}

function normalizeProvider(raw: unknown): ProviderProfile | null {
  if (!raw || typeof raw !== 'object') return null;
  const profile = raw as Record<string, unknown>;
  const id = typeof profile.id === 'string' && profile.id ? profile.id : `prov_${Math.random().toString(36).slice(2)}`;
  let models: string[] = [];
  if (Array.isArray(profile.models)) {
    models = profile.models.filter((value): value is string => typeof value === 'string' && value.trim().length > 0);
  } else if (typeof profile.model === 'string' && profile.model.trim()) {
    // Migrate the legacy single-model shape.
    models = [profile.model.trim()];
  }
  const availableModels = Array.isArray(profile.available_models)
    ? profile.available_models.filter((value): value is string => typeof value === 'string' && value.trim().length > 0)
    : [...models];
  const modelOptions: Record<string, { reasoning_effort?: string; fast?: boolean }> = {};
  if (profile.model_options && typeof profile.model_options === 'object' && !Array.isArray(profile.model_options)) {
    for (const [model, rawOptions] of Object.entries(profile.model_options as Record<string, unknown>)) {
      if (!rawOptions || typeof rawOptions !== 'object' || Array.isArray(rawOptions)) continue;
      const options = rawOptions as Record<string, unknown>;
      modelOptions[model] = {
        reasoning_effort: typeof options.reasoning_effort === 'string' ? options.reasoning_effort : undefined,
        fast: typeof options.fast === 'boolean' ? options.fast : undefined,
      };
    }
  }
  return {
    id,
    preset_key: typeof profile.preset_key === 'string' ? profile.preset_key : undefined,
    label: typeof profile.label === 'string' ? profile.label : '',
    provider: typeof profile.provider === 'string' ? profile.provider : 'openai_compatible',
    base_url: typeof profile.base_url === 'string' ? profile.base_url : '',
    api_key_env: typeof profile.api_key_env === 'string' ? profile.api_key_env : '',
    auth_type: typeof profile.auth_type === 'string' ? profile.auth_type : 'none',
    temperature: typeof profile.temperature === 'number' ? profile.temperature : 0.2,
    models,
    available_models: availableModels,
    models_refreshed_at: typeof profile.models_refreshed_at === 'number' ? profile.models_refreshed_at : undefined,
    model_options: modelOptions,
    context_tokens: typeof profile.context_tokens === 'number' && Number.isFinite(profile.context_tokens) && profile.context_tokens > 0
      ? Math.round(profile.context_tokens)
      : undefined,
  };
}

function readSettings(): AppSettings {
  try {
    const raw = JSON.parse(readFileSync(settingsPath(), 'utf8')) as Partial<AppSettings> & Record<string, unknown>;
    const providers = Array.isArray(raw.providers)
      ? raw.providers.map(normalizeProvider).filter((value): value is ProviderProfile => value !== null)
      : [];
    let activeModel = typeof raw.active_model === 'string' ? raw.active_model : '';
    if (!activeModel) {
      // Migrate: legacy active provider stored its model on the profile.
      const legacyActive = (raw.providers as Array<Record<string, unknown>> | undefined)?.find(
        (entry) => entry && entry.id === raw.active_provider_id,
      );
      if (legacyActive && typeof legacyActive.model === 'string') {
        activeModel = legacyActive.model;
      }
    }
    const merged: AppSettings = {
      providers,
      active_provider_id: typeof raw.active_provider_id === 'string' ? raw.active_provider_id : '',
      active_model: activeModel,
      active_mode_id: typeof raw.active_mode_id === 'string' ? raw.active_mode_id : '',
      embedding_model: typeof raw.embedding_model === 'string' && raw.embedding_model.trim()
        ? raw.embedding_model.trim()
        : DESKTOP_DEFAULT_EMBEDDING_MODEL,
      ingest_pipeline: typeof raw.ingest_pipeline === 'string' && raw.ingest_pipeline.trim()
        ? raw.ingest_pipeline.trim()
        : 'pymupdf',
      ingest_pipeline_configs: normalizePipelineConfigs(raw.ingest_pipeline_configs),
      plugin_config_files: normalizePluginConfigFiles(raw.plugin_config_files),
      embedder_configs: normalizePipelineConfigs(raw.embedder_configs),
      agent_service: normalizeAgentServiceSettings(raw.agent_service),
      layout_lab_dir: typeof raw.layout_lab_dir === 'string' ? raw.layout_lab_dir.trim() : '',
      allow_prerelease_updates: raw.allow_prerelease_updates === true,
    };
    return withRuntime(migrateVisionPipeline(merged));
  } catch {
    return withRuntime({ ...DEFAULT_SETTINGS });
  }
}

function writeSettings(settings: AppSettings): AppSettings {
  mkdirSync(app.getPath('userData'), { recursive: true });
  let previousAgent: AgentServiceSettings = { enabled: false, library_roots: [], port: DEFAULT_AGENT_SERVICE_PORT };
  let previousLayoutLabDir = '';
  let previousAllowPrerelease = false;
  let previousPluginConfigFiles: Record<string, string> = {};
  try {
    const raw = JSON.parse(readFileSync(settingsPath(), 'utf8')) as Partial<AppSettings>;
    previousAgent = normalizeAgentServiceSettings(raw.agent_service);
    previousLayoutLabDir = typeof raw.layout_lab_dir === 'string' ? raw.layout_lab_dir.trim() : '';
    previousAllowPrerelease = raw.allow_prerelease_updates === true;
    previousPluginConfigFiles = normalizePluginConfigFiles(raw.plugin_config_files);
  } catch {
    /* first write */
  }
  const incomingAgent = settings.agent_service === undefined
    ? previousAgent
    : normalizeAgentServiceSettings(settings.agent_service);
  const layoutLabDir = settings.layout_lab_dir === undefined
    ? previousLayoutLabDir
    : settings.layout_lab_dir.trim();
  const allowPrereleaseUpdates = settings.allow_prerelease_updates === undefined
    ? previousAllowPrerelease
    : settings.allow_prerelease_updates === true;
  const pluginConfigFiles = settings.plugin_config_files === undefined
    ? previousPluginConfigFiles
    : normalizePluginConfigFiles(settings.plugin_config_files);
  let sanitized: AppSettings = {
    providers: (settings.providers || [])
      .map(normalizeProvider)
      .filter((value): value is ProviderProfile => value !== null),
    active_provider_id: settings.active_provider_id || '',
    active_model: settings.active_model || '',
    active_mode_id: settings.active_mode_id || '',
    embedding_model: settings.embedding_model?.trim() || DESKTOP_DEFAULT_EMBEDDING_MODEL,
    ingest_pipeline: settings.ingest_pipeline?.trim() || 'pymupdf',
    ingest_pipeline_configs: normalizePipelineConfigs(settings.ingest_pipeline_configs),
    plugin_config_files: pluginConfigFiles,
    embedder_configs: normalizePipelineConfigs(settings.embedder_configs),
    agent_service: incomingAgent,
    layout_lab_dir: layoutLabDir,
    allow_prerelease_updates: allowPrereleaseUpdates,
  };
  setAllowPrereleaseUpdates(allowPrereleaseUpdates);
  // Settings autosave can race Pro sign-in and drop vera_pro while the key remains.
  sanitized = migrateVisionPipeline(sanitized);
  if (hasProKey()) sanitized = ensureProProviderPresent(sanitized);
  const target = settingsPath();
  const temp = `${target}.tmp`;
  writeFileSync(temp, JSON.stringify(sanitized, null, 2), 'utf8');
  renameSync(temp, target);
  syncAgentService(sanitized.agent_service);
  return withRuntime(sanitized);
}

function saveApiKey(baseUrl: string, apiKey: string): CredentialResult {
  if (!safeStorage.isEncryptionAvailable()) {
    return { ok: false, has_api_key: false, error: 'Secure credential storage is unavailable on this system.' };
  }
  const key = credentialKey(baseUrl);
  if (!key) {
    return { ok: false, has_api_key: false, error: 'Set the provider base URL before storing an API key.' };
  }
  const keys = readApiKeys();
  keys[key] = apiKey;
  writeApiKeys(keys);
  sidecar.restart();
  return { ok: true, has_api_key: true };
}

function clearApiKey(baseUrl: string): CredentialResult {
  const key = credentialKey(baseUrl);
  const keys = readApiKeys();
  if (key in keys) {
    delete keys[key];
    writeApiKeys(keys);
  }
  sidecar.restart();
  return { ok: true, has_api_key: false };
}

function saveHfToken(token: string): CredentialResult {
  if (!safeStorage.isEncryptionAvailable()) {
    return { ok: false, has_api_key: false, error: 'Secure credential storage is unavailable on this system.' };
  }
  const trimmed = token.trim();
  if (!trimmed) {
    return { ok: false, has_api_key: false, error: 'Enter a Hugging Face token first.' };
  }
  const keys = readApiKeys();
  keys[HF_TOKEN_SECRET_KEY] = trimmed;
  writeApiKeys(keys);
  sidecar.restart();
  return { ok: true, has_api_key: true };
}

function clearHfToken(): CredentialResult {
  const keys = readApiKeys();
  if (HF_TOKEN_SECRET_KEY in keys) {
    delete keys[HF_TOKEN_SECRET_KEY];
    writeApiKeys(keys);
  }
  sidecar.restart();
  return { ok: true, has_api_key: Boolean(environmentHfToken()) };
}

function proCloudConfig(): ProCloudConfig {
  let fileConfig = proCloudConfigFromFile(null);
  const packaged = join(process.resourcesPath, 'pro-cloud.json');
  const devRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  const candidates = app.isPackaged
    ? [packaged]
    : [join(devRoot, 'pro-cloud.json'), join(devRoot, 'build', 'pro-cloud.json'), packaged];
  for (const candidate of candidates) {
    if (!existsSync(candidate)) continue;
    try {
      fileConfig = proCloudConfigFromFile(JSON.parse(readFileSync(candidate, 'utf8')));
      break;
    } catch {
      /* try the next candidate */
    }
  }
  return mergeProCloudConfig(fileConfig, proCloudConfigFromEnv(process.env));
}

function readSecretJson(slot: string): string {
  const value = readApiKeys()[slot];
  return typeof value === 'string' ? value : '';
}

function writeSecretJson(slot: string, value: string | null): void {
  const keys = readApiKeys();
  if (value === null) delete keys[slot];
  else keys[slot] = value;
  writeApiKeys(keys);
}

function readProSession(): ProSession | null {
  return parseStoredSession(readSecretJson(PRO_SESSION_SECRET));
}

function writeProSession(session: ProSession | null): void {
  writeSecretJson(PRO_SESSION_SECRET, session ? JSON.stringify(session) : null);
}

function hasProKey(): boolean {
  return Boolean(readSecretJson(PRO_KEY_SECRET).trim());
}

function broadcastProAccount(account: ProAccount): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(IPC_CHANNELS.proAccountChanged, account);
  }
}

async function ensureFreshProSession(config: ProCloudConfig, session: ProSession): Promise<ProSession> {
  if (!sessionNeedsRefresh(session, Date.now())) return session;
  const refreshed = await refreshProSession(config, session, fetch);
  writeProSession(refreshed);
  return refreshed;
}

/** Subscription and usage from the last successful VERA Pro response in this run. */
let lastProAccount: ProAccount | null = null;
let proAccountRefresh: Promise<ProAccount> | null = null;

function localProAccount(): ProAccount {
  const keys = readApiKeys();
  const stored = (slot: string) => (typeof keys[slot] === 'string' ? keys[slot] : '');
  const session = parseStoredSession(stored(PRO_SESSION_SECRET));
  return emptyProAccount(proCloudConfig(), {
    signedIn: Boolean(session),
    email: session?.email || '',
    hasProKey: Boolean(stored(PRO_KEY_SECRET).trim()),
  });
}

/** Answers from the stored session without waiting on the network. */
function cachedProAccount(): ProAccount {
  const base = localProAccount();
  if (!base.signedIn || !lastProAccount || lastProAccount.email !== base.email) return base;
  return { ...lastProAccount, configured: base.configured, siteUrl: base.siteUrl, hasProKey: base.hasProKey };
}

/** One server refresh at a time; every window hears the result. */
function refreshProAccount(): Promise<ProAccount> {
  proAccountRefresh ??= currentProAccount()
    .then((account) => {
      const offline = Boolean(account.error) && !account.subscriptionStatus;
      broadcastProAccount(offline ? { ...cachedProAccount(), error: account.error } : account);
      return account;
    })
    .finally(() => {
      proAccountRefresh = null;
    });
  return proAccountRefresh;
}

async function currentProAccount(): Promise<ProAccount> {
  const config = proCloudConfig();
  const session = readProSession();
  const base = localProAccount();
  if (!session) lastProAccount = null;
  if (!session || !proCloudConfigured(config)) return base;
  try {
    const fresh = await ensureFreshProSession(config, session);
    const usage = await fetchProUsage(config, fresh.access_token, fetch);
    let keyError = '';
    if (!hasProKey() && (usage.subscriptionStatus === 'active' || usage.subscriptionStatus === 'trialing')) {
      try {
        const claimed = await claimProKey(config, fresh.access_token, fetch);
        writeSecretJson(PRO_KEY_SECRET, claimed.apiKey);
        writeSettings(withProProvider(readSettings()));
      } catch (error) {
        keyError = error instanceof Error ? error.message : 'Unable to save the VERA Pro key.';
      }
    } else if (
      hasProKey()
      && (usage.subscriptionStatus === 'active' || usage.subscriptionStatus === 'trialing')
      && !readSettings().providers.some((profile) => profile.preset_key === PRO_PRESET_KEY)
    ) {
      // Key survived a Settings autosave that dropped the Pro provider row.
      writeSettings(ensureProProviderPresent(readSettings()));
    }
    const account: ProAccount = {
      ...base,
      signedIn: true,
      email: fresh.email || base.email,
      hasProKey: hasProKey(),
      subscriptionStatus: usage.subscriptionStatus,
      agentAccessStatus: usage.agentAccessStatus,
      usageUsd: usage.usageUsd,
      limitUsd: usage.limitUsd,
      remainingUsd: usage.remainingUsd,
      includedPercent: usage.includedPercent,
      onDemandEnabled: usage.onDemandEnabled,
      onDemandUsedUsd: usage.onDemandUsedUsd,
      onDemandLimitUsd: usage.onDemandLimitUsd,
      error: keyError || undefined,
    };
    lastProAccount = { ...account, error: undefined };
    return account;
  } catch (error) {
    return {
      ...base,
      error: error instanceof Error ? error.message : 'Unable to reach VERA Pro.',
    };
  }
}

async function signInToPro(): Promise<ProActionResult> {
  const config = proCloudConfig();
  if (!proCloudConfigured(config)) {
    return {
      ok: false,
      error: 'This build is not connected to VERA Pro. Add VERA_PRO_SITE_URL, VERA_PRO_SUPABASE_URL, and VERA_PRO_SUPABASE_ANON_KEY to the repo .env, or package pro-cloud.json.',
      account: await currentProAccount(),
    };
  }
  if (!safeStorage.isEncryptionAvailable()) {
    return { ok: false, error: 'Secure credential storage is unavailable on this system.', account: await currentProAccount() };
  }
  const pair = createPkcePair();
  writeSecretJson(PRO_PKCE_SECRET, JSON.stringify({ verifier: pair.verifier, state: pair.state }));
  await shell.openExternal(proSignInUrl(config, pair.challenge, pair.state));
  return { ok: true, account: await currentProAccount() };
}

async function completeProAuthCallback(rawUrl: string): Promise<void> {
  const parsed = parseVeraAuthCallback(rawUrl);
  if (!parsed) return;
  const pkce = parseStoredPkce(readSecretJson(PRO_PKCE_SECRET));
  const config = proCloudConfig();
  if (!pkce || pkce.state !== parsed.state) {
    await dialog.showMessageBox({
      type: 'error',
      title: 'VERA Pro',
      message: 'This sign-in link does not match the request from this computer.',
    });
    return;
  }
  try {
    const session = await exchangeDesktopCode(config, {
      code: parsed.code,
      code_verifier: pkce.verifier,
      state: parsed.state,
    }, fetch);
    writeProSession(session);
    writeSecretJson(PRO_PKCE_SECRET, null);
    const account = await currentProAccount();
    broadcastProAccount(account);
    await syncRelay();
    const win = preferredWindow();
    if (win) revealWindow(win);
    const ready = account.hasProKey;
    const subscribed = account.subscriptionStatus === 'active' || account.subscriptionStatus === 'trialing';
    await dialog.showMessageBox({
      type: ready || !subscribed ? 'info' : 'warning',
      title: 'VERA Pro',
      message: session.email ? `Signed in as ${session.email}.` : 'Signed in to VERA Pro.',
      detail: ready
        ? 'VERA Pro is ready for Chat.'
        : subscribed
          ? (account.error || 'Signed in, but the Pro key could not be saved.')
          : 'Subscribe to use Chat with VERA Pro.',
    });
  } catch (error) {
    await dialog.showMessageBox({
      type: 'error',
      title: 'VERA Pro',
      message: error instanceof Error ? error.message : 'Unable to finish sign-in.',
    });
  }
}

async function signOutOfPro(): Promise<ProActionResult> {
  writeProSession(null);
  writeSecretJson(PRO_PKCE_SECRET, null);
  relayClient.stop();
  const account = await currentProAccount();
  broadcastProAccount(account);
  publishServiceStatus(serviceManager.getStatus());
  return {
    ok: true,
    account,
  };
}

async function activatePro(): Promise<ProActionResult> {
  const config = proCloudConfig();
  if (!proCloudConfigured(config)) {
    return { ok: false, error: 'This build is not connected to VERA Pro.', account: await currentProAccount() };
  }
  const existing = readProSession();
  if (!existing) {
    return { ok: false, error: 'Sign in before activating VERA Pro.', account: await currentProAccount() };
  }
  if (!safeStorage.isEncryptionAvailable()) {
    return { ok: false, error: 'Secure credential storage is unavailable on this system.', account: await currentProAccount() };
  }
  try {
    const session = await ensureFreshProSession(config, existing);
    const claimed = await claimProKey(config, session.access_token, fetch);
    writeSecretJson(PRO_KEY_SECRET, claimed.apiKey);
    const settings = writeSettings(withProProvider(readSettings()));
    const account = await currentProAccount();
    broadcastProAccount(account);
    await syncRelay();
    return { ok: true, account, settings };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'Unable to activate VERA Pro.',
      account: await currentProAccount(),
    };
  }
}

/** Ask the signed-in account for a different key after OpenRouter rejected the saved one. */
async function replaceRejectedProKey(): Promise<{ ok: true } | { ok: false; error: string }> {
  const config = proCloudConfig();
  const session = readProSession();
  if (!session || !proCloudConfigured(config)) {
    return { ok: false, error: 'VERA Pro rejected the saved key. Sign in under Settings → Account.' };
  }
  try {
    const fresh = await ensureFreshProSession(config, session);
    const claimed = await claimProKey(config, fresh.access_token, fetch);
    if (claimed.apiKey.trim() === readSecretJson(PRO_KEY_SECRET).trim()) {
      return {
        ok: false,
        error: 'VERA Pro rejected the saved key, and the account returned that same key. Remove the Pro key under Settings → AI providers → VERA Pro, then open Account again.',
      };
    }
    writeSecretJson(PRO_KEY_SECRET, claimed.apiKey);
    void refreshProAccount().catch(() => undefined);
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'VERA Pro could not replace the rejected key.',
    };
  }
}

function clearProKey(): ProActionResult {
  writeSecretJson(PRO_KEY_SECRET, null);
  const settings = withRuntime(readSettings());
  return { ok: true, settings };
}

async function openProPage(page: 'pricing' | 'account'): Promise<ProActionResult> {
  const config = proCloudConfig();
  if (!proCloudConfigured(config)) {
    return { ok: false, error: 'This build is not connected to VERA Pro.', account: emptyProAccount(config) };
  }
  await shell.openExternal(proPageUrl(config, page));
  return { ok: true, account: emptyProAccount(config, { signedIn: Boolean(readProSession()), hasProKey: hasProKey() }) };
}

function storedApiKeyForLlm(llm: Record<string, unknown>): string | undefined {
  const preset = typeof llm.provider_key === 'string' ? llm.provider_key : '';
  const slot = preset === PRO_PRESET_KEY ? PRO_KEY_SECRET : credentialKey(llm.base_url);
  const apiKey = slot ? readApiKeys()[slot] : undefined;
  return apiKey && apiKey.trim() ? apiKey : undefined;
}

function withStoredApiKey(payload: SidecarPayload): SidecarPayload {
  if ((payload.action !== 'answer' && payload.action !== 'list_models') || typeof payload.llm !== 'object' || payload.llm === null) {
    return payload;
  }
  const llm = payload.llm as Record<string, unknown>;
  if (llm.auth_type !== 'api_key') {
    return payload;
  }
  const apiKey = storedApiKeyForLlm(llm);
  return apiKey ? { ...payload, llm: { ...llm, api_key: apiKey } } : payload;
}

function withModesDir(payload: SidecarPayload): SidecarPayload {
  let next = payload;
  if (payload.action === 'answer' || payload.action === 'list_modes') {
    next = { ...next, modes_dir: modesDir() };
  }
  if (payload.action === 'answer' || payload.action === 'list_commands') {
    next = { ...next, commands_dir: commandsDir() };
  }
  return next;
}

/** Unpacked plugin wheels; the sidecar reads it from `VERA_PLUGIN_DIRS`. */
function pluginsDir(): string {
  return join(app.getPath('userData'), 'plugins');
}

/** Plugin installs run code, so only the dedicated IPC (main-owned file picker) may reach them. */
const PLUGIN_SIDECAR_ACTIONS = new Set<string>([
  SIDECAR_ACTIONS.pluginsList,
  SIDECAR_ACTIONS.pluginInstall,
  SIDECAR_ACTIONS.pluginRemove,
]);

async function listPlugins(): Promise<SidecarResponse> {
  return sidecar.request({ action: SIDECAR_ACTIONS.pluginsList, plugins_dir: pluginsDir() });
}

async function installPluginFromFile(owner: BrowserWindow | null): Promise<SidecarResponse | null> {
  const options: Electron.OpenDialogOptions = {
    title: 'Install VERA plugin',
    buttonLabel: 'Install',
    properties: ['openFile'],
    filters: [{ name: 'Python wheel', extensions: ['whl'] }],
  };
  const picked = owner ? await dialog.showOpenDialog(owner, options) : await dialog.showOpenDialog(options);
  if (picked.canceled || !picked.filePaths[0]) return null;
  mkdirSync(pluginsDir(), { recursive: true });
  const response = await sidecar.request({
    action: SIDECAR_ACTIONS.pluginInstall,
    plugins_dir: pluginsDir(),
    wheel: picked.filePaths[0],
  });
  if (response.ok) sidecar.restart();
  return response;
}

async function removePlugin(name: string): Promise<SidecarResponse> {
  const response = await sidecar.request({
    action: SIDECAR_ACTIONS.pluginRemove,
    plugins_dir: pluginsDir(),
    name,
  });
  if (response.ok) sidecar.restart();
  return response;
}

/**
 * The separate Python environment for pipelines VERA does not ship (Docling).
 * The sidecar runs code from it, so main keeps the choice in its own file,
 * outside the settings the renderer can save, and sets it only from a folder
 * the user picks in a native dialog.
 */
function pipelineEnvironmentFile(): string {
  return join(app.getPath('userData'), 'pipeline-environment.json');
}

function readPipelineEnvironment(): string {
  try {
    const raw = JSON.parse(readFileSync(pipelineEnvironmentFile(), 'utf8')) as { python?: unknown };
    return typeof raw.python === 'string' ? raw.python.trim() : '';
  } catch {
    return '';
  }
}

function writePipelineEnvironment(location: string): void {
  const target = pipelineEnvironmentFile();
  if (!location) {
    rmSync(target, { force: true });
    return;
  }
  mkdirSync(app.getPath('userData'), { recursive: true });
  const temp = `${target}.tmp`;
  writeFileSync(temp, JSON.stringify({ python: location }, null, 2), 'utf8');
  renameSync(temp, target);
}

/** True when `folder` holds a Python interpreter where a virtual environment keeps it. */
function hasEnvironmentPython(folder: string): boolean {
  return [
    join(folder, 'Scripts', 'python.exe'),
    join(folder, 'bin', 'python'),
    join(folder, 'bin', 'python3'),
    join(folder, 'python.exe'),
  ].some((candidate) => existsSync(candidate));
}

async function choosePipelineEnvironment(owner: BrowserWindow | null): Promise<SidecarResponse | null> {
  const options: Electron.OpenDialogOptions = {
    title: 'Choose a Python environment folder',
    buttonLabel: 'Use this environment',
    properties: ['openDirectory', 'showHiddenFiles'],
  };
  const picked = owner ? await dialog.showOpenDialog(owner, options) : await dialog.showOpenDialog(options);
  if (picked.canceled || !picked.filePaths[0]) return null;
  if (!hasEnvironmentPython(picked.filePaths[0])) {
    return {
      ok: false,
      error: 'No Python found in that folder. Choose a virtual environment folder, such as .venv.',
    };
  }
  writePipelineEnvironment(picked.filePaths[0]);
  await sidecar.restartAndWait();
  return listPlugins();
}

async function clearPipelineEnvironment(): Promise<SidecarResponse> {
  writePipelineEnvironment('');
  await sidecar.restartAndWait();
  return listPlugins();
}

async function pickArchivePath(): Promise<string | null> {
  const result = await dialog.showOpenDialog({
    title: 'Open VERA archive',
    properties: ['openFile'],
    filters: [{ name: 'VERA Archives', extensions: ['vera'] }],
  });
  return result.canceled ? null : result.filePaths[0];
}

const FOLDER_PICKER_LABELS: Record<FolderPickPurpose, { title: string; buttonLabel: string }> = {
  library: { title: 'Add library', buttonLabel: 'Add Library' },
  folder: { title: 'Open folder', buttonLabel: 'Open Folder' },
  convert: { title: 'Choose a folder to convert', buttonLabel: 'Choose Folder' },
  'agent-library': { title: 'Choose a library agents can use', buttonLabel: 'Allow Access' },
  'layout-lab': { title: 'Choose a folder for layout reports', buttonLabel: 'Use Folder' },
  'pipeline-folder': { title: 'Choose a folder in the library', buttonLabel: 'Use Folder' },
};

async function pickFolderPath(purpose: unknown = 'folder', defaultPath?: unknown): Promise<string | null> {
  const labels = FOLDER_PICKER_LABELS[purpose as FolderPickPurpose] ?? FOLDER_PICKER_LABELS.folder;
  const start = typeof defaultPath === 'string' && defaultPath.trim() ? defaultPath : undefined;
  const result = await dialog.showOpenDialog({
    ...labels,
    defaultPath: start,
    properties: ['openDirectory'],
  });
  return result.canceled ? null : result.filePaths[0];
}

function listFolder(dir: string): WorkspaceFolderResult | null {
  return listFolderEntries(dir);
}

function isWorkspaceFile(filePath: string, folderPath: string): boolean {
  if (typeof filePath !== 'string' || typeof folderPath !== 'string') return false;
  const file = resolve(filePath);
  const folder = resolve(folderPath);
  const relativePath = relative(folder, file);
  return Boolean(relativePath)
    && !relativePath.startsWith('..')
    && !isAbsolute(relativePath)
    && folderEntryType(file) !== null;
}

async function openPath(targetPath: string): Promise<void> {
  if (typeof targetPath !== 'string' || !targetPath.trim()) {
    throw new Error('Path is required');
  }
  const resolved = resolve(targetPath);
  if (!existsSync(resolved)) {
    throw new Error('This path is no longer available.');
  }
  const error = await shell.openPath(resolved);
  if (error) throw new Error(error);
}

async function showInFolder(targetPath: string): Promise<void> {
  if (typeof targetPath !== 'string' || !targetPath.trim()) {
    throw new Error('Path is required');
  }
  const resolved = resolve(targetPath);
  if (!existsSync(resolved)) {
    throw new Error('This path is no longer available.');
  }
  if (statSync(resolved).isDirectory()) {
    const error = await shell.openPath(resolved);
    if (error) throw new Error(error);
    return;
  }
  shell.showItemInFolder(resolved);
}

async function openConvertLog(): Promise<string> {
  const filePath = ensureSidecarLogFile();
  const error = await shell.openPath(filePath);
  if (error) throw new Error(error);
  return filePath;
}

async function showConvertLogFolder(): Promise<void> {
  await showInFolder(ensureSidecarLogFile());
}

async function trashWorkspaceFile(filePath: string, folderPath: string): Promise<'trashed' | 'deleted' | 'cancelled'> {
  if (!isWorkspaceFile(filePath, folderPath) || !existsSync(filePath) || !statSync(filePath).isFile()) {
    throw new Error('This file is no longer available in the open folder.');
  }
  const confirmation = await dialog.showMessageBox({
    type: 'warning',
    buttons: ['Cancel', 'Move to Recycle Bin'],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
    message: `Move "${basename(filePath)}" to the Recycle Bin?`,
    detail: 'The file will be removed from this library.',
  });
  if (confirmation.response !== 1) return 'cancelled';
  try {
    await shell.trashItem(filePath);
    return 'trashed';
  } catch {
    const permanentConfirmation = await dialog.showMessageBox({
      type: 'warning',
      buttons: ['Cancel', 'Delete permanently'],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
      message: 'The Recycle Bin is unavailable for this location.',
      detail: `This may be a removable drive. Permanently delete "${basename(filePath)}" instead?`,
    });
    if (permanentConfirmation.response !== 1) return 'cancelled';
    unlinkSync(filePath);
    return 'deleted';
  }
}

const folderWatchers = new Map<string, FolderWatcher>();
const folderChangeTimers = new Map<string, NodeJS.Timeout>();
const librarySyncTimers = new Map<string, NodeJS.Timeout>();
const librarySyncing = new Map<string, LibrarySyncRun>();
/** User request ids waiting on a library sync that has not reached the sidecar yet. */
const librarySyncWaiters = new Map<string, Set<string>>();
const librarySyncAbort: LibrarySyncAbort = {
  aborted: new Set<string>(),
  onWait(activeRequestId, waiterId) {
    const waiters = librarySyncWaiters.get(activeRequestId) ?? new Set<string>();
    waiters.add(waiterId);
    librarySyncWaiters.set(activeRequestId, waiters);
  },
  onWaitEnd(activeRequestId, waiterId) {
    librarySyncWaiters.get(activeRequestId)?.delete(waiterId);
  },
};
let librarySyncTimer: NodeJS.Timeout | null = null;
/** Background syncs leave paid APIs and large batches for an explicit Convert. */
const BACKGROUND_MAX_AUTO_CONVERTS = 20;
/** Another process holds the library's sync lock; try again once it has likely finished. */
const LIBRARY_BUSY_RETRY_MS = 30_000;

interface LibrarySyncReport {
  managed?: boolean;
  needs_confirmation?: boolean;
  ok?: boolean;
  error?: string;
  converted?: number;
  moved?: number;
  trashed?: number;
  pending_trash?: number;
  failed?: number;
  errors?: { input: string; error: string }[];
  busy?: boolean;
  cancelled?: boolean;
}

interface LibrarySyncRun {
  folderPath: string;
  requestId: string;
  run: Promise<LibrarySyncReport | null>;
}

function publishLibrarySync(folderPath: string, report: LibrarySyncReport | null, requestId: string): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(IPC_CHANNELS.librarySync, folderPath, report, requestId);
  }
}

function publishLibrarySyncProgress(folderPath: string, requestId: string, event: JsonLineEvent): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(IPC_CHANNELS.librarySyncProgress, folderPath, requestId, event);
  }
}

type LibrarySyncOptions = {
  onEvent?: (event: JsonLineEvent) => void;
  requestId?: string;
  /** Watcher, timer, and startup reconciles. Explicit Convert and Check for changes stay unconstrained. */
  background?: boolean;
};

/**
 * Background syncs skip a library that is already syncing. A sync the user
 * asked for (it has a `requestId`) waits for that library's running sync, then
 * runs its own pass so it reports what is still pending.
 */
function holdLibrarySync(folderPath: string): void {
  const key = folderWatcherKey(folderPath);
  pauseLibrarySync(key);
  const pending = librarySyncTimers.get(key);
  if (!pending) return;
  clearTimeout(pending);
  librarySyncTimers.delete(key);
}

async function runLibrarySync(folderPath: string, options: LibrarySyncOptions = {}): Promise<LibrarySyncReport | null> {
  const key = folderWatcherKey(folderPath);
  if (!options.requestId && librarySyncIsPaused(key)) return null;
  return claimLibrarySync(
    librarySyncing,
    key,
    options.requestId,
    (requestId) => ({
      folderPath,
      requestId,
      run: syncLibraryOnce(folderPath, { ...options, requestId }),
    }),
    () => randomUUID(),
    librarySyncAbort,
  );
}

/** Stop a library sync, including one Convert is still waiting to start. */
function abortLibrarySync(requestId: string): boolean {
  let found = false;
  for (const run of librarySyncing.values()) {
    const waiters = librarySyncWaiters.get(run.requestId);
    if (run.requestId !== requestId && !waiters?.has(requestId)) continue;
    found = true;
    holdLibrarySync(run.folderPath);
    librarySyncAbort.aborted.add(requestId);
    if (run.requestId !== requestId) void sidecar.cancelAnswer(run.requestId);
  }
  return found;
}

function migrateVisionPipeline(settings: AppSettings): AppSettings {
  const configs = { ...settings.ingest_pipeline_configs };
  if (configs.plansheet) {
    configs.vision = { ...(configs.plansheet), ...(configs.vision || {}) };
    delete configs.plansheet;
  }
  return {
    ...settings,
    ingest_pipeline: settings.ingest_pipeline === 'plansheet' ? 'vision' : settings.ingest_pipeline,
    ingest_pipeline_configs: configs,
  };
}

async function applySavedVisionOptions(folderPath: string): Promise<void> {
  const savedSettings = readSettings();
  const config = savedSettings.ingest_pipeline_configs.vision
    || savedSettings.ingest_pipeline_configs.plansheet;
  try {
    const listed = await sidecar.request({
      action: SIDECAR_ACTIONS.libraryPipelines,
      path: folderPath,
    });
    const result = listed.ok && listed.result && typeof listed.result === 'object'
      ? listed.result as { rules?: LibraryPipelineRule[] }
      : null;
    for (const update of visionRulesToUpdate(result?.rules || [], config)) {
      const saved = await sidecar.request({
        action: SIDECAR_ACTIONS.librarySetPipeline,
        path: folderPath,
        folder: update.folder,
        parser: 'vision',
        pipeline_options: update.pipeline_options,
        record_options_token: false,
      });
      if (!saved.ok) {
        logSidecarMessage(
          'vera',
          `Could not save vision model settings for ${folderPath}: ${saved.error || 'library update failed'}`,
        );
      }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'library update failed';
    logSidecarMessage('vera', `Could not save vision model settings for ${folderPath}: ${message}`);
  }
}

async function syncLibraryOnce(
  folderPath: string,
  options: LibrarySyncOptions & { requestId: string },
): Promise<LibrarySyncReport | null> {
  const requestId = options.requestId;
  try {
    if (!options.background) await applySavedVisionOptions(folderPath);
    let confirmed = false;
    let report: LibrarySyncReport | null = null;
    for (;;) {
      const response = await sidecar.request({
        action: SIDECAR_ACTIONS.librarySync,
        path: folderPath,
        confirm_deletes: confirmed,
        require: false,
        ...(options.background
          ? { allow_paid_conversions: false, max_auto_converts: BACKGROUND_MAX_AUTO_CONVERTS }
          : {}),
      }, (event) => {
        options.onEvent?.(event);
        if (event.event === 'library_progress') publishLibrarySyncProgress(folderPath, requestId, event);
      }, requestId);
      report = response.ok && response.result && typeof response.result === 'object'
        ? response.result as LibrarySyncReport
        : { ok: false, error: response.error || 'Library sync failed' };
      if (response.cancelled) report = { ...report, cancelled: true };
      if (librarySyncDecision(report, confirmed) !== 'confirm') break;
      const choice = await dialog.showMessageBox({
        type: 'warning',
        buttons: ['Keep archives', 'Move missing documents to library trash'],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
        message: 'A lot of documents disappeared from this folder.',
        detail: 'VERA did not move their archives to trash. Confirm only if you deleted those files.',
      });
      if (choice.response !== 1) break;
      confirmed = true;
    }
    publishLibrarySync(folderPath, report, requestId);
    if (report?.busy) scheduleLibrarySync(folderPath, LIBRARY_BUSY_RETRY_MS, Boolean(options.background));
    else if (report && report.managed !== false && librarySyncTouchedLibrary(report)) {
      scheduleFolderChanged(folderPath);
    }
    return report;
  } catch {
    const report = { ok: false, error: 'Library sync failed' };
    publishLibrarySync(folderPath, report, requestId);
    return report;
  }
}

function scheduleLibrarySync(folderPath: string, delayMs = 1000, background = true): void {
  const key = folderWatcherKey(folderPath);
  if (librarySyncIsPaused(key)) return;
  const existing = librarySyncTimers.get(key);
  if (existing) clearTimeout(existing);
  librarySyncTimers.set(key, setTimeout(() => {
    librarySyncTimers.delete(key);
    void runLibrarySync(folderPath, { background });
  }, delayMs));
}

function ensureLibrarySyncTimer(): void {
  if (librarySyncTimer) return;
  librarySyncTimer = setInterval(() => {
    for (const entry of folderWatchers.values()) {
      if (librarySyncIsPaused(folderWatcherKey(entry.path))) continue;
      void runLibrarySync(entry.path, { background: true });
    }
  }, LIBRARY_SYNC_INTERVAL_MS);
}

function folderWatcherKey(path: string): string {
  const absolute = resolve(path);
  return process.platform === 'win32' ? absolute.toLowerCase() : absolute;
}

function scheduleFolderChanged(folderPath: string): void {
  const key = folderWatcherKey(folderPath);
  const existing = folderChangeTimers.get(key);
  if (existing) clearTimeout(existing);
  folderChangeTimers.set(key, setTimeout(() => {
    folderChangeTimers.delete(key);
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send(IPC_CHANNELS.folderChanged, folderPath);
    }
  }, 200));
}

function setWatchedFolders(paths: string[]): void {
  const requested = new Map<string, string>();
  for (const path of paths) {
    if (typeof path !== 'string' || !path.trim() || !existsSync(path)) continue;
    requested.set(folderWatcherKey(path), resolve(path));
  }

  for (const [key, entry] of folderWatchers) {
    if (requested.has(key)) continue;
    entry.watcher.close();
    folderWatchers.delete(key);
    const timer = folderChangeTimers.get(key);
    if (timer) clearTimeout(timer);
    folderChangeTimers.delete(key);
    const syncTimer = librarySyncTimers.get(key);
    if (syncTimer) clearTimeout(syncTimer);
    librarySyncTimers.delete(key);
  }

  for (const [key, folderPath] of requested) {
    if (folderWatchers.has(key)) continue;
    try {
      const watcher = watch(folderPath, { recursive: true }, (_event, filename) => {
        if (isManagedLibraryEvent(filename)) return;
        scheduleFolderChanged(folderPath);
        scheduleLibrarySync(folderPath);
      });
      watcher.on('error', () => {
        watcher.close();
        folderWatchers.delete(key);
      });
      folderWatchers.set(key, { path: folderPath, watcher });
      scheduleLibrarySync(folderPath, LIBRARY_STARTUP_SYNC_DELAY_MS);
    } catch {
      // The folder may have been removed or become inaccessible between listing and watching.
    }
  }
  if (folderWatchers.size) ensureLibrarySyncTimer();
}

function stopFolderWatchers(): void {
  for (const entry of folderWatchers.values()) entry.watcher.close();
  folderWatchers.clear();
  for (const timer of folderChangeTimers.values()) clearTimeout(timer);
  folderChangeTimers.clear();
  for (const timer of librarySyncTimers.values()) clearTimeout(timer);
  librarySyncTimers.clear();
  if (librarySyncTimer) clearInterval(librarySyncTimer);
  librarySyncTimer = null;
}

type OpenTargetKind = 'library' | 'folder';

let pendingOpenTarget: { path: string; kind?: OpenTargetKind } | null = null;
const openTargetReadyWindows = new Set<number>();

function preferredWindow(): BrowserWindow | null {
  if (!app.isReady()) return null;
  return BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0] ?? null;
}

function revealWindow(win: BrowserWindow): void {
  if (win.isMinimized()) win.restore();
  if (!win.isVisible()) win.show();
  win.focus();
}

function sendOpenTarget(path: string | null, kind?: OpenTargetKind): void {
  if (!path) return;
  const win = preferredWindow();
  if (!win || !openTargetReadyWindows.has(win.webContents.id)) {
    pendingOpenTarget = { path, kind };
    return;
  }
  revealWindow(win);
  win.webContents.send(IPC_CHANNELS.openTarget, path, kind);
}

function flushOpenTargets(win: BrowserWindow): void {
  if (!pendingOpenTarget || win.isDestroyed()) return;
  const { path, kind } = pendingOpenTarget;
  pendingOpenTarget = null;
  win.webContents.send(IPC_CHANNELS.openTarget, path, kind);
}

function sendOpenSettings(): void {
  BrowserWindow.getFocusedWindow()?.webContents.send(IPC_CHANNELS.openSettings);
}

function configureMenu(): void {
  const template: Electron.MenuItemConstructorOptions[] = [
    {
      id: 'fileMenu',
      label: 'File',
      submenu: [
        {
          label: 'Open...',
          accelerator: 'CmdOrCtrl+O',
          click: async () => sendOpenTarget(await pickArchivePath()),
        },
        {
          label: 'Add Library...',
          accelerator: 'CmdOrCtrl+Shift+O',
          click: async () => sendOpenTarget(await pickFolderPath('library'), 'library'),
        },
        {
          label: 'Open Folder...',
          click: async () => sendOpenTarget(await pickFolderPath('folder'), 'folder'),
        },
        { type: 'separator' },
        {
          label: 'Settings...',
          accelerator: 'CmdOrCtrl+,',
          click: () => sendOpenSettings(),
        },
        {
          label: 'Chat Modes Folder...',
          click: () => {
            void shell.openPath(modesDir());
          },
        },
        {
          label: 'Chat Commands Folder...',
          click: () => {
            void shell.openPath(commandsDir());
          },
        },
        {
          label: 'Open convert log...',
          click: () => {
            void openConvertLog();
          },
        },
        {
          label: 'Show convert log in folder',
          click: () => {
            void showConvertLogFolder();
          },
        },
        { type: 'separator' },
        { role: process.platform === 'darwin' ? 'close' : 'quit' },
      ],
    },
    { id: 'editMenu', role: 'editMenu' },
    {
      id: 'viewMenu',
      label: 'View',
      submenu: [
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        ...(!app.isPackaged ? [{ role: 'toggleDevTools' as const }] : []),
        { role: 'togglefullscreen' },
      ],
    },
    {
      id: 'helpMenu',
      label: 'Help',
      submenu: [
        {
          label: 'Check for updates',
          click: () => {
            void checkForUpdatesManually();
          },
        },
        {
          label: 'About VERA',
          click: () => {
            void dialog.showMessageBox({
              type: 'info',
              title: 'About VERA',
              message: 'VERA',
              detail: `Version ${app.getVersion()}`,
            });
          },
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createWindow(): void {
  const preload = fileURLToPath(new URL('./preload.cjs', import.meta.url));
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    // Match the three-pane CSS floor (side + 420px chat + 400px viewer) so the
    // window cannot shrink into document-level scrollbars or wrap the PDF toolbar.
    minWidth: 1200,
    minHeight: 660,
    title: 'VERA',
    backgroundColor: '#f3f1ec',
    ...(process.platform !== 'darwin' ? {
      titleBarStyle: 'hidden' as const,
      titleBarOverlay: {
        color: '#181818',
        symbolColor: '#cccccc',
        height: 30,
      },
    } : {}),
    webPreferences: {
      preload,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  if (process.platform !== 'darwin') win.setMenuBarVisibility(false);
  const webContentsId = win.webContents.id;
  win.webContents.once('destroyed', () => openTargetReadyWindows.delete(webContentsId));

  if (app.isPackaged) {
    const packagedIndex = join(app.getAppPath(), 'dist', 'index.html');
    win.loadFile(packagedIndex);
  } else {
    win.loadURL('http://127.0.0.1:5173');
  }
}

const singleInstanceLock = app.requestSingleInstanceLock();
if (!singleInstanceLock) {
  app.quit();
} else {
  const startupAuth = veraAuthCallbackFromArgs(process.argv);
  if (startupAuth) {
    const startupUrl = process.argv.find((arg) => parseVeraAuthCallback(arg));
    if (startupUrl) {
      void app.whenReady().then(() => completeProAuthCallback(startupUrl));
    }
  } else {
    sendOpenTarget(veraArchivePathFromArgs(process.argv));
  }
  app.on('second-instance', (_event, argv) => {
    const authUrl = argv.find((arg) => parseVeraAuthCallback(arg));
    if (authUrl) void completeProAuthCallback(authUrl);
    else sendOpenTarget(veraArchivePathFromArgs(argv));
    const win = preferredWindow();
    if (win) revealWindow(win);
  });
  app.on('open-url', (event, url) => {
    event.preventDefault();
    if (parseVeraAuthCallback(url)) void completeProAuthCallback(url);
  });
  app.on('open-file', (event, path) => {
    event.preventDefault();
    sendOpenTarget(path.toLowerCase().endsWith('.vera') ? resolve(path) : null);
  });
}

if (singleInstanceLock) app.whenReady().then(() => {
  configureSidecarLogFile(sidecarLogFilePath(app.getPath('userData')));
  configureMenu();
  if (process.defaultApp && process.argv.length >= 2) {
    app.setAsDefaultProtocolClient('vera', process.execPath, [resolve(process.argv[1])]);
  } else {
    app.setAsDefaultProtocolClient('vera');
  }
  setUpdatePublisher((event) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send(IPC_CHANNELS.updateEvent, event);
    }
  });
  setAllowPrereleaseUpdates(readSettings().allow_prerelease_updates === true);
  configureAutoUpdate();
  powerMonitor.on('suspend', () => {
    relayClient.suspend();
    publishServiceStatus(serviceManager.getStatus());
  });
  powerMonitor.on('resume', () => {
    const settings = normalizeAgentServiceSettings(readSettings().agent_service);
    if (settings.cloud_enabled && serviceManager.getStatus().state === 'running') relayClient.reconnectNow();
    publishServiceStatus(serviceManager.getStatus());
  });
  mkdirSync(sourceCacheDir(), { recursive: true });
  protocol.handle('vera-source', (request) => {
    try {
      const parsed = new URL(request.url);
      if (parsed.hostname !== 'cache') {
        return new Response('Not found', { status: 404 });
      }
      const relativePath = decodeURIComponent(parsed.pathname.replace(/^\/+/, ''));
      if (!relativePath || relativePath.includes('\0')) {
        return new Response('Not found', { status: 404 });
      }
      const root = resolve(sourceCacheDir());
      const filePath = resolve(root, relativePath);
      if (!isPathInsideDir(filePath, root) || !existsSync(filePath) || !statSync(filePath).isFile()) {
        return new Response('Not found', { status: 404 });
      }
      const lower = filePath.toLowerCase();
      if (lower.endsWith('.html') || lower.endsWith('.htm')) {
        return new Response(readFileSync(filePath), {
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        });
      }
      return net.fetch(pathToFileURL(filePath).href);
    } catch (error) {
      console.error('[vera-source] Failed to serve cached source document', error);
      return new Response('Not found', { status: 404 });
    }
  });
  protocol.handle('vera-pdfjs', (request) => {
    try {
      const name = pdfjsWasmFilename(request.url);
      if (!name) return new Response('Not found', { status: 404 });
      const root = resolve(pdfjsWasmDir());
      const filePath = resolve(root, name);
      if (!isPathInsideDir(filePath, root) || !existsSync(filePath) || !statSync(filePath).isFile()) {
        return new Response('Not found', { status: 404 });
      }
      const body = readFileSync(filePath);
      return new Response(body, { headers: { 'Content-Type': pdfjsWasmMediaType(name) } });
    } catch (error) {
      console.error('[vera-pdfjs] Failed to serve PDF.js wasm', error);
      return new Response('Not found', { status: 404 });
    }
  });
  ipcMain.handle(IPC_CHANNELS.showMenu, (event, menuId: string, x: number, y: number) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const item = Menu.getApplicationMenu()?.getMenuItemById(menuId);
    if (!win || !item?.submenu) return false;
    item.submenu.popup({
      window: win,
      x: Math.round(x),
      y: Math.round(y),
    });
    return true;
  });
  ipcMain.handle(IPC_CHANNELS.getSessions, async () => readSessions());
  ipcMain.handle(IPC_CHANNELS.saveSession, async (_event, session: Session) => upsertSession(session));
  ipcMain.handle(IPC_CHANNELS.deleteSession, async (_event, id: string) => deleteSession(id));
  ipcMain.handle(IPC_CHANNELS.saveDroppedFile, async (_event, name: string, data: ArrayBuffer) => {
    const dir = join(chatAttachmentsDir(), 'incoming');
    mkdirSync(dir, { recursive: true });
    const safe = basename(String(name || 'file')).replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 80) || 'file';
    const target = join(dir, `${randomUUID()}-${safe}`);
    writeFileSync(target, Buffer.from(data));
    return target;
  });
  ipcMain.handle(IPC_CHANNELS.saveDraftAs, async (_event, sourcePath: string, suggestedName: string) => {
    if (typeof sourcePath !== 'string' || !existsSync(sourcePath)) {
      throw new Error('Draft was not found.');
    }
    const root = resolve(chatDraftsDir());
    if (!isPathInsideDir(sourcePath, root)) {
      throw new Error('Draft path is outside the drafts folder.');
    }
    const result = await dialog.showSaveDialog({
      title: 'Save Markdown',
      defaultPath: basename(suggestedName || sourcePath),
      filters: [{ name: 'Markdown', extensions: ['md'] }],
    });
    if (result.canceled || !result.filePath) return null;
    copyFileSync(sourcePath, result.filePath);
    return result.filePath;
  });
  ipcMain.handle(IPC_CHANNELS.readDraft, async (_event, sourcePath: string) => {
    if (typeof sourcePath !== 'string' || !existsSync(sourcePath)) return '';
    if (!isPathInsideDir(sourcePath, chatDraftsDir())) return '';
    return readFileSync(sourcePath, 'utf8');
  });
  ipcMain.handle(IPC_CHANNELS.request, async (event, payload: SidecarPayload, requestId?: string) => {
    const sender = event.sender;
    let streamed = false;
    const onEvent = (e: JsonLineEvent) => {
      streamed = true;
      if (!sender.isDestroyed()) sender.send(IPC_CHANNELS.answerEvent, e);
    };
    if (PLUGIN_SIDECAR_ACTIONS.has(String(payload?.action || ''))) {
      return { id: requestId || '', ok: false, error: 'Manage plugins from Settings > Plugins.' };
    }
    const prepared = withModesDir(withStoredApiKey(payload));
    const useLayoutLabCache = prepared.action === 'layout_lab'
      && (typeof prepared.output_dir !== 'string' || !prepared.output_dir.trim());
    const request = prepared.action === 'source'
      ? { ...prepared, cache_dir: sourceCacheDir() }
      : useLayoutLabCache
        ? { ...prepared, output_dir: join(sourceCacheDir(), 'layout-lab') }
        : prepared.action === 'chat_attachment_prepare'
          ? { ...prepared, attachments_dir: chatAttachmentsDir() }
          : prepared.action === 'answer' || prepared.action === 'render_markdown'
            ? { ...prepared, attachments_dir: chatAttachmentsDir(), drafts_dir: chatDraftsDir() }
            : prepared;
    let response = await sidecar.request(request, onEvent, requestId);
    if (proKeyWasRejected(request, response) && !streamed) {
      const replaced = await replaceRejectedProKey();
      response = replaced.ok
        ? await sidecar.request(withStoredApiKey(request), onEvent, requestId)
        : { ...response, error: replaced.error };
    }
    if (
      response.ok
      && request.action === 'source'
      && response.result
      && typeof response.result === 'object'
    ) {
      try {
        return {
          ...response,
          result: toSourceViewerResult(response.result as Record<string, unknown>),
        };
      } catch (error) {
        return {
          ...response,
          ok: false,
          result: undefined,
          error: error instanceof Error ? error.message : 'Unable to prepare source document',
        };
      }
    }
    if (
      response.ok
      && useLayoutLabCache
      && response.result
      && typeof response.result === 'object'
    ) {
      const raw = response.result as Record<string, unknown>;
      if (typeof raw.path === 'string' && raw.path) {
        try {
          return {
            ...response,
            result: {
              ...raw,
              url: sourceCacheUrl(raw.path),
            },
          };
        } catch (error) {
          return {
            ...response,
            ok: false,
            result: undefined,
            error: error instanceof Error ? error.message : 'Unable to prepare layout report',
          };
        }
      }
    }
    return response;
  });
  ipcMain.handle(IPC_CHANNELS.cancelAnswer, async (_event, requestId: string) => {
    const stoppedPending = abortLibrarySync(requestId);
    const result = await sidecar.cancelAnswer(requestId);
    if (result.cancelled || stoppedPending) return { cancelled: true };
    return result;
  });
  ipcMain.handle(IPC_CHANNELS.cancelRequest, (_event, requestId: string) => sidecar.cancelRequest(requestId));
  ipcMain.handle(IPC_CHANNELS.skipConversion, (_event, requestId: string) => sidecar.skipConversion(requestId));
  ipcMain.handle(IPC_CHANNELS.listModes, async () => sidecar.request({ action: SIDECAR_ACTIONS.listModes, modes_dir: modesDir() }));
  ipcMain.handle(IPC_CHANNELS.openModesFolder, async () => shell.openPath(modesDir()));
  ipcMain.handle(IPC_CHANNELS.listCommands, async () => sidecar.request({ action: SIDECAR_ACTIONS.listCommands, commands_dir: commandsDir() }));
  ipcMain.handle(IPC_CHANNELS.openCommandsFolder, async () => shell.openPath(commandsDir()));
  ipcMain.handle(IPC_CHANNELS.pluginsList, async () => listPlugins());
  ipcMain.handle(IPC_CHANNELS.pluginsInstall, async (event) => installPluginFromFile(BrowserWindow.fromWebContents(event.sender)));
  ipcMain.handle(IPC_CHANNELS.pluginsRemove, async (_event, name: string) => removePlugin(String(name || '')));
  ipcMain.handle(IPC_CHANNELS.openPluginsFolder, async () => {
    mkdirSync(pluginsDir(), { recursive: true });
    return shell.openPath(pluginsDir());
  });
  ipcMain.handle(IPC_CHANNELS.pluginsChooseEnvironment, async (event) => choosePipelineEnvironment(BrowserWindow.fromWebContents(event.sender)));
  ipcMain.handle(IPC_CHANNELS.pluginsClearEnvironment, async () => clearPipelineEnvironment());
  ipcMain.handle(IPC_CHANNELS.getSettings, async () => readSettings());
  ipcMain.handle(IPC_CHANNELS.saveSettings, async (_event, settings: AppSettings) => writeSettings(settings));
  ipcMain.handle(IPC_CHANNELS.proGetAccount, () => {
    const account = cachedProAccount();
    setImmediate(() => {
      void refreshProAccount().catch(() => undefined);
    });
    return account;
  });
  ipcMain.handle(IPC_CHANNELS.proSignIn, async () => signInToPro());
  ipcMain.handle(IPC_CHANNELS.proSignOut, async () => signOutOfPro());
  ipcMain.handle(IPC_CHANNELS.proActivate, async () => activatePro());
  ipcMain.handle(IPC_CHANNELS.proClearKey, () => clearProKey());
  ipcMain.handle(IPC_CHANNELS.proOpenPage, async (_event, page: 'pricing' | 'account') => (
    openProPage(page === 'account' ? 'account' : 'pricing')
  ));
  ipcMain.handle(IPC_CHANNELS.openHelpLink, async (_event, id: unknown) => {
    const url = helpLinkUrl(id);
    if (!url) return false;
    await shell.openExternal(url);
    return true;
  });
  ipcMain.handle(IPC_CHANNELS.checkForUpdates, async () => {
    await checkForUpdatesManually();
  });
  ipcMain.handle(IPC_CHANNELS.getUpdateStatus, () => currentUpdateEvent());
  ipcMain.handle(IPC_CHANNELS.installUpdate, () => {
    installDownloadedUpdate();
  });
  ipcMain.handle(IPC_CHANNELS.saveApiKey, async (_event, providerId: string, apiKey: string) => saveApiKey(providerId, apiKey));
  ipcMain.handle(IPC_CHANNELS.clearApiKey, async (_event, providerId: string) => clearApiKey(providerId));
  ipcMain.handle(IPC_CHANNELS.saveHfToken, async (_event, token: string) => saveHfToken(token));
  ipcMain.handle(IPC_CHANNELS.clearHfToken, async () => clearHfToken());
  ipcMain.handle(IPC_CHANNELS.saveEnvSecret, async (_event, name: string, value: string) => saveEnvSecret(String(name || ''), String(value || '')));
  ipcMain.handle(IPC_CHANNELS.clearEnvSecret, async (_event, name: string) => clearEnvSecret(String(name || '')));
  ipcMain.handle(IPC_CHANNELS.serviceGetStatus, async () => serviceManager.getStatus());
  ipcMain.handle(IPC_CHANNELS.serviceSave, async (_event, config: { enabled?: boolean; libraryRoots?: string[]; libraryNames?: Record<string, string>; port?: number; cloudEnabled?: boolean }) => {
    const next = normalizeAgentServiceSettings({
      enabled: config?.enabled === true,
      library_roots: Array.isArray(config?.libraryRoots) ? config.libraryRoots : [],
      library_names: config?.libraryNames && typeof config.libraryNames === 'object' ? config.libraryNames : {},
      port: typeof config?.port === 'number' ? config.port : DEFAULT_AGENT_SERVICE_PORT,
      cloud_enabled: config?.cloudEnabled === true,
    });
    const status = await serviceManager.reconfigure({
      enabled: Boolean(next.enabled),
      libraryRoots: next.library_roots || [],
      libraryNames: next.library_names || {},
      port: next.port || DEFAULT_AGENT_SERVICE_PORT,
      cloudEnabled: Boolean(next.cloud_enabled),
    });
    const settings = readSettings();
    writeSettings({ ...settings, agent_service: next });
    await syncRelay();
    return publishServiceStatus(status.state === serviceManager.getStatus().state ? serviceManager.getStatus() : status);
  });
  ipcMain.handle(IPC_CHANNELS.serviceStart, async () => {
    const settings = readSettings();
    writeSettings({
      ...settings,
      agent_service: { ...normalizeAgentServiceSettings(settings.agent_service), enabled: true },
    });
    const status = publishServiceStatus(await serviceManager.start());
    await syncRelay();
    return status;
  });
  ipcMain.handle(IPC_CHANNELS.serviceStop, async () => {
    const settings = readSettings();
    writeSettings({
      ...settings,
      agent_service: { ...normalizeAgentServiceSettings(settings.agent_service), enabled: false },
    });
    const status = publishServiceStatus(await serviceManager.stop('Agent access is off.'));
    relayClient.stop();
    return publishServiceStatus(serviceManager.getStatus().state === status.state ? serviceManager.getStatus() : status);
  });
  ipcMain.handle(IPC_CHANNELS.serviceRotateToken, async () => (
    publishServiceStatus(await serviceManager.rotateToken())
  ));
  ipcMain.handle(IPC_CHANNELS.relaySetRouting, async (_event, routing: { mode?: string; deviceId?: string }) => {
    const mode = routing?.mode === 'pinned' ? 'pinned' : 'auto';
    const directory = await relayControl().setRouting(mode, mode === 'pinned' ? String(routing?.deviceId || '') : undefined);
    return publishDirectory(directory);
  });
  ipcMain.handle(IPC_CHANNELS.relayRenameDevice, async (_event, name: string) => {
    deviceHolder.current = renameDevice(app.getPath('userData'), String(name || ''), deviceHolder.current);
    try {
      await publishDirectory(await relayControl().rename(deviceHolder.current.id, deviceHolder.current.name));
    } catch (error) {
      await serviceManager.refreshComputer();
      publishServiceStatus(serviceManager.getStatus());
      throw error;
    }
    return publishServiceStatus(await serviceManager.refreshComputer());
  });
  ipcMain.handle(IPC_CHANNELS.relayForgetDevice, async (_event, deviceId: string) => {
    const directory = await relayControl().forget(String(deviceId || ''));
    return publishDirectory(directory);
  });
  ipcMain.handle(IPC_CHANNELS.relayRefreshDevices, async () => {
    const directory = await relayControl().devices();
    return publishDirectory(directory);
  });
  ipcMain.handle(IPC_CHANNELS.pickArchive, async () => pickArchivePath());
  ipcMain.handle(IPC_CHANNELS.pickFolder, async (_event, purpose: unknown, defaultPath?: unknown) => pickFolderPath(purpose, defaultPath));
  ipcMain.handle(IPC_CHANNELS.listFolder, async (_event, dir: string) => listFolder(dir));
  ipcMain.handle(IPC_CHANNELS.pathExists, async (_event, targetPath: string) => (
    typeof targetPath === 'string' && Boolean(targetPath.trim()) && existsSync(resolve(targetPath))
  ));
  ipcMain.handle(IPC_CHANNELS.showInFolder, async (_event, targetPath: string) => showInFolder(targetPath));
  ipcMain.handle(IPC_CHANNELS.openPath, async (_event, targetPath: string) => openPath(targetPath));
  ipcMain.handle(IPC_CHANNELS.openConvertLog, async () => openConvertLog());
  ipcMain.handle(IPC_CHANNELS.showConvertLogFolder, async () => showConvertLogFolder());
  ipcMain.handle(IPC_CHANNELS.getConvertLogPath, async () => ensureSidecarLogFile());
  ipcMain.handle(IPC_CHANNELS.trashWorkspaceFile, async (_event, filePath: string, folderPath: string) => trashWorkspaceFile(filePath, folderPath));
  ipcMain.handle(IPC_CHANNELS.setWatchedFolders, async (_event, paths: string[]) => {
    setWatchedFolders(Array.isArray(paths) ? paths : []);
  });
  ipcMain.handle(IPC_CHANNELS.syncLibrary, async (event, folderPath: string, requestId?: string) => {
    if (typeof folderPath !== 'string' || !folderPath.trim()) return null;
    resumeLibrarySync(folderWatcherKey(folderPath));
    const sender = event.sender;
    return runLibrarySync(folderPath, {
      requestId: typeof requestId === 'string' && requestId ? requestId : undefined,
      onEvent: (e) => {
        if (!sender.isDestroyed()) sender.send(IPC_CHANNELS.answerEvent, e);
      },
    });
  });
  ipcMain.handle(IPC_CHANNELS.librarySyncStatus, () => (
    [...librarySyncing.values()].map(({ folderPath, requestId }) => ({ folderPath, requestId }))
  ));
  ipcMain.handle(IPC_CHANNELS.shareArchive, async (_event, archivePath: string) => {
    if (typeof archivePath !== 'string' || !archivePath.toLowerCase().endsWith('.vera') || !existsSync(archivePath)) {
      throw new Error('Archive was not found.');
    }
    const result = await dialog.showSaveDialog({
      title: 'Share VERA archive',
      defaultPath: basename(archivePath),
      filters: [{ name: 'VERA archives', extensions: ['vera'] }],
    });
    if (result.canceled || !result.filePath) return null;
    copyFileSync(archivePath, result.filePath);
    return result.filePath;
  });
  ipcMain.handle(IPC_CHANNELS.pickPdf, async (event) => {
    const owner = BrowserWindow.fromWebContents(event.sender);
    const options: Electron.OpenDialogOptions = {
      title: 'Open source files',
      buttonLabel: 'Select',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'Documents', extensions: sourceOpenDialogExtensions() },
        { name: 'PDF Documents', extensions: ['pdf'] },
        { name: 'Markdown', extensions: ['md', 'markdown'] },
        { name: 'Word', extensions: ['docx'] },
        { name: 'PowerPoint', extensions: ['pptx'] },
        { name: 'Excel', extensions: ['xlsx'] },
      ],
    };
    const result = owner
      ? await dialog.showOpenDialog(owner, options)
      : await dialog.showOpenDialog(options);
    return result.canceled ? [] : result.filePaths;
  });
  ipcMain.handle(IPC_CHANNELS.saveAny, async () => {
    const result = await dialog.showSaveDialog({ title: 'Save file' });
    return result.canceled ? null : result.filePath;
  });
  ipcMain.handle(IPC_CHANNELS.saveTextFile, async (_event, suggestedName: string, contents: string) => {
    const name = typeof suggestedName === 'string' && suggestedName.trim()
      ? suggestedName.trim()
      : 'plugin-config.json';
    const result = await dialog.showSaveDialog({
      title: 'Save plugin config',
      defaultPath: name.endsWith('.json') ? name : `${name}.json`,
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });
    if (result.canceled || !result.filePath) return null;
    writeFileSync(result.filePath, typeof contents === 'string' ? contents : '', 'utf8');
    return result.filePath;
  });
  ipcMain.handle(IPC_CHANNELS.openTextFile, async () => {
    const result = await dialog.showOpenDialog({
      title: 'Open plugin config',
      properties: ['openFile'],
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });
    const filePath = result.canceled ? '' : result.filePaths[0];
    if (!filePath) return null;
    return readFileSync(filePath, 'utf8');
  });
  ipcMain.handle(IPC_CHANNELS.pickPluginConfigFile, async () => {
    const result = await dialog.showOpenDialog({
      title: 'Attach plugin config',
      properties: ['openFile'],
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });
    const filePath = result.canceled ? '' : result.filePaths[0];
    if (!filePath) return null;
    return { path: filePath, text: readFileSync(filePath, 'utf8') };
  });
  ipcMain.handle(IPC_CHANNELS.readPluginConfigFile, async (_event, rawPath: string) => {
    try {
      const filePath = assertPluginConfigJsonPath(rawPath);
      return { ok: true as const, text: readFileSync(filePath, 'utf8') };
    } catch (error) {
      return { ok: false as const, error: error instanceof Error ? error.message : 'Could not read plugin config file.' };
    }
  });
  ipcMain.handle(IPC_CHANNELS.writePluginConfigFile, async (_event, rawPath: string, contents: string) => {
    try {
      const filePath = assertPluginConfigJsonPath(rawPath);
      writeFileSync(filePath, typeof contents === 'string' ? contents : '', 'utf8');
      return { ok: true as const };
    } catch (error) {
      return { ok: false as const, error: error instanceof Error ? error.message : 'Could not save plugin config file.' };
    }
  });
  ipcMain.handle(IPC_CHANNELS.openTargetReady, (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return;
    openTargetReadyWindows.add(event.sender.id);
    flushOpenTargets(win);
  });
  createWindow();
  const launchSettings = readSettings();
  syncAgentService(launchSettings.agent_service);
  if (launchSettings.agent_service?.enabled) {
    void serviceManager.start().then(async (status) => {
      publishServiceStatus(status);
      await syncRelay();
    });
  }
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('before-quit', () => {
  stopFolderWatchers();
  relayClient.stop();
  void serviceManager.stop('App exit.');
  sidecar.stop();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
