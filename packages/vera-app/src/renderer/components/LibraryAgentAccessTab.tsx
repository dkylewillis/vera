import { useEffect, useState } from 'react';
import { Cloud, Laptop, Settings } from 'lucide-react';
import { fallbackLibraryName, libraryNameError } from '../../shared/library-names';
import { fileName, sameFsPath } from '../lib/formatting';
import type { AgentServiceStatus } from '../types';
import { localAccessAfterFolderChange } from './AgentAccessSection';

export type LibraryAgentSummary = {
  shared: boolean;
  localOn: boolean;
  cloudOn: boolean;
  alias: string;
  deviceName: string;
};

function findRootEntry(roots: string[], targetRoot: string): string | undefined {
  return roots.find((entry) => sameFsPath(entry, targetRoot));
}

export function libraryAgentSummary(
  status: AgentServiceStatus | null,
  rootPath: string,
): LibraryAgentSummary {
  const roots = status?.libraryRoots ?? [];
  const names = status?.libraryNames ?? {};
  const matched = findRootEntry(roots, rootPath);
  const shared = Boolean(matched);
  const localOn = shared && Boolean(status?.enabled);
  const cloudOn = localOn && Boolean(status?.cloudEnabled);
  let alias = '';
  if (matched) {
    try {
      alias = names[matched] || fallbackLibraryName(roots, names, matched) || fileName(rootPath);
    } catch {
      alias = fileName(rootPath);
    }
  } else {
    alias = fileName(rootPath);
  }
  return {
    shared,
    localOn,
    cloudOn,
    alias,
    deviceName: status?.cloud?.device?.name || 'This computer',
  };
}

export function shareLibraryServiceUpdate(
  status: AgentServiceStatus | null,
  rootPath: string,
  nextShared: boolean,
): {
  enabled: boolean;
  libraryRoots: string[];
  cloudEnabled: boolean;
  libraryNames: Record<string, string>;
} {
  const currentRoots = status?.libraryRoots ?? [];
  const currentNames = { ...(status?.libraryNames ?? {}) };
  const enabled = Boolean(status?.enabled);
  const cloud = Boolean(status?.cloudEnabled);
  if (nextShared) {
    const existing = findRootEntry(currentRoots, rootPath);
    const nextRoots = existing ? [...currentRoots] : [...currentRoots, rootPath];
    const nextEnabled = localAccessAfterFolderChange(enabled, currentRoots.length, nextRoots.length);
    return {
      enabled: nextEnabled,
      libraryRoots: nextRoots,
      cloudEnabled: cloud,
      libraryNames: currentNames,
    };
  }
  const existing = findRootEntry(currentRoots, rootPath);
  if (!existing) {
    return {
      enabled,
      libraryRoots: [...currentRoots],
      cloudEnabled: cloud,
      libraryNames: currentNames,
    };
  }
  const nextRoots = currentRoots.filter((entry) => !sameFsPath(entry, rootPath));
  delete currentNames[existing];
  const nextEnabled = localAccessAfterFolderChange(enabled, currentRoots.length, nextRoots.length);
  return {
    enabled: nextEnabled,
    libraryRoots: nextRoots,
    cloudEnabled: nextRoots.length > 0 ? cloud : false,
    libraryNames: currentNames,
  };
}

export function useAgentServiceStatus(initial?: AgentServiceStatus | null): {
  status: AgentServiceStatus | null;
  setStatus: (next: AgentServiceStatus) => void;
} {
  const [status, setStatus] = useState<AgentServiceStatus | null>(initial ?? null);

  useEffect(() => {
    if (initial !== undefined) {
      setStatus(initial);
      return undefined;
    }
    const api = typeof window !== 'undefined' ? window.vera : undefined;
    if (!api?.serviceGetStatus) return undefined;
    let cancelled = false;
    void api.serviceGetStatus().then((next) => {
      if (!cancelled) setStatus(next);
    }).catch(() => undefined);
    const unsubscribe = api.onServiceEvent?.((next) => {
      setStatus(next);
    });
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [initial]);

  return { status, setStatus };
}

export function LibraryAgentAccessTab({
  rootPath,
  relativeFolder,
  status,
  onStatusChange,
  onNavigateRootAgents,
  onOpenAgentSettings,
}: {
  rootPath: string;
  relativeFolder: string;
  status: AgentServiceStatus | null;
  onStatusChange: (next: AgentServiceStatus) => void;
  onNavigateRootAgents?: () => void;
  onOpenAgentSettings?: () => void;
}) {
  const isRoot = relativeFolder === '';
  const summary = libraryAgentSummary(status, rootPath);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [aliasDraft, setAliasDraft] = useState(summary.alias);
  const [aliasError, setAliasError] = useState('');

  useEffect(() => {
    setAliasDraft(summary.alias);
    setAliasError('');
  }, [summary.alias, rootPath]);

  async function saveService(
    nextEnabled: boolean,
    nextRoots: string[],
    nextCloud: boolean,
    nextNames: Record<string, string>,
  ) {
    if (typeof window === 'undefined' || !window.vera?.serviceSave) return;
    setBusy(true);
    setNotice('');
    try {
      const next = await window.vera.serviceSave({
        enabled: nextEnabled,
        libraryRoots: nextRoots,
        libraryNames: nextNames,
        port: status?.port,
        cloudEnabled: nextCloud,
      });
      onStatusChange(next);
      if (next.lastError) setNotice(next.lastError);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Unable to update agent access.');
    } finally {
      setBusy(false);
    }
  }

  function handleToggleShareThisLibrary(nextShared: boolean) {
    const next = shareLibraryServiceUpdate(status, rootPath, nextShared);
    void saveService(next.enabled, next.libraryRoots, next.cloudEnabled, next.libraryNames);
  }

  function commitAlias() {
    if (!summary.shared || !status) return;
    const roots = status.libraryRoots;
    const existing = findRootEntry(roots, rootPath);
    if (!existing) return;
    const trimmed = aliasDraft.trim();
    const nextNames = { ...(status.libraryNames || {}) };
    if (trimmed) nextNames[existing] = trimmed;
    else delete nextNames[existing];
    const problem = libraryNameError(roots, nextNames);
    setAliasError(problem);
    if (problem) return;
    if ((status.libraryNames?.[existing] ?? '') === (nextNames[existing] ?? '')) return;
    void saveService(status.enabled, roots, Boolean(status.cloudEnabled), nextNames);
  }

  if (!isRoot) {
    const scopeGlob = `${relativeFolder}/**`;
    return (
      <section className="libraryHubCard">
        <div className="libraryHubCardHead">
          <span className="libraryHubCardTitle">
            <Cloud size={14} aria-hidden="true" />
            Inherited from {fileName(rootPath)}
          </span>
          <span className={`libraryHubPill ${summary.cloudOn ? 'libraryHubPill--good' : summary.localOn ? 'libraryHubPill--accent' : ''}`}>
            <span className="libraryHubDot" aria-hidden="true" />
            {summary.cloudOn ? 'Cloud & Local On' : summary.localOn ? 'Local On' : summary.shared ? 'Shared' : 'Off'}
          </span>
        </div>
        <p className="libraryHubCardSub">
          Agent access is granted per library.{' '}
          {summary.shared ? (
            <>
              Because <strong>{fileName(rootPath)}</strong> is shared as <code>{summary.alias}</code>, agents can search{' '}
              <strong>{fileName(relativeFolder)}</strong> using scope <code>{scopeGlob}</code>.
            </>
          ) : (
            <>
              <strong>{fileName(rootPath)}</strong> is not shared with AI agents yet. Enable sharing on the library root to let Cloud or Local agents search this folder.
            </>
          )}
        </p>
        {onNavigateRootAgents ? (
          <div>
            <button type="button" className="libraryHubBtn libraryHubBtn--soft" onClick={onNavigateRootAgents}>
              Manage library sharing →
            </button>
          </div>
        ) : null}
      </section>
    );
  }

  return (
    <section className="libraryHubCard">
      <div className="libraryHubCardHead">
        <span className="libraryHubCardTitle">
          <Laptop size={14} aria-hidden="true" />
          Library Agent Access
        </span>
        <span className={`libraryHubPill ${summary.shared ? 'libraryHubPill--accent' : ''}`}>
          {summary.shared ? 'Shared' : 'Private'}
        </span>
      </div>

      <label className="libraryHubSwitchRow">
        <span className="libraryHubSwitchCopy">
          <span>Share this library with AI agents</span>
          <small>Include {fileName(rootPath)} in the libraries AI apps and cloud assistants can search.</small>
        </span>
        <input
          type="checkbox"
          role="switch"
          className="pipelineSwitch"
          aria-label="Share this library with AI agents"
          checked={summary.shared}
          disabled={busy}
          onChange={(event) => handleToggleShareThisLibrary(event.target.checked)}
        />
      </label>

      {summary.shared ? (
        <div className="libraryHubFieldBlock">
          <div className="libraryHubFieldLabel">
            <label htmlFor="library-agent-alias">Short name for AI agents</label>
            <span className="libraryHubFieldHint">e.g. “search {summary.alias}”</span>
          </div>
          <input
            id="library-agent-alias"
            type="text"
            className="libraryHubTextInput"
            value={aliasDraft}
            disabled={busy}
            spellCheck={false}
            onChange={(event) => {
              setAliasDraft(event.target.value);
              setAliasError('');
            }}
            onBlur={commitAlias}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                event.currentTarget.blur();
              } else if (event.key === 'Escape') {
                setAliasDraft(summary.alias);
                setAliasError('');
              }
            }}
          />
          {aliasError ? <span className="libraryHubError">{aliasError}</span> : null}
        </div>
      ) : null}

      <div className="libraryHubDivider" />

      <p className="libraryHubCardSub">
        For AI sharing to work, make sure <strong>Allow Cloud Agents</strong> and/or{' '}
        <strong>Allow apps on this computer (MCP)</strong> are enabled in{' '}
        <strong>Settings → Agent Access</strong>.
      </p>

      {notice ? <p className="libraryHubCardSub" role="status">{notice}</p> : null}

      {onOpenAgentSettings ? (
        <div className="libraryHubFooterLink">
          <button type="button" className="libraryHubGhostBtn" onClick={onOpenAgentSettings}>
            <Settings size={12} aria-hidden="true" />
            Open Agent Access settings…
          </button>
        </div>
      ) : null}
    </section>
  );
}
