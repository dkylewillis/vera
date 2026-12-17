# Changelog

Notable changes to VERA software, CLI, and Python APIs.

**0.4.0 versions the packages, CLI, and desktop app.** The `.vera` archive
format remains **0.2**. Existing archives are compatible; you do not need to
reconvert files created with 0.2 tooling in order to search or inspect them.

## [Unreleased]

### Added

- **Settings → Diagnostics → Include prerelease updates** lets installed Windows builds offer prerelease versions on the next check. Update checks show download progress, then ask you to restart when the download finishes.
- The desktop library panel summarizes documents, pages, and index coverage, and labels pipeline settings under **Ingestion pipeline inputs**.

### Fixed

- Library sync treats archives built by the retired `plansheet` pipeline as the `vision` pipeline, and saving unchanged folder inputs no longer stamps a new options fingerprint. A background sync that holds conversions keeps those files in `.vera/state.json`. Library health labels already-searchable files as **ready to reconvert**.

## [0.4.0] — 2026-12-13

Software, CLI, and Python APIs are **0.4.0**. The `.vera` archive format
remains **0.2**. Archives from 0.3.x stay compatible.

### Highlights

- Managed libraries keep archives, the collection index, and a 30-day trash
  under a hidden `.vera/` folder, and stay in sync when files change.
- Word, PowerPoint, and Excel convert with the bundled `ooxml` pipeline.
  `vera convert manual.pdf` writes `manual.pdf.vera`.
- **Allow cloud agents** replaces **ChatGPT Bridge**. A signed-in cloud
  assistant uses the libraries shared from the open desktop app.
- **Settings → Plugins** installs pure-Python ingest wheels. Docling and
  other pipelines the installer does not include run in a separate Python
  environment you choose.
- Chat modes, slash commands, and `vera filter` cover a complete set of
  records. A library can assign a different PDF pipeline to folders such as
  drawing sets.
- Installed Windows builds update from GitHub Releases. **Help > Check for
  updates** reads `latest.yml` published with the installer.

### Added

- Plansheet extract inputs nest under a document. Document-level fields are
  copied onto every chunk in the set. Sheet entries under that document carry
  their own fields and regions, and sheet-level fields are copied onto the
  chunks from that sheet. A region-level field stays on its region.
- Ingest plugins may set chunk metadata `parent` to group citations. The
  pipeline guide defines that key. Chat keeps the string on the citation,
  and the activity list folds citations that share it under one heading.
  Citations without it stay single rows.
- Desktop Convert renders plugin inputs with React JSON Schema Form. A
  plugin that publishes an inputs schema, including vision settings and
  extract field cards, is drawn from that schema. Pipelines can advertise
  `extraction_supported`, `extraction_regions_supported`,
  `extraction_preview_supported`, and optional `extraction_templates` on
  `PipelineDescriptor`, plus a `preview_extraction` hook for
  `preview_ingest_extraction`. Plansheet uses this path with no automatic
  default and advertises its `construction` template (`project_type`, `city`,
  `lot_acres`, `building_sqft`, all `embed` false). Choosing a pipeline loads
  that pipeline's saved template when one exists, and otherwise the plugin
  template. **Load template** and **Save template** read and write that one
  JSON file. The plugin template is left unchanged. `--where` accepts
  `field.gte` and `field.lte` for numeric metadata.
- Chat modes and slash commands can pre-fill tool arguments. A mode file
  line such as `search.where: {"record_type": "detail"}` is applied before
  the tool runs, and the model cannot remove it. `search` and `filter`
  decide which chunks satisfy a bound `where`; earlier evidence and the
  final citations stay inside that binding. Slash commands are Markdown
  files in `userData/commands` (**File → Chat Commands Folder…**). A
  command uses the same frontmatter for one message, and `{{ input }}` is
  the rest of the message with the `/name` token removed. Typing `/`
  lists commands wherever the cursor is in the composer.
- Desktop library setup can assign PDF pipelines to folders before the first
  conversion. When more than one PDF pipeline is installed, **Different
  folders use a different pipeline** adds paths or patterns such as
  `Projects/*/Plans`. Folders left off the list keep the library choice, and
  **Use default** still starts with PyMuPDF.
- Desktop **Layout report**. Right-click a converted document to write a
  vera-lab HTML file into the folder from **Settings → Layout lab** and open
  it. The packaged app includes vera-lab. Reports keep the archive's own
  folders so two files with the same name stay apart, and rasterize at most
  200 pages.
- Desktop chat modes can call `filter` to list every record of one type. Each
  row is registered as a citation. Ask, Research, and Summarize tell the model
  to use it for a complete set and to keep `search` for lookups.
- `vera filter PATH [--type TYPE]` lists every chunk of one `record_type` from
  a `.vera` file or a directory, with the file, sheet, page, and highlight box.
  Omit `--type` to list the types present. MCP `vera_filter` matches the
  command. The list is complete and unranked. Plansheet archives written after
  this change store `record_type`, `record_label`, and `cd_description` on each
  region chunk.
- Agent access library names. Each shared folder can have a short name, and
  Desktop and cloud agents pass `library` plus a relative path. `vera_library_info`
  returns those names in `libraries`. Unrestricted `vera mcp` is unchanged.
- Ingest pipelines can advertise `capabilities.requires_api_key` and
  `credential_env`. Desktop Convert calls `preflight_ingest_pipeline` and
  copies a personal AI-provider key (for example OpenRouter) into that
  environment variable for the sidecar. Construction drawing sets use the
  external `vera-ingest-vision` package (`--parser vision`,
  `OPENROUTER_API_KEY`), not a package in this repository. `plansheet` is the previous name.
- Desktop **Settings → Plugins** installs pure-Python ingest pipeline wheels
  (`py3-none-any`, `vera.ingest_pipelines` entry point) into the packaged app,
  lists them with any import error, and removes them. Plugins unpack into
  `plugins/` under the app's user data folder; the sidecar and CLI discover
  them through `VERA_PLUGIN_DIRS`.
- Separate Python environment for pipelines VERA does not include. Point
  `VERA_PIPELINE_PYTHON` at a virtual environment folder or Python executable
  that has `vera` and the pipeline installed, or pick the folder under
  Desktop **Settings → Plugins → Separate Python environment**. VERA lists the
  pipelines that environment adds and converts each such file in a child
  process there, with progress and cancel. This is how the desktop app runs
  Docling (`pip install "vera[docling]" "vera-doc[onnx]"` into that environment). Those
  pipelines are used only when named, never by file extension. New
  `vera_ingest` exports: `external_pipeline_status`, `external_pipeline_python`,
  `is_external_pipeline`, `prefer_external_pipelines`, `ExternalPipelineError`.
- Per-folder pipelines in managed libraries. `vera library pipeline` stores
  folder rules in `.vera/library.json`. Sync reconverts files whose pipeline
  changed, with `"reason": "pipeline"`. Saving a rule's pipeline options
  records a fingerprint, and the next sync reconverts the files that rule
  covers. A rule that already had options and was synced before fingerprints
  is left alone until the rule is saved again. When a plugin adds a second
  PDF pipeline, Desktop asks which one to use as a folder becomes a library.
  The right pane then shows that library or folder: the pipeline PDFs use,
  its inputs, and, on the library itself, the embedding model. Changing the
  embedding model reconverts the library. **Conversion settings…** opens
  that pane. A document that is already open stays up; **Library** in the
  viewer switches to the pane.

### Changed

- The external vision ingest plugin is `vera-ingest-vision` (`--parser vision`). It uses an LLM to find layout features and fill custom metadata. `plansheet` remains an alias for saved library rules and older archives. The construction plan set stays the template that ships today.
- Desktop Convert shows MiniLM **Device** only when this computer can run that model on a GPU, and then as a CPU or GPU choice. A CPU-only install leaves the control out and keeps using the CPU. The CLI still accepts `--embedder-option device=`.
- Loose archives beside a source keep the source file name. `vera convert manual.pdf` writes `manual.pdf.vera`, so a Word file and a PDF with the same stem no longer collide. An older `manual.vera` whose stored source name matches, or whose hash matches when that name is missing, is renamed onto the new path and reported in `renamed_existing`. An explicit output path is unchanged.
- Desktop **Agent access** is three steps: choose folders, answer
  **Where does your AI run?**, and connect. **In the cloud** (ChatGPT, Claude, Grok on
  the web, desktop, or phone) is the default and shows **Sign in**, **Get Agent Access**, or **Allow cloud
  agents** with the connector URL. **On this computer** asks for **Claude
  Desktop**, **Cursor**, **VS Code**, or **Other** and shows one snippet.
  Adding the first folder turns local access on, and removing the last folder
  turns it off. Turning on **Allow cloud agents** also starts local sharing,
  which the relay needs. The HTTP and stdio snippets and
  **Reset connection key** (formerly **Rotate token**) sit under **Advanced**.
  **Manage computers** appears when more than one computer is connected.
- Desktop **Settings** is reorganized for first-time users. It opens on an
  **Overview** of what is ready, groups sections in a sidebar with a
  **Search settings** box, and saves changes as you make them (**Done**
  replaces **Save & Close** and **Cancel**). **LLM Providers** is now
  **AI providers**, with a **Chat model** picker, providers grouped by
  where they run, **Get a key** and download links, and temperature,
  **Context tokens**, and base URL under **Advanced options**. Diagnostics
  adds **Check for updates**.
- Desktop settings and setup text call the LLM feature **Chat** instead of
  **Ask**, so it is not confused with the **Ask** chat mode. The provider
  that every chat mode uses shows **Default** instead of **Used for Ask**,
  and its picker is **Chat model**. VERA Pro is listed first in the composer
  model menu and the **Chat model** picker. When OpenRouter rejects the saved
  VERA Pro key, VERA asks the account for a new one and retries that chat or
  model list once.
- **File → Chat Modes Folder…** replaces **Answer Modes Folder…**. The mode
  picker heading is **Chat mode**.
- Desktop model lists load on their own. Saving a provider key or connecting
  to Ollama or LM Studio fetches the models and makes one the chat default when none is
  chosen. Lists older than an hour are checked again when Settings or the
  model list opens. The refresh button stays for an immediate check.
- Desktop library headers use one status chip. Orange **Needs attention**
  opens **Library health** with the files that failed and the action that
  fixes each one. A missing or out-of-date index stays neutral instead of
  looking like an error.

### Fixed

- Installed Windows builds can check for updates. The GitHub Release was
  missing `latest.yml`, so **Help > Check for updates** stopped with a 404.
  Tag builds publish `latest.yml` and the installer block map with the NSIS
  installer, including when that release already exists.
- The Windows release includes the cloud relay. The release gate fails when
  `VERA_PRO_RELAY_URL` is unset, so a GitHub installer no longer ships with
  cloud agents disconnected.
- Packaged Account sign-in keeps the VERA Pro settings written before
  electron-builder runs. The Windows installer step was regenerating
  `pro-cloud.json` without `VERA_PRO_SITE_URL`, `VERA_PRO_SUPABASE_URL`,
  `VERA_PRO_SUPABASE_ANON_KEY`, and `VERA_PRO_RELAY_URL`, so a release built
  on the CI machine shipped with Account disconnected.
- The chat composer keeps typed text off the model button. The input is at least two lines, with the model on the bottom row.
- Citations saved before a library moved its archives under `.vera/archives` open the document. Those citations still name `Sheet.pdf.vera` beside the source, which is no longer there, so the viewer was switching to the chunk tab. It now opens the source file that stayed in place.
- The first click on a citation opens that page. The viewer used to finish loading the PDF on page 1, so a second click was required to scroll.
- Desktop PDF viewer paints scanned pages encoded as JBIG2, JPEG2000, or CCITT. PDF.js 6 drops those images when `wasmUrl` is unset, so plan sheets opened as a blank page.
- **Save as Markdown** keeps going when an answer contains a character UTF-8 cannot store. The character is replaced, and the file is written.
- Desktop **Context tokens** values are kept when settings are saved.
- Desktop model listing for **VERA Pro** uses the Pro key instead of a
  personal OpenRouter key.
- Desktop relay responses larger than 64 KB, including stored figures, stay
  intact. The desktop accepts the 64-bit WebSocket length and splits each
  response into chunks of at most 32 KB.
- Folder convert and library sync skip Microsoft Office lock files (`~$…`),
  the temporary files Excel, Word, and PowerPoint create beside an open
  document. Those files no longer fail conversion with permission denied.

### Removed

- Desktop **ChatGPT Bridge** and the OpenAI Secure MCP Tunnel supervisor.
  Cloud assistants use **Allow cloud agents** and the VERA Pro relay. Local
  **Agent access** and unrestricted `vera mcp` stay.

### Added

- The desktop status bar names the computer cloud agents are using. Select it
  to open **Agent access** and switch computers. It stays hidden while cloud
  agents are off.
- Desktop Ask accepts dropped documents as chat context. Files that fit the
  provider window are read in full; larger files stay searchable. Follow-up
  questions reuse earlier evidence, and a mode can set `search_policy` or a
  `tools` allowlist. Ask can write a Markdown report, and **Save as Markdown**
  on any answer adds citation footnotes. **LLM Providers** has an optional
  **Context tokens** setting that sizes those budgets. Attached-file passages
  are cited as `[A#]` with fixed numbers for the chat, and their citations
  open the stored original in the viewer.
- Converting one file from Explorer opens Document Info for the new archive.
  The Convert view still opens when a file fails.
- Word parts left out of search by design (headers, footers, footnotes,
  endnotes, comments, content controls, text boxes, embedded documents, and
  charts) are now one plain note, stored as `ingest_notes`, instead of a
  warning. Document Info shows it under **Not searched**. `vera convert --json`
  and the batch report return it as `notes`. `ingest_warnings` and the Convert
  summary's **with warnings** count are kept for content that could not be
  read, such as an unreadable table.
- Desktop Explorer gives PDF, Markdown, Word, PowerPoint, and Excel each a
  Lucide icon and its own color. A `.vera` file with no source beside it
  keeps the VERA mark. Converted documents show a green dot; files that are
  not converted yet show a grey dot, and the folder count badge is grey until
  a conversion is running. File checkboxes appear on hover in place of the
  icon, and on every file once two or more are selected, with an
  **N selected** · **Clear** line at the bottom of Explorer. Clicking empty
  Explorer space clears the library as well, and Chat reads **No documents
  selected** with a prompt to choose documents or attach a file; attaching
  stays available in that state.
- Desktop: search several libraries at once. Ctrl/Cmd+click library names in
  Explorer to add them to the Search/Ask scope; each library is searched with
  its own index and the results are merged into one ranked list.
- Word convert keeps going when one part cannot be read. A single unreadable
  table or paragraph is stored as `ingest_warnings` and counted in the Convert
  summary as warnings. A corrupt, encrypted, or empty file still fails.
- Office ingest. `vera convert` and the desktop app convert `.docx`, `.pptx`,
  and `.xlsx` with the `ooxml` pipeline (`python-docx`, `python-pptx`,
  `openpyxl`). Word highlights a stored Markdown preview. PowerPoint and
  Excel highlight native slide and sheet previews (`slide` and `sheet_range`
  regions). `--parser docling` remains the optional higher-fidelity path.
- Managed libraries. `vera library init` creates a hidden `.vera/` folder that
  mirrors source documents under `archives/`, keeps the collection index at
  `index/`, and holds deleted archives in `trash/` for 30 days. `vera library
  sync` converts new or changed files, moves renamed archives, and pauses
  trash when a folder is unreachable or a mass delete is detected. Search of
  a managed library returns `source_path` and scopes a subfolder to that
  path. MCP adds read-only `vera_library_status`. The desktop app creates a
  managed library when a folder is added, syncs on file changes and on a
  timer, and can restore trash or copy one archive out.
- VERA Pro **Allow cloud agents** connects Desktop to one OAuth-protected
  relay URL. Cloud assistants sign in with the VERA account. The relay checks
  the subscription and forwards MCP traffic to the open desktop app.
  `VERA_PRO_RELAY_URL` is the relay origin. `vera mcp` stays unrestricted.
  Several signed-in computers can stay connected. **Automatic** keeps the
  current computer until it goes offline, then uses the most recently
  connected one. **Use this computer** pins one computer and does not fall
  back while it is offline. `vera_library_info` includes `computer`.
- Desktop **Settings → Agent access** runs one loopback MCP service
  (`mcp-service`) for the shared library folders. Local agents connect over
  HTTP with a bearer token, or through `mcp-connect` when they can only launch
  a subprocess. `vera mcp` stays unrestricted and is not routed through the
  service. A restricted policy accepts `library_roots` and still accepts a
  single `library_root`.
- Desktop Convert defaults to local MiniLM
  (`sentence-transformers:all-MiniLM-L6-v2`). Hashing stays in the dropdown.
  CLI `vera convert` still defaults to hashing.
- VERA Pro account sign-in (`vera://auth/callback`) and a subscription Ask
  provider whose OpenRouter key is stored apart from a personal OpenRouter key.
  Ask with no provider offers **Use VERA Pro** and **Add your own provider**.
- Installed Windows builds check GitHub Releases for updates. **Help > Check
  for updates** checks on demand. Azure Trusted Signing is used when the
  release environment supplies the `AZURE_SIGN_*` credentials, and it signs
  `.exe` and `.dll` files, including the bundled sidecar.
- `vera search --pretty` prints readable context with headings, source/page
  citations, complete matches, neighboring chunks, corpus archive paths, and
  requested figure captions. MCP `vera_search` and `vera_corpus_search` accept
  `pretty: true` and add the same rendering as a top-level `context` field while
  preserving structured results.
- Windows installer registers `.vera` archives. Double-click, a second-instance
  argv, or **File > Open...** reuses the running window
  (`requestSingleInstanceLock`) and opens the archive as a standalone document
  (`preserveLibrary: false`), which clears the saved active library.
  **File > Add Library...** adds or activates a library. Explorer preview
  keeps the current library scope.
- Desktop Explorer selects a library subfolder to limit Search and Ask to
  that folder and its subfolders, using the library's index. Adding a library
  inside another library (or around one) asks first and offers
  **Search this folder** to search it in the existing library instead.
- A fresh library index built without include patterns now serves a narrower
  `--include` / `includes` search (for example one subfolder) instead of
  falling back to per-file search; `index.used` stays true and the filter is
  applied before `top_k`.
- Desktop Explorer **Convert** (library, folder, subfolder, or unconverted
  files) converts new files immediately with saved settings, skips
  up-to-date archives, reuses the library's existing embedding model, and
  opens the Convert view only when a file fails. **Convert with options…**
  opens the Convert view first. The footer conversion status has a Stop button.
- The desktop Convert view is simpler: **What to convert** (Add files… /
  Choose folder…) and Convert, with overwrite, subfolders,
  **Include a copy of the original file** (formerly the PDF-only "keep
  original" wording, which also applies to Markdown), the **Search model** dropdown, pipeline,
  OCR, and the convert log under a collapsed **Advanced** section. Results show
  converted, up-to-date, and failed counts with expandable details. Convert
  warns when the selected model differs from the target library's model.

- Desktop Explorer separates **Libraries** from plain **Folders**. **File >
  Add Library...** (`Ctrl/Cmd+Shift+O`) adds an indexed Search/Ask library;
  **File > Open Folder...** browses a folder of mixed files without an index
  badge or active-library scope (check its `.vera` files to search them, or
  choose **Make this a library**). Folders saved before this change reopen as
  libraries (`vera.libraryPaths`). Explorer now shows nested subfolders as a
  collapsible tree, shows a source and the `.vera` converted from it as one
  document row, and marks unconverted sources with a muted name and a dot.
  Folders and subfolders with unconverted sources show a sync-arrow badge
  with their count that converts them with the saved settings and spins while
  that folder converts.
- Desktop **File > Settings → ChatGPT Bridge** (developer-mode PoC) supervises
  OpenAI Secure MCP Tunnel against one approved library via
  `vera-sidecar mcp-bridge` and a fail-closed policy file.
- Local VERA plugin (`plugins/vera`) plus the repo marketplace
  (`.agents/plugins/marketplace.json`) for Codex / ChatGPT desktop: stdio
  `vera-mcp`, the portable `vera-search` skill, compact search output
  (`output: "compact"`), and the source viewer (`vera_show_sources` /
  `vera_source_page`). The desktop ChatGPT Bridge remains a separate remote
  connection.

### Changed

- The desktop default embedding model is now MiniLM
  (`sentence-transformers:all-MiniLM-L6-v2`, `DEFAULT_EMBEDDING_MODEL`)
  instead of `hashing`. Saved settings keep their model; the CLI default is
  still `hashing`.

### Fixed

- Desktop PDF conversion no longer fails with "Not a supported source file
  (.markdown, .md)" after the Markdown pipeline was chosen in the pipeline
  dropdown or left selected by reconverting a Markdown archive. The dropdown
  lists only PDF pipelines, and PDF runs fall back to an installed PDF
  pipeline with its own saved options.
- Directory and selected-file batch convert refuse same-stem sources that would
  write the same `.vera` path (`manual.pdf` and `manual.md` → `manual.vera`).
  Previously both were reported as converted while the later file silently
  overwrote the earlier archive.
- Desktop PDF viewer uses `pdfjs-dist` 6.2.108 with `enableScripting: false`,
  so a malicious PDF cannot run JavaScript in the viewer
  ([CVE-2026-16633](https://github.com/advisories/GHSA-hq66-cqwq-w95j)).
- Lockfile Pillow is 12.3.0 or newer, closing an out-of-bounds read on
  crafted McIdas AREA images
  ([CVE-2026-54058](https://github.com/advisories/GHSA-62p4-gmf7-7g93)).

## [0.3.2] — 2026-09-11

### Changed

- The PDF toolbar no longer shows a Passage/Figure color legend next to
  Download, and the extra ⋮ overflow menu is gone. First/last page remain on
  Home/End and the thumbnail rail.

- The desktop PDF viewer uses Mozilla-style dark chrome (the same PDF.js look
  as ChatGPT's viewer): a hamburger-toggled page thumbnail rail, compact page
  and zoom chips, a page-fit control, group dividers, and download / print.
  Citation and figure highlight overlays are unchanged.
  Rotate counterclockwise turns the page and those overlays together.

- The CLI is published on PyPI as [`vera`](https://pypi.org/project/vera/).
  Install with `pip install vera` (extras `vera[mcp]` and `vera[docling]`).
  `pip install vera-cli` remains a compatibility alias that depends on `vera`.
  The Python import is still `vera_cli`.

### Fixed

- Desktop **Reconvert…** now writes to the clicked `.vera` archive. Previously
  Convert always used `source.with_suffix(".vera")`, so a renamed archive or
  `vera convert report.pdf project-alpha.vera` left the clicked file stale and
  could overwrite a same-stem sibling archive.
- Desktop PDF **Fit page** sizes against the canvas client box and fits the
  page that occupies the most of the well, then pads the canvas so that page
  is centered below the viewer header and PDF toolbar.

- `vera get` / MCP `vera_get_chunk` JSON locators (`ok`, `file`, `path`) are
  applied after chunk metadata so caller tags cannot spoof a failed get or
  attribute a chunk to another archive. Convert `--metadata` now rejects
  `file`, `path`, `ok`, and `error`. Existing archives that already stored
  those keys still return the opened archive path.

- Desktop Explorer double-click preview of Markdown sources now opens the
  source viewer (it previously returned before loading `.md` files).

- The Markdown source viewer strips a leading UTF-8 BOM before numbering
  lines, so `text_span` highlights stay aligned with ingest locators.

- Directory search `index.used` no longer reports a chunk-metadata fallback
  when `top_k` is 0. An attached index that can apply `--where` still reports
  `used: true` with an empty result list.

- Desktop Reconvert no longer prefills a Docling pipeline the Convert view
  cannot run. CLI-created Docling archives keep the current desktop pipeline
  (PyMuPDF or Markdown) instead of failing on convert.

### Added

- Desktop Ask answers render LaTeX with KaTeX (`$…$`, `$$…$$`, `\(`…`\)`,
  `\[`…`\]`) alongside GitHub-flavored Markdown, including while the
  response is still streaming.

- Convert `--metadata KEY=VALUE` stamps caller tags onto archive metadata and
  every chunk. Search `--where KEY=VALUE` filters stored metadata before
  `top_k` (AND across keys; comma-separated values are IN). Directory search
  and `vera index build` accept `--include PATTERN`. Chunk-only `where` keys
  that are not in the collection index fall back to per-file search with
  `index.used=false` and `chunk metadata filter not in collection index`.
  MCP `vera_search` / `vera_corpus_search` take the same `where` / `includes`
  arguments.

- `vera get FILE CHUNK_ID` fetches one stored chunk by id as citation-ready
  JSON (`ok`, locator fields, `chunk_id`, `text`, and the same citation keys
  as a search hit, without `score`). `--figures` and `--regions` match search
  enrichment. An unknown or whitespace-only id exits 1 with
  `{"ok": false, "error": "chunk not found: ..."}`. MCP `vera_get_chunk` returns
  the same object. Shared `vera_ingest.viewer.chunk_payload()` flattens a
  `ChunkRecord`; `result_payload()` layers retrieval scores on top.

- Markdown ingest: `vera convert notes.md` (and directory discovery of `.md` /
  `.markdown`) uses a bundled `markdown` pipeline in `vera-ingest`. Convert
  selects a pipeline from the file extension when `--parser` is omitted.
  Explicit `--parser pymupdf` on a Markdown file fails instead of silently
  switching. Search citations use heading paths and `text_span` locators;
  the original Markdown is stored for export and desktop preview. Explorer,
  Convert, and Reconvert treat PDFs and Markdown as convertible sources.

- Docling search-only ingest of DOCX, PPTX, XLSX, and HTML (plus `.htm`) when
  `vera-ingest-docling` is installed. Omit `--parser` to select Docling for
  those extensions; PDFs still default to PyMuPDF. Office/HTML conversion skips
  PDF layout models, RapidOCR, and `pypdfium2` page recovery. Search works;
  PDF-style highlight overlays are not produced for these types.

## [0.3.1] — 2026-08-24

### Added

- `vera figures FILE` lists stored figure metadata (captions, pages, bboxes,
  `asset_id`) and, with `--out-dir`, writes `{asset_id}.{ext}` image files and
  adds `path` to JSON. Missing or non-figure `--asset-id` values exit 1 with
  `{"ok": false, "error": "..."}`.
- MCP `vera_get_figure(file, asset_id)` returns native image content plus
  citation metadata. `vera_figures` and `vera_search(include_figures=...)`
  stay metadata-only.
- `vera_ingest.export_figures()` writes figure attachments under a directory
  with the same path-safety rules as `export_source_document()`.
- Official `vera-embed-openai` plugin: stdlib HTTPS client for
  `text-embedding-3-small`, `text-embedding-3-large`, and
  `text-embedding-ada-002`. `vera-cli` and `vera-app` depend on it the same
  way they depend on PyMuPDF; the frozen sidecar registers it via
  `ensure_registered()`. See [docs/packages/vera-embed-openai.md](docs/packages/vera-embed-openai.md).
- Desktop **Settings → Embeddings** stores `OPENAI_API_KEY` through the
  existing encrypted env-secret IPC. Convert presets include the two
  `text-embedding-3-*` models; hashing remains the default.
- Archives converted with a hosted embedder are not portable for semantic
  search: the recipient needs their own `OPENAI_API_KEY`. Keyword search
  still works.

### Changed

- `vera-mcp` depends on `mcp>=1.0,<2`. MCP Python SDK 2.x removed
  `mcp.server.fastmcp`; a fresh unbounded install could not start `vera mcp`.
  Install `vera-cli[mcp]`, not a bare `mcp` 2.x package.

- Packaged MiniLM uses ONNX Runtime instead of PyTorch / Sentence Transformers.
  Archive identity stays `sentence-transformers/all-MiniLM-L6-v2`. The installer
  vendors a VERA-exported fp32 graph (SHA256-pinned via `export_minilm_onnx.py`
  and `compare_minilm_onnx.py`). `app:dev` vendors the ONNX
  snapshot before launch. Sidecar
  freeze `--exclude-module`s Torch / Sentence Transformers even when the
  project venv has the `ml` extra; MiniLM export in release CI uses a throwaway
  venv.

- MiniLM selects its runtime by what is actually available: ONNX Runtime when a
  VERA-exported graph is present, Sentence Transformers otherwise. Installing
  the `onnx` extra no longer makes MiniLM fail when no graph is vendored, so
  `pip install "vera-doc[ml]"` is enough for MiniLM on the CLI and a checkout
  synced with `--extra onnx --extra ml` works without
  `VERA_ONNX_MINILM_HOME`. The packaged app and `app:dev` are unaffected —
  both vendor a graph and still never load Sentence Transformers.

### Fixed

- `vera convert --json` and `vera search --json` report OpenAI embedder
  failures (missing `OPENAI_API_KEY`, HTTP errors) as
  `{"ok": false, "error": "..."}` instead of an uncaught traceback.

## [0.3.0] — 2026-08

### Added

- Pluggable ingest pipelines through the `vera.ingest_pipelines` entry-point
  group and `register_ingest_pipeline()`. Select a pipeline with
  `vera convert --parser provider[:variant]` or `convert(..., parser=...)`.
- Provider-owned ingest settings via repeatable
  `vera convert --pipeline-option KEY=VALUE` and `pipeline_options=` on
  `IngestRequest`. Legacy flags (`--chunk-size`, `--overlap`, `--ocr`,
  `--ocr-language`, `--ocr-dpi`) remain compatibility aliases; descriptor
  fields and OCR engine control which aliases are forwarded. Tesseract
  `--ocr-language` (`eng`) is not forwarded to Docling/RapidOCR, which
  keeps its own default `en`.
- Pipeline descriptors for discovery and schema-driven UI:
  `describe_ingest_pipelines`, typed pipeline options, and the desktop
  Convert view's `PipelineConfigForm` / **Advanced pipeline options**.
- Official Docling converter (`vera-ingest-docling`) registering
  `docling` / `docling:hybrid`, with HybridChunker, RapidOCR, first-run
  model-download notes, and `pdf_backend` recovery on page-level memory
  errors (per-page retry, whole-document `pypdfium2`, then page-batch
  `pypdfium2`). RapidOCR uses the ONNX weights shipped with `docling[rapidocr]`
  even when `DOCLING_ARTIFACTS_PATH` only holds layout models. Install it with
  `vera-cli[docling]` or `uv sync --extra docling`. The 0.3.0 desktop app does
  not list or freeze this pipeline (Convert is PyMuPDF-only).
- Pluggable embedding providers through the `vera.embedders` entry-point
  group and `register_embedder()`. Model specs use `provider:model-id`
  (existing aliases still work).
- Provider-owned embedder settings via `--embedder-option KEY=VALUE` /
  `embedder_options=`, advertised through `EmbedderOptions` metadata and
  `describe_embedding_providers`.
- Embedder capability helpers: `vera.embedder_models` /
  `list_embedding_models`, `preflight_embedder`, and
  `capabilities.credential_env` (secrets stay in environment variables, not
  Options).
- Desktop Convert view: persist the selected embedding model separately from
  Chat; show installed provider suggestions; hashing and MiniLM presets.
- Packaged desktop app: one frozen sidecar with PyMuPDF, hashing, and
  Sentence Transformers. MiniLM (`all-MiniLM-L6-v2`) weights ship in the
  installer, so Local semantic conversion does not download those files on
  first use. Docling is not part of the 0.3.0 installer or Convert view;
  use `vera-cli[docling]` for that pipeline. There is no Settings → Python
  plugins page and no `vera_plugin_host`. Convert drives `EmbedderConfigForm`
  from descriptors, persists `embedder_configs`, and gates conversion on
  `preflight_embedder`. Search reports `skipped_semantic_model_groups` when a
  query embedder is unavailable. Hosted embedding providers were not part of
  0.3.0; OpenAI now ships as `vera-embed-openai` (see 0.3.1).
- Desktop convert timing log: sidecar stderr (including `elapsed_ms` convert
  steps) is teed to `userData/logs/sidecar.log` in both `app:dev`
  and packaged VERA. **File > Open convert log...**, Convert **Open log**, and
  **Settings → Diagnostics** open it. CLI `vera convert` still prints the same
  timing on stderr only.

- Typed `Citation` on search hits (`result.citation`) plus configurable hybrid
  `semantic_weight` / `keyword_weight` on `VeraDocument.search()`.
- Shared `vera_ingest.viewer.result_payload()` serializer for CLI, MCP, and
  desktop search JSON.
- Vectorized semantic scoring, batched attachment loads, and FTS writes that
  align `chunks_fts.rowid` with `chunks.rowid` (format 0.2 compatible; legacy
  archives fall back to deleting by `chunk_id` and to appending when another
  chunk already occupies the matching FTS rowid).
- `VeraDocument.iter_raw_chunks()` / `format_metadata()` for library indexing
  without private `VeraDocument` access.
- `vera ocr-languages list` and `vera ocr-languages download` for Tesseract
  language data used by the PyMuPDF pipeline (English is bundled; other
  languages are fetched into a local cache).
- `vera-lab` contributor layout lab (workspace `dev` extra only; not
  published to PyPI).

### Changed

- `EmbedderOptions` and `PipelineOptions` `from_mapping` reject integers
  outside advertised `minimum`/`maximum` (hashing `dimension` 8–4096,
  pipeline `chunk_size` 100–3000).
- Conversion writes a validated temporary sibling and publishes atomically.
  Empty (no searchable chunks) conversions fail with an OCR-oriented message.
  `vera convert --json` prints `{"ok": false, "error": "..."}` for those
  failures, a missing input path (exit 1), and an unknown `--parser` /
  `--model` (exit 2) instead of leaving stdout empty.
- Batch conversion skips an existing `.vera` only when it validates and its
  stored `source_file_hash` matches the current PDF, and reports malformed
  archives separately (`malformed_existing`).
- Default PDF pipeline lives in `vera-ingest-pymupdf` (PyMuPDF + pdfplumber +
  selective Tesseract OCR). `vera-ingest` is the provider-neutral registry
  and archive writer.
- PyMuPDF chunk size and overlap labels count whitespace-split words, not
  characters or LLM subword tokens. Docling `chunk_size` uses the same
  whitespace counting (advertised as tokens).

### Breaking

- The `vera-doc` distribution now imports as `vera_doc` (`from vera_doc import VeraDocument`). The previous `import vera` name collided with an unrelated PyPI package. There is no compatibility shim.
- Unknown embedding model / provider names raise an error
  (`UnknownEmbeddingModelError`) instead of silently creating mislabeled
  hashing vectors. The archive records the model that must embed queries at
  search time, so a silent substitute would search against the wrong space.
- Unknown ingest pipeline / `--parser` names raise an error instead of
  falling back to PyMuPDF.
- There is no silent fallback to a different embedding model or ingest
  pipeline when a named provider is missing or fails to load.

### Fixed

- `vera mcp` prints an install hint and exits 2 when the optional `mcp`
  extra is not installed, instead of raising `ImportError`.
- Desktop Convert no longer hangs on the first MiniLM load. The sidecar
  imports Torch on the main thread before it reads stdin. On Windows,
  importing `sentence_transformers` from a convert worker while
  `stdin.readline()` is blocked deadlocks until Stop writes a JSON line.
- PyMuPDF conversion imports `pymupdf` directly, so `vera convert` no longer
  prints a deprecated `fitz` API warning on every run.
- Docling CLI conversion prefetches only Heron ONNX and TableFormer
  accurate (~380 MB) instead of both Heron engines plus TableFormer fast
  (~700 MB), and convert uses the ONNX layout engine.
- Docling `docling_parse/pdf_resources` (fonts/cmaps) must sit next to the
  native parser. Without that tree, convert logged
  `resources-dir does not exist` and rejected the PDF in ~20 ms. Whole-document
  `pypdfium2` fallback now also covers a `FAILURE` status from that backend.
- Docling page-level and page-batch `pypdfium2` recovery no longer fails with
  `multiple values for keyword argument 'page_range'` when retrying a failed
  page.

### Desktop

- File → Open Folder adds the chosen directory to Explorer as a library
  folder (same path as the sidebar Open Folder action).
- Reconvert skips exporting a source PDF when inspect fails and no embedded
  original is present; pipeline and OCR options prefill from inspect.
- Explorer type filters prune files hidden by the filter from the current
  selection.
- Explorer restores the last active library and collapsed inactive folders as
  soon as folders appear, instead of expanding every tree until other folders'
  index-status checks finish.
- Explorer checkboxes set row membership from the native change event so
  unchecking a file cannot leave a stale checkmark while Chat still shows one
  selected document.
- Removed unused `saveVera` / `defaultVeraPath` helpers.
- Shared IPC channel, sidecar action, and stream event names, with a contract
  test that TypeScript `StreamEvent` names match sidecar emissions.
- Split the renderer shell into `AppShell`, `ExplorerSidebar`, `ChatsSidebar`,
  `CenterChatView`, and `CenterSearchView`.
- `npm run app:dev` runs through `scripts/app-dev.js`, which picks `npm.cmd`
  on Windows and `npm` elsewhere before handing off to `uv run`, since `uv`
  does not resolve Windows shims on its own
  ([astral-sh/uv#8770](https://github.com/astral-sh/uv/issues/8770)). It
  installs the `app` and `ml` extras so source-run Convert matches the
  packaged sidecar (PyMuPDF + hashing + MiniLM). Docling remains a CLI extra.
- Fixed a blank-window crash on every launch: the sandboxed preload script's
  restricted `require` cannot load `protocol.ts`'s compiled ES module output
  (or a sibling JSON/CommonJS file by relative path), so `IPC_CHANNELS` threw
  before `contextBridge.exposeInMainWorld` ran and the unhandled renderer
  error left `window.vera` undefined. `preload.cts` now duplicates the
  channel map inline, guarded by a contract test against drift.

### Senior-review fixes

- Index and directory fan-out share one RRF ranking path.
- Search hydrates only the top-k hit chunks, not the full chunk table.
- Sidecar search runs in the background so cancel can land; one cancel primitive.
- Explorer reports when the folder-walk depth cap is hit.
- Auto OCR no longer skips scans whose only native text is headers/boilerplate.
- OCR language codes are sanitized before they become tessdata paths.
- Docling maps real ErrorItem page numbers and recovers when the error has no page list.
- Dotted `KEY=VALUE` tokens stay strings (no float coercion).
- Export writes to the stored basename only.
- MCP search default `top_k` is 10, matching the CLI.
- Ignore sidecar results after a newer call for the same scope.
- `convert()` omitted aliases (`None`) mean pipeline defaults.
- Clamp chunk overlap below `chunk_size` so carry never overruns.
- Consume the skip flag; do not leak it into pipeline options.

Voyage and Ollama embeddings remain pending (they need a query-versus-document
hint). OpenAI ships as `vera-embed-openai`. See [ROADMAP.md](ROADMAP.md).
