# vera-lab

Contributor tool for inspecting ingest pipeline output. Run a pipeline (or open
an existing `.vera` archive) and emit a self-contained HTML report with page
images, typed block/chunk/figure overlays, layout lint, and stats.

This package depends on `vera-ingest` and PyMuPDF. `vera-app` depends on it,
and the packaged sidecar includes it. Desktop **Layout report** writes an
archive report under the folder from **Settings → Layout lab**, keeping the
archive's own folders. The `vera-lab` command is still installed with the
workspace `dev` extra.

## Install

From a repository checkout:

```bash
uv sync --extra dev
```

## Usage

```bash
# Live pipeline (fast loop — no embeddings, no archive write)
vera-lab manual.pdf -o report.html --parser pymupdf
vera-lab manual.pdf -o report.html --parser docling --pipeline-option ocr_mode=off

# Compare parsers
vera-lab manual.pdf -o compare.html --parser pymupdf --parser docling

# Inspect a written archive
vera-lab manual.vera -o archive.html
```

Open the HTML file in a browser. A bar across the top lists the archive as
document icons: Pages, Blocks, Chunks, Figures, and Tables (a filtered view
of `viewer_blocks` and markdown in chunk text, not its own SQLite table),
then Metadata, Schema, Issues, and Compare when more than one parser ran.
Pages open full width. Blocks, chunks, figures, and tables keep the page
viewer beside a list, and each row can jump to its box on the page. Metadata,
schema, issues, and parser comparison use the full width. Schema and Metadata
share four sections — Document, Extraction, Embedding, and a collapsed
Storage section. Embedding shows which fields were embedded into vectors and
which stay filter-only. Schema lists field names, types, and relationships
(including `viewer_pages`, `viewer_blocks`, and named `vera_metadata` header
fields) under Storage; Metadata fills the same sections with stored values,
record counts, pipeline key summaries, and lab stats. Each view names
the SQLite table behind it and can jump to that table on the schema map.
Extraction lists stored locators as fields with optional page, bounding box,
and page size instead of a separate regions bucket. Clicking a box on the page
opens that chunk's `metadata_json` and the linked `viewer_blocks` row without
leaving the current icon. The archive still stores those locators on chunk
`regions`. Default keys are blue
and keys added by the ingest pipeline are amber. The sheet boxes follow
`block_type`: paragraph, heading, table, caption, image, or other.

Constraints: live mode does not write embeddings or an archive; archive mode
needs an embedded source PDF (`--store-original` defaults to true);
`--parser` is ignored for `.vera` inputs. Success prints the HTML path and
exit 0; failures print `vera-lab: ...` to stderr and exit 1.

## API

```python
from vera_lab import build_report

path = build_report("manual.pdf", "report.html", parsers=["pymupdf"])
```

See [docs/packages/vera-lab.md](../../docs/packages/vera-lab.md).
