# The VERA Guide

Welcome to VERA (**Vector-Embedded Retrieval Archive**). Whether you are opening your first document in the desktop app, wiring an AI assistant to your local folders, or getting ready to send your first pull request, this guide walks through how VERA works from top to bottom.

We start in plain English with what VERA is and why it exists, open up the `.vera` file format itself, zoom out to the application architecture and feature vocabulary, walk through everyday use, and finish with a contributor's map of the codebase.

---

## 1. What VERA Is and the Problem It Solves

Searching your own documents by meaning — not just exact words — usually takes far too much plumbing. To answer a simple question like *"What are the stormwater detention requirements in this manual?"*, teams typically have to stand up a vector database, write an ingestion script, pick a chunker and an embedding model, keep a separate index in sync when files change, and build a retrieval layer on top.

VERA removes that machinery. It turns any document (a PDF, Markdown file, Word document, PowerPoint deck, Excel workbook, or HTML page) into a single portable `.vera` file that already holds the searchable text, pre-computed vector embeddings, a keyword index, citation metadata, highlight coordinates, extracted figures, and the original source document.

Six design principles guide the whole project (see [VISION.md](https://github.com/dkylewillis/vera/blob/main/VISION.md)):

1. **Convert once, search anywhere.** Parsing, OCR, chunking, and embedding happen once at conversion time. Searching a `.vera` file only embeds the short query — no server, no API key, and no re-chunking on every use.
2. **One document to thousands, same interface.** The same search and chat workflow works on one `.vera` file, a folder of files, or a library of thousands. Larger libraries add an optional, rebuildable collection index for speed without changing how you work.
3. **The filesystem is the database interface.** Your existing folders define your libraries. Adding, editing, renaming, moving, or deleting files in File Explorer becomes a library operation automatically, and subfolder structure becomes natural search scope.
4. **Ingestion and embeddings are replaceable.** Parsers (PyMuPDF, Markdown, OOXML, Docling, or external plugins) and embedding models (local ONNX MiniLM, hashing, OpenAI, or custom plugins) plug in behind narrow contracts. Every archive records which parser and embedder produced it.
5. **Built for AI agents as well as people.** Every retrieval capability is available in the desktop app, the `vera` CLI (with `--json` output), and the MCP server — always returning verifiable citations with page numbers, headings, and highlight regions.
6. **Local-first.** Core conversion and hybrid search work completely offline. Hosted parsers, online embedders, cloud answer models, and remote cloud agent relays are opt-in.

### Four words to know right away

- **`.vera` archive** — One self-contained SQLite file produced from one source document. It is always the source of truth.
- **Managed library** — A normal folder of source files paired with a hidden `.vera/` directory that mirrors converted archives, maintains a fast index, and keeps deleted archives recoverable in trash.
- **Collection index** — A disposable acceleration cache (`.vera-index/` or `.vera/index/`) that batches full-text and vector search across hundreds or thousands of `.vera` archives at once.
- **Grounded citation** — A clickable reference like `[C1]` (library passage) or `[A1]` (attached file passage) tied to an exact chunk, page number, heading, and visual bounding box in the original document.

---

## 2. Inside the `.vera` File Format

At the binary level, a `.vera` file is not a proprietary blob — it is a standard **SQLite 3 database** following [VERA Format Specification v0.2](vera-spec-v0.2.md). You can inspect it with any SQLite viewer, though the `vera` CLI, Python API, and MCP server are the stable interfaces.

Every valid `.vera` file passes `PRAGMA integrity_check`, enforces foreign keys during writes, ignores unknown tables/columns for forward compatibility, and allows optional extension tables prefixed with `x_`.

### What lives inside a `.vera` file

A v0.2 archive contains **six required structures**:

| Table | Role | Key details |
|---|---|---|
| `vera_metadata` | Archive-level key/value headers | Required keys: `format_name` (`VERA`), `format_version` (`0.2`), `created_at`, `created_by`, `creator_library`, `default_embedding_model`, `default_embedding_dimension`, and caller-owned JSON `archive_metadata` (plus optional `default_embedding_normalization`: `l2`, `none`, or `unknown`). |
| `chunks` | The searchable text units | Stores `chunk_id`, non-empty `text`, timestamps, and free-form `metadata_json` (conventions include `source_filename`, `page_start`, `page_end`, `heading_path`, `regions`, `parent`, and nested `document` / `sheet` fields). |
| `embeddings` | One vector per chunk | 1:1 foreign key to `chunks`. Stores `model_name`, `model_dimension`, `vector_format` (`float32_le`), and a raw little-endian IEEE-754 float32 `BLOB` of exact byte length `4 × model_dimension`. |
| `chunks_fts` | Keyword search index | SQLite FTS5 virtual table (`chunk_id UNINDEXED`, `text`) synced 1:1 with `chunks` for fast full-text keyword matching. |
| `attachments` | Opaque binary payloads | Stores optional blobs (`data`) with `mime_type`, `filename`, `metadata_json`, and a lowercase SHA-256 `hash` — typically the original source document and extracted figure PNGs. |
| `chunk_attachments` | Links chunks to attachments | Join table (`chunk_id`, `attachment_id`, `role`) so search hits can surface nearby figures or link back to the stored original without `vera-doc` knowing anything about PDFs or images. |

This separation is intentional: **`vera-doc` does not know what a PDF is.** It stores final chunks, vectors, JSON metadata, and opaque bytes. Parsing, OCR, layout detection, and chunking live strictly outside the format in `vera-ingest` and its plugins.

### How a `.vera` file is created

When you convert a source document (from the desktop app or `vera convert`), `vera-ingest` runs a clean pipeline:

1. **Choose a pipeline** from the file extension (or an explicit `--parser` / per-folder rule): `pymupdf` for PDFs, `markdown` for Markdown, `ooxml` for `.docx`/`.pptx`/`.xlsx`, or an installed plugin like `docling` or `vision`.
2. **Parse & extract** pages, layout blocks, tables, optional selective OCR (with Tesseract), figure images, highlight bounding boxes, and structured metadata (including any **extraction manifest** field cards).
3. **Chunk** the layout blocks into retrievable `IngestChunk` units (by default, heading-aware sliding windows counted in whitespace-split words) and attach source provenance, page spans, and `regions`.
4. **Embed** every chunk through the selected embedding provider (`hashing`, local ONNX MiniLM / Sentence Transformers, OpenAI, or a custom `vera.embedders` plugin).
5. **Write & validate atomically** into a temporary sibling file, verify integrity, record the **user manifest** (`archive_metadata["user_manifest"]`) and parser diagnostics, and rename into place (`<filename>.vera`).

### How `.vera` files are consumed at scale

- **Single archive (`VeraDocument`)**: Opens one `.vera` file directly and runs SQLite FTS5 keyword search, NumPy float32 cosine similarity, or hybrid score fusion, with `where` metadata filters evaluated before `top_k`.
- **Folder corpus (`VeraCorpus`)**: Searches a directory (optionally recursive, with `--include` / `--exclude` globs) as one corpus. When a fresh collection index exists, it uses that automatically; otherwise it falls back to direct fan-out across the `.vera` files.
- **Collection index (`.vera-index/`)**: Created by `vera index build` or managed-library sync. Stores a unified SQLite manifest + FTS5 table (`index.sqlite3`) alongside contiguous L2-normalized NumPy vector matrices (`vectors-<model-hash>-<dimension>.npy`) grouped by embedding model and dimension inside versioned `generations/generation-<id>/` directories. Builds publish atomically via `current.json` and `build.lock`; the `.vera` files always remain the source of truth.
- **Managed libraries (`.vera/`)**: Created by `vera library init` or adding a library in the desktop app. A normal folder of source documents gains a hidden `.vera/` directory containing `archives/` (mirrored `.vera` files preserving source extensions), `index/` (the collection index), `trash/` (deleted archives retained for 30 days), and `library.json` (saved library settings and per-folder pipeline rules).
- **Multi-library scope (`LibrarySet`)**: Searches several libraries together while each keeps its own index and exclusions, combining per-library rankings via **Reciprocal Rank Fusion (RRF)**.

---

## 3. Application Architecture — From the Outside In

VERA's desktop application pairs an **Electron + React/TypeScript shell** with a **local Python sidecar** (`python -m vera_app.sidecar`) communicating over newline-delimited JSON on stdio. The app calls `vera-doc` and `vera-ingest` directly inside that sidecar rather than shelling out to the CLI.

### Zoomed-out overview

![VERA architecture sketch](assets/vera-architecture-sketch.svg)

At the highest level, VERA splits into four cooperating areas:

- **App Layer** — The Electron shell, React workspace UI, Explorer, Source Viewer, Modes, Sessions, VERA Pro account, and Settings.
- **Processing Layer** — Document ingestion and conversion, hybrid search tools, unranked metadata filtering, visual grounding, OCR, embeddings, and plugins.
- **Data Layer** — Portable `.vera` archives, stored `user_manifest` field cards, collection indexes, and system prompt structures.
- **Chat & Agent Runtime** — The multi-turn agent loop, model provider abstraction, `[C#]`/`[A#]` citation resolution, answer trace, Markdown report drafts, and external MCP / Cloud Relay access.

### Chat and search architecture

![VERA chat and search architecture](assets/vera-chat-search.svg)

Notice that VERA has **two distinct entry paths** that converge on the same retrieval engine:

1. **Standalone Search** (`CenterSearchView.tsx`) goes directly to `search.py` and `vera_doc`. It works 100% offline with no LLM configured and returns ranked hits, figures, and highlight regions immediately.
2. **Agentic Chat** (`CenterChatView.tsx` → `vera_app/chat.py`) sends the user's message, session `history`, `prior_evidence`, and active `mode` into a multi-turn loop. The model decides when to call `search`, `filter`, `search_attachments`, `view_figure`, or `write_markdown`, then synthesizes a grounded answer. If a model provider rejects tool calling (`ToolsUnsupportedError`), VERA automatically falls back to a one-shot retrieve-then-answer pass.

### Request-to-response lifecycle and query building

![VERA chat request-to-response flow](assets/vera-request-response-flow.svg)

Tracing a single chat turn shows exactly how raw user text becomes a search query and a cited answer:

1. **Send message + session context** (`main.tsx`): The renderer appends the user turn optimistically, attaches conversation `history`, `prior_citations`, `prior_evidence`, any attached files/images, and the active scope (single file, subfolder, library, or multiple libraries), and invokes the sidecar `answer` action while subscribing to live streaming events.
2. **Expand `/command` & assemble prompt** (`commands.py`, `chat.py`): If the message contains a `/command` token, VERA strips it, optionally switches modes, expands `{{ input }}`, and merges locked `tool.arg` bindings (command overrides mode). It then builds the system message and user message.
3. **LLM crafts the search or filter query** (`chat.py`, `llm.py`): There is no separate query-rewriting service. Guided by the active mode's instructions and the user manifest, the LLM itself translates the user's question into discriminating keywords or phrases, selects `mode` (`hybrid`, `semantic`, or `keyword`), `top_k`, `quality`, and any `where` metadata filter.
4. **Dispatch & enforce locked bindings** (`agent_tools.py`): `ToolTable.dispatch()` checks per-tool call budgets and runs `apply_bindings()`, overwriting any model-supplied arguments with locked values from the mode or slash command.
5. **Query preparation & execution** (`search.py`, `_document_search.py`, `_fts.py`, `embeddings.py`):
   - Pre-`top_k` `where` filters narrow candidate archives and chunks (`_where.py`).
   - Keyword retrieval sanitizes the query for SQLite FTS5 (`safe_fts_query()`).
   - Semantic retrieval embeds the query with the archive's recorded embedder (`ONNX MiniLM`, `OpenAI`, `hashing`, or plugin).
   - Hybrid mode blends semantic and keyword rankings (or fuses model groups/libraries via RRF).
6. **Quality cutoff, deduplication & citation registration** (`SearchTool.run()`): Chat search drops hits below a relative score ratio of the top hit (`strict` 0.85, `balanced` 0.55, `permissive` 0.0), skips already-cited chunks so re-searches surface fresh evidence, registers stable `[C#]` / `[A#]` IDs in `CitationRegistry`, and queues figure images within the per-answer image budget.
7. **Stream final answer, resolve citations & persist session**: `AnswerStream` emits `answer_delta` events (filtering out leaked inline tool-call markers), retries text-only if a provider rejects vision (`VisionUnsupportedError`), resolves `[C#]`/`[A#]` markers, drops any citations excluded by bound filters, loads missing highlight `regions`, records the full `trace`, and returns the answer so the renderer calls `saveSession` to persist turns and citations to disk (trace events stay in memory for the current window).

### System prompt cascade

![System prompt layered cascade](assets/vera-system-prompt-cascade.svg)

Every chat turn builds its `role: "system"` message top-to-bottom in `packages/vera-app/src/vera_app/chat.py`, paired with the active `tools[]` definitions:

1. **Top-level instructions & persona** *(always)* — Loaded from the active mode file (`modes_builtin/*.md` or user override in `userData/modes`), falling back to `DEFAULT_RAG_INSTRUCTIONS`.
2. **Search, filter & answer rules** *(always)* — Mode-specific guidance on query craft, quality escalation, facet-first filtering, plain-text `[C#]` citations, and handling missing or conflicting evidence.
3. **Attachments guidance** *(conditional)* — Short note appended when `file_attachments` are present, explaining inline vs. searchable `[A#]` attachments, `search_attachments`, and `view_figure`.
4. **Locked tool bindings** *(conditional)* — Generated by `binding_note(ctx.bindings)` to inform the model of fixed `tool.arg` constraints that are also hidden from tool schemas.
5. **User manifest & scope context** *(conditional)* — Generated fresh on every turn by `user_manifest_block(request)` from persisted `archive_metadata["user_manifest"]`: lists the library name, open documents (up to 12 shown), per-file header facts, and deduplicated field cards with scopes, types, searchability, and natural-language extraction hints.
6. **Tool definitions (`tools[]` payload)** *(companion per turn)* — JSON schemas from `ToolTable.schemas()` for every allowlisted, applicable, in-budget tool (`search`, `filter`, `search_attachments`, `view_figure`, `write_markdown`).

---

### Feature, Tool, Mode, and Plugin Vocabulary

Every named piece of VERA is listed below by layer so you can map concepts straight to code.

#### App Layer (`packages/vera-app`)

- **Desktop app** — The three-pane Electron + React workstation (Explorer sidebar, Chat/Search center, Source Viewer pane) powered by a local Python sidecar. *(`vera-app/electron`, `vera-app/src/renderer`)*
- **File explorer** — Tree view in the left sidebar showing **Libraries** (indexed search scopes) and plain **Folders** (browse/convert only), pairing source files with their `.vera` archives and showing green/grey conversion dots and folder sync badges. *(`vera-app/src/renderer/components/ExplorerPanel.tsx`, `lib/explorer.ts`)*
- **Libraries** — Folders configured as managed VERA libraries with a hidden `.vera/` mirror, automatic sync, subfolder scoping, trash recovery, and per-folder pipeline rules. *(`vera-app/src/vera_app/library.py`, `vera-ingest/library.py`, `ManagedLibraryModal.tsx`)*
- **Standalone search** — Direct offline hybrid, semantic, or keyword search UI with no LLM required, returning ranked passages, figures, and visual highlights. *(`CenterSearchView.tsx`, `hooks/useSearch.ts`, `vera-app/src/vera_app/search.py`)*
- **Chat** — Grounded conversational assistant running a multi-turn tool-calling agent loop over the active file, folder, or library scope. *(`CenterChatView.tsx`, `ChatComposer.tsx`, `vera-app/src/vera_app/chat.py`)*
- **Modes** — Markdown files with YAML-style frontmatter that pair system prompt instructions with retrieval defaults (`search_mode`, `top_k`, `context_chunks`, `include_figures`), loop budgets (`max_searches`, `max_chunks`, `max_figure_images`), `search_policy`, tool allowlists, and `tool.arg` bindings. Ships with **Ask** (concise, answer-first), **Research** (broad, multi-angle investigation surfacing conflicts), and **Summarize** (structured overviews); users can add or override modes in `userData/modes`. *(`vera-app/src/vera_app/modes.py`, `modes_builtin/*.md`)*
- **Slash commands & tool bindings** — Per-message Markdown files in `userData/commands` invoked with `/command-id` that expand a `{{ input }}` template, optionally switch modes, and bind fixed `tool.arg` overrides enforced at dispatch and citation filtering. *(`vera-app/src/vera_app/commands.py`, `agent_tools.py`, `renderer/lib/commands.ts`)*
- **Chat sessions** — Multi-turn conversation threads persisted to disk with turn history and stable session-wide `[C#]` citation IDs so follow-up questions reuse prior evidence. *(`electron/main.ts`, `renderer/lib/sessions.ts`, `lib/priorEvidence.ts`, `ChatsSidebar.tsx`)*
- **Chat model providers** — Unified OpenAI-compatible and OpenAI Responses API client supporting **VERA Pro**, **OpenAI**, **OpenRouter**, local **Ollama**, local **LM Studio**, and custom endpoints, with model discovery, reasoning effort controls, and automatic streaming/tool/vision fallbacks. *(`vera-app/src/vera_app/llm.py`, `renderer/lib/providers.ts`, `ProviderSettings.tsx`)*
- **Answer trace** — Live and inspectable per-turn log of every `llm_request` (with image blobs redacted), `tool_call`, `search_start`/`search_done`, `llm_response`, token usage, and raw `provider_error_detail` for debugging and trust. *(`renderer/components/activity/ActivityTrace.tsx`, `TraceView.tsx`, `vera-app/src/vera_app/chat.py`)*
- **Markdown drafts** — First-class `write_markdown` agent tool that writes citation-resolved Markdown reports into a session drafts folder, displayed as interactive cards with Save As support. *(`vera-app/src/vera_app/markdown_drafts.py`, `renderer/components/DraftCard.tsx`)*
- **Figures & figure vision** — Lists and renders stored figure PNGs with captions and pages; during chat, figure images within `max_figure_images` (or opened via `view_figure`) are passed as multimodal image parts to vision-capable models, gracefully stripping images on `VisionUnsupportedError`. *(`vera-app/src/vera_app/search.py`, `chat.py`, `chat_attachments.py`)*
- **Chat attachments** — Lets users drop documents or images onto a chat message: small converted documents are pasted inline into the user message, larger ones become searchable via `search_attachments` with `[A#]` citations, and images travel beside the prompt or via `view_figure`. *(`vera-app/src/vera_app/chat_attachments.py`, `renderer/lib/fileAttachments.ts`)*
- **Source viewers** — Right-pane document previewers for PDF (PDF.js with bundled WASM via custom `vera-pdfjs://` protocol and cached source files via `vera-source://`), Markdown, Excel spreadsheets, and PowerPoint slides, highlighting exact cited passages. *(`PdfSourceViewer.tsx`, `MarkdownSourceViewer.tsx`, `SheetSourceViewer.tsx`, `SlideSourceViewer.tsx`, `vera-app/src/vera_app/source.py`)*
- **Open from the shell** — Single-instance desktop integration for double-clicking `.vera` files, **File > Open...**, and `vera://` deep links, opening standalone archives without overwriting saved library lists. *(`electron/file-open.ts`, `electron/main.ts`)*
- **VERA Pro sign-in** — Optional account authentication via browser handoff (`vera://auth/callback`) with Electron `safeStorage` token encryption, per-user OpenRouter model key provisioning, and monthly allowance display. *(`electron/pro-account.ts`, `src/shared/pro.ts`, `AccountSection.tsx`, `SidebarAccount.tsx`)*
- **App updates** — Automatic signed Windows NSIS installer checks against GitHub Releases via `electron-updater` at startup and on **Help > Check for updates**. The check shows download progress, then asks for a restart when the download finishes. **Settings → Diagnostics → Include prerelease updates** includes prereleases. *(`electron/updates.ts`)*
- **System theme** — Native light and dark appearance driven automatically by OS `prefers-color-scheme` CSS rules. *(`renderer/styles.css`)*
- **Electron–Python sidecar IPC** — Private newline-delimited JSON protocol over stdio between Electron main and `vera_app.sidecar`, supporting streaming progress/answer events, structured errors, `cancel`/`skip` tokens, and sidecar log teeing (`userData/logs/sidecar.log`). *(`electron/json-line-process.ts`, `src/shared/protocol.ts`, `vera_app/protocol.py`, `vera_app/sidecar.py`)*

#### Processing Layer (`packages/vera-ingest*`, `vera-doc`, `vera-app`, `vera-lab`, `vera-cli`)

- **Ingestion pipeline & Convert** — Provider-neutral single-file and recursive batch conversion workflow that discovers supported sources, skips unchanged validated archives by `source_file_hash`, renames legacy stem archives, enforces chunk/block invariants, and publishes `.vera` files atomically. *(`vera-ingest/convert.py`, `pipeline.py`, `vera-app/convert.py`, `ConvertPanel.tsx`)*
- **Built-in & optional parsers** — `pymupdf` (default PDF + table extraction via PyMuPDF and `pdfplumber` + selective Tesseract OCR), `markdown` (native Markdown with line/column spans), `ooxml` (Word `.docx`, PowerPoint `.pptx`, Excel `.xlsx`), and optional `docling` (higher-fidelity layout parser installable via `vera[docling]` or separate Python env). *(`vera-ingest-pymupdf`, `vera-ingest/markdown`, `vera-ingest-ooxml`, `vera-ingest-docling`)*
- **Search tools** — Ranked retrieval exposing `hybrid`, `semantic`, and `keyword` modes, adjacent `context_chunks`, nearby `figures`, pre-`top_k` `where` filters, plus chat-side relative `quality` cutoffs and duplicate suppression. *(`vera-doc/_document_search.py`, `corpus.py`, `ranking.py`, `vera-app/chat.py`)*
- **Filtering tools** — Unranked, uncapped metadata enumeration (`vera filter` / chat `filter` tool) that returns `facets` (filterable field names and low-cardinality distinct values) when called without `where`, and returns every matching chunk with file, page, and highlight regions when `where` is supplied. Supports exact equality, IN lists, and numeric `.gte`/`.lte` bounds. *(`vera-doc/_where.py`, `vera-ingest/viewer.py`, `vera-app/chat.py`)*
- **Visual grounding** — Maps every chunk back to exact visual coordinates in the original source: PDF page bounding boxes (`page_number`, `bbox`, `page_width`, `page_height` in top-left page points) and Markdown `text_span` line/column locators, stored in chunk metadata `regions` so viewers and MCP clients can highlight the exact source span. *(`vera-ingest/viewer.py`, `vera-ingest-pymupdf/parser.py`, `vera-ingest/markdown/parser.py`)*
- **Embeddings** — Pluggable vectorizers under `vera.embedders`: zero-dependency `hashing` (CLI default), bundled local ONNX `all-MiniLM-L6-v2` (desktop default, with Sentence Transformers fallback for CLI `ml` extra), bundled `vera-embed-openai` (`openai:text-embedding-3-small` / `-large`), and third-party plugins. *(`vera-doc/embeddings.py`, `onnx_minilm.py`, `vera-embed-openai`)*
- **OCR language packs** — Curated Tesseract `.traineddata` management (`vera ocr-languages list` / `download` and Settings UI) on top of bundled English OCR data for selectively OCRing scanned or image-heavy PDF pages. *(`vera-ingest-pymupdf/tessdata_manager.py`, `OcrLanguagePackManager.tsx`)*
- **Extraction manifests** — Versioned JSON schemas (`pipeline_options["extraction_manifest"]`) defining structured attribute fields (`name`, `type`, `scope`, `embed`, `hint`, `values`) and layout region types shared between libraries and plugins like `vision` (LLM layout and custom metadata). *(`vera-ingest/extraction.py`, `renderer/components/InputsForm.tsx`)*
- **Plugins & external Python environments** — Extensible plugin loading from entry points, user plugin folders (`VERA_PLUGIN_DIRS`), and separate Python environments (`VERA_PIPELINE_PYTHON` / **Settings → Plugins**), letting heavy or specialized parsers (Docling, `vision`) run in an isolated child interpreter without bloating the packaged desktop app. *(`vera-ingest/plugins.py`, `external.py`, `vera-app/plugins.py`, `PluginsSection.tsx`)*
- **Library health & folder sync** — Watches managed library folders for changes, runs periodic 10-minute reconciliation, tracks hashing/conversion/rename/trash progress, warns before large deletions, and surfaces actionable failures in the status bar health popover. *(`electron/folder-watch.ts`, `renderer/lib/libraryHealth.ts`, `hooks/useLibrarySyncTasks.ts`, `LibraryHealthPopover.tsx`)*
- **Multi-library search** — Searches across several selected libraries as one unified scope, fusing each library's independent index rankings with Reciprocal Rank Fusion. *(`vera-app/src/vera_app/library_set.py`)*
- **Retrieval evaluation** — Benchmark runner (`vera eval`) that scores `semantic`, `keyword`, and `hybrid` retrieval against JSON/YAML query sets (such as those in `examples/`) so search changes can be measured objectively. *(`vera-cli/evaluate.py`, `docs/evaluation.md`)*
- **Layout lab** — Diagnostic inspection tool (`vera-lab` CLI and desktop **Layout report**) that renders normalized extraction blocks, regions, lint checks, and statistics to standalone HTML so developers and power users can debug parsing quality. *(`packages/vera-lab`, `vera-app/src/vera_app/layout_lab.py`)*

#### Agent & External Access (`packages/vera-mcp`, `packages/vera-app/electron`, `plugins/`)

- **Unrestricted local MCP server** — Stdio MCP server (`vera mcp`, installed via `vera[mcp]`) exposing 12 tools (`vera_library_info`, `vera_library_status`, `vera_search`, `vera_corpus_search`, `vera_filter`, `vera_inspect`, `vera_validate`, `vera_figures`, `vera_get_figure`, `vera_get_page`, `vera_get_chunk`, `vera_get_chunk_regions`). *(`packages/vera-mcp/src/vera_mcp/server.py`, `source_viewer.py`)*
- **Desktop loopback agent service** — Managed single-process loopback MCP service (`vera-sidecar mcp-service`) with token auth (`safeStorage`), scoped `library_roots`, and a stdio forwarder (`mcp-connect`) so Cursor, VS Code, and Claude Desktop share one loaded embedder and one permission grant. *(`vera-mcp/service.py`, `connect.py`, `access_policy.py`, `electron/service-manager.ts`, `AgentAccessSection.tsx`)*
- **Cloud relay & multi-computer routing** — Outbound WebSocket connection from Desktop to `VERA_PRO_RELAY_URL` allowing cloud assistants (ChatGPT, Claude, Grok) to query approved local libraries while Desktop is running, with automatic or pinned computer routing across devices. *(`electron/relay-client.ts`, `relay-control.ts`, `relay-socket.ts`, `device-identity.ts`)*
- **Portable Agent Skill & IDE plugin** — Reusable Agent Skill (`plugins/vera/skills/vera-search/SKILL.md`), CLI/MCP workflow references, `.mcp.json`, and `.codex-plugin/plugin.json` teaching AI coding agents how to retrieve, cite, filter, and visually ground answers from `.vera` files. *(`plugins/vera/`)*

#### Data Layer (`packages/vera-doc`, `vera-ingest`, `vera-app`)

- **Vera file (`.vera`)** — Single-file SQLite 3 vector database holding chunks, float32 embeddings, FTS5 text, JSON metadata, and SHA-256-verified attachments. *(`vera-doc/document.py`, `_schema.py`, `models.py`)*
- **User manifest** — Persisted `archive_metadata["user_manifest"]` summary of structured field cards (names, scopes, types, searchability, hints) emitted at ingest and lazily backfilled for older archives, read fresh on every chat turn and deduplicated across files sharing the same schema. *(`vera-ingest/user_manifest.py`, `vera-app/metadata_context.py`)*
- **System prompt structure** — Layered instruction assembly combining mode persona/rules, attachment guidance, locked bindings, user manifest, and active tool schemas. *(`vera-app/chat.py`, `modes.py`, `metadata_context.py`)*
- **Archive validation** — Strict structural and integrity checker (`vera validate`) verifying SQLite integrity, required headers, 1:1 chunk/embedding/FTS parity, vector byte lengths, attachment SHA-256 digests, and foreign references. *(`vera-doc/validation.py`)*
- **Source export** — Extracts the stored original source document (e.g., the PDF) back out of a `.vera` archive (`vera export`). *(`vera-ingest/viewer.py`, `vera-app/source.py`)*

---

## 4. Practical Walkthrough: Using VERA as an End User

### Step 1: Install and launch

- **Windows desktop app (easiest):** Download `VERA.Setup.<version>.exe` from [GitHub Releases](https://github.com/dkylewillis/vera/releases) and run the installer. It registers `.vera` file associations and the `vera://` sign-in link, and checks for updates automatically.
- **Desktop app from source (Windows, macOS, Linux):** Requires Git, Python 3.10+, [uv](https://docs.astral.sh/uv/), and Node.js 22+. From the repo root run `npm run app:install`, then `npm run app:dev` (which vendors the local ONNX MiniLM graph and opens Electron).
- **CLI / Python only:** Install with `pip install vera` (or `uv sync --extra dev --extra onnx --extra mcp` inside a checkout).

### Step 2: Open a document or create a library

- **Single archive:** Double-click any `.vera` file in your OS file manager or press `Ctrl/Cmd+O` (**File > Open...**) to inspect, search, and preview it directly.
- **A whole folder of documents (recommended):** Click **File > Add Library...** (`Ctrl/Cmd+Shift+O`) or the **+** next to **Libraries** in Explorer and pick a folder of PDFs, Markdown, Word, PowerPoint, or Excel files.
  - VERA creates a hidden `.vera/` folder inside it, converts new files into `.vera/archives/` (using local ONNX MiniLM embeddings by default — no API key needed), and builds a collection index.
  - The library stays searchable while that work runs. The footer stays **Ready**, with a quiet **Updating in the background** note and a **Stop** button. Open the library chip for the step in progress.
  - Converted documents show a **green dot**; unconverted ones show a **grey dot**. Click any subfolder to scope Search and Chat to just that subfolder, or check specific files to narrow the scope further.
- **Plain folder (browse without indexing):** Use **File > Open Folder...** if you just want to peek at files or convert a few on demand.

### Step 3: Search offline right away

Switch the center tab to **Search** (no AI provider needed):

- Type a natural-language question or exact phrase. **Hybrid** (semantic + keyword) is the best default; switch to **Keyword** for part numbers, codes, or exact section titles, or **Semantic** for paraphrased concepts.
- Click any hit to open the original document in the right-hand **Source Viewer**, scrolled straight to the matching page with yellow highlight boxes drawn over the exact passage.

### Step 4: Chat with grounded citations and inspect the Answer Trace

1. **Connect a model provider:** Open **File > Settings** (`Ctrl/Cmd+,`). Either sign in under **Account** for **VERA Pro**, or open **AI providers** to paste an OpenAI/OpenRouter API key or connect to local **Ollama** or **LM Studio**.
2. **Pick a mode:** Choose **Ask** (fast, direct answers), **Research** (multi-search deep dives that surface conflicts), or **Summarize** (structured overviews) — or type a custom `/command` from your `userData/commands` folder.
3. **Ask a question (and optionally drop files or images):** VERA shows live status as it searches, filters, and streams the answer.
4. **Verify every claim:**
   - Inline badges like `[C1]` (library) and `[A1]` (attached file) link straight to the exact source passage. Click a citation to highlight its region in the **Source Viewer** or inspect any attached figure.
   - Toggle **Trace** on any answer to open the **Answer Trace**: you can inspect every prompt sent to the model, every `search` and `filter` call (including exact queries, modes, and hit counts), token usage, and any raw provider error details.
   - Ask for a written report when you want a standalone file — VERA can invoke `write_markdown` and hand you a draft card you can save as `.md`.

### Step 5: Connect external AI assistants (optional)

- **From Desktop:** Open **File > Settings → Agent access**, add the folders you want to share, and pick either **On this computer** (copy the ready-made snippet for Cursor, VS Code, or Claude Desktop) or **In the cloud** (connect ChatGPT, Claude, or Grok through VERA's cloud relay while Desktop is open).
- **From the terminal:** Run the same workflows directly via CLI:

```bash
vera convert manual.pdf manual.vera --json
vera search ./library "stormwater detention requirements" --recursive --pretty --context-chunks 1
vera filter ./library --where record_type=detail --json
vera inspect manual.vera --json
vera export manual.vera recovered.pdf
```

---

## 5. Contributor's Map

![VERA repository file structure](assets/vera-file-structure.svg)

### How the monorepo is organized

VERA is a `uv` workspace of **11 independently installable Python/Electron packages** under `packages/`, plus supporting top-level directories:

| Path | What lives here |
|---|---|
| `packages/vera-doc/src/vera_doc` | **Core engine.** `.vera` SQLite schema (`_schema.py`), `VeraDocument`, `VeraCorpus`, `VeraCollectionIndex`, hybrid ranking (`ranking.py`), FTS5 (`_fts.py`), `where` filters (`_where.py`), embedder registry (`embeddings.py`, `onnx_minilm.py`), and `validation.py`. |
| `packages/vera-ingest/src/vera_ingest` | **Ingest core.** Pipeline registry & descriptors (`pipeline.py`, `descriptors.py`), plugin discovery (`plugins.py`), external-env runner (`external.py`), shared chunking (`chunking.py`), atomic convert (`convert.py`), managed library sync (`library.py`), extraction manifests (`extraction.py`), user manifest writer (`user_manifest.py`), native Markdown parser (`markdown/`), and viewer/export helpers (`viewer.py`). |
| `packages/vera-ingest-pymupdf` | Default PDF ingest plugin (PyMuPDF + `pdfplumber` + selective Tesseract OCR + `tessdata_manager.py`). |
| `packages/vera-ingest-ooxml` | Bundled Office ingest plugin (`docx.py`, `pptx.py`, `xlsx.py`). |
| `packages/vera-ingest-docling` | Optional high-fidelity Docling ingest plugin (`uv sync --extra docling`). |
| `packages/vera-embed-openai` | Official stdlib-`urllib` OpenAI embeddings plugin (`vera.embedders`). |
| `packages/vera-cli` (+ `vera-cli-compat`) | The `vera` CLI (`commands.py`, `main.py`), JSON/pretty formatting, and retrieval evaluation (`evaluate.py`). |
| `packages/vera-mcp/src/vera_mcp` | Thin MCP server (`server.py`), loopback Desktop agent service (`service.py`), stdio forwarder (`connect.py`), access policy (`access_policy.py`), and source viewer helpers (`source_viewer.py`). |
| `packages/vera-app` | Desktop app: `electron/` (main process, preload, IPC, folder watch, service manager, cloud relay, Pro auth, auto-updater), `src/renderer/` (React UI, components, hooks, viewers), `src/shared/` (protocol & contracts), and `src/vera_app/` (Python sidecar, `chat.py`, `llm.py`, `modes.py`, `commands.py`, `agent_tools.py`, `citations.py`, `metadata_context.py`). |
| `packages/vera-lab/src/vera_lab` | Contributor layout lab (`vera-lab` CLI and desktop Layout report HTML renderer + block/region linter). |
| `plugins/vera/` | Portable Agent Skill (`skills/vera-search/SKILL.md`, CLI/MCP references), `.mcp.json`, and `.codex-plugin/plugin.json`. |
| `docs/` | MkDocs human documentation, format specs (`vera-spec-v0.2.md`), architecture notes, and diagrams (`docs/assets/`). |
| `scripts/` & `.github/` | Dev/build launchers (`app-dev.js`, `app-dist.js`, `package-local-plugin.py`), CI checks, and signed Windows release workflows. |
| `tests/`, `fixtures/`, `benchmarks/`, `examples/` | Cross-package boundary tests (`test_package_boundaries.py`), doc-contract tests (`test_documentation.py`), eval query sets, corpus benchmarks (`dev/benchmarks/benchmark_corpus.py`), and the runnable `examples/embedding-plugin/`. |
| `supabase/` | Currently holds only local Supabase CLI `.temp/` link metadata (no backend source code lives in this repo). |

### The golden architectural rule: one-way dependencies

Every dependency points inward toward `vera-doc`:

```text
vera-ingest-pymupdf ─┐
vera-ingest-docling ─┤
vera-ingest-ooxml ───┤
vera-embed-openai ───┤
vera-ingest ─────────┼──> vera-doc
vera-cli ────────────┤
vera-mcp ────────────┤
vera-app ──> vera-lab┘
```

`vera-doc` must **never** import `vera_ingest`, `vera_app`, `vera_mcp`, `vera_cli`, or any document-format library. `tests/test_package_boundaries.py` enforces this automatically.

### Where to start when adding a feature

- **Add a new chat model provider:**
  1. Add a preset (or update provider metadata) in `packages/vera-app/src/renderer/lib/providers.ts` and wire any new settings UI in `packages/vera-app/src/renderer/components/ProviderSettings.tsx`.
  2. If the provider speaks standard OpenAI Chat Completions, `OpenAiCompatibleProvider` in `packages/vera-app/src/vera_app/llm.py` already handles streaming, tool calls, and vision fallback. If it needs a custom wire protocol, implement the `LlmProvider` protocol beside `OpenAiCompatibleProvider` and `OpenAiResponsesProvider` in `llm.py` and dispatch to it in `chat()` / `generate()`.
- **Add a new ingest pipeline plugin (parser or file format):**
  1. Follow [Creating an ingest pipeline plugin](creating-an-ingest-pipeline.md). Implement a callable `(source_path: str, request: IngestRequest) -> IngestResult` using `IngestBlock`, `IngestChunk`, and optionally `build_chunks_from_blocks` from `vera_ingest.chunking`.
  2. Advertise supported extensions via `PipelineCapabilities.source_formats` and register under the `[project.entry-points."vera.ingest_pipelines"]` entry-point group (or load dynamically via `VERA_PLUGIN_DIRS` / `VERA_PIPELINE_PYTHON`).
- **Add a new embedding provider:**
  1. Follow [Creating an embedding provider plugin](creating-an-embedding-provider.md) and copy the two-file template in `examples/embedding-plugin/`.
  2. Expose `model_name`, `dimension`, `normalization`, and `embed(texts)`, and register under `[project.entry-points."vera.embedders"]`. Built-in registration lives in `packages/vera-doc/src/vera_doc/embeddings.py`.
- **Add or tune a search backend / ranking strategy:**
  1. Single-file search lives in `packages/vera-doc/src/vera_doc/_document_search.py` and `_fts.py`; score normalization and RRF live in `ranking.py`.
  2. Indexed multi-file corpus search lives in `collection.py`, `_index_build.py`, and `corpus.py`; multi-library fusion lives in `packages/vera-app/src/vera_app/library_set.py`.
  3. Measure any retrieval change with `vera eval` against `examples/*-queries.json` and check throughput with `dev/benchmarks/benchmark_corpus.py`.
- **Add a new chat tool or built-in mode:**
  1. Register an `AgentTool` in `_builtin_tools()` inside `packages/vera-app/src/vera_app/chat.py` (using `ToolTable` and `ToolContext` from `agent_tools.py`).
  2. Add or edit a mode Markdown file in `packages/vera-app/src/vera_app/modes_builtin/`.
- **Add a new Electron ↔ Python sidecar action:**
  1. Declare the action name in both `packages/vera-app/src/shared/protocol.ts` and `packages/vera-app/src/vera_app/protocol.py`, then wire its handler in `HANDLERS` inside `packages/vera-app/src/vera_app/sidecar.py`.
  2. `sidecar.py` verifies parity at import time, and `packages/vera-app/electron/protocol-contract.test.ts` checks the TypeScript/Python contract.

### Local development setup and checks

```bash
# Install Python workspace dependencies (add --extra docling if working on Docling)
uv sync --extra dev --extra onnx --extra ml --extra app --extra mcp

# Install Electron & React dependencies
npm --prefix packages/vera-app install

# Run standard checks before opening a PR
uv run ruff check packages tests dev/benchmarks conftest.py
uv run ruff format --check packages tests dev/benchmarks conftest.py
uv run mypy packages/vera-doc/src
uv run --extra dev pytest -q
npm run app:typecheck
npm --prefix packages/vera-app run test:unit
```

Whenever you change user-visible CLI flags, JSON output, MCP tools, or desktop behavior, update the matching human docs under `docs/`, the portable Agent Skill under `plugins/vera/skills/vera-search/`, and the documentation-contract tests (`tests/test_documentation.py`) in the same pull request.
