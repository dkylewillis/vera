# vera-lab Layout Report Redesign Plan

Replace the four-tab inspector sidebar (`chunk`, `File`, `map`, `Index`) with a compact two-tier clickable document-icon navigation bar, maximizing horizontal width for the page viewer (especially inside Electron's `LayoutReportPanel` iframe), preserving spatial grounding for extracted data types, and surfacing explicit SQLite schema backing links.

## Architecture Overview

- **Navigation Bar (`nav#archive-nav`):** Single-row horizontal bar with clickable document-icon pills (inline SVG icon + short label + live count badge) split into two tiers by a vertical divider, scrollable horizontally on narrow viewports:
  - **Tier 1 (Extracted Data):** `Pages`, `Blocks`, `Chunks`, `Figures`, and `Tables` (explicitly marked as a filtered semantic view of `viewer_blocks` / `chunks.text`, not a separate SQLite table).
  - **Tier 2 (Archive & Diagnostics):** `Metadata`, `Schema`, `Issues`, and `Compare` (shown only when `data.runs.length >= 2`).
- **Three Layout Modes (`data-layout` on `.workspace`):**
  - `viewer` (`Pages` default): full-bleed page viewer so small documents do not waste half the viewport on a redundant page list; clicking any bounding box or toggling the **Page outline** button opens the right inspector pane on demand.
  - `split` (`Blocks`, `Chunks`, `Figures`, `Tables`, or `Pages` with active selection/outline): `Page Viewer | Inspector` side by side (`minmax(0, 1fr) minmax(340px, 460px)`), stacking vertically below `900px`.
  - `full` (`Metadata`, `Schema`, `Issues`, `Compare`): full-width workspace canvas (`1fr`).
- **Scroll Preservation:** Explicitly save `state.viewerScrollTop` before switching to `full` mode and restore it when returning to `viewer` or `split` mode (since Chromium resets `scrollTop` to `0` when an `overflow: auto` container becomes `display: none`).
- **Embedded Chrome Budget:** Move the six overlay layer checkboxes into `.viewer`'s toolbar beside `.pager`, keep `.view-header` to a tight single-row bar, and support `?embedded=1` so Electron's `LayoutReportPanel` does not duplicate the document title bar.

---

## Phase 1: Foundation (Navigation State, Icon Bar, Workspace Shell & Layout Switching)

- [ ] **Update HTML shell** — `packages/vera-lab/src/vera_lab/report.py`
  - In `_render_html()`:
    - Keep `header.app-header` compact (`#title`, `#subtitle`, `#parser-switch`), and hide it via CSS when `body.is-embedded` (`?embedded=1`).
    - Add `nav#archive-nav.archive-nav` directly below `header.app-header` for the two-tier document-icon bar.
    - Move the six overlay layer checkboxes out of `header.app-header` into a combined `.viewer-toolbar` inside `.viewer` alongside `nav#pager.pager` (plus a compact **Outline** toggle button shown in `Pages` mode).
    - Replace `.layout`, `.sidebar`, and `.inspector-tabs` with `.workspace[data-layout="viewer"]` containing `.viewer` (preserving `#pager` and `#pages`), `aside#inspector.inspector` (`#inspector-header`, `#inspector-body`, `#selection-detail`), and `main#full-stage.full-stage` (`hidden`, preserving `#archive` inside the metadata container so existing `test_lab.py` assertions stay green).

- [ ] **Define view registry, navigation state, and layout-mode switching** — `packages/vera-lab/src/vera_lab/assets/report.js`
  - Detect `?embedded=1` (and optional `?theme=light|dark`) from `window.location.search` at boot and apply `body.is-embedded` / `document.documentElement.dataset.theme`.
  - Expand `state` with `activeView: "pages"`, `previousView: null`, `inspectingSelection: false`, `pagesOutlineOpen: false`, `viewerScrollTop: 0`, `blockTypeFilter: "all"`, `blockQuery: ""`, `figureQuery: ""`, `issueSeverityFilter: "all"`, and `tablesCache: new WeakMap()`.
  - Add a declarative `VIEWS` array defining each view's `id`, `tier` (`"data"` | `"archive"`), `label`, inline SVG document icon, `layout` (`"viewer"` | `"split"` | `"full"`), `isFilter` (`true` only for `tables`), `backingTable`, `schemaNode`, `schemaNest`, `count(run)`, and `visible(data)`.
  - Implement `renderNav()` rendering Tier 1, a vertical `.nav-divider`, and Tier 2, each with icon, short label, live count badge, dimmed `.is-empty` state when count is `0`, and `.is-filter` badge/styling on `Tables`.
  - Implement `setActiveView(viewId)` end-to-end in Phase 1: saves `state.viewerScrollTop` before leaving a viewer-visible mode, computes effective layout (`"split"` when `activeView === "pages"` and `inspectingSelection || pagesOutlineOpen`), updates `.workspace.dataset.layout` and `#full-stage.hidden`, restores `viewerScrollTop` (or scrolls to `state.visiblePage`) on return, and removes `showTab()` / `.inspector-tabs` listeners.

- [ ] **Style workspace modes, horizontal icon bar, and viewer toolbar** — `packages/vera-lab/src/vera_lab/assets/report.css`
  - Implement `.workspace[data-layout="viewer"]` (`1fr`, `#inspector` hidden), `.workspace[data-layout="split"]` (`minmax(0, 1fr) minmax(340px, 460px)`), and `.workspace[data-layout="full"]` (`1fr`, `.viewer` and `#inspector` hidden).
  - Add styles for `.archive-nav`, `.nav-group`, `.nav-divider`, `.nav-item`, `.nav-item.active`, `.nav-item.is-empty`, `.nav-item.is-filter`, `.nav-icon`, `.nav-label`, `.nav-badge` (including warn/error tints for `Issues`), and compact `.viewer-toolbar` combining `.pager` + layer toggles.
  - Add `body.is-embedded header.app-header { display: none; }` (keeping `#parser-switch` visible in `.archive-nav` if `runs.length >= 2`).
  - Add `@media (max-width: 900px)` rules stacking `.viewer` above `#inspector` in `split` mode while keeping `.archive-nav` horizontally scrollable.
  - Fix the dark-mode CSS bug on line 47 (`--key-default: var(--key-default);` -> `--key-default: #94a3b8;`) and remove obsolete `.inspector-tabs` rules.

---

## Phase 2: Data-Type Views (Pages, Blocks, Chunks, Figures, Tables)

- [ ] **Build `Pages` view (full-bleed default + optional Page Outline)** — `packages/vera-lab/src/vera_lab/assets/report.js` & `packages/vera-lab/src/vera_lab/assets/report.css`
  - Default `Pages` to full-bleed `.viewer` (`pagesOutlineOpen: false`) so the full width goes to the rendered pages on load.
  - Implement `renderPagesView(run)` for the opt-in **Outline** drawer: scrollable list of pages showing page number, sheet number/title (`cd_sheet_number` / `cd_sheet_title`), dimensions (`pt` / `in`), OCR badge, block count, and chunk count, scrolling via `scrollToPage(pageNumber)` on click.

- [ ] **Build `Blocks` view** — `packages/vera-lab/src/vera_lab/assets/report.js` & `packages/vera-lab/src/vera_lab/assets/report.css`
  - Implement `renderBlocksView(run)`: search input + block-type filter chips (`All`, `paragraph`, `heading`, `table`, `caption`, `image`, `other` with per-type counts) + blocks grouped by page with type swatch, `block_id`, text preview, and `no bbox` indicator when `block.bbox` is absent.

- [ ] **Migrate and upgrade `Chunks` view** — `packages/vera-lab/src/vera_lab/assets/report.js` & `packages/vera-lab/src/vera_lab/assets/report.css`
  - Refactor `renderIndex()` / `filterIndex()` into `renderChunksView(run)`: search filter over chunks grouped by `metadata.record_type` (falling back to `"chunk"`), showing page span (`p. 1-2`) and token count badges.

- [ ] **Build `Figures` view** — `packages/vera-lab/src/vera_lab/assets/report.js` & `packages/vera-lab/src/vera_lab/assets/report.css`
  - Implement `renderFiguresView(run)`: searchable thumbnail card list over `run.document.figures` rendering `data_url` preview, caption or filename, page number, mime type, and empty-state copy when `figures.length === 0`.

- [ ] **Build `Tables` filtered semantic view** — `packages/vera-lab/src/vera_lab/assets/report.js` & `packages/vera-lab/src/vera_lab/assets/report.css`
  - Implement memoized `extractTables(run)` (cached per `run` in `state.tablesCache` so the nav badge and list always agree) returning:
    1. All `viewer_blocks` where `block_type === "table"`.
    2. Deduplicated chunks not already linked to a table block whose `text` matches a **strict** markdown pipe table (header row `|...|` + valid separator row `| --- | --- |` + at least one data row `|...|`), avoiding false positives on pipe-delimited notes or title blocks.
  - Implement `renderTablesView(run)` displaying an explicit filtered-view callout (*"Filtered from `viewer_blocks` (`block_type=\"table\"`) and markdown tables in `chunks.text` — not a separate SQLite table"*), an optional *"Solo table overlays"* toggle, formatted table previews, and empty-state copy when count is `0`.
  - Optionally add `table_block_count` (`blocks_by_type.get("table", 0)`) in `packages/vera-lab/src/vera_lab/stats.py` for multi-run comparison parity.

---

## Phase 3: Spatial Grounding & Full-Width Archive Views

- [ ] **Implement one-click spatial jump and seamless direct page clicking** — `packages/vera-lab/src/vera_lab/assets/report.js` & `packages/vera-lab/src/vera_lab/assets/report.css`
  - Implement `jumpToSpatialTarget(kind, id, pageNumber)` used by items in `Blocks`, `Chunks`, `Figures`, `Tables`, and `Issues`: ensures a viewer-visible mode is active (restoring scroll first if coming from `full` mode), highlights target + sibling chunk blocks (`.selected` / `.related`), and calls `scrollToPage(pageNumber)`.
  - Update `select(kind, id)` so clicking any bounding box directly on a page sets `state.inspectingSelection = true` and opens `#selection-detail` inside `#inspector` **without changing `state.activeView`** (automatically expanding `#inspector` if currently in `Pages` full-bleed mode).
  - Add a sticky `.selection-bar` header (`<- Back to <Active View>` / `Close` in `Pages` mode, item label, `Clear` button) and `Escape` key handler to return to the active list (or full-bleed `Pages`) cleanly.

- [ ] **Build full-width `Metadata` view** — `packages/vera-lab/src/vera_lab/assets/report.js` & `packages/vera-lab/src/vera_lab/assets/report.css`
  - Refactor `renderArchive()` and `renderStats()` into `renderMetadataView(run)` inside `#full-stage` (keeping `#archive` and `#counts`), arranging archive metadata, `default` vs. `pipeline` legend, summary stat cards, block-type distribution bar (`.type-bar`), and token count histogram (`.histogram`) across the full width.

- [ ] **Build full-width `Schema` view** — `packages/vera-lab/src/vera_lab/assets/report.js` & `packages/vera-lab/src/vera_lab/assets/report.css`
  - Refactor `renderMap()` / `renderSchemaMap()` into `renderSchemaView(run)` inside `#full-stage`, adding an **Expand all / Collapse all** button and retaining the `default` vs. `pipeline` key legend.

- [ ] **Build full-width `Issues` view** — `packages/vera-lab/src/vera_lab/assets/report.js` & `packages/vera-lab/src/vera_lab/assets/report.css`
  - Remove `#issues { max-height: 9rem; }` and refactor `renderIssues()` into `renderIssuesView(run)` with severity filter chips (`All`, `Errors`, `Warnings`), issue code badges, and a zero-issue confirmation state.
  - Use `LabIssue.subject_id` and `LabIssue.page_number` (already emitted by `packages/vera-lab/src/vera_lab/lint.py`) to render one-click **"Show on page"** jump buttons for issues linked to a block, chunk, or page.

- [ ] **Build full-width `Compare` view** — `packages/vera-lab/src/vera_lab/assets/report.js` & `packages/vera-lab/src/vera_lab/assets/report.css`
  - Refactor `renderCompare()` into `renderCompareView()` inside `#full-stage` (only shown in the nav bar when `data.runs.length >= 2`), expanding metrics to include `page_count`, `block_count`, `chunk_count`, `figure_count`, table count, `blocks_by_type`, and `issues`.

---

## Phase 4: SQLite Table Subtitles & Schema Jump Links

- [ ] **Render compact single-row view headers with backing SQLite table subtitles** — `packages/vera-lab/src/vera_lab/assets/report.js` & `packages/vera-lab/src/vera_lab/assets/report.css`
  - Implement `renderViewHeader(container, viewDef, run)` used across split and full-width views:
    - Title + live count + subtle monospace `.view-subtitle` displaying the exact backing SQLite table (`attachments / viewer_pages`, `attachments / viewer_blocks`, `chunks · chunks.metadata_json`, `attachments + chunk_attachments (role="figure")`, `viewer_blocks (block_type="table") · filtered view`, `vera_metadata · archive_metadata`).
    - Explicit `.filter-pill` (`filtered view`) on `Tables` to distinguish semantic filters from stored archive primitives.
    - Right-aligned `View in Schema ->` button (`data-schema-target`) on every data-type and metadata view.

- [ ] **Wire `View in Schema ->` node targeting and back-navigation** — `packages/vera-lab/src/vera_lab/assets/report.js` & `packages/vera-lab/src/vera_lab/assets/report.css`
  - Tag each `<details class="map-box">` and `<details class="map-nest">` created in `renderSchemaMap()` with `data-schema-node` (`vera_metadata`, `archive_metadata`, `attachments`, `viewer_blocks`, `chunks`, `metadata_json`, `regions`, `embeddings`, `chunk_attachments`, `chunks_fts`).
  - Implement `jumpToSchemaNode(tableId, nestId)`: saves `state.previousView`, calls `setActiveView("schema")`, opens the target `<details>` element(s), scrolls the node into view, and triggers a `.schema-highlight` CSS pulse.
  - Render a `<- Back to <Previous View>` button in the `Schema` view header whenever `state.previousView` is set.

---

## Phase 5: Tests, Desktop Panel Integration & Docs

- [ ] **Update `vera-lab` Python tests** — `packages/vera-lab/tests/test_lab.py`
  - Verify `test_live_report_payload_keys`, `test_archive_round_trip`, `test_compare_mode_emits_multiple_runs`, and `test_cli_writes_report` pass with `#archive` and `#pager` preserved.
  - Add assertions verifying the emitted HTML contains `id="archive-nav"`, `data-layout="viewer"`, `id="inspector"`, and `id="full-stage"`.

- [ ] **Update Desktop app panel wrapper** — `packages/vera-app/src/renderer/components/LayoutReportPanel.tsx`, `packages/vera-app/src/renderer/styles.css`, `packages/vera-app/src/renderer/components/LayoutReportPanel.test.tsx`
  - Pass `embedded=1` (and optional `theme=light|dark`) in `iframeSrc` so the iframe hides its redundant filename header when embedded inside Electron's `.layoutReportToolbar` and stays in sync with the desktop app's theme.
  - Update empty/loading/prompt copy in `LayoutReportPanel.tsx` if needed and update `LayoutReportPanel.test.tsx` for the `embedded=1` query parameter.
  - Verify `.layoutReportFrame` width inside `ExplorerPanel` renders cleanly at ~800–1050px with zero horizontal rail squeeze.

- [ ] **Update documentation** — `packages/vera-lab/README.md`, `docs/packages/vera-lab.md`, `docs/desktop-app-getting-started.md`
  - Document the two-tier horizontal document-icon navigation bar, full-bleed `Pages` vs. split-screen data views vs. full-width archive views, `Tables` filtered-view semantics, and SQLite schema jump links.

- [ ] **Verification checks**
  - Run `uv run --extra dev python -m pytest packages/vera-lab/tests/test_lab.py -q`.
  - Run `npm run app:typecheck` and `npm --prefix packages/vera-app run test:unit`.
  - Visually inspect generated HTML reports in both light and dark modes on a standard PDF archive (with figures and tables) and a multi-sheet drawing set archive (with `record_type` / sheet metadata), both standalone in a browser and embedded in Electron via `LayoutReportPanel`.
