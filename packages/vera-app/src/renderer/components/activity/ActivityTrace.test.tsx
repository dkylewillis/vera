import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { ActivityTrace } from './ActivityTrace';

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
});
