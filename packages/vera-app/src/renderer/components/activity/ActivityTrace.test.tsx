import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import type { ChatCitationResult } from '../../types';
import { ActivityTrace } from './ActivityTrace';

function citation(
  id: string,
  heading: string,
  parent?: string | null,
  nested = false,
): ChatCitationResult {
  return {
    id,
    label: `[${id}]`,
    result: {
      chunk_id: id,
      score: 1,
      text: heading,
      page_start: 1,
      page_end: 1,
      heading_path: heading,
      source_filename: 'sheet.pdf',
      document_id: 'document_0001',
      ...(parent && !nested ? { parent } : {}),
      ...(parent && nested ? { metadata: { parent } } : {}),
    },
  };
}

describe('ActivityTrace', () => {
  it('shows a facet listing as fields, not a search with no hits', () => {
    const html = renderToStaticMarkup(
      <ActivityTrace
        searches={[
          { query: '', mode: 'facets', hits: 4 },
          { query: '{"record_type":"detail"}', mode: 'filter', hits: 2 },
          { query: 'stormwater detention', mode: 'hybrid', hits: 5 },
        ]}
      />,
    );

    expect(html).toContain('Checked available filters');
    expect(html).toContain('4 fields');
    expect(html).toContain('Filtered by');
    expect(html).toContain('2 chunks');
    expect(html).toContain('Searched for');
    expect(html).toContain('5 hits');
    expect(html).not.toContain('0 hits');
    expect(html).toContain('Searched 1 query and applied 1 filter and checked filters');
  });

  it('keeps a facet check pending without a hit count', () => {
    const html = renderToStaticMarkup(
      <ActivityTrace live searches={[{ query: '', mode: 'facets', pending: true }]} />,
    );

    expect(html).toContain('Checking filters');
    expect(html).not.toContain('hits');
    expect(html).not.toContain('fields');
  });

  it('folds citations that share a parent and leaves the rest as rows', () => {
    const html = renderToStaticMarkup(
      <ActivityTrace
        citations={[
          citation('C1', 'First sheet', 'set-a'),
          citation('C2', 'Loose note'),
          citation('C3', 'Second sheet', 'set-a', true),
          citation('C4', 'Other set', 'set-b'),
          citation('C5', 'Blank parent', '  '),
        ]}
      />,
    );

    const setA = html.indexOf('activityGroupHeading');
    const first = html.indexOf('First sheet');
    const second = html.indexOf('Second sheet');
    const loose = html.indexOf('Loose note');
    const setB = html.indexOf('>set-b<');
    const other = html.indexOf('Other set');
    expect(setA).toBeGreaterThan(-1);
    expect(html.match(/activityGroupHeading/g)).toHaveLength(2);
    expect(html).toContain('>set-a<');
    expect(first).toBeGreaterThan(setA);
    expect(second).toBeGreaterThan(first);
    expect(loose).toBeGreaterThan(second);
    expect(setB).toBeGreaterThan(loose);
    expect(other).toBeGreaterThan(setB);
    expect(html).toContain('Blank parent');
    expect(html.indexOf('Blank parent')).toBeGreaterThan(other);
    const heading = html.slice(html.indexOf('activityGroupHeading'), html.indexOf('activityGroupList'));
    expect(heading).not.toContain('<button');
    expect(html).toContain('activityRowButton');
  });
});
