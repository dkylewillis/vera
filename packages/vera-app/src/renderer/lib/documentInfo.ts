import type { FieldLocation, InspectResult, UserManifestField } from '../types';

export function formatChunkingStrategy(value?: string): string {
  if (!value) return '-';
  const match = /^heading_block_sliding_window:(\d+):(\d+)$/.exec(value);
  if (!match) return value;
  return `Heading-aware sliding window · ${match[1]} words · ${match[2]} overlap`;
}

export function formatOcrSummary(ocr?: InspectResult['ocr']): string {
  if (!ocr) return 'Not recorded';
  const pages = ocr.ocr_pages ?? [];
  const mode = ocr.ocr_mode ? `${ocr.ocr_mode[0].toUpperCase()}${ocr.ocr_mode.slice(1)}` : 'Unknown mode';
  const details = [
    ocr.ocr_engine,
    mode,
    ocr.ocr_language,
    ocr.ocr_dpi ? `${ocr.ocr_dpi} DPI` : null,
    `${pages.length} page${pages.length === 1 ? '' : 's'} OCR’d`,
  ].filter(Boolean);
  return details.join(' · ');
}

function fieldLocation(value: unknown): FieldLocation | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const raw = value as Record<string, unknown>;
  const location: FieldLocation = {};
  if (typeof raw.block_id === 'string' && raw.block_id) location.block_id = raw.block_id;
  if (typeof raw.kind === 'string' && raw.kind) location.kind = raw.kind;
  if (typeof raw.page_number === 'number') location.page_number = raw.page_number;
  if (
    Array.isArray(raw.bbox)
    && raw.bbox.length === 4
    && raw.bbox.every((item) => typeof item === 'number')
  ) {
    location.bbox = raw.bbox as number[];
  }
  if (typeof raw.page_width === 'number') location.page_width = raw.page_width;
  if (typeof raw.page_height === 'number') location.page_height = raw.page_height;
  return Object.keys(location).length ? location : undefined;
}

/** Field cards stored on the archive header, or an empty list when the file has none.

Accepts the raw archive JSON, including cards that omit ``name``, so a bad
stored card is dropped instead of failing the renderer typecheck.
*/
export function userManifestFields(value: unknown): UserManifestField[] {
  if (!value || typeof value !== 'object') return [];
  const fields = (value as { fields?: unknown }).fields;
  if (!Array.isArray(fields)) return [];
  return fields.flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const card = item as Record<string, unknown>;
    const name = typeof card.name === 'string' ? card.name.trim() : '';
    if (!name) return [];
    const values = Array.isArray(card.values)
      ? card.values.map((entry) => String(entry).trim()).filter(Boolean)
      : undefined;
    const title = typeof card.title === 'string' ? card.title.trim() : '';
    const location = fieldLocation(card.location);
    return [{
      name,
      kind: String(card.kind || card.type || 'string'),
      scope: String(card.scope || 'document'),
      embed: card.embed === true,
      hint: typeof card.hint === 'string' ? card.hint : '',
      title: title || undefined,
      values: values?.length ? values : undefined,
      ...(card.declared_embed === true ? { declared_embed: true } : {}),
      ...(location ? { location } : {}),
    }];
  });
}
