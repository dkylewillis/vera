# Contributing to VERA

Thank you for contributing. This document is the human-facing contributor
guide. Agents working in this repository should also read [AGENTS.md](AGENTS.md).

## Development setup

Python 3.10+, dependencies managed with [uv](https://docs.astral.sh/uv/):

```bash
uv sync --extra dev --extra onnx --extra ml --extra app --extra mcp
```

Add `--extra docling` when you need the optional CLI Docling pipeline and its tests.

The workspace lockfile pins `pillow>=12.3.0`
(`[tool.uv] constraint-dependencies` in the root `pyproject.toml`) so
`uv lock` / `uv sync` cannot resolve the McIdas AREA mmap read
(CVE-2026-54058). Do not drop that constraint to unblock an older
transitive pin.

The desktop app also needs Node.js 22+:

```bash
npm --prefix packages/vera-app install
```

`npm run app:dev` vendors the MiniLM ONNX graph into
`packages/vera-app/build/minilm` before Electron starts (one-time export with
`--extra ml` if that snapshot is missing).

## Checks

Run these before opening a pull request:

```bash
uv run ruff check packages tests dev/benchmarks conftest.py
uv run ruff format --check packages tests dev/benchmarks conftest.py
uv run mypy packages/vera-doc/src
uv run --extra dev pytest -q
npm run app:typecheck
npm --prefix packages/vera-app run test:unit
```

Retrieval quality is tracked with `vera eval` against the query sets in
[examples](examples). Follow the [evaluation guide](docs/evaluation.md) to
compare baselines when search behavior changes.

Windows packaged-sidecar and installer release gate (optional locally; CI
runs it on `v*` tags and `workflow_dispatch`, then uploads
`VERA.Setup.<version>.exe`):

```bash
uv sync --extra app --extra sidecar --extra onnx
UV_PROJECT_ENVIRONMENT=.venv-minilm-export uv run --extra ml python packages/vera-app/scripts/export_minilm_onnx.py --dest packages/vera-app/build/minilm-export/all-MiniLM-L6-v2
npm --prefix packages/vera-app run build:sidecar
node packages/vera-app/scripts/verify-packaged-sidecar.cjs
npm --prefix packages/vera-app run build
npm --prefix packages/vera-app exec -- electron-builder --win nsis --publish never
```

The installer is a Windows NSIS build (`VERA.Setup.<version>.exe`). It cannot
be produced on Linux or macOS because the frozen sidecar is a Windows
PyInstaller binary. A `v*` tag build publishes that installer, `latest.yml`,
and the block map to the GitHub Release. **Help > Check for updates** reads
`latest.yml` from the latest release; attaching only the `.exe` makes the
check fail.

`export_minilm_onnx.py` writes a VERA-owned MiniLM graph (compare it with
`compare_minilm_onnx.py` before bumping `EXPECTED_MODEL_SHA256` in
`vendor_minilm.py`). Export uses a throwaway venv (`UV_PROJECT_ENVIRONMENT`)
so Sentence Transformers / Torch are not installed into the freeze
interpreter. `build:sidecar` copies that verified snapshot into gitignored
`packages/vera-app/build/` (later builds reuse it) and PyInstaller
`--exclude-module` drops `torch` and `sentence_transformers` even if the
project venv still has the `ml` extra. `verify-packaged-sidecar.cjs` fails if
those packages are present in the freeze.

## Formatting and blame

Python sources are formatted with Ruff. A one-time format pass lives in
`.git-blame-ignore-revs`. Enable it locally:

```bash
git config blame.ignoreRevsFile .git-blame-ignore-revs
```

Install git hooks (optional):

```bash
uv run pre-commit install
```

## Package layout

VERA is a uv workspace of independently installable packages. Dependencies
point inward at the storage engine:

```text
vera-ingest-pymupdf ─┐
vera-ingest-ooxml ───┤
vera-ingest-docling ─┤
vera-embed-openai ───┤
vera-ingest ─────────┼──> vera-doc
vera ────────────────┤
vera-mcp ────────────┤
vera-app ──> vera-lab ┘
```

- Storage/search: `packages/vera-doc/src/vera_doc`
- Ingest core: `packages/vera-ingest/src/vera_ingest`
- Default PDF pipeline: `packages/vera-ingest-pymupdf/src/vera_ingest_pymupdf`
- Office (DOCX/PPTX/XLSX) pipeline: `packages/vera-ingest-ooxml/src/vera_ingest_ooxml`
- Optional Docling pipeline: `packages/vera-ingest-docling/src/vera_ingest_docling`
- Ingest plugin folders (`VERA_PLUGIN_DIRS`): `packages/vera-ingest/src/vera_ingest/plugins.py`
- Pipelines in a separate Python environment (`VERA_PIPELINE_PYTHON`): `packages/vera-ingest/src/vera_ingest/external.py`
- Official OpenAI embedder: `packages/vera-embed-openai/src/vera_embed_openai`
- MCP: `packages/vera-mcp/src/vera_mcp`
- CLI (`vera` on PyPI): `packages/vera-cli/src/vera_cli`
- Layout lab (desktop Layout report and the `vera-lab` command): `packages/vera-lab/src/vera_lab`

The current format spec is [docs/vera-spec-v0.2.md](docs/vera-spec-v0.2.md) —
keep code and spec in sync. Details in
[docs/architecture.md](docs/architecture.md).

`vera-doc` must not import extraction, UI, MCP, or a source-file format.
`tests/test_package_boundaries.py` enforces that boundary. Package-specific
tests live in `packages/*/tests/`; shared PDF factories and CLI helpers live in
`tests/helpers/`. Cross-package contract tests stay in `tests/`.

## Documentation

Keep human and agent documentation current. Any user-visible feature change
must update the relevant [README](README.md), human guide under
[docs](https://dkylewillis.github.io/vera/), examples, portable
[agent skill](plugins/vera/skills/vera-search/SKILL.md), and documentation-contract tests in the
same change. Changes to CLI commands or flags, JSON output, exit codes, MCP
tools, installation requirements, or retrieval behavior must also update the
relevant files under
[skills/vera-search/references](plugins/vera/skills/vera-search/references). Do not merge a feature whose
public behavior is only documented in implementation code or tests.

See `.github/pull_request_template.md` for the PR checklist.
