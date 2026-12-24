# Convert documents

`vera convert` turns PDFs, Markdown, Word, PowerPoint, Excel, and (with
`vera-ingest-docling`) HTML into portable `.vera` archives.
Conversion parses layout or Markdown structure, detects headings, creates
citation-ready chunks, computes embeddings, builds the FTS5 keyword index, and
normally stores the original file. Directory discovery uses each installed
pipeline's `source_formats` (PDF via PyMuPDF, Markdown via the bundled
`markdown` pipeline, DOCX/PPTX/XLSX via `ooxml`, and HTML via optional
Docling). Office files use `ooxml` unless you pass `--parser docling`. See
[Additional source formats and visual grounding](multi-format-ingest.md).

## Convert one PDF, Markdown, or Office/HTML file

```bash
vera convert "input.pdf" "output.vera"
vera convert "notes.md" "notes.vera"
vera convert "memo.docx" "memo.vera"
vera convert "deck.pptx" "deck.vera"
vera convert "budget.xlsx" "budget.vera"
vera convert "notes.html" "notes.vera"   # requires vera[docling]
vera convert "filing.md" "filing.vera" --metadata company=GRID --metadata source_id=src_aaa
```

`--metadata KEY=VALUE` is repeatable. The same keys are written to archive
metadata (visible in `vera inspect`) and every chunk, so `--where` can filter
before `top_k`. Values coerce like `--pipeline-option` (digit-only integers,
`true`/`false`/`yes`/`no`/`on`/`off` booleans, otherwise strings). Nested JSON
is not accepted. Reserved keys are rejected: citation fields (`page_start`,
`page_end`, `heading_path`, `source_filename`, `document_id`), ingest chunk
internals (`token_count`, `regions`), CLI/MCP JSON locators (`file`, `path`,
`ok`, `error`), format header keys
(`format_name`, `format_version`, `default_embedding_*`, `_vera_*`, and the
rest of the required archive header), and convert-owned archive fields such as
`source_file_hash`. `title` may be overridden. Directory convert applies the
same `--metadata` to every output in that run; hash-matched skips still skip,
so reconvert or pass `--overwrite` to restamp.

Omit the output to create an archive named after the full file
(`input.pdf` becomes `input.pdf.vera`):

```bash
vera convert "input.pdf"
vera convert "notes.md"
```

An older `input.vera` built from that file is renamed to `input.pdf.vera`
before conversion, so the next run does not leave a duplicate. An explicit
output path is left unchanged.

Single-file conversion builds and validates a temporary sibling archive before
atomically replacing the output path. If parsing, writing, or validation
fails, VERA removes the temporary file and preserves any existing output.

Conversion uses selective OCR by default. Native-text pages keep the fast
PyMuPDF extraction path; image-dominant pages with little or no text are
recognized locally with Tesseract. A PDF that still produces no chunks fails
with a message that it may be scanned and requires OCR.

## OCR

Automatic OCR is the default for pipelines that advertise OCR fields:

```bash
vera convert "scan.pdf" "scan.vera" --ocr auto
```

With the default PyMuPDF pipeline (`vera-ingest-pymupdf`), OCR runs on
pages that are mostly a scanned image and have too little native text to
search reliably. A large-image page with fewer than 200 alphanumeric
characters is treated as sparse native text (headers, Bates stamps, or
letterhead) and is still OCR'd. Genuinely blank pages and ordinary
text pages skip OCR. Mixed PDFs can therefore use native extraction on
ordinary pages and OCR on scanned pages in one conversion.

### Vision pipeline (`vision`, external)

PDFs that need an LLM to find layout features and fill custom metadata are
converted with the separate
[`vera-ingest-vision`](https://github.com/dkylewillis/vera-ingest-vision) package, not a
pipeline in this repository. Install it beside `vera` (or in the desktop
**Separate Python environment**) and pass `--parser vision`. It is never
chosen from the file extension. `--parser plansheet` is the previous name and
still resolves to this pipeline. The construction plan set is the template
that ships today.

Convert sends each sheet to a vision model (OpenRouter by default,
`google/gemini-3-flash-preview`). One response per page proposes regions and
set attributes. Searchable text is the PDF text inside each box. Detail and
view crops, descriptions, tags, and callouts such as `SEE DET 4/C-501` are
stored on the archive. Vision does not apply a field list on its own.
Pass `plugin_config` as a JSON object or as a path to one
(`--pipeline-option plugin_config=construction.json`). A JSON Schema
inputs document is handed to the pipeline unchanged. The construction
template is that schema: settings, plus an extract document. Document-level
fields (development type, lot size, and the other set-wide values) are resolved
once for the set after every page is read: a cover or index sheet wins, a quote
found in the page text beats a visual guess, and otherwise the earliest page
wins. That value is copied onto every chunk. When pages disagree, the
disagreement is kept in the archive diagnostics (`document_discrepancies`) and
in the convert warnings, and the resolved value is still searchable. Each sheet nested under that document carries its
own fields and regions; sheet-level fields are copied onto the chunks from that
sheet. A field tagged region stays on the one region that produced it. Desktop
Convert uses it as the form and the starting values. **Attach plugin config**
binds a JSON plugin config file as the live source of truth for conversion —
the form reflects the file, edits write back to it, and `convert()` reads the
attached file's contents. **Save plugin config** writes the current inputs to a
JSON file and attaches it; detaching returns to internal app settings. The
shipped plugin schema is not changed. Desktop
Convert previews one page and shows which fields stay metadata-only versus
which text would be embedded. Drawings leave the machine when the default
backend is used. There is no offline fallback.

The pipeline advertises `capabilities.requires_api_key` and
`credential_env` `OPENROUTER_API_KEY`. Desktop Convert calls
`preflight_ingest_pipeline` before writing an archive and fills that variable
from the personal OpenRouter key under **Settings → AI providers** (not the
VERA Pro key). CLI `vera convert` does not call `preflight_ingest_pipeline`;
set `OPENROUTER_API_KEY` in the environment. The key is never a pipeline option.

```bash
set OPENROUTER_API_KEY=...
vera convert "plans.pdf" "plans.vera" --parser vision
vera library pipeline ./library --folder "Projects/*/Plans" --parser vision
```

`pymupdf` still rejects `ocr_drawn_text`. That parser flag remains available
to callers that pass it explicitly. Older archives with `parser_name` `plans`
still open and search; reconvert them with `vision` to get regions and crops.

Legacy CLI aliases (forwarded only when the selected pipeline advertises the
matching descriptor field):

- `--ocr auto` selects scanned pages (default; the `plans` plugin adds low-text
  drawing sheets);
- `--ocr off` never invokes OCR;
- `--ocr force` OCRs every page, replacing native text extraction;
- `--ocr-language eng` selects language data (PyMuPDF/Tesseract default);
- `--ocr-dpi 300` controls recognition resolution (PyMuPDF only).

Prefer provider-owned options when you need an explicit override:

```bash
vera convert "scan.pdf" "scan.vera" \
  --pipeline-option ocr_mode=force \
  --pipeline-option ocr_language=eng \
  --pipeline-option ocr_dpi=300
```

Explicit `--pipeline-option KEY=VALUE` values win over the legacy aliases for
the same key. See [Pipeline options](#pipeline-options).

VERA's `vera-ingest-pymupdf` package bundles the official `tessdata_fast`
English model and passes it directly to PyMuPDF's Tesseract integration.
Default English OCR therefore works offline without installing Tesseract or
configuring the system. Other
selected languages either require `--ocr-allow-download` (or the
`ocr_download` pipeline option) to fetch curated language data into a local
cache, or a manually installed `.traineddata` file with `TESSDATA_PREFIX`
set. Preview the registry and cache with `vera ocr-languages list` and fetch
packs ahead of time with `vera ocr-languages download fra`. Codes match
Tesseract's language list (for example `spa`, not `es`).
OCR failures name the page and language and preserve any existing destination.

OCR text is stored as ordinary paragraph blocks with page bounding boxes, so
search results and highlight regions work normally. This first OCR path targets
scanned prose. It does not reconstruct scanned tables, forms, or complex
multi-column reading order. For layout-aware parsing, install the optional
[`vera-ingest-docling`](packages/vera-ingest-docling.md) plugin and select
`--parser docling`.

## Convert a directory

Directory conversion writes each archive beside its source file, keeping the
full file name (`manual.pdf` becomes `manual.pdf.vera`, `notes.md` becomes
`notes.md.vera`):

```bash
vera convert "./proposals"
```

Discover nested source files:

```bash
vera convert "./proposals" --recursive
```

Existing archives are validated before they are skipped. A sibling `.vera` is
skipped only when it validates and its stored `source_file_hash` matches the
current source file. Changed files and archives with a missing or unreadable hash are
reconverted. A malformed existing archive is reported separately and is not
silently preserved as a successful skip. Replace existing outputs explicitly:

```bash
vera convert "./proposals" --recursive --overwrite
```

Do not provide a single output path for directory conversion.

For a machine-readable batch report:

```bash
vera convert "./proposals" --recursive --json
```

The report distinguishes discovered, converted, same-source-hash skips,
renames, malformed existing outputs, and conversion failures. `skipped_existing`
lists only unchanged valid archives. `malformed_existing` entries include
`input`, `output`, and validation `issues`. `renamed_existing` lists older
stem archives that were renamed onto the new name (`manual.vera` built from
`manual.pdf` becomes `manual.pdf.vera`) with `input`, `from`, and `to`.
`manual.pdf` and `manual.md` each get their own archive. An older archive
whose stored name matches neither source is left in place. Directory discovery skips
Microsoft Office lock files, the `~$` files Excel, Word, and PowerPoint
create beside an open document (`~$budget.xlsx`). Those files are locked
while the document is open and are not workbooks or documents. Batch conversion
continues after an individual file fails and exits nonzero if any conversion
failed or malformed existing output was found. A Word file that opens but
has one unreadable table or paragraph still converts. `warnings` lists those
files with `input`, `output`, and `warnings`. The same lines are stored on
the archive as `ingest_warnings`, beside `ocr`. Parts left out of search by
design (headers, footers, footnotes, endnotes, comments, content controls,
text boxes, embedded documents, and charts) are not warnings. `notes` lists
those files with `input`, `output`, and `notes`, and the archive stores them
as `ingest_notes`. A corrupt, encrypted, or empty file stays in `errors`.

In the desktop app, right-click a folder in Explorer and choose
**Convert** to batch-convert its new files immediately (existing up-to-date
archives are skipped, subfolders are included, and a library's existing
embedding model is reused). Choose **Convert with options…** to confirm the
ingest pipeline, embedding model, overwrite, and nested-folder options in the
Convert view first.

## Reconvert with a different parser or embedding

Parser and embedding choices are stored in the archive at convert time.
Changing them means converting the source file again and replacing the `.vera` file.

```bash
vera convert "./proposals" --recursive --overwrite --parser docling --model hashing
```

In the desktop app, right-click a `.vera` file in Explorer and choose
**Reconvert…**. Convert opens immediately with a preparing status while the
sibling source is resolved (or the embedded original is restored). Overwrite is
enabled, and the archive's current ingest pipeline, embedding model, and OCR
options are prefilled from inspect so you can change them before converting.
Convert then replaces **the archive you clicked**, even when its filename
differs from the new default (`report.pdf` → `project-alpha.vera`, or a renamed
copy). Batch convert names new archives `<filename>.vera` (`report.pdf` becomes
`report.pdf.vera`). Reconvert keeps the clicked path.
If inspect fails and no sibling source is listed, Reconvert does **not** export
an embedded original; Convert shows **Could not read archive metadata**. Place
the matching `.pdf` or `.md` next to the archive, or open Document Info and export the
original once the archive is readable. After replacement, update the library
index if that folder is indexed.

## Embedding models

The default model is `hashing`:

```bash
vera convert "input.pdf" --model hashing
```

It is deterministic, local, and requires no machine-learning package. Equivalent
specs include `vera-hashing-384` and `hashing:vera-hashing-384`.

For neural embeddings, MiniLM and every other Sentence Transformers model use
the `ml` extra:

```bash
python -m pip install "vera>=0.3.0" "vera-doc[ml]>=0.3.0"
vera convert "input.pdf" --model sentence-transformers:all-MiniLM-L6-v2
```

MiniLM can also run on ONNX Runtime (`vera-doc[onnx]`), which skips the Torch
dependency but needs a VERA-exported graph via `VERA_ONNX_MINILM_HOME`.

The packaged Windows app already includes ONNX Runtime and vendors a
VERA-exported `all-MiniLM-L6-v2` graph in the installer (Convert label
**Local semantic (MiniLM)**), so that model does not download on first
desktop use. CLI installs without a vendored graph run MiniLM on Sentence
Transformers and may download from the Hub on first resolve.

Legacy slash-form names such as `sentence-transformers/all-MiniLM-L6-v2` and the
bare alias `all-MiniLM-L6-v2` still work.

The model name, vector dimension, and stored-vector normalization policy are
recorded in the archive. Both built-in embedders use L2 normalization. Search
uses the recorded model, so CLI machines that search a MiniLM archive need
`vera-doc[ml]`, or `vera-doc[onnx]` plus a MiniLM ONNX snapshot
(`VERA_ONNX_MINILM_HOME`, `app:dev`'s vendored graph, or the graph the Windows
installer vendors). MiniLM runs on ONNX Runtime when a graph is present and
falls back to Sentence Transformers otherwise, so `vera-doc[ml]` alone is
enough on the CLI. The packaged desktop sidecar already includes ONNX Runtime
and the pinned graph, so it never loads Sentence Transformers.

Prefer `provider:model-id` specs. An unrecognized provider or model raises an
error at convert time instead of silently falling back to hashing. Third-party
plugins can register providers under the Python entry-point group
`vera.embedders`, with optional `vera.embedder_descriptors` metadata for
schema-driven Convert controls (`describe_embedding_providers` in the
sidecar). From Python, pass a custom `embedding_function`
to `vera_ingest.convert`, call `vera_doc.register_embedder`, or pass
`embedder_options={...}` / CLI `--embedder-option KEY=VALUE` for
provider-owned settings advertised by the provider's Options dataclass.
Advertised integer bounds are enforced (hashing `dimension` is 8–4096). See
[Creating an embedding provider plugin](creating-an-embedding-provider.md).
Prefer environment variables for API keys (`capabilities.credential_env` /
`preflight_embedder`); do not put secrets in Options. Desktop Convert calls
`preflight_embedder` before writing an archive. CLI `vera convert` and
`vera_ingest.convert()` do not call `preflight_embedder`; they resolve the
embedder with `get_embedder`, so missing credential env vars surface when
the factory runs. Convert-time knobs such
as `batch_size` use `scope: convert` so search can resolve
`get_embedder(stored_model_name)` with defaults.

### Official OpenAI embeddings

`vera` and the desktop app bundle [`vera-embed-openai`](packages/vera-embed-openai.md).
Hashing remains the default. Set `OPENAI_API_KEY` (desktop: **File > Settings
→ Embeddings**). A missing key makes `vera convert --json` / `vera search --json`
exit 1 with `{"ok": false, "error": "..."}` instead of a traceback:

```bash
set OPENAI_API_KEY=...
vera convert "input.pdf" --model openai:text-embedding-3-small \
  --embedder-option batch_size=64
```

The plugin records the full spec (for example
`openai:text-embedding-3-small`) as `model_name`, so later semantic searches
load the matching provider.

**Archives converted with a hosted embedder are not portable for semantic or
hybrid search.** Search resolves `get_embedder(stored_model_name)`, so a
recipient needs their own `OPENAI_API_KEY` and a reachable API. Keyword search
still works. Corpus search reports `skipped_semantic_model_groups` when the
query embedder cannot load.

OpenAI conversion bills per request. Desktop Convert Cancel does not interrupt
an in-flight embeddings HTTP batch; conversion checks cancellation after
`embed()` returns.

Optional `OPENAI_BASE_URL` (default `https://api.openai.com/v1`) points at
Azure, OpenRouter, or a local OpenAI-compatible server. Two archives can then
record the same `openai:<model-id>` while holding vectors from different
models; search cannot detect that. A separate `openai-compatible` provider
with a required explicit endpoint is out of scope.

Voyage and Ollama are not bundled. They need a query-versus-document hint on
`EmbeddingFunction` (`input_type` / `search_document:` prefixes); convert and
search share one `embed(texts)` today. See
[Creating an embedding provider plugin](creating-an-embedding-provider.md)
for the Options + descriptor authoring model.

Claude is an LLM rather than an embedding provider: Anthropic's Claude API has
no embeddings endpoint. A Claude application can use a separate provider such
as Voyage AI for retrieval embeddings, exposed through a plugin spec like
`voyage:voyage-3`.

## Chunking options

Chunking defaults are owned by each ingest pipeline. The default PyMuPDF
pipeline defaults to:

- `--chunk-size 500`
- `--overlap 75`

Legacy aliases are forwarded only when the selected pipeline advertises those
fields. Example for PyMuPDF:

```bash
vera convert "input.pdf" --chunk-size 700 --overlap 100
```

Equivalent provider-owned form (wins over the aliases):

```bash
vera convert "input.pdf" \
  --pipeline-option chunk_size=700 \
  --pipeline-option overlap=100
```

With PyMuPDF, chunks never span pages, preserving page-precise citations.
Larger chunks carry more context but may reduce retrieval precision; smaller
chunks are more specific but may separate related clauses. Sliding-window
helpers clamp overlap to `chunk_size - 1` so carry never overruns, even when
PyMuPDF's advertised overlap maximum (1000) is larger than the selected
`chunk_size`. Evaluate changes against a representative query set before
adopting non-default values.

## Pipeline options

Shared conversion accepts an opaque `pipeline_options` mapping. Each installed
pipeline owns typed defaults, validation, and a descriptor of supported fields.
Integer options are rejected when they fall outside the advertised `minimum`
and `maximum` (PyMuPDF/Docling `chunk_size` is 100–3000). `vera convert`
exposes that mapping as repeatable `--pipeline-option KEY=VALUE` flags. Digit-only
tokens become ints and boolean words become bools; dotted tokens such as `3.10`
stay strings and are not parsed as floats. Typed `from_mapping` validation then
checks each key.

```bash
vera convert "input.pdf" --parser pymupdf \
  --pipeline-option chunk_size=500 \
  --pipeline-option overlap=75 \
  --pipeline-option ocr_mode=auto
```

Compatibility aliases (`--chunk-size`, `--overlap`, `--ocr`, `--ocr-language`,
`--ocr-dpi`) still work for pipelines that accept them. Descriptor fields and
OCR engine determine which aliases are forwarded: Docling does **not** receive
`overlap`, `ocr_dpi`, `ocr_download`, or the Tesseract `--ocr-language` /
`ocr_language` alias. Explicit `--pipeline-option` / `pipeline_options` always
override aliases for the same key.

| Pipeline | Defaults | Notes |
| --- | --- | --- |
| PyMuPDF (`pymupdf`) | `chunk_size=500` words, `overlap=75` words, `ocr_mode=auto`, `ocr_language=eng`, `ocr_dpi=300`, `ocr_download=false` | Sliding-window chunks of whitespace-split words (`str.split()`, not characters or LLM subword tokens); Tesseract OCR; language picker lists bundled/downloadable codes |
| Markdown (`markdown`) | `chunk_size=500` words, `overlap=75` words | Bundled in `vera-ingest`. ATX/Setext headings, lists, fenced code, GFM tables; heading-aware sliding windows. Citations use heading paths and `text_span` locators, not PDF page boxes. Silently ignores OCR keys (`ocr_mode`, `ocr_language`, `ocr_dpi`, `ocr_download`) so a mixed PDF+Markdown directory convert can reuse one `pipeline_options` bag |
| OOXML (`ooxml`) | `chunk_size=500` words, `overlap=75` words, `rows_per_chunk=40`, `include_notes=true` | Default for `.docx`, `.pptx`, and `.xlsx`. Ships in the CLI and the desktop app. Word stores a Markdown preview with `text_span` highlights. PowerPoint and Excel store native JSON previews with `slide` and `sheet_range` locators. Ignores OCR keys. See [`vera-ingest-ooxml`](packages/vera-ingest-ooxml.md) |
| Docling (`docling`) | `chunk_size=500` whitespace tokens, `ocr_mode=auto`, `ocr_language=en`, `pdf_backend=docling_parse` | Optional higher-fidelity path for PDF, DOCX, PPTX, XLSX, and HTML (`.htm`). Pass `--parser docling`. No `overlap` / `ocr_dpi` / Tesseract `--ocr-language` aliases; RapidOCR and auto page recovery / `pypdfium2` fallback apply to **PDFs only**. The desktop app runs it only through a [separate Python environment](desktop-app-getting-started.md#separate-python-environment) |

Discover descriptors from Python with `describe_ingest_pipeline` /
`list_ingest_pipeline_descriptors`, or from the desktop sidecar action
`describe_ingest_pipelines`.

## Ingest pipelines

`--parser` accepts an ingest pipeline spec `provider[:variant]`. The default
provider is `pymupdf` (from `vera-ingest-pymupdf`, installed with the CLI and
desktop app):

```bash
vera convert "input.pdf" --parser pymupdf
```

Install the official Docling extra for layout-aware HybridChunker output.
The package depends on Docling's `rapidocr` extra so RapidOCR and
`onnxruntime` are available for OCR:

```bash
pip install "vera[docling]>=0.3.0"
# or from a checkout:
uv sync --extra docling
# or: python -m pip install vera-ingest-docling
vera convert "input.pdf" --parser docling
vera convert "memo.docx" --parser docling
vera convert "notes.html"
vera convert "input.pdf" --parser docling:hybrid
```

Unknown pipeline names fail before parsing with an install-the-plugin message;
VERA never silently falls back to PyMuPDF. The packaged desktop app bundles
PyMuPDF and OpenAI embeddings in one sidecar; Docling is a CLI extra. Extra
pip plugins install into the same environment (`python -m pip install` or
`python -m pip install -e <clone>`).
The desktop Convert view persists `embedder_options` / `embedder_configs` and
gates conversion on `preflight_embedder` so an archive is never written with a
model Search cannot resolve. CLI convert still rejects unknown `--model` /
`--parser` values before parsing, but it does not call `preflight_embedder`.
Embedder `credential_env` secrets stay in the environment, not
Options. OpenAI embeddings ship as `vera-embed-openai`; Voyage and Ollama
do not.
On Docling **PDF** memory errors
(`bad_alloc`), VERA retries failed pages with a fresh converter and falls back
to the `pypdfium2` PDF backend when needed (whole document, then page batches
if that still raises); conversion rejects only when that
recovery is exhausted. Office/HTML conversions skip PDF recovery. Force the low-memory backend with
`--pipeline-option pdf_backend=pypdfium2`. Docling's descriptor advertises
`chunk_size` (HybridChunker limit in whitespace-split words), `ocr_mode`, `ocr_language`, and
`pdf_backend` — legacy `--overlap`, `--ocr-dpi`, `--ocr-allow-download`, and
the Tesseract `--ocr-language` alias are not forwarded.

Docling's `ocr_language` expects a **RapidOCR-native** code (for example
`en`, `fr`, `cyrillic`); VERA does not translate Tesseract-style codes for
it, so PyMuPDF's `eng` is not a valid value here. The shared `--ocr-language`
CLI default (`eng`) is a Tesseract/PyMuPDF alias and is **not** forwarded to
Docling, so `convert(..., parser="docling")` and `vera convert --parser docling`
resolve OCR language to Docling's own default `en`. To use another RapidOCR
code, pass `--pipeline-option ocr_language=fr` (or `pipeline_options=`).
Docling layout models run without `torch.compile` (so Windows does not need
Visual Studio's `cl.exe`).

First Docling conversion may download layout model artifacts from Hugging
Face. RapidOCR ONNX weights ship with `docling[rapidocr]` (VERA pins those
paths even when `DOCLING_ARTIFACTS_PATH` is set). An **empty or incomplete**
artifacts directory is not treated as offline — VERA lets Hugging Face
download or resume, and keeps Hub files under that cache via `HF_HOME`.
Stopping mid-download does not abort Hugging Face immediately; the next
run resumes. The first prefetch is about 380 MB (Heron ONNX plus TableFormer
accurate). The desktop app does not run `prepare_docling` or bundle Docling; use
`vera convert --parser docling` after installing `vera[docling]`, or choose
that environment under **Settings → Plugins → Separate Python environment**. Set `DOCLING_ARTIFACTS_PATH` for a local
layout-model cache. Convert uses that ONNX layout engine instead of downloading a
second Transformers Heron snapshot and TableFormer fast. In CLI runs,
sidecar Hub progress appears as tqdm on stderr. After the cache is ready the
converter initializes. The Convert UI is
schema-driven: the sidecar
`describe_ingest_pipelines` action supplies descriptors, and
`InputsForm` renders them with React JSON Schema Form under
**Ingest pipeline**. For PyMuPDF, **OCR language**
is a text field when the pipeline allows a custom code such as `eng+spa`.

## Storing the original source

The original source file is stored by default, enabling later export and document
viewing. To omit it:

```bash
vera convert "input.pdf" --store-original false
```

An archive created this way remains searchable, but:

- `vera export` cannot restore the source;
- validation reports the missing original document as a warning;
- viewers cannot obtain the original source from the archive.

## Per-file user manifest

An ingest plugin can emit a user manifest on `IngestResult.user_manifest`. Convert
stores that JSON object on the archive header as `archive_metadata.user_manifest`
and sets `embed_verified` to true. When a field card has `embed: true`, convert
appends `name: value` to the text it embeds unless that line is already present,
so the flag is applied here instead of only by plugin convention.
Plansheet writes one field card per declared field: `name`, `kind`, `scope`
(`document`, `sheet`, or `region`), `embed`, and `hint`. A field may also
carry `location` with optional `page_number`, `bbox`, `page_width`,
`page_height`, and `block_id`. A manifest that still lists `regions` is read
as those fields. Chat reads this map from the archive when it builds the
system message. Archives converted before the map existed can be filled later
with `backfill_user_manifest` without rewriting chunks or embeddings. A
backfilled card that declared `embed: true` is stored as `embed: false` with
`declared_embed: true`, and the map records `backfilled: true` and
`embed_verified: false`, because those vectors were not rebuilt.

Plansheet also nests extracted document fields under `document` and sheet fields
under `sheet` on each chunk. Older archives keep highlight geometry on chunk
`regions`. New field cards carry that geometry as optional location on the
field, and readers still accept the stored `regions` array. Filters accept
both the older flat keys and dotted paths such as `document.lot_acres` and
`document.lot_acres.gte`.

## Verify conversion

After conversion:

```bash
vera inspect "output.vera" --json
vera validate "output.vera" --json
```

Inspect confirms the source, page and chunk counts, parser, and embedding
model. Use `--json` to read the pipeline `ocr` diagnostics bag (OCR pages or
Docling recovery); text-mode inspect omits it. Validate checks SQLite
integrity, required tables and metadata, embedding counts, FTS consistency,
and the stored source document.

## Python equivalent

```python
from vera_ingest import convert

path = convert(
    "input.pdf",
    "output.vera",
    parser="pymupdf",
    pipeline_options={"chunk_size": 700, "ocr_mode": "force"},
    model="hashing",
    metadata={"company": "GRID", "source_id": "src_aaa"},
    # embedder_options={"device": "cpu"},
    # Compatibility aliases (forwarded when the pipeline advertises them):
    # chunk_size=500, overlap=75, ocr_mode="auto", ocr_language="eng",
)
print(path)

convert("notes.md", "notes.vera", model="hashing")
```

New callers should pass `parser`, `pipeline_options`, and embedder settings
(`model` / `embedding_function` / `embedder_options`). Pipelines receive a thin
`IngestRequest` whose `pipeline_options` dict carries provider-owned settings.
The legacy kwargs remain compatibility aliases. Omitted aliases mean the
pipeline's own default; the CLI still passes its argparse defaults. See
[Python API](python-api.md)
for more.
