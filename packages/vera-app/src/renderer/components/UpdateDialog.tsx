import { useEffect, useState } from 'react';
import type { UpdateEvent } from '../../shared/contracts';

export interface UpdateDialogState {
  open: boolean;
  dismissed: boolean;
  phase: 'checking' | 'unavailable' | 'not-available' | 'downloading' | 'downloaded' | 'error';
  version: string;
  message: string;
  detail: string;
  percent: number;
  bytesPerSecond: number;
  transferred: number;
  total: number;
}

export const CLOSED_UPDATE_DIALOG: UpdateDialogState = {
  open: false,
  dismissed: false,
  phase: 'checking',
  version: '',
  message: '',
  detail: '',
  percent: 0,
  bytesPerSecond: 0,
  transferred: 0,
  total: 0,
};

/** Apply one updater event. Hiding a download stays hidden until the restart prompt. */
export function reduceUpdateEvent(state: UpdateDialogState, event: UpdateEvent): UpdateDialogState {
  switch (event.type) {
    case 'checking':
      return { ...CLOSED_UPDATE_DIALOG, open: true, phase: 'checking' };
    case 'unavailable':
      return {
        ...CLOSED_UPDATE_DIALOG,
        open: true,
        phase: 'unavailable',
        message: event.message,
        detail: event.detail || '',
      };
    case 'not-available':
      return {
        ...CLOSED_UPDATE_DIALOG,
        open: true,
        phase: 'not-available',
        version: event.version,
      };
    case 'available':
      return {
        ...state,
        open: state.dismissed ? false : true,
        phase: 'downloading',
        version: event.version || state.version,
        percent: state.phase === 'downloading' ? state.percent : 0,
        message: '',
        detail: '',
      };
    case 'progress':
      return {
        ...state,
        open: state.dismissed ? false : true,
        phase: 'downloading',
        version: event.version || state.version,
        percent: event.percent,
        bytesPerSecond: event.bytesPerSecond,
        transferred: event.transferred,
        total: event.total,
        message: '',
        detail: '',
      };
    case 'downloaded':
      return {
        ...state,
        open: true,
        dismissed: false,
        phase: 'downloaded',
        version: event.version || state.version,
        percent: 100,
      };
    case 'error':
      return {
        ...CLOSED_UPDATE_DIALOG,
        open: true,
        phase: 'error',
        message: event.message,
      };
    default:
      return state;
  }
}

export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes >= 1_000_000_000) return `${(bytes / 1_000_000_000).toFixed(1)} GB`;
  if (bytes >= 1_000_000) return `${(bytes / 1_000_000).toFixed(1)} MB`;
  if (bytes >= 1_000) return `${Math.round(bytes / 1_000)} KB`;
  return `${Math.round(bytes)} B`;
}

export function formatDownloadStatus(state: Pick<UpdateDialogState, 'percent' | 'bytesPerSecond' | 'transferred' | 'total'>): string {
  const percent = Math.round(Math.max(0, Math.min(100, state.percent)));
  const parts = [`${percent}%`];
  if (state.bytesPerSecond > 0) parts.push(`${formatByteSize(state.bytesPerSecond)}/s`);
  if (state.total > 0) parts.push(`${formatByteSize(state.transferred)} of ${formatByteSize(state.total)}`);
  return parts.join(' · ');
}

export function UpdateDialog({
  state,
  onDismiss,
  onRestart,
}: {
  state: UpdateDialogState;
  onDismiss: () => void;
  onRestart: () => void;
}) {
  const titleId = 'update-dialog-title';
  const version = state.version ? `VERA ${state.version}` : 'VERA';
  let title = 'Updates';
  let message = state.message;
  if (state.phase === 'checking') message = 'Checking for updates…';
  if (state.phase === 'not-available') message = `${version} is up to date.`;
  if (state.phase === 'downloading') {
    title = 'Updates';
    message = `${version} is downloading.`;
  }
  if (state.phase === 'downloaded') {
    message = `${version} has been downloaded.`;
  }
  const detail = state.phase === 'downloaded'
    ? 'Restart VERA to install it.'
    : state.detail;
  return (
    <div className="modalBackdrop updateBackdrop" onClick={onDismiss}>
      <div
        className="modal updateDialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(event) => event.stopPropagation()}
      >
        <header className="modalHeader">
          <h2 id={titleId}>{title}</h2>
        </header>
        <div className="settingsForm">
          <p className="providerItemDescription">{message}</p>
          {detail ? <p className="providerItemDescription">{detail}</p> : null}
          {state.phase === 'downloading' ? (
            <div className="updateProgressBlock">
              <progress
                className="updateProgress"
                max={100}
                value={Math.max(0, Math.min(100, state.percent))}
                aria-label="Download progress"
              />
              <p className="updateProgressStatus">{formatDownloadStatus(state)}</p>
            </div>
          ) : null}
        </div>
        <footer className="modalFooter">
          <span className="modalMessage" />
          <div className="modalFooterActions">
            {state.phase === 'downloaded' ? (
              <>
                <button type="button" className="secondaryAction" onClick={onDismiss}>Later</button>
                <button type="button" className="primaryAction" onClick={onRestart}>Restart</button>
              </>
            ) : state.phase === 'downloading' ? (
              <button type="button" className="secondaryAction" onClick={onDismiss}>Hide</button>
            ) : (
              <button type="button" className="primaryAction" onClick={onDismiss}>OK</button>
            )}
          </div>
        </footer>
      </div>
    </div>
  );
}

/** Listen for updater events and show the download or restart dialog. */
export function UpdateNotifier() {
  const [state, setState] = useState<UpdateDialogState>(CLOSED_UPDATE_DIALOG);
  useEffect(() => {
    let live = true;
    let seen = false;
    const off = window.vera.onUpdateEvent((event) => {
      seen = true;
      setState((prev) => reduceUpdateEvent(prev, event));
    });
    void window.vera.getUpdateStatus().then((event) => {
      if (!live || !event || seen) return;
      setState((prev) => reduceUpdateEvent(prev, event));
    }).catch(() => undefined);
    return () => {
      live = false;
      off();
    };
  }, []);
  if (!state.open) return null;
  return (
    <UpdateDialog
      state={state}
      onDismiss={() => {
        setState((prev) => (
          prev.phase === 'downloading'
            ? { ...prev, open: false, dismissed: true }
            : { ...prev, open: false }
        ));
      }}
      onRestart={() => { void window.vera.installUpdate(); }}
    />
  );
}
