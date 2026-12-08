import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { InspectResult } from '../types';
import { DocumentInfoPanel } from './DocumentInfoPanel';

const inspect: InspectResult = {
  path: 'plans.vera',
  title: 'Site plans',
  metadata_map: {
    fields: [
      {
        name: 'city',
        title: 'City',
        kind: 'string',
        scope: 'document',
        embed: false,
        hint: 'City on the cover sheet.',
        values: ['Peachtree City'],
      },
      {
        name: 'cd_detail_type',
        title: 'Detail type',
        kind: 'enum',
        scope: 'region',
        embed: true,
        hint: 'What the detail draws.',
      },
    ],
  },
};

describe('DocumentInfoPanel metadata map', () => {
  it('shows the stored field cards for a selected archive', () => {
    const html = renderToStaticMarkup(
      <DocumentInfoPanel
        viewerInfoPath="C:/library/plans.vera"
        viewerInfoIsCorpus={false}
        viewerInfoIsArchive
        viewerInfoInspectable
        viewerInspect={inspect}
        activeLibraryIsEmpty={false}
        busy={false}
        validation={null}
        exportResult={null}
        sourceDocument={null}
        pageNumber={1}
        pageResult={null}
        call={async () => null}
        onInspect={() => undefined}
        onValidation={() => undefined}
        onExportResult={() => undefined}
        onPageNumberChange={() => undefined}
        onPageResult={() => undefined}
      />,
    );
    expect(html).toContain('Metadata map');
    expect(html).toContain('>Document<');
    expect(html).toContain('>Regions<');
    expect(html).not.toContain('>Sheet<');
    expect(html).toContain('City');
    expect(html).toContain('city');
    expect(html).toContain('document');
    expect(html).toContain('string');
    expect(html).toContain('Not embedded');
    expect(html).toContain('City on the cover sheet.');
    expect(html).toContain('Peachtree City');
    expect(html).toContain('Detail type');
    expect(html).toContain('region');
    expect(html).toContain('Embedded');
    expect(html).toContain('What the detail draws.');
    expect(html).toContain('metadataMapCard');
    const documentAt = html.indexOf('>Document<');
    const regionsAt = html.indexOf('>Regions<');
    expect(documentAt).toBeGreaterThan(-1);
    expect(regionsAt).toBeGreaterThan(documentAt);
    const groups = html.match(/<details class="metadataMapGroup" open="">/g) ?? [];
    expect(groups).toHaveLength(2);
    const cards = html.match(/<details class="metadataMapCard" open="">/g) ?? [];
    expect(cards).toHaveLength(2);
    const cityCard = html.slice(html.indexOf('<details class="metadataMapCard"'), html.indexOf('</details>'));
    const citySummary = cityCard.slice(0, cityCard.indexOf('</summary>'));
    const cityBody = cityCard.slice(cityCard.indexOf('</summary>'));
    expect(citySummary).toContain('>City<');
    expect(citySummary).toContain('>string<');
    expect(citySummary).toContain('Not embedded');
    expect(citySummary).not.toContain('document');
    expect(citySummary).not.toContain('City on the cover sheet.');
    const regionStart = html.indexOf('<details class="metadataMapCard"', html.indexOf('</details>'));
    const regionCard = html.slice(regionStart, html.indexOf('</details>', regionStart));
    const regionSummary = regionCard.slice(0, regionCard.indexOf('</summary>'));
    expect(regionSummary).toContain('>Detail type<');
    expect(regionSummary).toContain('>enum<');
    expect(regionSummary).toContain('>Embedded<');
    expect(regionSummary).not.toContain('Not embedded');
    expect(cityBody).toContain('document');
    expect(cityBody).toContain('string');
    expect(cityBody).toContain('Not embedded');
    expect(cityBody).toContain('>city<');
    expect(cityBody).toContain('City on the cover sheet.');
    expect(cityBody).toContain('Peachtree City');
  });

  it('puts each group behind a summary that starts expanded', () => {
    const html = renderToStaticMarkup(
      <DocumentInfoPanel
        viewerInfoPath="C:/library/plans.vera"
        viewerInfoIsCorpus={false}
        viewerInfoIsArchive
        viewerInfoInspectable
        viewerInspect={inspect}
        activeLibraryIsEmpty={false}
        busy={false}
        validation={null}
        exportResult={null}
        sourceDocument={null}
        pageNumber={1}
        pageResult={null}
        call={async () => null}
        onInspect={() => undefined}
        onValidation={() => undefined}
        onExportResult={() => undefined}
        onPageNumberChange={() => undefined}
        onPageResult={() => undefined}
      />,
    );
    const documentGroup = html.slice(html.indexOf('<details class="metadataMapGroup"'), html.indexOf('>Regions<'));
    expect(documentGroup).toContain('<summary');
    expect(documentGroup).toContain('>Document<');
    expect(documentGroup).toContain('City on the cover sheet.');
    expect(documentGroup).not.toContain('What the detail draws.');
  });

  it('omits the section when the archive has no metadata map', () => {
    const html = renderToStaticMarkup(
      <DocumentInfoPanel
        viewerInfoPath="C:/library/notes.vera"
        viewerInfoIsCorpus={false}
        viewerInfoIsArchive
        viewerInfoInspectable
        viewerInspect={{ path: 'notes.vera', title: 'Notes' }}
        activeLibraryIsEmpty={false}
        busy={false}
        validation={null}
        exportResult={null}
        sourceDocument={null}
        pageNumber={1}
        pageResult={null}
        call={async () => null}
        onInspect={() => undefined}
        onValidation={() => undefined}
        onExportResult={() => undefined}
        onPageNumberChange={() => undefined}
        onPageResult={() => undefined}
      />,
    );
    expect(html).not.toContain('Metadata map');
  });
});
