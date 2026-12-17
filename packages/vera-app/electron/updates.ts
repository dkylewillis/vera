import { app } from 'electron';
import electronUpdater from 'electron-updater';
import type { UpdateEvent } from '../src/shared/contracts.js';

const { autoUpdater } = electronUpdater;

let configured = false;
let allowPrereleaseUpdates = false;
let announceResult = false;
let downloadStarted = false;
let updateReady = false;
let offeredVersion = '';
let latestEvent: UpdateEvent | null = null;
let publisher: (event: UpdateEvent) => void = () => {};

/** Check GitHub Releases for a signed installer. No-op in an unpackaged checkout. */
export function configureAutoUpdate(): void {
  if (configured || !app.isPackaged) return;
  configured = true;
  applyUpdaterPolicy();
  autoUpdater.on('error', (error) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error('[vera-update]', message);
    if (!downloadStarted) return;
    downloadStarted = false;
    updateReady = false;
    publish({ type: 'error', message });
  });
  autoUpdater.on('update-available', (info) => {
    offeredVersion = versionOf(info);
    announceResult = false;
    publish({ type: 'available', version: offeredVersion });
  });
  autoUpdater.on('update-not-available', (info) => {
    if (!announceResult) return;
    announceResult = false;
    publish({ type: 'not-available', version: versionOf(info) || app.getVersion() });
  });
  autoUpdater.on('download-progress', (info) => {
    downloadStarted = true;
    publish({
      type: 'progress',
      version: offeredVersion,
      percent: clampPercent(info.percent),
      bytesPerSecond: nonNegative(info.bytesPerSecond),
      transferred: nonNegative(info.transferred),
      total: nonNegative(info.total),
    });
  });
  autoUpdater.on('update-downloaded', (info) => {
    downloadStarted = false;
    updateReady = true;
    offeredVersion = versionOf(info) || offeredVersion;
    publish({ type: 'downloaded', version: offeredVersion });
  });
  void autoUpdater.checkForUpdatesAndNotify().catch((error) => {
    console.error('[vera-update]', error instanceof Error ? error.message : error);
  });
}

/** Persist the Settings choice onto the updater before the next check. */
export function setAllowPrereleaseUpdates(enabled: boolean): void {
  allowPrereleaseUpdates = enabled === true;
  autoUpdater.allowPrerelease = allowPrereleaseUpdates;
}

/** Main sends each event to the renderer. The latest download state can be replayed. */
export function setUpdatePublisher(next: (event: UpdateEvent) => void): void {
  publisher = next;
}

/** Download still in progress or waiting for a restart, for a window that loads mid-check. */
export function currentUpdateEvent(): UpdateEvent | null {
  if (!latestEvent) return null;
  if (latestEvent.type === 'available' || latestEvent.type === 'progress' || latestEvent.type === 'downloaded' || latestEvent.type === 'error') {
    return latestEvent;
  }
  return null;
}

export function installDownloadedUpdate(): void {
  if (!updateReady) return;
  autoUpdater.quitAndInstall(false, true);
}

export async function checkForUpdatesManually(): Promise<void> {
  if (!app.isPackaged) {
    publish({
      type: 'unavailable',
      message: 'Update checks run in the installed Windows app.',
      detail: 'Development checkouts stay on the version you are running.',
    });
    return;
  }
  applyUpdaterPolicy();
  configureAutoUpdate();
  announceResult = true;
  publish({ type: 'checking' });
  try {
    const result = await autoUpdater.checkForUpdates();
    if (!announceResult) return;
    const next = result?.updateInfo?.version;
    const current = app.getVersion();
    announceResult = false;
    if (!next || next === current) {
      publish({ type: 'not-available', version: current });
      return;
    }
    offeredVersion = next;
    publish({ type: 'available', version: next });
  } catch (error) {
    announceResult = false;
    if (downloadStarted) return;
    publish({
      type: 'error',
      message: error instanceof Error ? error.message : 'Unknown update error',
    });
  }
}

/** Drop module state so unit tests can configure the updater again. */
export function resetUpdateControllerForTests(): void {
  configured = false;
  allowPrereleaseUpdates = false;
  announceResult = false;
  downloadStarted = false;
  updateReady = false;
  offeredVersion = '';
  latestEvent = null;
  publisher = () => {};
  autoUpdater.allowPrerelease = false;
}

function applyUpdaterPolicy(): void {
  autoUpdater.autoDownload = true;
  autoUpdater.allowPrerelease = allowPrereleaseUpdates;
}

function publish(event: UpdateEvent): void {
  latestEvent = event;
  publisher(event);
}

function versionOf(info: { version?: string } | null | undefined): string {
  return typeof info?.version === 'string' ? info.version : '';
}

function nonNegative(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

function clampPercent(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, value));
}
