# Conversion flow

The VERA conversion flow takes up to three inputs — the document file, a
plugin config, and caller `--metadata` tags — runs an ingest pipeline and
`convert()`, and writes the resulting VERA file (SQLite archive schema 0.2).

![VERA conversion flow](assets/vera-conversion-flow.svg)

## Archive header (`vera_metadata`)

`convert()` writes required VERA 0.2 format rows (`format_name`,
`format_version`, `created_at`, `created_by`, `creator_library`,
`default_embedding_model`, `default_embedding_dimension`,
`default_embedding_normalization`) alongside the `archive_metadata` JSON object:

- **Document facts** derived from the file: `title`, `source_file_name`,
  `source_file_hash`, `source_mime_type`, and `page_count`.
- **Parser and diagnostics**: `parser_name`, `parser_version`,
  `chunking_strategy`, `ocr`, `ingest_warnings`, `ingest_notes`, and
  `*_attachment_id` pointers.
- **Caller tags and plugin archive facts**: `--metadata KEY=VALUE` scalars
  (validated against reserved keys; `title` remains overridable) and
  pipeline-emitted scalar or nested `document.*` fields.
- **User manifest (`user_manifest`)**: field cards emitted on
  `IngestResult.user_manifest` (`name`, `kind`, `scope`, `embed`, `hint`, and
  optional `location`), stamped `embed_verified: true` when written by
  `convert()`.

## Chunks (`chunks.metadata_json`)

Each chunk row stores `chunk_id`, `text`, timestamps, and a `metadata_json`
object combining:

- **Convert base keys**: `document_id`, `source_filename`, `page_start`,
  `page_end`, `heading_path`, and `token_count`.
- **Extracted fields**: pipeline chunk keys, `record_type`, and nested `sheet.*`
  fields.
- **Location and on-disk `regions`**: optional location (`page_number`, `bbox`,
  `page_width`, `page_height`, `block_id`) — highlight geometry remains in the
  chunk `regions` array on disk so viewers and older readers keep working.
- **Caller tags**: the same `--metadata` tags stamped on `archive_metadata` are
  copied onto every chunk so `--where` filters match in both single-file and
  corpus search.

## Embeddings (`embeddings`) and legacy backfill

Before embedding, `convert()` runs `compose_embedding_text()` when a
`user_manifest` is present. Starting from `chunk.embedding_text` (or
`chunk.text`), each `embed: true` field is appended as `name: value` once (no
duplicates), while `embed: false` and structural keys stay filter-only.

Older archives converted before `user_manifest` existed can be updated with
`backfill_user_manifest` without rewriting chunks or embeddings. Any field whose
manifest declared `embed: true` is stored as `embed: false` with
`declared_embed: true`, alongside `backfilled: true` and
`embed_verified: false`.

## Companion tables

The same `.vera` SQLite file also stores `attachments` (`source_original`,
`viewer_pages`, `viewer_blocks`, figure rasters, and plugin attachments),
`chunk_attachments` (linking chunks to `source` and `figure` attachments), and
`chunks_fts` (the FTS5 keyword index synced with `chunks`). The finished `.vera`
file is the result of `convert()` and the input read by search, chat, CLI, MCP,
and `vera-lab`.

For how an ingest plugin itself is structured — entry points, `PipelineDescriptor`,
optional JSON Schema `extraction_templates`, and the `IngestPipeline` callable —
see [Plugin structure](creating-an-ingest-pipeline.md#plugin-structure).
