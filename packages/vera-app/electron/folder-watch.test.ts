import { describe, expect, it } from 'vitest';

import {
  LIBRARY_STARTUP_SYNC_DELAY_MS,
  claimLibrarySync,
  isManagedLibraryEvent,
  librarySyncDecision,
  librarySyncIsPaused,
  librarySyncTouchedLibrary,
  pauseLibrarySync,
  resumeLibrarySync,
  type LibrarySyncClaim,
} from './folder-watch.js';

describe('isManagedLibraryEvent', () => {
  it('ignores writes inside the managed library folder', () => {
    expect(isManagedLibraryEvent('.vera')).toBe(true);
    expect(isManagedLibraryEvent('.vera\\archives\\Plans\\Site Plan.pdf.vera')).toBe(true);
    expect(isManagedLibraryEvent('.vera/index/current.json')).toBe(true);
  });

  it('keeps source-document changes', () => {
    expect(isManagedLibraryEvent(null)).toBe(false);
    expect(isManagedLibraryEvent('Plans\\Site Plan.pdf')).toBe(false);
    expect(isManagedLibraryEvent('notes.md')).toBe(false);
  });
});

describe('librarySyncDecision', () => {
  it('asks before a mass delete and skips folders that are not libraries', () => {
    expect(librarySyncDecision({ managed: false }, false)).toBe('skip');
    expect(librarySyncDecision(null, false)).toBe('skip');
    expect(librarySyncDecision({ managed: true, needs_confirmation: true }, false)).toBe('confirm');
    expect(librarySyncDecision({ managed: true, needs_confirmation: true }, true)).toBe('done');
    expect(librarySyncDecision({ managed: true, needs_confirmation: false }, false)).toBe('done');
  });
});

describe('librarySyncTouchedLibrary', () => {
  it('stays quiet when a sync only confirmed the library is current', () => {
    expect(librarySyncTouchedLibrary(null)).toBe(false);
    expect(librarySyncTouchedLibrary({ converted: 0, moved: 0, trashed: 0, adopted: 0 })).toBe(false);
    expect(librarySyncTouchedLibrary({ index: { operation: undefined } })).toBe(false);
  });

  it('refreshes the folder after archives or the index change', () => {
    expect(librarySyncTouchedLibrary({ converted: 1 })).toBe(true);
    expect(librarySyncTouchedLibrary({ moved: 1 })).toBe(true);
    expect(librarySyncTouchedLibrary({ trashed: 2 })).toBe(true);
    expect(librarySyncTouchedLibrary({ adopted: 1 })).toBe(true);
    expect(librarySyncTouchedLibrary({ index: { operation: 'update' } })).toBe(true);
    expect(librarySyncTouchedLibrary({ index: { operation: 'build' } })).toBe(true);
  });
});

describe('startup sync delay', () => {
  it('waits for the window before the first reconcile', () => {
    expect(LIBRARY_STARTUP_SYNC_DELAY_MS).toBeGreaterThan(0);
  });
});

describe('library sync pause', () => {
  it('holds a library after Stop until an explicit sync resumes it', () => {
    pauseLibrarySync('lib-a');
    expect(librarySyncIsPaused('lib-a')).toBe(true);
    expect(librarySyncIsPaused('lib-b')).toBe(false);
    resumeLibrarySync('lib-a');
    expect(librarySyncIsPaused('lib-a')).toBe(false);
  });
});

describe('claimLibrarySync', () => {
  function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
    let resolve: (value: T) => void = () => undefined;
    const promise = new Promise<T>((done) => { resolve = done; });
    return { promise, resolve };
  }

  it('skips a background sync while that library is already syncing and still syncs another library', async () => {
    const syncing = new Map<string, LibrarySyncClaim<{ ok: boolean }>>();
    const first = deferred<{ ok: boolean }>();
    const started: string[] = [];
    const running = claimLibrarySync(
      syncing,
      'lib-a',
      undefined,
      (requestId) => {
        started.push(requestId);
        return { requestId, run: first.promise };
      },
      () => 'bg-a',
    );
    const skipped = await claimLibrarySync(
      syncing,
      'lib-a',
      undefined,
      () => { throw new Error('should not start'); },
      () => 'bg-a-2',
    );
    const other = await claimLibrarySync(
      syncing,
      'lib-b',
      undefined,
      (requestId) => ({ requestId, run: Promise.resolve({ ok: true }) }),
      () => 'bg-b',
    );

    expect(skipped).toBeNull();
    expect(other).toEqual({ ok: true });
    expect(started).toEqual(['bg-a']);
    first.resolve({ ok: true });
    await running;
    expect(syncing.size).toBe(0);
  });

  it('waits only for the same library, then runs the user pass', async () => {
    const syncing = new Map<string, LibrarySyncClaim<{ ok: boolean }>>();
    const background = deferred<{ ok: boolean }>();
    const other = deferred<{ ok: boolean }>();
    const backgroundRun = claimLibrarySync(
      syncing,
      'lib-a',
      undefined,
      () => ({ requestId: 'bg-a', run: background.promise }),
      () => 'bg-a',
    );
    const otherRun = claimLibrarySync(
      syncing,
      'lib-b',
      undefined,
      () => ({ requestId: 'bg-b', run: other.promise }),
      () => 'bg-b',
    );
    const started: string[] = [];
    const user = claimLibrarySync(
      syncing,
      'lib-a',
      'user-1',
      (requestId) => {
        started.push(requestId);
        return { requestId, run: Promise.resolve({ ok: true }) };
      },
      () => 'generated',
    );
    await Promise.resolve();
    expect(started).toEqual([]);
    background.resolve({ ok: true });
    await expect(user).resolves.toEqual({ ok: true });
    expect(started).toEqual(['user-1']);
    other.resolve({ ok: true });
    await Promise.all([backgroundRun, otherRun]);
  });

  it('does not start a follow-up when Stop arrives while Convert is waiting', async () => {
    const syncing = new Map<string, LibrarySyncClaim<{ ok?: boolean; cancelled?: boolean }>>();
    const background = deferred<{ ok?: boolean; cancelled?: boolean }>();
    const waited: string[] = [];
    const abort = {
      aborted: new Set<string>(),
      onWait(activeRequestId: string, waiterId: string) {
        waited.push(`${activeRequestId}:${waiterId}`);
      },
    };
    const backgroundRun = claimLibrarySync(
      syncing,
      'lib-a',
      undefined,
      () => ({ requestId: 'bg-a', run: background.promise }),
      () => 'bg-a',
      abort,
    );
    const started: string[] = [];
    const user = claimLibrarySync(
      syncing,
      'lib-a',
      'user-1',
      (requestId) => {
        started.push(requestId);
        return { requestId, run: Promise.resolve({ ok: true }) };
      },
      () => 'generated',
      abort,
    );
    await Promise.resolve();
    expect(waited).toEqual(['bg-a:user-1']);
    abort.aborted.add('user-1');
    background.resolve({ ok: true });
    await expect(user).resolves.toMatchObject({ cancelled: true });
    expect(started).toEqual([]);
    await backgroundRun;
  });

  it('does not follow a cancelled sync with another pass', async () => {
    const syncing = new Map<string, LibrarySyncClaim<{ cancelled?: boolean }>>();
    const background = deferred<{ cancelled?: boolean }>();
    const backgroundRun = claimLibrarySync(
      syncing,
      'lib-a',
      undefined,
      () => ({ requestId: 'bg-a', run: background.promise }),
      () => 'bg-a',
    );
    const started: string[] = [];
    const user = claimLibrarySync(
      syncing,
      'lib-a',
      'user-1',
      (requestId) => {
        started.push(requestId);
        return { requestId, run: Promise.resolve({}) };
      },
      () => 'generated',
    );
    background.resolve({ cancelled: true });
    await expect(user).resolves.toEqual({ cancelled: true });
    expect(started).toEqual([]);
    await backgroundRun;
  });
});
