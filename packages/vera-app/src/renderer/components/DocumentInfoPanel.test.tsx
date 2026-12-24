import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { InspectResult } from '../types';
import { DocumentInfoPanel } from './DocumentInfoPanel';

const inspect: InspectResult = {
  path: 'plans.vera',
  title: 'Site plans',
  user_manifest: {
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
        location: {
          page_number: 2,
          bbox: [10, 20, 30, 40],
          page_width: 612,
          page_height: 792,
          block_id: 'block_000001',
        },
      },
    ],
  },
};

describe('DocumentInfoPanel user manifest', () => {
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
    expect(html).toContain('User manifest');
    expect(html).toContain('>Document<');
    expect(html).toContain('>Fields<');
    expect(html).not.toContain('>Regions<');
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
    expect(html).toContain('p. 2 · bbox 10, 20, 30, 40 · 612 × 792 · block_000001');
    expect(html).toContain('userManifestCard');
    const documentAt = html.indexOf('>Document<');
    const fieldsAt = html.indexOf('>Fields<');
    expect(documentAt).toBeGreaterThan(-1);
    expect(fieldsAt).toBeGreaterThan(documentAt);
    const groups = html.match(/<details class="userManifestGroup" open="">/g) ?? [];
    expect(groups).toHaveLength(2);
    const cards = html.match(/<details class="userManifestCard" open="">/g) ?? [];
    expect(cards).toHaveLength(2);
    const cityCard = html.slice(html.indexOf('<details class="userManifestCard"'), html.indexOf('</details>'));
    const citySummary = cityCard.slice(0, cityCard.indexOf('</summary>'));
    const cityBody = cityCard.slice(cityCard.indexOf('</summary>'));
    expect(citySummary).toContain('>City<');
    expect(citySummary).toContain('>string<');
    expect(citySummary).toContain('Not embedded');
    expect(citySummary).toContain('userManifestEmbedBadge--notEmbedded');
    expect(citySummary).toContain('data-embedded="false"');
    expect(citySummary).not.toContain('document');
    expect(citySummary).not.toContain('City on the cover sheet.');
    const regionStart = html.indexOf('<details class="userManifestCard"', html.indexOf('</details>'));
    const regionCard = html.slice(regionStart, html.indexOf('</details>', regionStart));
    const regionSummary = regionCard.slice(0, regionCard.indexOf('</summary>'));
    expect(regionSummary).toContain('>Detail type<');
    expect(regionSummary).toContain('>enum<');
    expect(regionSummary).toContain('>Embedded<');
    expect(regionSummary).toContain('userManifestEmbedBadge--embedded');
    expect(regionSummary).toContain('data-embedded="true"');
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
    const documentGroup = html.slice(html.indexOf('<details class="userManifestGroup"'), html.indexOf('>Fields<'));
    expect(documentGroup).toContain('<summary');
    expect(documentGroup).toContain('>Document<');
    expect(documentGroup).toContain('City on the cover sheet.');
    expect(documentGroup).not.toContain('What the detail draws.');
  });

  it('omits the section when the archive has no user manifest', () => {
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
    expect(html).not.toContain('User manifest');
  });

  it('says a backfilled embed flag was not built into the current vectors', () => {
    const html = renderToStaticMarkup(
      <DocumentInfoPanel
        viewerInfoPath="C:/library/legacy.vera"
        viewerInfoIsCorpus={false}
        viewerInfoIsArchive
        viewerInfoInspectable
        viewerInspect={{
          path: 'legacy.vera',
          title: 'Legacy',
          user_manifest: {
            backfilled: true,
            embed_verified: false,
            fields: [
              {
                name: 'city',
                title: 'City',
                kind: 'string',
                scope: 'document',
                embed: false,
                declared_embed: true,
                hint: 'City on the cover sheet.',
              },
            ],
          },
        }}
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
    expect(html).toContain('Not embedded');
    expect(html).toContain('asks to embed this field on reconvert');
    expect(html).not.toContain('data-embedded="true"');
  });
});
