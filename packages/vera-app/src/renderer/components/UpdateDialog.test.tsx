import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  CLOSED_UPDATE_DIALOG,
  formatDownloadStatus,
  reduceUpdateEvent,
  UpdateDialog,
} from './UpdateDialog';

describe('reduceUpdateEvent', () => {
  it('keeps download progress and opens the restart prompt when the download finishes', () => {
    const checking = reduceUpdateEvent(CLOSED_UPDATE_DIALOG, { type: 'checking' });
    const available = reduceUpdateEvent(checking, { type: 'available', version: '0.4.1' });
    const progress = reduceUpdateEvent(available, {
      type: 'progress',
      version: '0.4.1',
      percent: 42,
      bytesPerSecond: 1_500_000,
      transferred: 4_000_000,
      total: 10_000_000,
    });
    expect(progress.open).toBe(true);
    expect(progress.phase).toBe('downloading');
    expect(progress.percent).toBe(42);
    const hidden = { ...progress, open: false, dismissed: true };
    const stillHidden = reduceUpdateEvent(hidden, {
      type: 'progress',
      version: '0.4.1',
      percent: 80,
      bytesPerSecond: 1_000,
      transferred: 8_000_000,
      total: 10_000_000,
    });
    expect(stillHidden.open).toBe(false);
    const ready = reduceUpdateEvent(stillHidden, { type: 'downloaded', version: '0.4.1' });
    expect(ready.open).toBe(true);
    expect(ready.phase).toBe('downloaded');
    expect(ready.dismissed).toBe(false);
  });
});

describe('UpdateDialog', () => {
  it('shows percent and speed while downloading, then the restart prompt', () => {
    const downloading = renderToStaticMarkup(
      <UpdateDialog
        state={{
          ...CLOSED_UPDATE_DIALOG,
          open: true,
          phase: 'downloading',
          version: '0.4.1',
          percent: 42.2,
          bytesPerSecond: 1_500_000,
          transferred: 4_000_000,
          total: 10_000_000,
        }}
        onDismiss={() => undefined}
        onRestart={() => undefined}
      />,
    );
    expect(downloading).toContain('VERA 0.4.1 is downloading.');
    expect(downloading).toContain('aria-label="Download progress"');
    expect(downloading).toContain(formatDownloadStatus({
      percent: 42.2,
      bytesPerSecond: 1_500_000,
      transferred: 4_000_000,
      total: 10_000_000,
    }));
    expect(downloading).toContain('42%');
    expect(downloading).toContain('MB/s');
    expect(downloading).not.toContain('Restart');

    const ready = renderToStaticMarkup(
      <UpdateDialog
        state={{ ...CLOSED_UPDATE_DIALOG, open: true, phase: 'downloaded', version: '0.4.1', percent: 100 }}
        onDismiss={() => undefined}
        onRestart={() => undefined}
      />,
    );
    expect(ready).toContain('VERA 0.4.1 has been downloaded.');
    expect(ready).toContain('Restart VERA to install it.');
    expect(ready).toContain('>Restart<');
    expect(ready).toContain('>Later<');
  });
});
