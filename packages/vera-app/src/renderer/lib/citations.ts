import type { ChatCitationResult, SearchResult } from '../types';

const CITATION_MARKER = /\[([CA]\d+)\]/g;

function parentString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

/** Group key for a citation, or null when the chunk has no parent. */
export function citationParent(result: SearchResult): string | null {
  const nested = result.metadata?.parent;
  return parentString(result.parent) ?? parentString(nested);
}

export type CitationListEntry =
  | { kind: 'citation'; citation: ChatCitationResult }
  | { kind: 'group'; parent: string; citations: ChatCitationResult[] };

/**
 * Fold citations that share a parent. A group sits where its first member
 * appeared and collects later matches. Citations with no parent stay single rows.
 */
export function groupCitations(citations: readonly ChatCitationResult[]): CitationListEntry[] {
  const groups = new Map<string, ChatCitationResult[]>();
  const entries: CitationListEntry[] = [];
  for (const citation of citations) {
    const parent = citationParent(citation.result);
    if (!parent) {
      entries.push({ kind: 'citation', citation });
      continue;
    }
    const existing = groups.get(parent);
    if (existing) {
      existing.push(citation);
      continue;
    }
    const members = [citation];
    groups.set(parent, members);
    entries.push({ kind: 'group', parent, citations: members });
  }
  return entries;
}

export function citationsForTurn(
  turnCitations: Iterable<ChatCitationResult>,
  sessionCitations: Iterable<ChatCitationResult>,
): ChatCitationResult[] {
  const citationsById = new Map(
    Array.from(sessionCitations, (citation) => [citation.id, citation]),
  );
  // A turn's own payload is authoritative. This preserves reused citations while
  // preventing a legacy/session-wide duplicate ID from redirecting its buttons.
  for (const citation of turnCitations) {
    citationsById.set(citation.id, citation);
  }
  return [...citationsById.values()];
}

export function firstCitationInAnswer(
  answer: string,
  citations: Iterable<ChatCitationResult>,
): ChatCitationResult | null {
  const citationsById = new Map(
    Array.from(citations, (citation) => [citation.id, citation]),
  );

  for (const match of answer.matchAll(CITATION_MARKER)) {
    const citation = citationsById.get(match[1]);
    if (citation) return citation;
  }
  return null;
}
