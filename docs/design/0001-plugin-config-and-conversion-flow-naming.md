# 0001: Plugin config and conversion flow naming

- **Status:** Accepted
- **Date:** 2026-12-24

## Context

As VERA added schema-driven ingest plugins and stored per-archive field cards,
two overlapping names created ambiguity across code, UI labels, and diagrams:

1. Calling user-provided plugin configuration an "extraction manifest" made it
   easy to confuse with the **user manifest** (`user_manifest`) — the stored
   field-card object that `convert()` writes onto a `.vera` archive.
2. Calling the end-to-end journey from inputs through ingest and `convert()`
   into a VERA file "metadata origins" or an "ingestion pipeline" blurred the
   boundary between the full conversion workflow and the pluggable
   `IngestPipeline` step (`IngestRequest` → `IngestResult`).

## Decision

1. **Plugin config (`plugin_config`):** Name user-provided ingest plugin
   configuration **plugin config** in prose and UI, and `plugin_config` across
   Python, JSON, CLI `--pipeline-option`, and TypeScript (`PluginConfig`,
   `PluginConfigError`, `validate_plugin_config`, `pop_plugin_config`,
   `PLUGIN_CONFIG_OPTION_KEY`). Treat this as a clean rename with no legacy
   fallback for the previous input key. Keep **user manifest** (`user_manifest`)
   strictly for the stored field cards written on the archive.
2. **Conversion flow:** Name the full journey from document file, plugin config,
   and caller `--metadata` through ingest and `convert()` into a VERA file the
   **conversion flow** ([Conversion flow](../conversion-flow.md),
   `docs/assets/vera-conversion-flow.svg`). Reserve **ingest pipeline** strictly
   for the pluggable parser/extractor callable
   ([Creating an ingest pipeline plugin](../creating-an-ingest-pipeline.md)).

## Consequences

- Input configuration (`plugin_config`) and archive-stored field cards
  (`user_manifest`) have distinct, non-overlapping names across `vera-ingest`,
  `vera-app`, external plugins (`vera-ingest-vision`), and documentation.
- Readers may still accept the legacy `metadata_map` key when opening older
  archives for `user_manifest` compatibility, while `plugin_config` uses a
  single input key with no fallback.
- Standing workspace rules under `.cursor/rules/` enforce both naming decisions
  so future code, UI, and diagram changes stay consistent.
