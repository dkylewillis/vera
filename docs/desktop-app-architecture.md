# VERA Desktop App Architecture

## Decision

`vera-app` is a desktop application, not a browser-served web app.

The app uses Electron with a React/TypeScript renderer for the desktop shell and a Python sidecar for document operations. The sidecar imports `vera-doc` directly and communicates with Electron over a JSON Lines protocol on stdio.

## Why Electron

Electron fits the product shape VERA is moving toward:

- local file and folder workflows
- PDF/document workspace UI
- sidebars, tabs, command palette, settings, and keyboard-driven interaction
- mature PDF.js and web rendering ecosystem
- a desktop packaging path (the current installer target is Windows;
  `npm run app:dev` works on Linux, macOS, and Windows)

Tauri remains a possible future optimization if app size becomes the dominant concern. PySide/PyQt would keep more code in Python but would make a polished document workstation UI more expensive to build.

## Package Boundaries

```text
packages/
  vera-doc/               # Python document engine (`vera_doc`)
  vera-ingest/            # conversion registry and archive writer
  vera-ingest-pymupdf/    # default PDF pipeline
  vera-ingest-ooxml/      # Office (DOCX/PPTX/XLSX) pipeline
  vera-ingest-docling/    # optional CLI Docling pipeline
  vera-embed-openai/      # official OpenAI embeddings plugin
  vera-cli/               # terminal interface (`vera`)
  vera-mcp/               # MCP stdio server
  vera-app/               # Electron desktop app plus Python sidecar
  vera-lab/               # contributor layout lab and desktop Layout report
```

Dependency direction stays one-way:

```text
vera -> vera-embed-openai -> vera-doc
vera -> vera-ingest-pymupdf -> vera-ingest -> vera-doc
vera-app -> vera-embed-openai -> vera-doc
vera-app -> vera-ingest-pymupdf -> vera-ingest -> vera-doc
```

`vera-app` should not shell out to the `vera` CLI for normal product behavior. The CLI is a user interface; the app backend should call `vera-doc` and ingest packages directly.

## Sidecar Protocol

The Electron main process starts:

```bash
python -m vera_app.sidecar
```

Requests and responses are newline-delimited JSON. Each request carries an `id` and an `action`; responses echo the `id` and return either `ok: true` with `result`, or `ok: false` with `error`. Packaged error responses omit Python `traceback` unless `VERA_APP_DEBUG` is set to a truthy value. Source-run prefers the workspace `.venv` interpreter, or `VERA_APP_PYTHON` when set. LLM `ProviderHttpError` responses also include `provider_error_detail` with the raw provider payload; the Chat **Trace** toggle surfaces that text as **Provider error details**.

Initial actions:

- `ping`
- `inspect`
- `validate`
- `search`
- `figure_data`
- `answer`
- `convert`
- `batch_convert`
- `export`
- `source`
- `page`
- `index_status`
- `index_build`
- `index_update`
- `list_models`
- `list_embedding_providers`
- `describe_embedding_providers`
- `list_embedding_models`
- `preflight_embedder`
- `list_ingest_pipelines`
- `describe_ingest_pipelines`
- `ocr_languages_list`
- `ocr_languages_download`
- `list_modes`
- `cancel`
- `skip`

`list_modes` and `answer` accept `modes_dir` (Electron `userData/modes`). User
`.md` files there override built-in Ask/Research/Summarize modes by `id`.
`list_commands` and `answer` accept `commands_dir` (Electron `userData/commands`).
A command is a one-message mode: the same frontmatter, plus a prompt template.
Dotted `tool.arg` keys bind arguments. `ToolTable.dispatch` merges them into
the model's call, with bound keys winning. `search` and `filter` report which
chunks satisfy a bound `where`, and the answer drops citations that do not.
Chat's search tool applies a relative `quality` cutoff (`strict` 0.85,
`balanced` 0.55, `permissive` 0.0) against the top hit and skips already-cited
chunks; CLI/MCP search does not. Chat's `filter` tool lists every chunk matching
a metadata `where` and registers each row as a citation. With no `where` it
returns facets for the open file. It does not rank or apply the quality cutoff.
Chat's `search` tool accepts the same `where` and applies it before ranking.

`cancel` and `skip` take `target_id` and signal the in-flight request's
cancellation token. `skip` is used by interactive batch convert; `cancel`
stops convert, search, inspect, source load, OCR download, and answers.

Sidecar JSON actions are an app-private protocol until they are versioned.
External tools should use the CLI, MCP, or Python APIs instead of speaking
this protocol directly.

This keeps the app UI independent from Python internals while preserving a simple local development loop.

## Convert in one sidecar

Electron talks only to the sidecar. Convert, batch convert, pipeline describe,
and embedder describe run in-process in that one interpreter.

```mermaid
flowchart LR
  Electron --> sidecar["vera-sidecar"]
  sidecar --> pymupdf
  sidecar --> hashing
  sidecar --> minilm["MiniLM"]
  sidecar --> openai["OpenAI"]
```

The sidecar registers the default `pymupdf` pipeline, the bundled `markdown`
pipeline, and the bundled `openai`
embedder. Packaged Windows builds
freeze PyMuPDF, `onnxruntime`, `tokenizers`, and `vera-embed-openai` into one sidecar, and vendor a
VERA-exported `all-MiniLM-L6-v2` ONNX graph in the installer. Archive identity
stays `sentence-transformers/all-MiniLM-L6-v2`. Hugging Face tokens,
packaged `HF_HOME` (a writable cache under `userData` unless already set),
`VERA_ONNX_MINILM_HOME`, and `VERA_SENTENCE_TRANSFORMERS_HOME` (alias for the
bundled MiniLM snapshot) are forwarded on spawn. `app:dev` vendors
`packages/vera-app/build/minilm` before launch. `app:dev` leaves `HF_HOME` unset.
Convert stays on **Discovering files…** until `resolve_embedder` finishes.
Convert gates conversion on `preflight_embedder`.
Docling (`vera[docling]`) is never imported by the sidecar. Convert lists it
only when a [separate Python environment](#separate-python-environment)
provides it, and then each conversion runs in a child process there.
The sidecar sets `PYTHONUNBUFFERED=1`
and forwards tqdm `\r` Hub progress as `[vera-sidecar]` lines. Electron tees
that stderr (plus a `sidecar_spawn` line with the executable and `isPackaged`)
into `userData/logs/sidecar.log`, rotated to
`sidecar.log.1` at about 2 MB. **File > Open convert log...**, Convert
**Advanced → Open convert log**, and **Settings → Diagnostics** open that file. Search
reports `skipped_semantic_model_groups` when a query embedder is unavailable.
`list_embedding_models` and `credential_env` drive Convert presets and
**File > Settings → Embeddings**. OpenAI is bundled; Voyage and Ollama still
need a query-versus-document hint on `EmbeddingFunction` before they can ship.

## Active Libraries and Collection Indexes

Workspace folders are either libraries or plain folders. `useWorkspaceFolders`
keeps the open folder list in `vera.folders` and the subset that are libraries
in `vera.libraryPaths`; when that key is absent, every saved folder is a
library, which is how workspaces from earlier releases migrate. Only libraries
get index-status checks, a status chip, the active-library highlight, and
startup restore (`workspaceRestorePlan`). A plain folder's header only expands
or collapses it, and `syncCollapsedFolders` leaves plain folders in their
current state when a library activates. **Make this a library** and **Remove
from Libraries** move a folder between the sets; removing the active library
clears `activeLibraryPath`.

Adding a library activates it as the default Search and Chat scope
without opening the corpus. Activation is instantaneous: it sets the active
library path, clears file-selection overrides, and refreshes the status chip
in the background. The corpus is opened on the first Search or Chat request.
Cached library summaries from an earlier Inspect are restored when
available. Selecting a library folder activates its Search/Chat scope and resets
the viewer to an empty document view; selecting an individual `.vera` scope
does not replace an open preview. Explorer preview of an archive keeps the
library scope (`preserveLibrary` defaults to `true`). **File > Open...** and
Windows/macOS shell open of a `.vera` are the opposite: they clear the saved
active library (`preserveLibrary: false`). Checking one or more archives in
Explorer explicitly narrows retrieval to those files; clearing the checks
restores whole-library search. Chat sessions persist the scope path so
reopening a library-backed conversation restores its context.

## Opening archives from the shell or File menu

The Windows installer advertises a `.vera` file association
(`build.fileAssociations` in `packages/vera-app/package.json`). Electron takes
`app.requestSingleInstanceLock()` so a second launch restores the existing
window instead of starting another process. `veraArchivePathFromArgs()` reads
the first `.vera` path on `process.argv` (quoted paths and case-insensitive
`.VERA` included; PDFs and flags are ignored). A second instance and macOS
`open-file` send that path over `IPC_CHANNELS.openTarget` once the renderer
calls `openTargetReady`.

`routeOpenTarget()` splits the payload: a directory is added to Explorer as
the kind sent with it (`library` or `folder`; a directory without a kind is a
library); a `.vera` goes to `previewSourceDocument` with
`preserveLibrary: false` and `replacePending: true`. That clears
`activeLibraryPath` and removes `vera.activeLibraryPath` from `localStorage`.
**File > Open...** (`pickArchivePath`) filters to `.vera` only.
**File > Add Library...** and **File > Open Folder...** both use
`pickFolderPath` and send `library` or `folder` as the second
`IPC_CHANNELS.openTarget` argument. Opening an existing library as a folder
leaves it a library. Explorer
double-click / **View in document viewer** omits `preserveLibrary` so the
library stays the Search/Chat scope.

The center workspace has **Chat** and **Search** modes. Chat keeps LLM-backed
conversations and their history, while Search runs direct hybrid, semantic, or
keyword retrieval without adding turns to a conversation. Both modes use the
same thread-and-composer layout. Search renders the query as a user message and
ranked passage results as selectable response cards; selecting a result opens
and highlights its source in the document viewer. Retrieval controls remain
available beneath the Search composer. Explorer, chat history, and conversion
remain sidebar views. Customize Chat behavior with Markdown files in
`userData/modes`; see [Customize chat modes](desktop-app-getting-started.md#customize-chat-modes).
Slash commands in `userData/commands` override that mode for one message; see
[Chat slash commands](desktop-app-getting-started.md#chat-slash-commands).

Figure-aware searches return metadata without image bytes. The renderer calls
`figure_data` only after selecting a result and caches the returned image data
by archive path and attachment ID. `vera_ingest.viewer.figures_for` queries the
result's linked figure attachment IDs directly; metadata queries omit the
attachment `data` column, and byte reads are limited to explicitly requested
IDs. Figure-enabled chat modes use the same targeted reads for the bounded set
of images offered to a vision-capable model, then remove image data from stored
citations.

The app checks the folder's local collection index when the folder is added,
activated, refreshed, changed by the watcher, or receives a newly converted
archive:

- **Indexed** means the index is fresh and is used automatically.
- **Stale** means files changed after the last build.
- **No index** means no collection index has been built yet.

A library is a managed folder. Adding one creates `.vera/` and syncs sources
into `.vera/archives/`. The watcher ignores events under `.vera/` so VERA's
own writes do not loop. Source changes debounce into `library_sync` about a
second later. Opening the app waits a few seconds, then runs the same sync,
and it runs again every 10 minutes. Those automatic passes convert small local
batches. A batch of more than 20 files, or one that would call a paid API,
is left unconverted and reported as `held_convert_count` with
`held_conversion_reason` of `large_batch` or `paid_api`. Held steps whose
archives already exist and whose pipeline settings changed are also counted
in `held_reconvert_count`. Library health then says **N ready to reconvert**
when every held file is one of those, and keeps **N ready to convert** when
the batch is new files or a mix. A pass that holds conversions keeps the
existing `.vera/state.json` rows for those files. Convert and Check
for changes run the sync without that limit. A pass that does not change
archives or the index does not refresh the folder listing. A mass-delete report
asks in the main process before archives move to `.vera/trash/`.

A fresh persistent index is used automatically for Search and Chat. The document
viewer's **Info** tab keeps **Inspect** available for an explicit validation
scan of a library and shows document inspection, validation, export, and page
text details beside the source they describe. Individual archive metadata is
inspected automatically when Document Info opens. The library panel's
**Index** section exposes the explicit **Inspect** action. The library root
summarizes documents found and searchable, pages, index coverage, and whether
the index is fresh. Selecting a
library or one of its folders while no document is open shows that folder in
the right pane in separated cards. **Ingestion pipeline** shows the PDF
pipeline in effect, where it was set, and each installed pipeline or **Same as
parent folder** (**Library default** on the library). **Ingestion pipeline
inputs** groups that pipeline's settings by concern (chunking and OCR), with a
control that matches the setting and a **Customize** action when values are
inherited. The library root also shows the embedding model
sync will use and, under **Index**, the counts, freshness, storage, and model
groups that Library Info used to show on their own. A document that is already
open stays in the viewer; **Library** in the viewer header opens the pane and
clears the preview. Closing the pane leaves the viewer empty until another
folder is selected. The pane does not pass the directory to the
source-document loader.
Libraries with at least 100
discovered archives prompt to build or update an unavailable index on Search or
Chat. Library context menus expose **Convert**, **Convert with options…**,
**Build index**, **Update index**, rescan, show-in-system-folder, **Remove
from Libraries**, and close; plain folders offer **Make this a library**
instead of the index actions.

Explorer renders each folder as a tree built in the renderer from the flat
`listFolder` entries (`buildExplorerTree` in `lib/explorer.ts`). Chains of
single-child folders are compacted into one row, subfolders start collapsed,
and their expansion persists in `vera.expandedSubfolders`.
`pairExplorerDocuments` shows a source and its archive as one document row
whose selection path is the archive. `Report.pdf.vera` pairs with `Report.pdf`.
An older `Report.vera` still pairs by file stem, and the extension-keeping
archive wins when both exist. When a PDF and a Markdown file share one older
stem archive, the PDF is paired. Rows without an archive select
the source. Each tree folder counts unconverted sources across its subtree
(`pendingCount`), which labels the **Convert N new files** menu item and the
count badge on library, folder, and subfolder rows. The badge runs the same
quick convert, and its icon spins when the running conversion's
`convertingTargets` (the batch directory or selected files) overlap that
folder. Shift+click ranges use the visible rows in tree order
(`visibleExplorerDocuments`). Subfolder context menus offer the same
two convert actions and show-in-system-folder. Library and library-subfolder
menus also offer **Conversion settings…**, which opens `LibraryFolderPanel`
for that folder. `main.tsx` loads each library's rules with the
`library_pipelines` sidecar action. `lib/libraryPipelines.ts` mirrors the
engine's rule matching (`pdfPipelineFor`). `folderPipelineState` separates
the folder's own PDF rule from what it inherits. `pdfPipelineChoices` lists
installed pipelines whose descriptors read PDFs, and any other formats each
one takes over. Saving sends `library_set_pipeline` with `source_format:
"pdf"` and the folder's `pipeline_options`; a `null` parser removes only the
folder's PDF rule. Saving the library embedding sends `library_set_embedding`.
The renderer then syncs the library. `prepareManagedLibrary` still shows
`FolderPipelineModal` before `library_init` when more than one PDF pipeline
is installed. Choosing anything but `pymupdf` there becomes a whole-library
rule (`pipeline_rules: [{folder: "", parser: ...}]`) carrying the saved
Convert inputs for that pipeline. **Use default** passes no rules. The
library panel opens when setup finishes. Inside a library, selecting
a subfolder (`onSearchFolder`) limits Search and Chat to that folder and its
subfolders; the disclosure arrow only expands or collapses the row. Clicking
the library name clears that scope. The nested-library prompt still offers
**Search this folder** so the folder can be searched inside the existing
library.

Folder scope is renderer state in `main.tsx`. It applies only while its
library is active and no files are checked. `libraryQueryScope` turns it into
`includes: ["<relative folder>/**"]` (glob characters escaped by
`folderScopeInclude`) on both the `search` and `answer` sidecar requests.
`VeraCorpus.open` keeps using a fresh library index built without includes
and filters it to matching archives before `top_k`, so scoped search costs no
extra index. Adding a library or **Make this a library** first runs
`nestedLibraryConflict` against existing libraries; overlap opens
`NestedLibraryModal` instead of adding (`addFolderFromPath(..., { allowNested:
true })` skips the check).

Explorer's **Convert** (folder, subfolder, or unconverted files) calls `quickConvert` in
`useConversion`: it starts `batch_convert` immediately with
`overwrite: false` and `recursive: true`, so up-to-date archives are skipped.
`libraryEmbeddingModel` inspects one archive in the containing library
(nearest the target first) and uses its `default_embedding_model`, so a
library is not split across embedding models; outside a library, or in a
library with no archives yet, the saved Convert model is used. The Convert
view opens only when the run needs attention (preflight failure, error, or a
failed or malformed file). A successful single-file convert opens Document Info
for the new archive, including warnings stored as `ingest_warnings`. The footer conversion item has a Stop button.
**Convert with options…** opens the Convert view prefilled with the target
instead. The Convert view shows the target and the Convert button.
Saving checkboxes, the **Embedding model** dropdown (the summary shows the model
label when it differs from `DEFAULT_EMBEDDING_MODEL`), the **Ingest pipeline** dropdown
(only when more than one installed pipeline accepts PDFs; `pipelineSelectOptions`
drops non-PDF pipelines such as `markdown`, and `pipelineForRun` falls back to a
PDF pipeline and its saved options if a Markdown reconvert left `markdown`
selected), descriptor options (MiniLM **Device** is included only when that runtime has a GPU), OCR languages, and the convert log sit under a
collapsed **Options** section. When the target's library uses a different model than
the one selected (`embeddingModelsMatch` compares convert specs with stored
model names), Convert shows a warning with a one-click switch. The desktop
default model is `DEFAULT_EMBEDDING_MODEL`
(`sentence-transformers:all-MiniLM-L6-v2`) in Electron settings and the
renderer; saved settings keep their model. **Build index**
and **Update index** from that menu start immediately: the folder badge spins
and the footer reports progress.
The Search/Chat dialog (with **Search anyway** and **Don't ask again**) is only
for query-time prompts, not for an explicit menu action. File rows offer show-in-system-
folder (and preview/trash where applicable). File rows use ordinary list
selection: click selects one file, Ctrl/Cmd+click adds or removes it, Shift+click
selects the range from the last anchor, and the checkbox sets that row's membership
(check adds, uncheck removes). The checkbox overlays the file icon and is hidden
until the row is hovered or two or more files are selected; in that state a
**N selected** line with **Clear** sits at the bottom of Explorer. The row highlight and the Search/Chat selected-document
count follow that same list (a previewed document uses a
distinct marker, not the selected background). Selected `.vera` files become the Search/Chat scope; selected PDFs and Markdown files become
the Convert selection. Clicking a folder name clears the file selection and
returns Search/Chat to the whole library. Ctrl/Cmd+click on a library name adds
it to (or removes it from) a multi-library scope next to the active library.
The renderer then sends `libraries: [{path, recursive, excludes}]` with each
library's own index settings, and the sidecar's `LibrarySet` opens one corpus
per library (each uses its fresh collection index when present), searches
each, and merges the per-library rankings with reciprocal rank fusion. Explicit
`paths` (selected files or chat attachments) take precedence over `libraries`;
folder scope applies only to a single library. Pressing Escape (while the sidebar has
focus) clears file selection — PDF and Markdown picks, `.vera`
checkboxes, and a single-document scope (restoring the parent library when
possible) — and does not leave the last file looking selected. Clicking empty
Explorer space, or a second Escape, clears the whole scope: file selection,
folder scope, and the active library (also removed from saved state). Chat and
Search then show **No documents selected**; the composer keeps typing and
attaching available and enables Send once documents or an attached file exist. Clicking a `.vera` does not collapse
the folder or replace the document viewer. Double-click or right-click **View in document
viewer** / **Preview document** loads that PDF, Markdown file, or archive original in
the source pane; right-clicking an unconverted PDF or Markdown file also offers **Convert file** /
**Convert N files** for the current selection (one or more files) and **Convert with options…**. Right-clicking a
converted document offers **Layout report** and **Reconvert…**. **Layout report**
asks the sidecar `layout_lab` action to write a vera-lab HTML file into the
folder saved as `layout_lab_dir` (Settings → Layout lab) and then opens that
file. The report keeps the archive's own folders under that directory
(`E:/Plans/North/manual.pdf.vera` becomes
`E/Plans/North/manual.pdf.lab.html`) and replaces an existing file of that
name. The action rasterizes at most 200 pages. `vera-app` depends on
`vera-lab`, and the sidecar freeze collects `vera_lab` plus `vera_lab/assets`.
**Reconvert…** opens Convert immediately with a
preparing status (and footer activity) while the sibling source or embedded
original is resolved. Overwrite is enabled and the archive's current parser,
embedding, and OCR options are prefilled so they can be changed before replacing
the archive you clicked, even when that filename differs from the source file.
Reconvert skips exporting an embedded original when inspect fails
and no sibling source is listed (**Could not read archive metadata**). A second
Reconvert click is ignored until that preparation finishes. The same menus can be opened from the keyboard with
Shift+F10 or the Menu key, support arrow key navigation, and close with
Escape. Show-in-folder opens a library directory in the OS file manager, or
reveals a selected `.vera` / `.pdf` / `.md` file in its parent folder. For a converted
document, **Move .vera to Recycle Bin** trashes only the archive. Explorer restores
collapse from the last session as soon as folders appear: the active library stays expanded
and the other libraries stay collapsed, so every folder header remains visible without first
flashing every tree open. Restoring the saved library does not wait for other folders'
index-status checks; those badges still refresh in the background. Explorer keeps
the active-folder highlight without an Active text label, including when
selected files override the library. Each library header shows one status chip
from `libraryHealth`, using the last finished sync in `lastSyncReports` (busy
and cancelled reports do not replace it). The chip is green **Ready** when the
index is fresh and nothing failed, neutral **Not indexed**, **N new**, or
**Out of date** when files or the index still need work, and orange
**Needs attention** only when a sync failed, archives were skipped, or deletes
need confirmation. A blue spinning chip means a sync, conversion, or index
build is running. Select the chip to open **Library health**, which lists each
problem and the action that fixes it. Choosing **Search anyway** never blocks retrieval: the sidecar
performs recursive fan-out search and the app keeps a slower-search banner
visible. Watcher events and completed directory conversions update badges but
never start a build automatically. Explorer walks 32 directory levels below a
library root (`LIST_FOLDER_MAX_DEPTH`; the root itself is depth 0) and omits
deeper `.vera` / `.pdf` / `.md` files from the listing. The folder-listing payload
sets `truncated: true` when that cap is hit; Explorer currently does not display the flag.
Double-clicking a library folder activates
it and opens its library panel, clearing any document preview while leaving
the library available as the Search/Chat scope.

Any readable folder can remain active even before it contains a `.vera`
archive. Search and Chat open the corpus on demand; an empty library returns a
clear error instead of leaving the folder inactive. Other `VeraCorpus.open`
callers retain the strict non-empty default unless they pass `allow_empty`.

Explicit library inspection also runs on a sidecar worker. Request-scoped
`inspection_progress` events report completed/total archives, the current
archive, cumulative chunks, and skipped files through the shared task footer.
Inspection, conversion, indexing, and shorter renderer operations own separate
task ids, so one request settling cannot clear or strand another request's
status.

Interactive renderer actions also use an action scope. Starting a newer source
load, search, page load, validation, or similar action abandons any older
request in the same scope, removes its pending IPC entry, and cooperatively
cancels sidecar work when that handler supports cancellation. Newer tasks are
shown first in the footer. Interactive requests, including source loads, have
a five-minute watchdog; answers retain their explicit Stop control instead of
an automatic deadline. Sidecar exit, cancellation, timeout,
success, and failure all converge on the same task cleanup path.

Provider answer text is forwarded through request-scoped `answer_delta` events
as tokens arrive. A small sidecar filter holds partial `<tool_call>` and
`<functions.*>` markers until the provider response is parsed. Tool turns clear
any provisional prose with `answer_reset`; ordinary and final synthesis turns
remain incrementally visible without exposing inline tool syntax.

The Chat renderer parses assistant Markdown with `remark-gfm` and
`remark-math`, then typesets math with KaTeX (`rehype-katex`). TeX-style
`\(`…`\)` and `\[`…`\]` delimiters are normalized to dollars before parse.

The optional LLM trace renders only explicit `search_start` and `search_done`
events as retrieval activity. A filter call with no `where` uses `mode` `facets`:
the trace says it is checking filters and reports how many fields were found,
and the activity row says it checked available filters. A filter with a `where`
clause uses `mode` `filter` and reports matching chunks. Neither is shown as a
search that returned zero hits. Token-level `answer_delta` and `answer_reset`
events update the streamed answer but are omitted from the diagnostic trace.
Completed traces retain the real search events shown during generation.

Builds and updates run on a sidecar worker thread without using the app's global
busy state, so document browsing, Search, and Chat remain available. Index status
checks, managed-library sync and init, library status, and validation also run
on worker threads, so a long sync on a slow USB or network drive never queues
other requests, and Stop reaches a running sync. The folder
badge carries completion state instead of leaving a modal open. Request-scoped
`index_progress` events report discovery, completed/total archives, the current
archive, cumulative chunk and skipped counts, and final publication through the
shared background-task footer. Selecting a completed badge opens the latest
report, including indexed/chunk counts and invalid or embedding-incompatible
archives that were skipped. Index publication remains atomic in `vera-doc`, so
concurrent searches use the previous valid generation until the new generation
is published, and a failed build does not replace it. After a successful
publish, VERA deletes every other generation directory under
`.vera-index/generations/`.

## Batch conversion

The Convert view supports an Explorer selection of one or more PDFs or
Markdown files, or an entire directory. Opening the view prefills
**What to convert** from the latest Explorer selection: a non-empty file
selection becomes the file list, and a folder or active library seeds
directory conversion. **Add files…** browses for PDFs or Markdown files and
**Choose folder…** picks a directory; each replaces the other kind of target.
Directory conversion can include nested folders. File-list and directory runs
create each archive beside its source file, keeping the full file name
(`proposal.pdf` becomes `proposal.pdf.vera`; `notes.md` becomes `notes.md.vera`).
Existing archives are validated
before they are skipped; malformed outputs are reported separately, and
overwrite must be selected explicitly. PDF conversion uses selective
PyMuPDF/Tesseract OCR (via `vera-ingest-pymupdf`) for image-based low-text
pages, with English language data bundled into
that package and the packaged sidecar. Pipelines from a separate Python
environment (for example external `vision` for LLM layout and custom metadata)
join the list when you name them; see the plugin section below. Markdown uses the bundled `markdown`
pipeline (no OCR). Docling (`vera[docling]`) is a Convert pipeline only
through a separate Python environment. Conversion publishes a validated
temporary sibling atomically, preserves an existing destination after failure,
and rejects PDFs with no searchable text after OCR with an OCR-specific
message. Sidecar `convert` and `batch_convert` requests accept optional
`pipeline_options` and `embedder_options` plus legacy `chunk_size`, `overlap`,
`ocr_mode`, `ocr_language`, and `ocr_dpi` fields. Descriptor fields and OCR
engine determine which legacy ingest aliases are forwarded (Tesseract
`ocr_language`/`ocr_dpi`/`ocr_download` are not sent to Docling); explicit
`pipeline_options` win.
The Convert UI loads ingest descriptors through `describe_ingest_pipelines`
and renders them with React JSON Schema Form (`InputsForm`) inside the collapsed
**Options** section. A plugin inputs schema replaces the generated field list.
Choosing a pipeline loads its saved settings from `settings.json` — or, when a
JSON file is attached in `plugin_config_files`, reads that attached plugin
config file as the live source of truth (form edits write back to the file, and
`useConversion` re-reads it right before calling `convert()`). **Attach plugin
config** and **Save plugin config** manage that file without modifying the
shipped plugin schema.
Embedding providers are listed via
`list_embedding_providers`; `describe_embedding_providers` returns the same
Options-derived field metadata for schema-driven embedder controls.
`list_embedding_models` returns provider-advertised model presets, and
`preflight_embedder` checks credential env readiness without loading
runtimes. Secrets stay in the environment (`capabilities.credential_env`),
not in Options fields.
`batch_convert` also accepts an explicit `paths` list of
PDF files; when present, directory discovery is skipped. The sidecar continues
after per-file failures and returns converted, skipped, malformed, and failed
counts plus individual diagnostics. During multi-file conversion the UI shows
the current file path and offers **Skip** (continue with the next PDF) and
**Stop** (abort the batch). Workspace folders refresh after the batch, allowing
an existing collection index to become visibly stale without being rebuilt
automatically. Sidecar `convert` and `batch_convert` call `preflight_embedder`
before PDF work. CLI `vera convert` does not call `preflight_embedder`; it
resolves the embedder with `get_embedder`, matching `vera_ingest.convert()`.
The same public `vera-ingest` conversion path powers
`vera convert <directory> --recursive`, keeping desktop and CLI archive
writing aligned.

## Development Commands

From the repo root:

```bash
npm run app:install
npm run app:dev
npm run app:typecheck
npm run app:build
npm run app:dist
```

`npm run app:dev` starts Electron against the workspace sidecar with the
`app` extra (ONNX MiniLM) after vendoring `packages/vera-app/build/minilm`.
Convert uses PyMuPDF in that sidecar. `npm run app:dist`
packages the Python
sidecar through `packages/vera-app/scripts/build-sidecar.cjs`, which runs
PyInstaller with the project virtualenv when it is available (honoring
`VERA_SIDECAR_PYTHON` or `VERA_APP_PYTHON`) and otherwise falls back to
`uv run --extra app --extra sidecar --extra onnx`. Bundled Tesseract
English data is passed as an absolute path so the build works from any
directory. PyInstaller `--exclude-module` drops `torch` and
`sentence_transformers` so a freeze venv that also has the `ml` extra still
ships ONNX MiniLM only. The build copies `vera-ingest-pymupdf` and
`vera-embed-openai` package metadata. The sidecar registers the default
`pymupdf` pipeline, the `ooxml` Office pipeline, and the `openai` embedder on import so Convert works in
frozen builds where `importlib.metadata` entry points are otherwise empty.
After a freeze, `node packages/vera-app/scripts/verify-packaged-sidecar.cjs`
asserts `describe_ingest_pipelines` reports `pymupdf` (and not Docling or
`plans`), that
`describe_embedding_providers` includes `openai`, that MiniLM
weights are present, that Torch is absent, and that the frozen `mcp-service`
lists `vera_library_info` without requiring a session id.

### Ingest pipeline plugins

The frozen sidecar has no `pip`, so extra pipelines arrive as unpacked wheels.
Electron sets `VERA_PLUGIN_DIRS=<userData>/plugins` on the sidecar. Before
`vera_ingest.pipeline` reads entry points, `vera_ingest.plugins.activate_plugin_dirs()`
appends each `plugins/<name>/` folder to the end of `sys.path`, so a plugin's
`.dist-info` entry points are discovered like a pip install while modules the
sidecar ships still win. **Settings → Plugins** uses dedicated IPC
(`pluginsList`, `pluginsInstall`, `pluginsRemove`, `openPluginsFolder`). Main
owns the `.whl` file picker and the plugin folder. It forwards the
`plugins_list`, `plugin_install`, and `plugin_remove` sidecar actions, and
rejects those actions on the generic `vera:request` channel. Install accepts
only `py3-none-any` wheels with a `vera.ingest_pipelines` entry point, unpacks
them through a staging folder, and returns warnings for missing requirements
and taken provider names. After an install or removal, main restarts the
sidecar (once idle) and the renderer reloads `describe_ingest_pipelines`.
`plugins_list` also returns `list_ingest_pipeline_load_errors()` so a broken
plugin shows its import error.

### Separate Python environment

A pipeline whose dependencies the frozen sidecar cannot load (Docling) runs in
a second interpreter the user owns. `VERA_PIPELINE_PYTHON` names it: a virtual
environment folder or a Python executable. That environment needs its own
`vera-ingest` 0.3.x.

- **Discovery.** When `vera_ingest.pipeline` loads entry points it runs a short
  script in that interpreter and reads back the installed pipeline descriptors.
  A provider the host already has stays local. The sidecar calls
  `prefer_external_pipelines({"docling"})`, so Docling always comes from the
  environment and is hidden when the environment does not have it. A failure
  is added to `list_ingest_pipeline_load_errors()` with the prefix
  `Separate Python environment`.
- **Conversion.** `vera_ingest.convert()` checks `external_pipeline_python()`.
  For such a pipeline it starts `python -c` in that interpreter, which calls
  `vera_ingest.convert()` there with the same options. Parsing, embedding, and
  archive writing all happen in the child, so `convert`, `batch_convert`, and
  managed-library sync need no separate path. The request goes in on stdin as
  JSON, the result comes back on a marked stdout line, and stderr (timing
  lines and model download progress) is forwarded to sidecar stderr. The child
  gets a private temp folder and does not inherit `VERA_PIPELINE_PYTHON`.
  Cancel, **Skip**, and **Stop** end the child's whole process tree.
  An `embedding_function` object cannot cross the process boundary; pass
  `model`.
- **Selection.** An external pipeline is never chosen from a file extension.
  A library folder rule can name one, and file types only that pipeline reads
  are converted inside that folder only.
- **Ownership.** The chosen folder lives in `pipeline-environment.json` under
  `userData`, not in `settings.json`, so the renderer cannot write it. Main
  sets it only from a native folder dialog (`pluginsChooseEnvironment`),
  checks that the folder holds a Python interpreter, and clears it with
  `pluginsClearEnvironment`. Both restart the sidecar once it is idle.
  `plugins_list` returns `environment: {python, pipelines}`.
- **Limits.** VERA does not create, update, or version-check the environment.
  `preflight_embedder` checks the sidecar's embedder, not the child's, so a
  missing embedding runtime in the environment surfaces as a per-file
  conversion error. Search and Chat never use the environment.

From the repo root:

```bash
uv run --extra dev python -m pytest -q
```

## Source Document Viewer

The `source` sidecar action accepts a `.vera` archive or a filesystem `.pdf`,
`.md`, or `.markdown` file. Archives materialize the embedded source
attachment, or the `viewer_preview` attachment when Office ingest stored one
(Word as `text/markdown`, slides and sheets as JSON). PDF and Markdown paths
are copied into the same hash-keyed cache
under Electron's userData `source-cache/` directory. Both return metadata plus
`cache_path`. Electron
rewrites that path to a privileged `vera-source://cache/...` URL and serves
the bytes with `protocol.handle`, so PDF.js can fetch the document without
shipping multi‑MB base64 through the JSON-Lines IPC channel (which previously
froze the UI on large PDFs). `pdfDocumentSource()` always sets
`enableScripting: false` and `wasmUrl` to `vera-pdfjs://wasm/`. Keep scripting
off: PDF.js 6.0.x defaulted it on, which is CVE-2026-16633 (arbitrary
JavaScript from a malicious PDF in the hosting page). PDF.js 6 decodes JBIG2, JPEG2000, and CCITT images with
`jbig2.wasm` and `openjpeg.wasm`. Without that URL it drops those images and
a scanned sheet renders blank.
`useWorkerFetch` stays false so the renderer, not the worker, loads both the
`vera-source` PDF and the wasm bytes. Electron serves `vera-pdfjs://wasm/<file>`
from `node_modules/pdfjs-dist/wasm` in development and from `dist/pdfjs/wasm`
in a packaged build (`vite build` copies the directory). The app pins
`pdfjs-dist` 6.2.108.

The renderer PDF viewer (PDF.js) uses Mozilla-style dark chrome: a compact
toolbar with group dividers, a toggleable page-thumbnail rail, and a dark page
well. The left hamburger toggles thumbnails. The document name stays in the
pane header above the PDF chrome so it is not duplicated on the toolbar. Page
and zoom use filled chips (`1 / 47`, `− 76% +`) rather than chevrons or
magnifying-glass icons. **Fit width** and **Fit page** sit beside zoom; the
page-outline button fits the current page in the viewport, and **Fit width**
fills the pane width. **Rotate counterclockwise** CSS-rotates the page surface,
text layer, and citation/figure overlays together, so highlight boxes stay
locked to the text. Download saves the cached source PDF; print opens the system print dialog
for that file. The viewer still owns citation and figure highlight overlays, so
the desktop app does not
embed Mozilla's standalone `viewer.html`. Thumbnails render at a fixed rail
width and stay independent of main-page zoom; the hamburger control persists
open/closed in `localStorage` (`vera.pdfThumbnails`). The viewer defaults to
fit-width zoom so pages fill the
source pane without horizontal cropping. Clicking **Fit width** or **Fit page**
uses the page that occupies the most of the well (a tie goes to the page under
the vertical center).
**Fit width** keeps that scale while scrolling through mixed page sizes
until the user clicks **Fit width** again. Fit math uses the canvas client box, so classic scrollbars and
`scrollbar-gutter` are already excluded and switching **Fit width** /
**Fit page** does not jump when overflow appears.
Pages that fit the viewport are horizontally centered, while
oversized pages align to the left so their full width remains scrollable.
The Width control is highlighted only when the currently active page is
actually fit to the available width, so moving to a differently sized page
clears the highlight until that page is refit.
Resizing the pane refits the page that established the current fit-width scale.
Fit-page scales that same page to sit fully in the viewport and
pads the canvas so it is centered in the page well below the
viewer header and PDF toolbar. Bounding-box math is relative to that
well so the header height is not mixed into `offsetTop`. Rotate
counterclockwise turns the page surface, text layer, and citation/figure
highlight overlays together, so boxes stay locked to the text. The
viewer also supports page navigation (previous/next and an editable page field),
discrete zoom steps with Ctrl/Cmd+wheel and standard zoom hotkeys, and
viewport-preserving zoom so the visible page stays put when scale changes.
Manual zoom is temporary: resizing the source pane (or window) snaps back to
fit-width, while an explicit fit-page choice continues to reflow on resize.
Pages render at device pixel ratio for sharper output on HiDPI displays.
Citation passage and figure highlights can be
toggled. The viewer header
promotes the document basename (with the full path in a tooltip) instead of a
static "Document Viewer" label, shows page range as a secondary line in chunk
mode, and shortens mode tabs to View / Info below about 500px so the title
stays readable in a narrow pane. The viewer chrome
can hide the pane (keeping a right-edge toggle) or expand it by hiding chat so
the document fills from the left sidebar to the window edge. Closing the open
document clears its preview, selection, and highlights while leaving the viewer
pane, active library, and Search/Chat scope intact. When the displayed source
was extracted from a `.vera` archive, the viewer's **Info** tab
that inspects that archive and shows its format, source, page and chunk counts,
embedding model and dimensions, creation time, archive size, parser and
chunking settings, OCR summary, attachment count, validation status, and
export controls alongside the source. The OCR line is
`formatOcrSummary()` over PyMuPDF-shaped `ocr` keys (`ocr_engine`,
`ocr_mode`, `ocr_language`, `ocr_dpi`, `ocr_pages`; `ocr_drawn_text_pages` from the `plans` plugin
is in the same bag and is not part of the one-line summary). Docling writes `engine`
and `recovered_pages` instead; Markdown writes `ocr: {}`, which the
formatter treats as present and shows as `Unknown mode · 0 pages OCR’d`.
Use sidecar inspect JSON when that summary is incomplete.

The Markdown source viewer renders the whole preview: headings, lists, emphasis,
code, and tables. The sidecar `source` action renders Markdown to HTML once
with markdown-it-py (raw HTML escaped) and caches it beside the Markdown in the
source cache; Electron returns it as `html_url`. Each block carries
`data-ls`/`data-le` source lines, so a citation adds a highlight class without
re-rendering. When that HTML is missing, the viewer parses the Markdown itself.
Both paths number lines with `markdownDisplayLines()`, which strips a leading UTF-8 BOM
(`U+FEFF`) before splitting on newlines so `text_span` highlights stay aligned
with ingest locators. The highlight covers the rendered block that contains
those lines.

## Near-Term App Work

- Voyage and Ollama embeddings after an optional query/document hint on
  `EmbeddingFunction`.
- Add recent document shortcuts.
