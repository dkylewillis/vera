import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import type { StreamEvent } from '../../types';
import { TraceView } from './TraceView';

describe('TraceView', () => {
  it('renders only explicit search events as searches', () => {
    const events: StreamEvent[] = [
      { id: 'answer-1', event: 'search_start', query: 'front setbacks' },
      { id: 'answer-1', event: 'answer_delta', text: 'I will search.' },
      { id: 'answer-1', event: 'answer_delta', text: 'More streamed text.' },
      { id: 'answer-1', event: 'answer_reset' },
      {
        id: 'answer-1',
        event: 'search_done',
        query: 'front setbacks',
        mode: 'hybrid',
        hits: 4,
      },
    ];

    const html = renderToStaticMarkup(<TraceView events={events} />);

    expect(html.match(/>searching</g)).toHaveLength(1);
    expect(html.match(/>search done</g)).toHaveLength(1);
    expect(html).not.toContain('I will search.');
    expect(html).not.toContain('More streamed text.');
    expect(html).toContain('4 hits');
  });

  it('labels a facet listing separately from a search', () => {
    const events: StreamEvent[] = [
      { id: 'answer-1', event: 'search_start', query: '', mode: 'facets' },
      { id: 'answer-1', event: 'search_done', query: '', mode: 'facets', hits: 4 },
      { id: 'answer-1', event: 'search_start', query: '{"record_type":"detail"}', mode: 'filter' },
      {
        id: 'answer-1',
        event: 'search_done',
        query: '{"record_type":"detail"}',
        mode: 'filter',
        hits: 2,
      },
    ];

    const html = renderToStaticMarkup(<TraceView events={events} />);

    expect(html).toContain('checking filters');
    expect(html).toContain('filters listed');
    expect(html).toContain('4 fields');
    expect(html).toContain('filtering');
    expect(html).toContain('filter done');
    expect(html).toContain('2 chunks');
    expect(html).not.toContain('0 hits');
    expect(html).not.toContain('>searching<');
  });
});
