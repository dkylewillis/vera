import { beforeEach, describe, expect, it, vi } from 'vitest';

const handlers: Record<string, (payload?: unknown) => void> = {};
const autoUpdater = {
  autoDownload: false,
  allowPrerelease: false,
  on: (event: string, handler: (payload?: unknown) => void) => {
    handlers[event] = handler;
  },
  checkForUpdates: vi.fn(async () => ({ updateInfo: { version: '0.4.0' } })),
  checkForUpdatesAndNotify: vi.fn(async () => null),
  quitAndInstall: vi.fn(),
};

vi.mock('electron', () => ({
  app: {
    isPackaged: true,
    getVersion: () => '0.4.0',
  },
}));

vi.mock('electron-updater', () => ({
  default: { autoUpdater },
}));

const { app } = await import('electron');
const {
  checkForUpdatesManually,
  configureAutoUpdate,
  currentUpdateEvent,
  installDownloadedUpdate,
  resetUpdateControllerForTests,
  setAllowPrereleaseUpdates,
  setUpdatePublisher,
} = await import('./updates.js');

describe('updater policy and progress', () => {
  const events: unknown[] = [];

  beforeEach(() => {
    events.length = 0;
    for (const key of Object.keys(handlers)) delete handlers[key];
    autoUpdater.allowPrerelease = false;
    autoUpdater.checkForUpdates.mockReset();
    autoUpdater.checkForUpdates.mockResolvedValue({ updateInfo: { version: '0.4.0' } });
    autoUpdater.checkForUpdatesAndNotify.mockClear();
    autoUpdater.quitAndInstall.mockClear();
    (app as { isPackaged: boolean }).isPackaged = true;
    resetUpdateControllerForTests();
    setUpdatePublisher((event) => { events.push(event); });
  });

  it('applies the prerelease choice before a check', async () => {
    setAllowPrereleaseUpdates(true);
    expect(autoUpdater.allowPrerelease).toBe(true);
    configureAutoUpdate();
    expect(autoUpdater.allowPrerelease).toBe(true);
    expect(autoUpdater.checkForUpdatesAndNotify).toHaveBeenCalledOnce();

    autoUpdater.checkForUpdates.mockImplementation(async () => {
      handlers['update-not-available']?.({ version: '0.4.0' });
      return { updateInfo: { version: '0.4.0' } };
    });
    await checkForUpdatesManually();
    expect(autoUpdater.allowPrerelease).toBe(true);
    expect(events).toContainEqual({ type: 'checking' });
    expect(events).toContainEqual({ type: 'not-available', version: '0.4.0' });
  });

  it('publishes download progress and the restart signal', () => {
    setAllowPrereleaseUpdates(false);
    configureAutoUpdate();
    handlers['update-available']?.({ version: '0.4.1' });
    handlers['download-progress']?.({
      percent: 42.5,
      bytesPerSecond: 250_000,
      transferred: 1_000,
      total: 4_000,
    });
    handlers['update-downloaded']?.({ version: '0.4.1' });

    expect(events).toContainEqual({ type: 'available', version: '0.4.1' });
    expect(events).toContainEqual({
      type: 'progress',
      version: '0.4.1',
      percent: 42.5,
      bytesPerSecond: 250_000,
      transferred: 1_000,
      total: 4_000,
    });
    expect(events).toContainEqual({ type: 'downloaded', version: '0.4.1' });
    expect(currentUpdateEvent()).toEqual({ type: 'downloaded', version: '0.4.1' });
    installDownloadedUpdate();
    expect(autoUpdater.quitAndInstall).toHaveBeenCalledWith(false, true);
  });

  it('does not install when no download has finished', () => {
    installDownloadedUpdate();
    expect(autoUpdater.quitAndInstall).not.toHaveBeenCalled();
  });
});
