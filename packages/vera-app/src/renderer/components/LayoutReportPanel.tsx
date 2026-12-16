import { ExternalLink, RefreshCw } from 'lucide-react';

export interface LayoutReportEntry {
  url: string;
  path: string;
  pages: number;
  maxPages: number | null;
  pagesOmitted: boolean;
  version: number;
}

interface LayoutReportPanelProps {
  archivePath: string;
  isArchive: boolean;
  documentLabel: string;
  entry: LayoutReportEntry | null;
  loading: boolean;
  error: string;
  onBuild: (force?: boolean) => void;
  onOpenExternal?: (filePath: string) => void;
}

export function LayoutReportPanel({
  archivePath,
  isArchive,
  documentLabel,
  entry,
  loading,
  error,
  onBuild,
  onOpenExternal,
}: LayoutReportPanelProps) {
  if (!isArchive || !archivePath) {
    return (
      <div className="layoutReportState">
        <div className="layoutReportStateCard">
          <h3>Layout report unavailable</h3>
          <p>
            Layout reports inspect the extracted blocks, chunks, and figures stored inside a converted{' '}
            <code>.vera</code> archive. Convert{' '}
            {documentLabel ? <strong>{documentLabel}</strong> : 'this document'} first to view its layout.
          </p>
        </div>
      </div>
    );
  }

  if (loading && !entry) {
    return (
      <div className="layoutReportState" role="status" aria-live="polite">
        <div className="layoutReportStateCard">
          <div className="layoutReportSpinner" aria-hidden="true" />
          <h3>Building layout report…</h3>
          <p>
            Generating interactive page overlays and chunk inspection for{' '}
            <strong>{documentLabel || 'this archive'}</strong>.
          </p>
        </div>
      </div>
    );
  }

  if (error && !entry) {
    return (
      <div className="layoutReportState" role="alert">
        <div className="layoutReportStateCard">
          <h3>Unable to build layout report</h3>
          <p className="layoutReportErrorText">{error}</p>
          <button type="button" className="layoutReportActionBtn" onClick={() => onBuild(true)}>
            <RefreshCw size={14} />
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (!entry) {
    return (
      <div className="layoutReportState">
        <div className="layoutReportStateCard">
          <h3>Layout report</h3>
          <p>
            Generate an interactive report of pages, blocks, chunks, figures, tables, and archive schema for{' '}
            <strong>{documentLabel || 'this archive'}</strong>.
          </p>
          <button type="button" className="layoutReportActionBtn" onClick={() => onBuild(false)}>
            Generate layout report
          </button>
        </div>
      </div>
    );
  }

  const theme =
    typeof window !== 'undefined' && typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches
      ? 'dark'
      : 'light';
  const iframeSrc = `${entry.url}${entry.url.includes('?') ? '&' : '?'}v=${entry.version}&embedded=1&theme=${theme}`;

  return (
    <div className="layoutReportView">
      <div className="layoutReportToolbar">
        <span className="layoutReportMeta">
          {entry.pagesOmitted && entry.maxPages
            ? `Showing first ${entry.maxPages} of ${entry.pages} pages`
            : `${entry.pages} ${entry.pages === 1 ? 'page' : 'pages'}`}
          {error ? <span className="layoutReportInlineError"> · {error}</span> : null}
        </span>
        <div className="layoutReportToolbarActions">
          <button
            type="button"
            className="layoutReportToolbarBtn"
            onClick={() => onBuild(true)}
            disabled={loading}
            title="Rebuild layout report"
          >
            <RefreshCw size={13} />
            {loading ? 'Rebuilding…' : 'Rebuild'}
          </button>
          {onOpenExternal ? (
            <button
              type="button"
              className="layoutReportToolbarBtn"
              onClick={() => onOpenExternal(entry.path)}
              title="Open report in default browser"
            >
              <ExternalLink size={13} />
              Open in browser
            </button>
          ) : null}
        </div>
      </div>
      <iframe
        key={`${archivePath}:${entry.version}`}
        className="layoutReportFrame"
        src={iframeSrc}
        title={`Layout report for ${documentLabel || 'VERA archive'}`}
        sandbox="allow-scripts allow-same-origin"
      />
    </div>
  );
}
