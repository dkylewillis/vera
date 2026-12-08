import { FileText, Filter, Image as ImageIcon, ListChecks, ListFilter, Search } from 'lucide-react';
import { groupCitations } from '../../lib/citations';
import type { ChatCitationResult, FigureResult } from '../../types';

export type ActivitySearchItem = { query: string; mode?: string; hits?: number; pending?: boolean };

function countLabel(count: number | undefined, singular: string, plural: string): string {
  const value = count ?? 0;
  return `${value} ${value === 1 ? singular : plural}`;
}

type ActivityStep =
  | { kind: 'scope'; paths: string[] }
  | { kind: 'search'; item: ActivitySearchItem }
  | { kind: 'source'; citation: ChatCitationResult }
  | { kind: 'group'; parent: string; citations: ChatCitationResult[] }
  | { kind: 'image'; citation: ChatCitationResult; figure: FigureResult };

function SourceRow({
  citation,
  onSelectCitation,
  selected,
}: {
  citation: ChatCitationResult;
  onSelectCitation?: (citation: ChatCitationResult) => void;
  selected?: boolean;
}) {
  const label = citation.result.heading_path || citation.result.source_filename || citation.result.chunk_id;
  const pages =
    citation.result.page_start != null
      ? citation.result.page_end != null && citation.result.page_end !== citation.result.page_start
        ? `p. ${citation.result.page_start}\u2013${citation.result.page_end}`
        : `p. ${citation.result.page_start}`
      : null;
  return (
    <li className="activityItem">
      <button
        type="button"
        className={selected ? 'activityRowButton activityRowButton--selected' : 'activityRowButton'}
        onClick={() => onSelectCitation?.(citation)}
      >
        <FileText size={12} className="activityIcon" />
        <span className="activityText">
          Read <code className="activityPill">{label}</code>
          {pages ? <span className="activityMeta"> · {pages}</span> : null}
        </span>
      </button>
    </li>
  );
}

function ActivityStepRow({
  step,
  onSelectCitation,
  selectedChunkId,
}: {
  step: ActivityStep;
  onSelectCitation?: (citation: ChatCitationResult) => void;
  selectedChunkId?: string;
}) {
  if (step.kind === 'scope') {
    return (
      <li className="activityItem activityScope">
        <ListChecks size={12} className="activityIcon" />
        <details>
          <summary>Limited search to {step.paths.length} selected document{step.paths.length === 1 ? '' : 's'}</summary>
          <ul>
            {step.paths.map((path) => (
              <li key={path} title={path}>{path.split(/[\\/]/).pop() || path}</li>
            ))}
          </ul>
        </details>
      </li>
    );
  }
  if (step.kind === 'search') {
    const { item } = step;
    if (item.mode === 'facets') {
      return (
        <li className={item.pending ? 'activityItem activityItem--pending' : 'activityItem'}>
          <ListFilter size={12} className="activityIcon" />
          <span className="activityText">
            {item.pending ? 'Checking filters' : 'Checked available filters'}
            <span className="activityMeta">{item.pending ? ' …' : ` · ${countLabel(item.hits, 'field', 'fields')}`}</span>
          </span>
        </li>
      );
    }
    if (item.mode === 'filter') {
      return (
        <li className={item.pending ? 'activityItem activityItem--pending' : 'activityItem'}>
          <Filter size={12} className="activityIcon" />
          <span className="activityText">
            Filtered by <code className="activityPill">{item.query}</code>
            <span className="activityMeta">{item.pending ? ' …' : ` · ${countLabel(item.hits, 'chunk', 'chunks')}`}</span>
          </span>
        </li>
      );
    }
    return (
      <li className={item.pending ? 'activityItem activityItem--pending' : 'activityItem'}>
        <Search size={12} className="activityIcon" />
        <span className="activityText">
          Searched for <code className="activityPill">{item.query}</code>
          {item.pending ? (
            <span className="activityMeta"> …</span>
          ) : (
            <span className="activityMeta"> · {item.mode}, {countLabel(item.hits, 'hit', 'hits')}</span>
          )}
        </span>
      </li>
    );
  }
  if (step.kind === 'image') {
    const { citation, figure } = step;
    const label = figure.caption?.trim() || citation.result.heading_path || citation.result.source_filename || citation.result.chunk_id;
    return (
      <li className="activityItem">
        <button
          type="button"
          className={citation.result.chunk_id === selectedChunkId ? 'activityRowButton activityRowButton--selected' : 'activityRowButton'}
          onClick={() => onSelectCitation?.(citation)}
        >
          <ImageIcon size={12} className="activityIcon" />
          <span className="activityText">
            Viewed image <code className="activityPill">{label}</code>
            {figure.page_number != null ? <span className="activityMeta"> · p. {figure.page_number}</span> : null}
          </span>
        </button>
      </li>
    );
  }
  if (step.kind === 'group') {
    return (
      <li className="activityItem activityItem--group">
        <div className="activityGroupHeading">{step.parent}</div>
        <ul className="activityGroupList">
          {step.citations.map((citation) => (
            <SourceRow
              key={citation.id}
              citation={citation}
              onSelectCitation={onSelectCitation}
              selected={citation.result.chunk_id === selectedChunkId}
            />
          ))}
        </ul>
      </li>
    );
  }
  return (
    <SourceRow
      citation={step.citation}
      onSelectCitation={onSelectCitation}
      selected={step.citation.result.chunk_id === selectedChunkId}
    />
  );
}

export function ActivityTrace({
  searches,
  citations,
  selectedPaths,
  selectCitation,
  selectedChunkId,
  live,
  status,
}: {
  searches?: ActivitySearchItem[];
  citations?: ChatCitationResult[];
  selectedPaths?: string[];
  selectCitation?: (citation: ChatCitationResult) => void;
  selectedChunkId?: string;
  live?: boolean;
  /** Live response status (Searching / Asking / …) rendered as the next activity row. */
  status?: string;
}) {
  const steps: ActivityStep[] = [
    ...(selectedPaths?.length ? [{ kind: 'scope' as const, paths: selectedPaths }] : []),
    ...(searches || []).map((item): ActivityStep => ({ kind: 'search', item })),
    ...groupCitations(citations || []).map((entry): ActivityStep =>
      entry.kind === 'group'
        ? { kind: 'group', parent: entry.parent, citations: entry.citations }
        : { kind: 'source', citation: entry.citation },
    ),
    ...(citations || []).flatMap((citation): ActivityStep[] =>
      (citation.result.figures || [])
        .filter((figure) => figure.included_in_context)
        .map((figure): ActivityStep => ({ kind: 'image', citation, figure })),
    ),
  ];
  const statusLabel = status?.trim() || '';
  if (!steps.length && !statusLabel) return null;

  const list = (
    <ul className="activityList">
      {steps.map((step, i) => (
        <ActivityStepRow
          key={i}
          step={step}
          onSelectCitation={selectCitation}
          selectedChunkId={selectedChunkId}
        />
      ))}
      {statusLabel ? (
        <li className="activityItem activityItem--pending activityItem--status">
          <span className="statusDot activityStatusDot" aria-hidden="true" />
          <span className="activityText">{statusLabel}</span>
        </li>
      ) : null}
    </ul>
  );

  if (live) {
    return <div className="activityTrace activityTrace--live">{list}</div>;
  }

  const items = searches || [];
  const facetChecks = items.filter((item) => item.mode === 'facets').length;
  const filterCount = items.filter((item) => item.mode === 'filter').length;
  const searchCount = items.length - facetChecks - filterCount;
  const sourceCount = citations?.length || 0;
  const imageCount = steps.filter((step) => step.kind === 'image').length;
  const selectedCount = selectedPaths?.length || 0;
  const summaryParts: string[] = [];
  if (selectedCount) summaryParts.push(`${selectedCount} selected document${selectedCount === 1 ? '' : 's'}`);
  if (searchCount) summaryParts.push(`Searched ${searchCount} ${searchCount === 1 ? 'query' : 'queries'}`);
  if (filterCount) summaryParts.push(`applied ${filterCount} ${filterCount === 1 ? 'filter' : 'filters'}`);
  if (facetChecks) summaryParts.push(facetChecks === 1 ? 'checked filters' : `checked filters ${facetChecks} times`);
  if (sourceCount) summaryParts.push(`reviewed ${sourceCount} ${sourceCount === 1 ? 'source' : 'sources'}`);
  if (imageCount) summaryParts.push(`viewed ${imageCount} ${imageCount === 1 ? 'image' : 'images'}`);
  const summary = summaryParts.join(' and ');
  const summaryLabel = summary ? summary.charAt(0).toUpperCase() + summary.slice(1) : 'Activity';

  return (
    <details className="activityDisclosure">
      <summary>{summaryLabel}</summary>
      {list}
    </details>
  );
}
