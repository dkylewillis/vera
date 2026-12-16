import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { LayoutReportPanel } from './LayoutReportPanel';

describe('LayoutReportPanel', () => {
  it('handles non-converted documents gracefully without rendering an iframe', () => {
    const html = renderToStaticMarkup(
      <LayoutReportPanel
        archivePath=""
        isArchive={false}
        documentLabel="proposal.pdf"
        entry={null}
        loading={false}
        error=""
        onBuild={vi.fn()}
      />,
    );

    expect(html).toContain('Layout report unavailable');
    expect(html).toContain('proposal.pdf');
    expect(html).not.toContain('<iframe');
  });

  it('shows a loading state while building on demand', () => {
    const html = renderToStaticMarkup(
      <LayoutReportPanel
        archivePath="C:\\lib\\proposal.pdf.vera"
        isArchive={true}
        documentLabel="proposal.pdf.vera"
        entry={null}
        loading={true}
        error=""
        onBuild={vi.fn()}
      />,
    );

    expect(html).toContain('role="status"');
    expect(html).toContain('Building layout report…');
    expect(html).not.toContain('<iframe');
  });

  it('shows error state with a Retry action', () => {
    const html = renderToStaticMarkup(
      <LayoutReportPanel
        archivePath="C:\\lib\\proposal.pdf.vera"
        isArchive={true}
        documentLabel="proposal.pdf.vera"
        entry={null}
        loading={false}
        error="Archive is missing source pages"
        onBuild={vi.fn()}
      />,
    );

    expect(html).toContain('role="alert"');
    expect(html).toContain('Archive is missing source pages');
    expect(html).toContain('Retry');
    expect(html).not.toContain('<iframe');
  });

  it('renders the cached report in an iframe via vera-source:// with Rebuild and Open in browser controls', () => {
    const html = renderToStaticMarkup(
      <LayoutReportPanel
        archivePath="C:\\lib\\proposal.pdf.vera"
        isArchive={true}
        documentLabel="proposal.pdf.vera"
        entry={{
          url: 'vera-source://cache/layout-lab/proposal.lab.html',
          path: 'C:\\cache\\layout-lab\\proposal.lab.html',
          pages: 12,
          maxPages: 200,
          pagesOmitted: false,
          version: 42,
        }}
        loading={false}
        error=""
        onBuild={vi.fn()}
        onOpenExternal={vi.fn()}
      />,
    );

    expect(html).toContain('<iframe');
    expect(html).toContain('src="vera-source://cache/layout-lab/proposal.lab.html?v=42&amp;embedded=1&amp;theme=');
    expect(html).toContain('12 pages');
    expect(html).toContain('Rebuild');
    expect(html).toContain('Open in browser');
  });

  it('shows truncated page notice when pagesOmitted is true', () => {
    const html = renderToStaticMarkup(
      <LayoutReportPanel
        archivePath="C:\\lib\\big.pdf.vera"
        isArchive={true}
        documentLabel="big.pdf.vera"
        entry={{
          url: 'vera-source://cache/layout-lab/big.lab.html',
          path: 'C:\\cache\\layout-lab\\big.lab.html',
          pages: 340,
          maxPages: 200,
          pagesOmitted: true,
          version: 7,
        }}
        loading={false}
        error=""
        onBuild={vi.fn()}
      />,
    );

    expect(html).toContain('Showing first 200 of 340 pages');
  });
});
