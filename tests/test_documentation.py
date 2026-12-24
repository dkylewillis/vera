import re
from pathlib import Path
from urllib.parse import unquote

import vera_doc
from helpers.cli import leaf_commands as _leaf_commands
from vera_cli.main import build_parser

ROOT = Path(__file__).resolve().parents[1]


def test_compact_mcp_output_is_documented():
    for relative in (
        "README.md",
        "docs/mcp.md",
        "plugins/vera/skills/vera-search/SKILL.md",
        "plugins/vera/skills/vera-search/references/mcp-workflow.md",
    ):
        assert 'output: "compact"' in (ROOT / relative).read_text(encoding="utf-8")


DOCS = ROOT / "docs"


def test_local_plugin_and_cloud_agents_are_documented():
    for relative in (
        "README.md",
        "docs/plugin.md",
        "plugins/vera/skills/vera-search/SKILL.md",
        "plugins/vera/skills/vera-search/references/mcp-workflow.md",
    ):
        text = (ROOT / relative).read_text(encoding="utf-8")
        assert "VERA Local" in text
        assert "Allow cloud agents" in text


PACKAGES = ROOT / "packages"
CLI_REFERENCE = DOCS / "cli-reference.md"


def _documentation_files() -> list[Path]:
    return [
        ROOT / "README.md",
        ROOT / "AGENTS.md",
        *DOCS.rglob("*.md"),
        *(ROOT / "plugins" / "vera" / "skills" / "vera-search").rglob("*.md"),
    ]


def _prose_files() -> list[Path]:
    """Documentation plus the prose that ships inside the packages.

    Package READMEs become PyPI long descriptions and docstrings become the
    published API reference, so both carry the same accuracy obligation as
    ``docs/``.
    """
    return [
        *_documentation_files(),
        ROOT / "CONTRIBUTING.md",
        PACKAGES / "README.md",
        *PACKAGES.glob("*/README.md"),
        *PACKAGES.glob("*/src/**/*.py"),
    ]


def test_local_documentation_links_resolve():
    link_pattern = re.compile(r"(?<!!)\[[^\]]+\]\(([^)]+)\)")
    for document in _documentation_files():
        text = document.read_text(encoding="utf-8")
        for raw_target in link_pattern.findall(text):
            target = raw_target.split("#", 1)[0].strip()
            if not target or "://" in target or target.startswith("mailto:"):
                continue
            path = (document.parent / unquote(target)).resolve()
            assert path.exists(), f"{document.relative_to(ROOT)} links to missing {raw_target}"


def test_site_pages_only_link_relatively_within_the_docs_tree():
    """MkDocs resolves relative links against the pages it builds, not the repo.

    A link such as ``../CHANGELOG.md`` exists on disk, so
    ``test_local_documentation_links_resolve`` accepts it, but
    ``mkdocs build --strict`` fails it. Repo files outside ``docs/`` have to be
    linked by URL.
    """
    link_pattern = re.compile(r"(?<!!)\[[^\]]+\]\(([^)]+)\)")
    for document in DOCS.rglob("*.md"):
        text = document.read_text(encoding="utf-8")
        for raw_target in link_pattern.findall(text):
            target = raw_target.split("#", 1)[0].strip()
            if not target or "://" in target or target.startswith("mailto:"):
                continue
            path = (document.parent / unquote(target)).resolve()
            assert path.is_relative_to(DOCS), (
                f"{document.relative_to(ROOT)} links to {raw_target}, which is outside "
                "docs/; mkdocs --strict cannot resolve it, so use a full URL"
            )


def test_prose_refers_to_the_storage_package_as_vera_doc():
    """0.3 renamed the storage import from ``vera`` to ``vera_doc``.

    Only names the package actually exports are matched, so the ``vera``
    console script, the ``.vera`` extension, the ``vera.embedders`` and
    ``vera.ingest_pipelines`` entry-point groups, and the
    ``application/vnd.vera.*`` media types are all left alone.
    """
    exports = "|".join(sorted(vera_doc.__all__))
    stale = re.compile(rf"\bvera\.({exports})\b")
    violations = []
    for document in _prose_files():
        for number, line in enumerate(document.read_text(encoding="utf-8").splitlines(), 1):
            violations.extend(
                f"{document.relative_to(ROOT)}:{number} refers to {match.group(0)}"
                for match in stale.finditer(line)
            )
    assert violations == [], "use vera_doc.<name>: " + "; ".join(violations)


def test_documentation_index_lists_user_guides():
    index = (DOCS / "user-documentation.md").read_text(encoding="utf-8")
    guides = {
        "getting-started.md",
        "desktop-app-getting-started.md",
        "examples.md",
        "troubleshooting.md",
        "conversion.md",
        "searching.md",
        "document-libraries.md",
        "figures-and-regions.md",
        "validation-and-export.md",
        "evaluation.md",
        "python-api.md",
        "mcp.md",
        "cli-reference.md",
        "library-index-structure.md",
    }
    for guide in guides:
        assert f"]({guide})" in index
        assert (DOCS / guide).is_file()


def test_human_cli_reference_covers_parser_commands_and_options():
    reference = CLI_REFERENCE.read_text(encoding="utf-8")
    options: set[str] = set()
    for path, parser in _leaf_commands(build_parser()):
        command = " ".join(path)
        assert f"## `vera {command}" in reference, f"undocumented command: vera {command}"
        for action in parser._actions:
            options.update(
                option
                for option in action.option_strings
                if option.startswith("--") and option != "--help"
            )
    for option in sorted(options):
        assert f"`{option}" in reference, f"undocumented option: {option}"


def test_documented_cli_examples_parse():
    parser = build_parser()
    examples = [
        ["convert", "input.pdf", "output.vera", "--model", "hashing", "--json"],
        ["convert", "notes.md", "notes.vera", "--model", "hashing", "--json"],
        ["convert", "memo.docx", "memo.vera", "--parser", "docling", "--json"],
        ["convert", "budget.xlsx", "budget.vera", "--json"],
        ["convert", "notes.html", "notes.vera", "--json"],
        [
            "convert",
            "input.pdf",
            "output.vera",
            "--metadata",
            "company=GRID",
            "--json",
        ],
        [
            "convert",
            "input.pdf",
            "output.vera",
            "--pipeline-option",
            "chunk_size=700",
            "--pipeline-option",
            "ocr_mode=auto",
            "--json",
        ],
        [
            "convert",
            "input.pdf",
            "output.vera",
            "--model",
            "hashing",
            "--embedder-option",
            "dimension=256",
            "--json",
        ],
        ["inspect", "output.vera", "--json"],
        ["get", "output.vera", "chunk_0042", "--json"],
        ["get", "output.vera", "chunk_0042", "--figures", "--regions", "--json"],
        [
            "search",
            "output.vera",
            "parking requirements",
            "--mode",
            "hybrid",
            "--top-k",
            "5",
            "--context-chunks",
            "1",
            "--figures",
            "--regions",
            "--json",
        ],
        [
            "search",
            "./library",
            "adding capacity",
            "--where",
            "company=GRID,PWRX",
            "--include",
            "companies/GRID/archives/**",
            "--json",
        ],
        ["index", "build", "library", "--recursive", "--exclude", "archive/**", "--json"],
        [
            "index",
            "build",
            "library",
            "--recursive",
            "--include",
            "companies/GRID/archives/**",
            "--json",
        ],
        ["index", "update", "library", "--json"],
        ["index", "status", "library", "--json"],
        ["library", "pipeline", "./library/Plans", "--parser", "vision", "--json"],
        [
            "library",
            "pipeline",
            "./library",
            "--folder",
            "Projects/*/Plans",
            "--parser",
            "vision",
            "--json",
        ],
        ["library", "pipeline", "./library/Plans", "--clear", "--json"],
        ["library", "pipeline", "./library", "--json"],
        ["validate", "output.vera", "--json"],
        ["export", "output.vera", "exports", "--json"],
        [
            "figures",
            "output.vera",
            "--out-dir",
            "figures",
            "--asset-id",
            "image_block_000042",
            "--page-start",
            "1",
            "--page-end",
            "3",
            "--json",
        ],
        ["eval", "output.vera", "queries.json", "--mode", "all", "--top-k", "5", "--json"],
        ["ocr-languages", "list", "--json"],
        ["ocr-languages", "download", "fra", "--json"],
        ["mcp"],
    ]
    for argv in examples:
        args = parser.parse_args(argv)
        assert callable(args.func)


def test_agents_rule_requires_human_documentation_updates():
    agents = (ROOT / "AGENTS.md").read_text(encoding="utf-8")
    assert "Keep human and agent documentation current" in agents
    assert "Any user-visible feature change" in agents
    assert "Do not merge a feature whose" in agents


def test_hardening_json_contracts_are_documented():
    conversion = (DOCS / "conversion.md").read_text(encoding="utf-8")
    libraries = (DOCS / "document-libraries.md").read_text(encoding="utf-8")
    desktop = (DOCS / "desktop-app-getting-started.md").read_text(encoding="utf-8")
    desktop_architecture = (DOCS / "desktop-app-architecture.md").read_text(encoding="utf-8")
    mcp = (DOCS / "mcp.md").read_text(encoding="utf-8")
    python_api = (DOCS / "python-api.md").read_text(encoding="utf-8")
    cli_reference = CLI_REFERENCE.read_text(encoding="utf-8")
    roadmap = (ROOT / "ROADMAP.md").read_text(encoding="utf-8")

    assert "malformed_existing" in conversion
    assert "source_file_hash" in conversion
    assert "skipped_existing" in conversion
    assert "manual.pdf.vera" in conversion
    assert "renamed_existing" in conversion
    assert "~$budget.xlsx" in conversion
    assert "~$budget.xlsx" in libraries
    assert "source_file_hash" in cli_reference
    assert "`file`, `path`," in conversion
    assert "`ok`, `error`" in conversion
    assert "`file`, `path`, `ok`, `error`" in cli_reference
    skill_cli = (
        ROOT / "plugins" / "vera" / "skills" / "vera-search" / "references" / "cli-reference.md"
    ).read_text(encoding="utf-8")
    assert "file`/`path`/`ok`/`error`" in skill_cli
    assert "requires OCR" in conversion
    assert "## Pipeline options" in conversion
    assert "--pipeline-option" in conversion
    assert "pipeline_options" in conversion
    assert "100–3000" in conversion
    assert "8–4096" in conversion
    assert "IngestRequest" in conversion
    assert "describe_ingest_pipelines" in conversion
    assert "InputsForm" in conversion
    assert "React JSON Schema Form" in conversion
    assert "compatibility alias" in conversion.lower() or "Compatibility aliases" in conversion
    assert "ocr_language=en" in conversion
    assert "whitespace-split words" in conversion
    assert "Markdown (`markdown`)" in conversion
    assert "Silently ignores OCR keys" in conversion
    assert "Sliding-window character chunks" not in conversion
    assert "overlap" in conversion and "ocr_dpi" in conversion
    assert "**not** forwarded to" in conversion
    assert "Tesseract `--ocr-language`" in conversion
    assert "--embedder-option" in conversion
    assert "embedder_options" in conversion
    assert "vera-doc[onnx]" in conversion
    assert "VERA_ONNX_MINILM_HOME" in conversion
    assert (
        "describe_embedding_providers" in conversion
        or "creating-an-embedding-provider.md" in conversion
    )
    assert "`--pipeline-option KEY=VALUE`" in cli_reference
    assert "`--embedder-option KEY=VALUE`" in cli_reference
    assert "compatibility alias" in cli_reference.lower() or "Compatibility alias" in cli_reference
    assert "pipeline-owned typed options" in roadmap
    assert "`vera convert --pipeline-option KEY=VALUE`" in roadmap
    assert "describe_ingest_pipelines" in roadmap
    assert "PipelineConfigForm" in roadmap
    assert "EmbedderOptions" in roadmap
    assert "describe_embedding_providers" in roadmap
    assert "--embedder-option" in roadmap
    assert "preflight_embedder" in roadmap
    assert "list_embedding_models" in roadmap
    assert "credential_env" in roadmap
    assert (DOCS / "creating-an-embedding-provider.md").is_file()
    guide = (DOCS / "creating-an-embedding-provider.md").read_text(encoding="utf-8")
    assert "EmbedderOptions" in guide
    assert "vera.embedder_descriptors" in guide
    assert "credential_env" in guide
    assert "Do not put API keys in Options" in guide or "do not put secrets" in guide.lower()
    assert (
        'scope": "convert"' in guide or "scope: convert" in guide or '"scope": "convert"' in guide
    )
    assert "vera.embedder_models" in guide
    assert 'metadata["minimum"]' in guide
    assert 'metadata["maximum"]' in guide
    ingest_guide = (DOCS / "creating-an-ingest-pipeline.md").read_text(encoding="utf-8")
    assert "must be between 100 and 3000" in ingest_guide
    assert "preflight_embedder" in conversion
    assert "credential_env" in conversion
    assert "list_embedding_models" in desktop_architecture
    assert "preflight_embedder" in desktop_architecture
    assert "credential_env" in desktop_architecture
    assert "prepare_docling" not in desktop_architecture
    assert (
        "not run `prepare_docling`" in conversion or "does not run `prepare_docling`" in conversion
    )
    assert "skipped_files" in libraries
    assert "skipped_semantic_model_groups" in libraries
    assert "does not reopen archives" in libraries
    assert "does not rebuild" in libraries
    assert "summary_complete" in libraries
    assert "Collection indexes are persistent" in desktop
    assert "Use **Inspect** in the Info view" in desktop
    assert "corpus opens on the first" in desktop
    assert "indexing runs in the background" in desktop
    assert "completed archives" in desktop
    assert "finalizing phase" in desktop
    assert "Inspection runs on a sidecar worker" in desktop
    assert "independently of simultaneous indexing or conversion" in desktop
    assert "Selecting another citation supersedes" in desktop
    assert "within five minutes" in desktop
    assert "matching" in desktop and "sibling" in desktop
    assert "`write_attachment()`" in python_api
    assert "`size`" in python_api
    assert "Answer prose appears incrementally" in desktop
    assert "search_policy" in desktop
    assert "From earlier evidence" in desktop
    assert "search_attachments" in desktop
    assert "Save as Markdown" in desktop
    assert "Drop files to attach" in desktop
    assert "Context tokens" in desktop
    assert "`[A#]`" in desktop
    assert "LaTeX math" in desktop
    assert "KaTeX" in desktop
    assert "remark-math" in desktop_architecture
    assert "rehype-katex" in desktop_architecture
    assert "withholds inline tool-call markup" in desktop
    assert "initially returns only figure metadata" in desktop
    assert "loads image previews" in desktop
    assert "describe_ingest_pipelines" in desktop
    assert "InputsForm" in desktop
    assert "**Advanced**" in desktop
    assert "same environment" in desktop
    assert "vera.ingest_pipelines" in desktop
    assert "pip install -e" in desktop
    assert "vera[docling]" in desktop
    assert "### Separate Python environment" in desktop
    assert "DOCLING_ARTIFACTS_PATH" in desktop
    assert "vera_plugin_host" not in desktop
    assert "Python plugins" not in desktop
    assert "vera_plugin_host" not in desktop_architecture
    assert "configure_plugin_runtime" not in desktop_architecture
    assert "credential_env" in desktop_architecture
    assert "skipped_semantic_model_groups" in desktop_architecture
    assert "## Convert in one sidecar" in desktop_architecture
    assert "VERA_ONNX_MINILM_HOME" in desktop_architecture
    assert "VERA_SENTENCE_TRANSFORMERS_HOME" in desktop_architecture
    assert "all-MiniLM-L6-v2" in desktop_architecture
    assert "HF_HOME" in desktop_architecture
    assert "onnxruntime" in desktop_architecture
    assert "Discovering files" in (DOCS / "troubleshooting.md").read_text(encoding="utf-8")
    assert "one interpreter" in desktop
    assert "onnxruntime" in desktop
    assert "is not frozen into the Windows sidecar" not in desktop
    assert "MiniLM" in desktop
    assert "desktop-app-architecture.md#convert-in-one-sidecar" in desktop
    assert "python/plugin-host/vera_plugin_host" not in (
        ROOT / "packages" / "vera-app" / "package.json"
    ).read_text(encoding="utf-8")
    assert not (ROOT / "packages" / "vera-app" / "src" / "vera_plugin_host").exists()
    assert "only explicit `search_start` and `search_done`" in desktop_architecture
    assert "mode` `facets`" in desktop_architecture
    assert "checked available filters" in desktop_architecture
    assert "Token-level `answer_delta`" in desktop_architecture
    assert "describe_ingest_pipelines" in desktop_architecture
    assert "describe_embedding_providers" in desktop_architecture
    assert "embedder_options" in desktop_architecture
    assert "pipeline_options" in desktop_architecture
    assert "PipelineConfigForm" not in desktop_architecture
    assert "InputsForm" in desktop_architecture
    assert "**Options**" in desktop_architecture
    assert "**Reconvert…**" in desktop_architecture
    assert "opens Convert immediately" in desktop_architecture
    assert "the folder badge spins" in desktop_architecture
    assert "**Convert with options…**" in desktop_architecture
    assert "not for an explicit menu action" in desktop_architecture
    assert "Shift+click" in desktop_architecture
    assert "does not leave the last file looking selected" in desktop_architecture
    assert "distinct marker" in desktop_architecture
    assert "checkbox sets that row's membership" in desktop_architecture
    assert "checkbox overlays the file icon" in desktop_architecture
    assert "**N selected** with **Clear**" in desktop
    assert "**No documents selected**" in desktop
    assert "clears the whole scope" in desktop_architecture
    assert "To search several libraries at once" in desktop
    assert "`libraries: [{path, recursive, excludes}]`" in desktop_architecture
    assert "collapses inactive libraries immediately" in desktop
    assert "active library stays expanded" in desktop_architecture
    assert "index-status checks" in desktop_architecture
    assert "Ctrl/Cmd+click" in desktop
    assert "## Reconvert with a different parser or embedding" in conversion
    assert "**Reconvert…**" in conversion
    assert "the archive you clicked" in conversion
    assert "the archive you clicked" in desktop_architecture
    assert "replaces the `.vera` you clicked" in desktop
    assert "Could not read archive metadata" in conversion
    assert "Could not read archive metadata" in desktop
    assert "Could not read archive metadata" in desktop_architecture
    assert "LIST_FOLDER_MAX_DEPTH" in desktop_architecture
    assert "32 directory levels" in desktop
    assert "`.md` / `.markdown`" in desktop
    assert "`truncated: true`" in desktop_architecture
    assert "does not display the flag" in desktop_architecture
    assert "`cancel`" in desktop_architecture
    assert "`skip`" in desktop_architecture
    assert "VERA_APP_PYTHON" in desktop_architecture
    assert "VERA_APP_PYTHON" in desktop
    assert "VERA_APP_DEBUG" in desktop
    assert "not bundled into packaged desktop releases" in (
        ROOT / "packages" / "README.md"
    ).read_text(encoding="utf-8")
    assert "not bundled in the installer" in (
        DOCS / "packages" / "vera-ingest-docling.md"
    ).read_text(encoding="utf-8")
    assert "registers the default" in desktop_architecture and "pymupdf" in desktop_architecture
    app_dev = (ROOT / "scripts" / "app-dev.js").read_text(encoding="utf-8")
    assert "--extra" in app_dev and '"app"' in app_dev
    assert '"onnx"' in app_dev
    assert "vendor_minilm.py" in app_dev
    assert "snapshotReady" in app_dev
    assert '"docling"' not in app_dev
    main_ts = (ROOT / "packages" / "vera-app" / "electron" / "main.ts").read_text(encoding="utf-8")
    assert "vera-ingest-pymupdf" in main_ts
    assert "vera-ingest-docling" not in main_ts
    assert "configurePluginRuntime" not in main_ts
    assert "DOCLING_ARTIFACTS_PATH" not in main_ts
    assert "PYTHONUNBUFFERED" in main_ts
    assert "VERA_ONNX_MINILM_HOME" in main_ts
    assert "VERA_SENTENCE_TRANSFORMERS_HOME" in main_ts
    assert not (ROOT / "packages" / "vera-app" / "src" / "vera_app" / "runtime.py").is_file()
    assert "Docling" in desktop
    sidecar_build = (ROOT / "packages" / "vera-app" / "scripts" / "build-sidecar.cjs").read_text(
        encoding="utf-8"
    )
    assert "copy-metadata" in sidecar_build
    assert "vendor_minilm.py" in sidecar_build
    assert (ROOT / "packages" / "vera-app" / "scripts" / "export_minilm_onnx.py").is_file()
    assert (ROOT / "packages" / "vera-app" / "scripts" / "compare_minilm_onnx.py").is_file()
    assert "vendor_docling_models.py" not in sidecar_build
    assert "docling-artifacts" not in sidecar_build
    hooks_dir = ROOT / "packages" / "vera-app" / "scripts" / "hooks"
    assert (hooks_dir / "hook-onnxruntime.py").is_file()
    assert not (hooks_dir / "hook-sentence_transformers.py").is_file()
    assert not (hooks_dir / "hook-docling_parse.py").is_file()
    assert not (hooks_dir / "hook-vera_ingest_docling.py").is_file()
    assert "onnxruntime" in sidecar_build
    assert "--exclude-module" in sidecar_build
    assert '"torch"' in sidecar_build
    assert '"sentence_transformers"' in sidecar_build
    assert "--collect-all" in sidecar_build
    assert "model.onnx" in sidecar_build
    verify_sidecar = (
        ROOT / "packages" / "vera-app" / "scripts" / "verify-packaged-sidecar.cjs"
    ).read_text(encoding="utf-8")
    assert "model.onnx" in verify_sidecar
    assert "model.safetensors" not in verify_sidecar
    assert "FORBIDDEN_RUNTIME_PACKAGES" in verify_sidecar
    assert "torch" in verify_sidecar
    sidecar_py = (ROOT / "packages" / "vera-app" / "src" / "vera_app" / "sidecar.py").read_text(
        encoding="utf-8"
    )
    assert "_warmup_sentence_transformers" not in sidecar_py
    assert "vera-embed-openai" in main_ts
    assert "OPENAI_API_KEY" in main_ts
    assert "vera-embed-openai" in sidecar_build
    assert "vera_embed_openai" in sidecar_build
    assert 'embedderNames.includes("openai")' in verify_sidecar
    assert "ensure_openai_embedder_registered" in sidecar_py
    assert "ensure_registered" in (
        ROOT / "packages" / "vera-embed-openai" / "src" / "vera_embed_openai" / "__init__.py"
    ).read_text(encoding="utf-8")
    export_src = (ROOT / "packages" / "vera-app" / "scripts" / "export_minilm_onnx.py").read_text(
        encoding="utf-8"
    )
    compare_src = (ROOT / "packages" / "vera-app" / "scripts" / "compare_minilm_onnx.py").read_text(
        encoding="utf-8"
    )
    vendor_src = (ROOT / "packages" / "vera-app" / "scripts" / "vendor_minilm.py").read_text(
        encoding="utf-8"
    )
    assert "last_hidden_state" in export_src
    assert "tokenizer.json" in export_src
    assert "tokenizer_config.json" in export_src
    assert "EXPECTED_MODEL_SHA256" in vendor_src
    assert "model.onnx" in vendor_src
    assert "0.9999" in compare_src
    vera_doc_pyproject = (ROOT / "packages" / "vera-doc" / "pyproject.toml").read_text(
        encoding="utf-8"
    )
    assert "onnxruntime" in vera_doc_pyproject
    assert "tokenizers" in vera_doc_pyproject
    sidecar_release = (ROOT / ".github" / "workflows" / "sidecar-release.yml").read_text(
        encoding="utf-8"
    )
    assert "UV_PROJECT_ENVIRONMENT" in sidecar_release
    assert "--extra ml" in sidecar_release
    assert "electron-builder --win nsis" in sidecar_release
    assert "VERA.Setup.*.exe" in sidecar_release
    assert "UV_PROJECT_ENVIRONMENT" in (ROOT / "CONTRIBUTING.md").read_text(encoding="utf-8")
    assert "onnxruntime" in (ROOT / "packages" / "vera-app" / "pyproject.toml").read_text(
        encoding="utf-8"
    ) or "vera-doc[onnx]" in (ROOT / "packages" / "vera-app" / "pyproject.toml").read_text(
        encoding="utf-8"
    )
    assert "ensure_registered" in (
        ROOT / "packages" / "vera-ingest-pymupdf" / "src" / "vera_ingest_pymupdf" / "__init__.py"
    ).read_text(encoding="utf-8")
    publish_pypi = (ROOT / ".github" / "workflows" / "publish-pypi.yml").read_text(encoding="utf-8")
    assert "vera-embed-openai" in publish_pypi
    assert "- package: vera\n" in publish_pypi
    assert "uv build --package vera-cli" in publish_pypi
    assert "PyMuPDF ingest pipeline" in desktop
    assert "ingest_pipeline" in desktop
    assert "vera-ingest-docling" in conversion or "docling:hybrid" in conversion
    assert "provider:model-id" in desktop
    assert "Hugging Face" in desktop
    assert "HF_TOKEN" in desktop
    assert "File > Settings" in desktop
    assert "Hugging Face" in (DOCS / "packages" / "vera-app.md").read_text(encoding="utf-8")
    assert "File > Settings" in (DOCS / "packages" / "vera-app.md").read_text(encoding="utf-8")
    assert "Settings → Embeddings" in (DOCS / "packages" / "vera-app.md").read_text(
        encoding="utf-8"
    )
    assert "not portable" in conversion
    assert "vera-embed-openai" in conversion
    assert "OPENAI_API_KEY" in conversion
    assert "Settings → Embeddings" in desktop
    assert "vera-embed-openai" in (ROOT / "CHANGELOG.md").read_text(encoding="utf-8")
    assert "dimension probe" not in guide
    assert "from openai import OpenAI" not in guide
    assert "vera-embed-openai" in guide
    assert "Do not call the network from `__init__`" in guide
    assert "**Advanced**" in (DOCS / "packages" / "vera-app.md").read_text(encoding="utf-8")
    assert "`attachment_metadata()`" in python_api
    assert "do not contain a `data` field" in python_api
    assert "pipeline_options" in python_api
    assert "embedder_options" in python_api
    assert "New callers should pass" in python_api
    assert "IngestRequest" in python_api
    assert "may change before 1.0" in python_api
    assert "not bundled" in python_api
    assert "vera-embed-openai" in python_api
    assert "register_ingest_pipeline" in python_api
    assert "register_embedder" in python_api
    assert "may change before 1.0" in ingest_guide
    assert "without importing optional runtime" in ingest_guide
    assert "same environment" in ingest_guide
    assert "onnxruntime" in ingest_guide
    assert "list_ingest_pipeline_load_errors" in ingest_guide
    assert "clamp `overlap` to `chunk_size - 1`" in ingest_guide
    assert "may change before 1.0" in guide
    assert "not bundled" in guide
    assert "vera-embed-openai" in guide
    assert "Plugin load errors:" in guide
    ingest_pkg = (DOCS / "packages" / "vera-ingest.md").read_text(encoding="utf-8")
    assert "register_ingest_pipeline" in ingest_pkg
    assert "may change before 1.0" in ingest_pkg
    assert "list_ingest_pipeline_load_errors" in ingest_pkg
    assert "app-private" in desktop_architecture
    assert "until" in desktop_architecture and "versioned" in desktop_architecture
    assert "allow_empty=True" in libraries
    assert "`skipped_files`" in mcp
    assert "`skipped_semantic_model_groups`" in mcp
    assert "top_k: int = 10" in mcp
    assert "matching the CLI" in mcp
    assert '`convert` returns `{"ok": false, "error": "..."}`' in cli_reference
    assert "VERA_APP_DEBUG" in desktop_architecture
    assert "maintenance line for VERA 0.2" not in roadmap
    assert "main` is the development line for VERA" in roadmap
    assert "semantic_weight" in python_api
    assert "keyword_weight" in python_api


def test_figures_storage_map_is_documented():
    figures = (DOCS / "figures-and-regions.md").read_text(encoding="utf-8")
    spec = (DOCS / "vera-spec-v0.2.md").read_text(encoding="utf-8")

    assert "## Storage map (VERA 0.2 schema)" in figures
    for marker in (
        "`chunks`",
        "`metadata_json`",
        '`"regions"`',
        "`attachments`",
        "`chunk_attachments`",
        "`viewer_pages`",
        "`viewer_blocks`",
        "`vera_metadata`",
        "`archive_metadata`",
    ):
        assert marker in figures, f"storage map missing {marker}"
    assert "figures-and-regions.md#storage-map-vera-02-schema" in spec
    assert "Additional ingest locators" in spec
    assert "MUST NOT require new tables" in spec


def test_multi_format_ingest_plan_is_documented():
    plan = (DOCS / "multi-format-ingest.md").read_text(encoding="utf-8")
    roadmap = (ROOT / "ROADMAP.md").read_text(encoding="utf-8")
    mkdocs = (ROOT / "mkdocs.yml").read_text(encoding="utf-8")
    ingest_guide = (DOCS / "creating-an-ingest-pipeline.md").read_text(encoding="utf-8")
    figures = (DOCS / "figures-and-regions.md").read_text(encoding="utf-8")
    conversion = (DOCS / "conversion.md").read_text(encoding="utf-8")
    architecture = (DOCS / "architecture.md").read_text(encoding="utf-8")
    ingest_pkg = (DOCS / "packages" / "vera-ingest.md").read_text(encoding="utf-8")
    docling = (DOCS / "packages" / "vera-ingest-docling.md").read_text(encoding="utf-8")
    index = (DOCS / "user-documentation.md").read_text(encoding="utf-8")

    assert (DOCS / "multi-format-ingest.md").is_file()
    assert "multi-format-ingest.md" in mkdocs
    assert "## Additional source formats and visual grounding" in roadmap
    assert "docs/multi-format-ingest.md" in roadmap
    assert "vera-ingest-docling-pdf" in roadmap
    assert "source_formats" in roadmap
    assert "Do not convert PDFs to Markdown" in roadmap
    assert "Bumping `format_version` for new ingest locator shapes" in roadmap

    assert "Name ingest packages after the **engine**" in plan
    assert "source_formats" in plan
    assert "stored Markdown" in plan or "store that exact" in plan
    assert "page_bbox" in plan
    assert "text_span" in plan
    assert "sheet_range" in plan
    assert '"kind": "slide"' in plan
    assert "provider `ooxml`" in plan
    assert "--parser docling" in plan
    assert "Nothing here changes the `.vera` **0.2** schema" in plan
    assert "Do not convert PDFs to Markdown" in plan

    for document in (
        ingest_guide,
        figures,
        conversion,
        architecture,
        ingest_pkg,
        docling,
        index,
    ):
        assert "multi-format-ingest.md" in document


def test_release_0_3_versioning_and_install_pins():
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    getting_started = (DOCS / "getting-started.md").read_text(encoding="utf-8")
    changelog = (ROOT / "CHANGELOG.md").read_text(encoding="utf-8")
    roadmap = (ROOT / "ROADMAP.md").read_text(encoding="utf-8")
    mkdocs = (ROOT / "mkdocs.yml").read_text(encoding="utf-8")
    index = (DOCS / "user-documentation.md").read_text(encoding="utf-8")
    skill = (ROOT / "plugins" / "vera" / "skills" / "vera-search" / "SKILL.md").read_text(
        encoding="utf-8"
    )

    assert (ROOT / "CHANGELOG.md").is_file()
    assert "Release **0.4.0** versions the software" in readme
    assert "archive format remains **0.2**" in readme
    assert "archive format remains **0.2**" in getting_started
    assert "vera>=0.4.0" in readme
    assert "vera>=0.4.0" in getting_started
    assert "vera-doc>=0.3.0" in (PACKAGES / "vera-doc" / "README.md").read_text(encoding="utf-8")
    skill_cli = (
        ROOT / "plugins" / "vera" / "skills" / "vera-search" / "references" / "cli-reference.md"
    ).read_text(encoding="utf-8")
    human_cli = (DOCS / "cli-reference.md").read_text(encoding="utf-8")
    assert "vera>=0.4.0" in skill_cli
    assert "Windows installer vendors Heron" not in human_cli
    assert "vendors those snapshots so packaged Advanced" not in skill_cli
    assert ">=0.2.4" not in readme
    assert ">=0.2.4" not in getting_started
    assert "UnknownEmbeddingModelError" in changelog
    assert "falling back to PyMuPDF" in changelog
    assert "format remains **0.2**" in changelog
    assert "## [0.3.2]" in changelog
    assert "## [0.3.1]" in changelog
    assert "### Desktop" in changelog
    assert "Open Folder" in changelog
    assert "saveVera" in changelog
    assert "defaultVeraPath" in changelog
    assert "follow-ups after the 0.3.0 tag" in roadmap
    assert "not blockers for 0.3.0" in roadmap
    assert "**v0.4.0** is the current published tag" in roadmap
    assert "until 0.3.2 is released" not in roadmap
    assert "VERA.Setup.0.4.0.exe" in roadmap
    assert "Do not republish 0.3.0," in roadmap
    assert "0.3.1, 0.3.2, or 0.4.0." in roadmap
    assert "HANDOFF.md" not in mkdocs
    assert "HANDOFF.md" not in index
    assert not (DOCS / "HANDOFF.md").exists()
    assert not (ROOT / "TODO.md").exists()
    assert not (ROOT / "vera_project_brief.md").exists()
    assert "format_version` remains" in skill or "format_version remains" in skill
    assert "may not yet be published to PyPI" not in getting_started
    assert "may not yet be published to PyPI" not in (DOCS / "index.md").read_text(encoding="utf-8")
    assert "may not yet be published to PyPI" not in (DOCS / "python-api.md").read_text(
        encoding="utf-8"
    )

    skip = {".venv", "node_modules", ".git", ".pytest_cache", "dist-electron", "__pycache__"}
    leftover_pins: list[str] = []
    leftover_caveats: list[str] = []
    for path in ROOT.rglob("*.md"):
        if any(part in skip for part in path.parts):
            continue
        text = path.read_text(encoding="utf-8")
        if ">=0.2.4" in text:
            leftover_pins.append(str(path.relative_to(ROOT)))
        if "may not yet be published to PyPI" in text:
            leftover_caveats.append(str(path.relative_to(ROOT)))
    assert leftover_pins == [], f"stale >=0.2.4 install pins in {leftover_pins}"
    assert leftover_caveats == [], f"stale PyPI caveats in {leftover_caveats}"

    cli_pyproject = (PACKAGES / "vera-cli" / "pyproject.toml").read_text(encoding="utf-8")
    assert 'name = "vera"' in cli_pyproject
    leftover_cli_installs: list[str] = []
    alias_ok = {
        ROOT / "CHANGELOG.md",
        PACKAGES / "vera-cli" / "README.md",
        PACKAGES / "vera-cli-compat" / "README.md",
        DOCS / "packages" / "vera-cli.md",
    }
    for path in ROOT.rglob("*.md"):
        if any(part in skip for part in path.parts) or path in alias_ok:
            continue
        text = path.read_text(encoding="utf-8")
        if 'pip install "vera-cli' in text or "pip install 'vera-cli" in text:
            leftover_cli_installs.append(str(path.relative_to(ROOT)))
        if "pypi.org/project/vera-cli/" in text:
            leftover_cli_installs.append(str(path.relative_to(ROOT)))
    assert leftover_cli_installs == [], (
        f"stale vera-cli PyPI install name in {leftover_cli_installs}"
    )


def test_architecture_vera_doc_reads_format_0_2_only():
    architecture = (DOCS / "architecture.md").read_text(encoding="utf-8")
    assert "read-only compatibility for 0.1" not in architecture
    assert "Format 0.1 is historical" in architecture
    assert "`vera-doc` reads 0.2 archives only" in architecture


def test_docs_index_library_install_includes_default_pdf_pipeline():
    index = (DOCS / "index.md").read_text(encoding="utf-8")
    marker = "Library-only"
    assert marker in index
    block = index.split(marker, 1)[1].split("```bash", 1)[1].split("```", 1)[0]
    assert "vera-doc>=0.3.0" in block
    assert "vera-ingest>=0.3.0" in block
    assert "vera-ingest-pymupdf>=0.3.0" in block


def test_skill_version_is_schema_not_product_or_format():
    skill = (ROOT / "plugins" / "vera" / "skills" / "vera-search" / "SKILL.md").read_text(
        encoding="utf-8"
    )
    assert 'version: "1.0.0"' in skill
    assert "skill's schema version" in skill
    assert "not the VERA" in skill
    assert "archive format (0.2)" in skill


def test_agents_and_skill_document_convert_json_on_failure():
    agents = (ROOT / "AGENTS.md").read_text(encoding="utf-8")
    skill = (ROOT / "plugins" / "vera" / "skills" / "vera-search" / "SKILL.md").read_text(
        encoding="utf-8"
    )
    assert "failed `convert`" in agents
    assert "failed `convert`" in skill
    assert "exit 2" in agents
    assert "unknown `--parser` / `--model`" in agents
    assert "unknown `--parser` / `--model`" in skill
    assert '`{"ok": false, "error": "..."}`' in skill


def test_operational_docs_cover_recent_public_interfaces():
    """Keep troubleshooting and API guides aligned with convert/search/lab code."""
    troubleshooting = (DOCS / "troubleshooting.md").read_text(encoding="utf-8")
    getting_started = (DOCS / "getting-started.md").read_text(encoding="utf-8")
    examples = (DOCS / "examples.md").read_text(encoding="utf-8")
    conversion = (DOCS / "conversion.md").read_text(encoding="utf-8")
    searching = (DOCS / "searching.md").read_text(encoding="utf-8")
    python_api = (DOCS / "python-api.md").read_text(encoding="utf-8")
    cli_reference = CLI_REFERENCE.read_text(encoding="utf-8")
    lab = (DOCS / "packages" / "vera-lab.md").read_text(encoding="utf-8")
    packages_index = (DOCS / "packages" / "index.md").read_text(encoding="utf-8")
    agents = (ROOT / "AGENTS.md").read_text(encoding="utf-8")
    skill = (ROOT / "plugins" / "vera" / "skills" / "vera-search" / "SKILL.md").read_text(
        encoding="utf-8"
    )

    assert "falls back to hashing" not in troubleshooting
    assert "UnknownEmbeddingModelError" in troubleshooting
    assert "warning" in troubleshooting.lower()
    assert "--store-original false" in troubleshooting
    assert "skipped_semantic_model_groups" in troubleshooting
    assert "vera ocr-languages" in troubleshooting
    assert "VERA_TESSDATA_CACHE" in troubleshooting
    assert "Original source document is not stored" in troubleshooting
    assert "`--parser` is ignored for `.vera` inputs" in troubleshooting

    assert "vera ocr-languages" in getting_started
    assert "vera ocr-languages" in examples
    assert "vera ocr-languages list" in conversion
    assert "ocr-languages download" in cli_reference
    assert "exits 2" in cli_reference

    assert "result.citation" in searching
    assert "no nested" in searching and "`citation`" in searching
    assert "`format_metadata()`" in python_api
    assert "`iter_raw_chunks()`" in python_api
    assert "chunks_fts.rowid" in python_api
    assert "200 alphanumeric" in conversion
    assert "200 alphanumeric" in troubleshooting
    assert "Could not read archive metadata" in troubleshooting
    assert "32 directory" in troubleshooting
    assert "`.md` / `.markdown`" in troubleshooting
    assert "current source file" in troubleshooting
    assert "verify_hashes" in troubleshooting
    assert "same-size, same-mtime" in troubleshooting
    assert "A missing key fails the predicate" in searching
    assert "A missing key" in python_api
    assert "`truncated: true`" in troubleshooting
    assert "list_ingest_pipeline_load_errors" in troubleshooting
    assert "Plugin load errors:" in troubleshooting
    assert "VERA_APP_DEBUG" in troubleshooting
    assert '`convert --json` returns `{"ok": false, "error": "..."}`' in troubleshooting
    assert "clamp overlap to `chunk_size - 1`" in conversion
    assert "clamps `overlap` to" in python_api
    assert "clamps overlap to `chunk_size - 1`" in cli_reference
    assert "basename only" in (DOCS / "validation-and-export.md").read_text(encoding="utf-8")

    assert "--store-original false" in lab
    assert "Layout report" in lab
    assert "Settings → Layout lab" in lab
    assert "The packaged sidecar includes vera-lab." in packages_index
    assert "ocr-languages list" in agents
    assert "ocr-languages download" in skill


def test_release_docs_match_packaged_sidecar_and_validate_behavior():
    """Guard 0.3 packaging and validate docs against the current implementation."""
    packages_overview = (ROOT / "packages" / "README.md").read_text(encoding="utf-8")
    docling_pkg = (DOCS / "packages" / "vera-ingest-docling.md").read_text(encoding="utf-8")
    app_pkg = (DOCS / "packages" / "vera-app.md").read_text(encoding="utf-8")
    desktop = (DOCS / "desktop-app-getting-started.md").read_text(encoding="utf-8")
    architecture = (DOCS / "desktop-app-architecture.md").read_text(encoding="utf-8")
    troubleshooting = (DOCS / "troubleshooting.md").read_text(encoding="utf-8")
    validate_docs = (DOCS / "validation-and-export.md").read_text(encoding="utf-8")
    changelog = (ROOT / "CHANGELOG.md").read_text(encoding="utf-8")
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    intro = readme.split("```bash", 1)[1].split("```", 1)[0]

    assert "not bundled into packaged desktop releases" in packages_overview
    assert "not bundled in the installer" in packages_overview
    assert "VERA_PIPELINE_PYTHON" in packages_overview
    app_section = packages_overview.split("## `vera-app`", 1)[1].split("## `", 1)[0]
    assert "vera-ingest-docling" not in app_section
    assert "ONNX" in app_section or "MiniLM" in app_section
    assert "vera-ingest-docling" in app_pkg
    assert "KaTeX" in app_pkg
    assert "not bundled in the installer" in docling_pkg
    assert "all-MiniLM-L6-v2" in desktop
    assert "Linux, macOS, and Windows" in desktop
    assert "packaged installer currently targets Windows" in desktop
    assert "desktop-release" in desktop
    assert "%LOCALAPPDATA%" in desktop
    assert "packages/vera-app/release/win-unpacked" not in desktop
    assert "Windows/macOS/Linux" not in architecture
    assert "current installer target is Windows" in architecture
    assert "document, page, chunk, embedding, FTS, and asset counts" not in validate_docs
    assert "page references" not in validate_docs
    assert "`chunks_fts`" in validate_docs
    assert "vera ocr-languages list" in changelog
    assert "vera-lab" in changelog
    assert "vera>=0.4.0" in intro
    assert "Open convert log" in desktop
    assert "Layout report" in desktop
    assert "Settings → Layout lab" in desktop
    assert "layout_lab" in architecture
    assert "logs/sidecar.log" in desktop
    assert "Open convert log" in troubleshooting
    assert "logs/sidecar.log" in troubleshooting
    assert "logs/sidecar.log" in architecture
    assert "Open convert log" in changelog
    assert "Open convert log" in app_pkg
    assert "docs/desktop-app-getting-started.md" in readme
    assert "thumbnail rail" in architecture
    assert "does not\nembed Mozilla's standalone" in architecture
    assert "Download saves the cached source PDF" in architecture
    assert "Rotate counterclockwise" in architecture
    assert "canvas client box" in architecture
    assert "occupies the most of the well" in architecture
    assert "thumbnail rail" in changelog
    assert "Rotate counterclockwise" in changelog
    assert "thumbnail rail" in app_pkg
    assert "rotate counterclockwise" in app_pkg
    assert "thumbnail rail" in (DOCS / "desktop-app-overview.md").read_text(encoding="utf-8")
    assert "rotate counterclockwise" in (DOCS / "desktop-app-overview.md").read_text(
        encoding="utf-8"
    )
    # Operational desktop details belong in the linked guide, not the README.
    assert "LaTeX" in desktop
    assert "does not\nload Sentence Transformers for MiniLM" in desktop
    assert "falls back to Sentence Transformers" in (DOCS / "architecture.md").read_text(
        encoding="utf-8"
    )
    assert "MiniLM runtime=onnx" in (
        ROOT / "packages" / "vera-doc" / "src" / "vera_doc" / "embeddings.py"
    ).read_text(encoding="utf-8")
    assert "Loading weights" in troubleshooting


def test_index_ask_and_embedder_operational_docs():
    """Pin collection-index GC, Ask modes, and CLI vs desktop preflight."""
    collection = (DOCS / "collection-index.md").read_text(encoding="utf-8")
    structure = (DOCS / "library-index-structure.md").read_text(encoding="utf-8")
    libraries = (DOCS / "document-libraries.md").read_text(encoding="utf-8")
    troubleshooting = (DOCS / "troubleshooting.md").read_text(encoding="utf-8")
    conversion = (DOCS / "conversion.md").read_text(encoding="utf-8")
    evaluation = (DOCS / "evaluation.md").read_text(encoding="utf-8")
    python_api = (DOCS / "python-api.md").read_text(encoding="utf-8")
    embedder_guide = (DOCS / "creating-an-embedding-provider.md").read_text(encoding="utf-8")
    desktop = (DOCS / "desktop-app-getting-started.md").read_text(encoding="utf-8")
    architecture = (DOCS / "desktop-app-architecture.md").read_text(encoding="utf-8")
    searching = (DOCS / "searching.md").read_text(encoding="utf-8")
    skill = (ROOT / "plugins" / "vera" / "skills" / "vera-search" / "SKILL.md").read_text(
        encoding="utf-8"
    )
    skill_cli = (
        ROOT / "plugins" / "vera" / "skills" / "vera-search" / "references" / "cli-reference.md"
    ).read_text(encoding="utf-8")
    changelog = (ROOT / "CHANGELOG.md").read_text(encoding="utf-8")

    assert "future explicit garbage-collection command" not in collection
    assert "deletes every other generation directory" in collection
    assert "verify_hashes" in collection
    assert "same-size, same-mtime" in collection
    assert "build.lock" in collection
    assert "No .vera files found in" in collection
    assert "indexed_chunks" in collection and "source_chunks" in collection
    assert "invalid" in collection and "incompatible" in collection
    assert "No valid .vera files could be indexed" in collection
    assert "retainedGeneration" not in structure
    assert "build.lock" in structure
    assert "deletes every other generation directory" in libraries
    assert "No .vera files found in" in troubleshooting
    assert "list_embedder_load_errors" in troubleshooting
    assert "provider_error_detail" in troubleshooting
    assert "Open modes folder" in desktop
    assert "File → Chat Modes Folder" in desktop
    assert "Chat Commands Folder" in desktop
    assert "search.where" in desktop
    assert "Chat Commands Folder" in changelog
    assert "search.where" in changelog
    assert "Answer Modes Folder" not in desktop
    assert "quality" in desktop and "permissive" in desktop
    assert "provider_error_detail" in architecture
    assert "does not call `preflight_embedder`" in conversion
    assert "falls back to Sentence Transformers" in conversion
    assert "does not call `preflight_embedder`" in architecture
    assert "single `.vera` archive" in evaluation
    assert "list_embedder_load_errors" in python_api
    assert "list_embedder_load_errors" in embedder_guide
    assert "quality" in searching
    assert "does not call `preflight_embedder`" in skill_cli
    assert "deletes every other generation directory" in skill_cli
    assert "opens one `.vera` archive" in skill
    assert "delete previous" in skill


def test_pretty_search_is_documented_across_public_surfaces():
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    searching = (DOCS / "searching.md").read_text(encoding="utf-8")
    cli_reference = (DOCS / "cli-reference.md").read_text(encoding="utf-8")
    mcp = (DOCS / "mcp.md").read_text(encoding="utf-8")
    examples = (DOCS / "examples.md").read_text(encoding="utf-8")
    basic = (DOCS / "guides" / "basic-usage.md").read_text(encoding="utf-8")
    python_api = (DOCS / "python-api.md").read_text(encoding="utf-8")
    ingest_pkg = (DOCS / "packages" / "vera-ingest.md").read_text(encoding="utf-8")
    figures = (DOCS / "figures-and-regions.md").read_text(encoding="utf-8")
    troubleshooting = (DOCS / "troubleshooting.md").read_text(encoding="utf-8")
    skill = (ROOT / "plugins" / "vera" / "skills" / "vera-search" / "SKILL.md").read_text(
        encoding="utf-8"
    )
    skill_cli = (
        ROOT / "plugins" / "vera" / "skills" / "vera-search" / "references" / "cli-reference.md"
    ).read_text(encoding="utf-8")
    retrieval = (
        ROOT
        / "plugins"
        / "vera"
        / "skills"
        / "vera-search"
        / "references"
        / "retrieval-workflows.md"
    ).read_text(encoding="utf-8")

    for document in (readme, searching, cli_reference, examples, basic, skill, skill_cli):
        assert "--pretty" in document
    assert "pretty: bool = false" in mcp
    assert "`context`" in mcp
    assert "mutually exclusive" in cli_reference
    assert "structured `results`" in skill_cli
    assert "format_search_context" in python_api
    assert "format_search_context" in ingest_pkg
    assert "format_search_context" in cli_reference
    assert "--pretty --figures" in figures
    assert "--pretty --figures" in troubleshooting
    assert "--pretty --figures" in skill
    assert "--pretty --figures" in retrieval
    convert_section, search_section = skill_cli.split("### `vera search", 1)
    assert "- `--pretty`" not in convert_section
    assert "- `--pretty`" in search_section


def test_desktop_explorer_libraries_folders_and_tree():
    """Pin the Libraries / Folders split and the document tree in Explorer."""
    architecture = (DOCS / "desktop-app-architecture.md").read_text(encoding="utf-8")
    desktop = (DOCS / "desktop-app-getting-started.md").read_text(encoding="utf-8")
    changelog = (ROOT / "CHANGELOG.md").read_text(encoding="utf-8")
    readme = (ROOT / "README.md").read_text(encoding="utf-8")

    for text in (architecture, desktop, changelog):
        assert "File > Add Library..." in text
        assert "vera.libraryPaths" in text
        assert "Make this a library" in text
    assert "## Libraries and folders" in desktop
    assert "sync-arrow badge" in desktop
    assert "Library health" in desktop
    assert "Needs attention" in desktop
    assert "Library health" in architecture
    assert "Needs attention" in architecture
    assert "libraryHealth" in architecture
    assert "lastSyncReports" in architecture
    assert "**To convert**" not in desktop
    assert "Remove from Libraries" in desktop
    assert "buildExplorerTree" in architecture
    assert "pairExplorerDocuments" in architecture
    assert "vera.expandedSubfolders" in architecture
    assert "File > Add Library..." in readme


def test_desktop_quick_convert_and_simplified_convert_view():
    """Pin immediate Explorer convert, the Options section, and the MiniLM default."""
    architecture = (DOCS / "desktop-app-architecture.md").read_text(encoding="utf-8")
    desktop = (DOCS / "desktop-app-getting-started.md").read_text(encoding="utf-8")
    changelog = (ROOT / "CHANGELOG.md").read_text(encoding="utf-8")
    app_pkg = (DOCS / "packages" / "vera-app.md").read_text(encoding="utf-8")
    agents = (ROOT / "AGENTS.md").read_text(encoding="utf-8")

    for text in (architecture, desktop, changelog, app_pkg):
        assert "Convert with options…" in text
    assert "Include a copy of the original file" in changelog
    assert "Keep a copy of the original file inside the .vera" in desktop
    for text in (desktop, changelog):
        assert "**What to convert**" in text
    assert "quickConvert" in architecture
    assert "libraryEmbeddingModel" in architecture
    assert "embeddingModelsMatch" in architecture
    for text in (architecture, changelog, agents):
        assert "DEFAULT_EMBEDDING_MODEL" in text
    assert "The CLI `vera convert` default is still hashing." in desktop
    assert "hashing remains the" not in agents
    for text in (desktop, architecture, app_pkg):
        assert "Advanced pipeline options" not in text
        assert "Convert **Open log**" not in text
        assert "Convert **Options" not in text
    assert "**Options → Embedding model**" in desktop


def test_folder_scope_search_and_nested_library_warning_are_documented():
    """Pin subfolder search, indexed include scopes, and the nested-library prompt."""
    architecture = (DOCS / "desktop-app-architecture.md").read_text(encoding="utf-8")
    desktop = (DOCS / "desktop-app-getting-started.md").read_text(encoding="utf-8")
    changelog = (ROOT / "CHANGELOG.md").read_text(encoding="utf-8")
    libraries = (DOCS / "document-libraries.md").read_text(encoding="utf-8")
    cli = (DOCS / "cli-reference.md").read_text(encoding="utf-8")
    skill_cli = (
        ROOT / "plugins" / "vera" / "skills" / "vera-search" / "references" / "cli-reference.md"
    ).read_text(encoding="utf-8")

    for text in (architecture, desktop, changelog):
        assert "Search this folder" in text
    assert "Add as separate library" in desktop
    assert "Whole library" in desktop
    assert "folderScopeInclude" in architecture
    assert "nestedLibraryConflict" in architecture
    assert "NestedLibraryModal" in architecture
    assert '--include "projects/smith/**"' in libraries
    for text in (libraries, cli, skill_cli, changelog):
        assert "before `top_k`" in text


def test_desktop_file_open_clears_library_scope():
    """Pin File/shell open vs Explorer preview library-scope behavior."""
    architecture = (DOCS / "desktop-app-architecture.md").read_text(encoding="utf-8")
    desktop = (DOCS / "desktop-app-getting-started.md").read_text(encoding="utf-8")
    troubleshooting = (DOCS / "troubleshooting.md").read_text(encoding="utf-8")
    changelog = (ROOT / "CHANGELOG.md").read_text(encoding="utf-8")
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    app_pkg = (DOCS / "packages" / "vera-app.md").read_text(encoding="utf-8")

    assert "Opening archives from the shell or File menu" in architecture
    assert "requestSingleInstanceLock" in architecture
    assert "veraArchivePathFromArgs" in architecture
    assert "preserveLibrary: false" in architecture
    assert "preserveLibrary` defaults to `true" in architecture
    assert "routeOpenTarget()" in architecture
    assert "vera.activeLibraryPath" in architecture
    assert "pickArchivePath" in architecture
    assert "pickFolderPath" in architecture

    assert "standalone document" in desktop
    assert "preserveLibrary: false" in desktop
    assert "vera.activeLibraryPath" in desktop
    assert "File > Open Folder..." in desktop

    assert "Opening a `.vera` file cleared my library" in troubleshooting
    assert "preserveLibrary: false" in troubleshooting
    assert "Opening timed out after 300 seconds" in troubleshooting
    assert "timeoutMs: 0" in troubleshooting

    assert "preserveLibrary: false" in changelog
    assert "requestSingleInstanceLock" in changelog
    assert "ChatGPT Bridge" in changelog
    assert 'output: "compact"' in changelog
    assert "vera_show_sources" in changelog

    assert "clears the saved active library" in readme
    assert "preserveLibrary: false" in app_pkg


def test_windows_updater_manifest_is_published():
    """electron-updater needs latest.yml on the published GitHub release."""
    workflow = (ROOT / ".github" / "workflows" / "sidecar-release.yml").read_text(encoding="utf-8")
    package = (ROOT / "packages" / "vera-app" / "package.json").read_text(encoding="utf-8")
    contributing = (ROOT / "CONTRIBUTING.md").read_text(encoding="utf-8")
    changelog = (ROOT / "CHANGELOG.md").read_text(encoding="utf-8")
    getting_started = (DOCS / "desktop-app-getting-started.md").read_text(encoding="utf-8")
    troubleshooting = (DOCS / "troubleshooting.md").read_text(encoding="utf-8")
    agents = (ROOT / "AGENTS.md").read_text(encoding="utf-8")

    assert '"releaseType": "release"' in package
    assert "latest.yml" in workflow
    assert "EP_GH_IGNORE_TIME" in workflow
    assert "Publish installer update files" in workflow
    assert "latest.yml" in contributing
    assert "missing `latest.yml`" in changelog
    assert "reads `latest.yml`" in getting_started
    assert "Check for updates cannot find latest.yml" in troubleshooting
    assert "reads `latest.yml`" in agents


def test_desktop_settings_layout_is_documented():
    """Pin the Settings sections, auto-save, and automatic model lists."""
    desktop = (DOCS / "desktop-app-getting-started.md").read_text(encoding="utf-8")
    app_pkg = (DOCS / "packages" / "vera-app.md").read_text(encoding="utf-8")
    changelog = (ROOT / "CHANGELOG.md").read_text(encoding="utf-8")
    agents = (ROOT / "AGENTS.md").read_text(encoding="utf-8")

    for phrase in (
        "## Settings",
        "**Overview**",
        "**Search settings**",
        "Changes save as you",
        "**Done**",
        "**AI providers**",
        "**Chat model**",
        "**Default** pill",
        "**Online services**",
        "**On this computer**",
        "**Get a key**",
        "VERA loads the model list as soon as a key is saved",
        "**Advanced options**",
        "**Add a custom endpoint**",
        "checks for updates",
        "Include prerelease updates",
        "download progress",
    ):
        assert phrase in desktop, phrase
    assert "LLM Providers" not in desktop
    assert "Model used for Ask" not in desktop
    assert "Settings → AI providers" in app_pkg
    assert "**Search settings**" in app_pkg
    assert "LLM Providers" not in app_pkg
    assert "**AI providers**" in agents
    assert "LLM Providers" not in agents
    assert "**Chat model**" in changelog
    assert "Used for Ask" in changelog
    assert "Desktop model lists load on their own" in changelog


def test_desktop_agent_service_is_documented():
    """The loopback agent service is documented without changing unrestricted vera mcp."""
    mcp = (DOCS / "mcp.md").read_text(encoding="utf-8")
    getting_started = (DOCS / "desktop-app-getting-started.md").read_text(encoding="utf-8")
    overview = (DOCS / "desktop-app-overview.md").read_text(encoding="utf-8")
    app_pkg = (DOCS / "packages" / "vera-app.md").read_text(encoding="utf-8")
    mcp_pkg = (DOCS / "packages" / "vera-mcp.md").read_text(encoding="utf-8")
    agents = (ROOT / "AGENTS.md").read_text(encoding="utf-8")
    workflow = (
        ROOT / "plugins" / "vera" / "skills" / "vera-search" / "references" / "mcp-workflow.md"
    ).read_text(encoding="utf-8")
    changelog = (ROOT / "CHANGELOG.md").read_text(encoding="utf-8")

    assert "Desktop agent service" in mcp
    assert "mcp-service" in mcp
    assert "mcp-connect" in mcp
    assert "library_roots" in mcp
    assert "libraries" in mcp
    assert "`library`" in mcp
    assert "VERA_SERVICE_TOKEN" in mcp
    assert "Agent access" in getting_started
    assert "Claude Desktop" in getting_started
    assert "Where does your AI run?" in getting_started
    assert "In the cloud" in getting_started
    assert "web browser" not in getting_started
    assert "Where does your AI run?" in changelog
    assert "Reset connection key" in getting_started
    assert "first folder" in getting_started
    assert "Rotate token" not in getting_started
    assert "Reset connection key" in mcp
    assert "Reset connection key" in changelog
    assert "Agent access" in overview
    assert "mcp-connect" in app_pkg
    assert "mcp-service" in mcp_pkg
    assert "library_roots" in mcp_pkg
    assert "library_roots" in agents
    assert "libraries" in agents
    assert "`library`" in agents
    assert "library_roots" in workflow
    assert "libraries" in workflow
    assert "`library`" in workflow
    assert "Settings → Agent access" in changelog
    assert "stays unrestricted" in changelog


def test_cloud_agent_relay_is_documented():
    """Cloud assistants use the Pro relay without replacing unrestricted vera mcp."""
    mcp = (DOCS / "mcp.md").read_text(encoding="utf-8")
    getting_started = (DOCS / "desktop-app-getting-started.md").read_text(encoding="utf-8")
    overview = (DOCS / "desktop-app-overview.md").read_text(encoding="utf-8")
    app_pkg = (DOCS / "packages" / "vera-app.md").read_text(encoding="utf-8")
    agents = (ROOT / "AGENTS.md").read_text(encoding="utf-8")
    workflow = (
        ROOT / "plugins" / "vera" / "skills" / "vera-search" / "references" / "mcp-workflow.md"
    ).read_text(encoding="utf-8")
    changelog = (ROOT / "CHANGELOG.md").read_text(encoding="utf-8")

    assert "Cloud agents (VERA Pro)" in mcp
    assert "Allow cloud agents" in mcp
    assert "VERA_PRO_RELAY_URL" in mcp
    assert "Allow cloud agents" in getting_started
    assert "VERA_PRO_RELAY_URL" in getting_started
    assert "Allow cloud agents" in overview
    assert "Allow cloud agents" in app_pkg
    assert "Allow cloud agents" in agents
    assert "Allow cloud agents" in workflow
    assert "Use this computer" in mcp
    assert "status bar names the computer" in mcp
    assert "status bar names the computer" in getting_started
    assert "Automatic" in mcp
    assert "computer" in mcp
    assert "Use this computer" in workflow
    assert "Automatic" in workflow
    assert "computer" in workflow
    assert "VERA_PRO_RELAY_URL" in changelog
    assert "status bar names the computer" in changelog
    assert "stays unrestricted" in changelog


def test_packaged_account_config_is_not_rewritten():
    """The installer packages pro-cloud.json written earlier and does not clear it."""
    getting_started = (DOCS / "desktop-app-getting-started.md").read_text(encoding="utf-8")
    changelog = (ROOT / "CHANGELOG.md").read_text(encoding="utf-8")
    workflow = (ROOT / ".github" / "workflows" / "sidecar-release.yml").read_text(encoding="utf-8")
    builder = (ROOT / "packages" / "vera-app" / "electron-builder.config.cjs").read_text(
        encoding="utf-8"
    )
    assert "does not write it again" in getting_started
    assert "or `VERA_PRO_RELAY_URL` is missing" in getting_started
    writer = (ROOT / "packages" / "vera-app" / "scripts" / "write-pro-cloud.cjs").read_text(
        encoding="utf-8"
    )
    gate = writer.split("includes('--require')", 1)[1].split("module.exports", 1)[0]
    assert "missingProCloudKeys" in gate
    assert "Another checkout needs its own repo-root `.env`" in getting_started
    assert "regenerating" in changelog
    assert "pro-cloud.json" in changelog
    assert "write-pro-cloud.cjs --require" in workflow
    assert "writeProCloud" not in builder


def test_desktop_security_and_markdown_locator_docs():
    architecture = (DOCS / "desktop-app-architecture.md").read_text(encoding="utf-8")
    troubleshooting = (DOCS / "troubleshooting.md").read_text(encoding="utf-8")
    contributing = (ROOT / "CONTRIBUTING.md").read_text(encoding="utf-8")
    multi_format = (DOCS / "multi-format-ingest.md").read_text(encoding="utf-8")

    assert "enableScripting: false" in architecture
    assert "CVE-2026-16633" in architecture
    assert "vera-pdfjs://wasm/" in architecture
    assert "jbig2.wasm" in architecture
    assert "pdfjs-dist` 6.2.108" in architecture
    assert "`.md`, or `.markdown` file" in architecture
    assert "enableScripting: false" in troubleshooting
    assert "CVE-2026-16633" in troubleshooting
    assert "vera-pdfjs://wasm/" in troubleshooting
    assert "jbig2.wasm" in troubleshooting
    assert "A citation opens the chunk tab" in troubleshooting
    assert "markdownDisplayLines()" in architecture
    assert "UTF-8 BOM" in architecture
    assert "UTF-8 BOM" in troubleshooting
    assert "UTF-8 BOM" in multi_format
    assert "pillow>=12.3.0" in contributing
    assert "CVE-2026-54058" in contributing
    assert "pillow>=12.3.0" in troubleshooting
    assert "CVE-2026-54058" in troubleshooting


def test_word_figure_docs():
    multi_format = (DOCS / "multi-format-ingest.md").read_text(encoding="utf-8")
    figures = (DOCS / "figures-and-regions.md").read_text(encoding="utf-8")
    skill = (ROOT / "plugins/vera/skills/vera-search/SKILL.md").read_text(encoding="utf-8")

    assert "vera-figure:<block_id>" in multi_format
    assert "image_<block_id>" in multi_format
    assert "Word figures display inline" in multi_format
    assert "Word pictures" in figures
    assert "Word pictures converted with `ooxml`" in skill


def test_readme_walkthrough_and_embedding_setup():
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    blocks = [part.split("```", 1)[0] for part in readme.split("```bash")[1:]]
    first = blocks[0]
    assert 'python -m pip install "vera>=0.4.0"' in first
    assert "vera convert manual.pdf" in first
    assert first.index("vera convert manual.pdf") < first.index("vera search manual.pdf.vera")
    assert "--pretty" in first

    library = next(block for block in blocks if "vera index build ./library --recursive" in block)
    convert = library.index("vera convert ./library --recursive")
    index = library.index("vera index build ./library --recursive")
    search = library.index("vera search ./library")
    assert convert < index < search
    assert "--pretty" in library
    assert "--where company=GRID" in readme
    assert "--mode keyword" in readme
    assert "--metadata project=riverpark" in readme
    assert "--where project=riverpark" in readme
    assert "--where project=riverpark,lakeside" in readme
    assert '--include "manuals/**"' in readme

    searching = (DOCS / "searching.md").read_text(encoding="utf-8")
    examples = (DOCS / "examples.md").read_text(encoding="utf-8")
    for document in (readme, searching, examples):
        assert 'python -m pip install "vera-doc[ml]"' in document
        assert "--model sentence-transformers:all-MiniLM-L6-v2" in document
        assert "--overwrite" in document
        assert "vera index update ./library" in document
    assert "does not learn meaning or synonyms" in readme
    assert "Changing `--mode` does **not** change an archive's embeddings" in readme


def test_minimal_embedding_plugin_docs_match_runnable_package():
    example = ROOT / "examples" / "embedding-plugin"
    source = (example / "custom_embeddings.py").read_text(encoding="utf-8").strip()
    package = (example / "pyproject.toml").read_text(encoding="utf-8").strip()
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    guide = (DOCS / "creating-an-embedding-provider.md").read_text(encoding="utf-8")
    for document in (readme, guide):
        assert f"```python\n{source}\n```" in document
        assert '[project.entry-points."vera.embedders"]' in document
        assert 'custom = "custom_embeddings:CustomEmbedder"' in document
        assert "python -m pip install ./examples/embedding-plugin" in document
        assert "--model custom:all-MiniLM-L6-v2" in document
        assert "vera search manual-custom.vera" in document
    assert f"```toml\n{package}\n```" in guide


def test_inspect_diagnostics_and_fts_fallback_docs():
    """Pin inspect `ocr` bag fields and keyword FTS fallback against source."""
    validate_docs = (DOCS / "validation-and-export.md").read_text(encoding="utf-8")
    searching = (DOCS / "searching.md").read_text(encoding="utf-8")
    troubleshooting = (DOCS / "troubleshooting.md").read_text(encoding="utf-8")
    getting_started = (DOCS / "getting-started.md").read_text(encoding="utf-8")
    conversion = (DOCS / "conversion.md").read_text(encoding="utf-8")
    cli_reference = (DOCS / "cli-reference.md").read_text(encoding="utf-8")
    architecture = (DOCS / "desktop-app-architecture.md").read_text(encoding="utf-8")
    desktop = (DOCS / "desktop-app-getting-started.md").read_text(encoding="utf-8")
    python_api = (DOCS / "python-api.md").read_text(encoding="utf-8")
    mcp = (DOCS / "mcp.md").read_text(encoding="utf-8")
    pymupdf = (DOCS / "packages" / "vera-ingest-pymupdf.md").read_text(encoding="utf-8")
    skill = (ROOT / "plugins" / "vera" / "skills" / "vera-search" / "SKILL.md").read_text(
        encoding="utf-8"
    )
    skill_cli = (
        ROOT / "plugins" / "vera" / "skills" / "vera-search" / "references" / "cli-reference.md"
    ).read_text(encoding="utf-8")
    agents = (ROOT / "AGENTS.md").read_text(encoding="utf-8")
    examples_pkg = (DOCS / "packages" / "vera-ingest-examples.md").read_text(encoding="utf-8")
    pipeline_guide = (DOCS / "creating-an-ingest-pipeline.md").read_text(encoding="utf-8")
    basic = (DOCS / "guides" / "basic-usage.md").read_text(encoding="utf-8")
    readme = (ROOT / "README.md").read_text(encoding="utf-8")

    assert "text mode" in validate_docs.lower() or "Text mode" in validate_docs
    assert "`ocr_pages`" in validate_docs
    assert "`recovered_pages`" in validate_docs
    assert "`whole_document_fallback_strategy`" in validate_docs
    assert "Markdown's bundled pipeline leaves `ocr: {}`" in validate_docs
    assert "PyMuPDF-shaped keys" in validate_docs
    assert "Unknown mode · 0 pages OCR’d" in validate_docs
    assert "source file (PDF, Markdown, or Office/HTML)" in validate_docs

    assert "safe_fts_query" in searching
    assert "stormwater* OR detention*" in searching
    assert "Runtime FTS failures" in searching
    assert "safe_fts_query" in troubleshooting

    assert "A local PDF or Markdown file" in getting_started
    assert "pipeline `ocr` diagnostics bag" in getting_started
    assert "text-mode inspect omits it" in conversion
    assert "Text mode does not print the pipeline `ocr` diagnostics bag" in cli_reference
    assert "formatOcrSummary()" in architecture
    assert "Unknown mode · 0 pages OCR’d" in architecture
    assert "pipeline `ocr` diagnostics bag" in skill
    assert "Markdown writes `ocr: {}`" in skill_cli
    assert 'pipeline "ocr" diagnostics bag' in agents
    assert "current source file" in examples_pkg
    assert "Convert always writes the key" in pipeline_guide
    assert "Inspect text mode hides OCR or Docling recovery" in troubleshooting

    assert "without a text-vs-JSON split" in python_api
    assert "no text-mode omit" in mcp
    assert "Unknown mode · 0 pages OCR’d" in desktop
    assert "`ocr_pages`" in pymupdf
    assert "Text-mode `vera inspect` omits it" in basic
    assert "docs/validation-and-export.md" in readme
    assert "there is no text-mode omit" in skill_cli


def test_desktop_pro_and_minilm_default_are_documented():
    """Desktop Convert defaults to MiniLM. CLI hashing and VERA Pro stay distinct."""
    desktop = (DOCS / "desktop-app-getting-started.md").read_text(encoding="utf-8")
    overview = (DOCS / "desktop-app-overview.md").read_text(encoding="utf-8")
    app_pkg = (DOCS / "packages" / "vera-app.md").read_text(encoding="utf-8")
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    agents = (ROOT / "AGENTS.md").read_text(encoding="utf-8")
    changelog = (ROOT / "CHANGELOG.md").read_text(encoding="utf-8")

    assert "Local semantic (MiniLM)" in desktop
    assert "sentence-transformers:all-MiniLM-L6-v2" in desktop
    assert "appears under that model only when MiniLM can use a GPU" in desktop
    assert "CLI `vera convert`" in desktop
    assert "default is still hashing" in desktop
    assert "VERA Pro" in desktop
    assert "vera://auth/callback" in desktop
    assert "Check for updates" in desktop
    assert "separately from any OpenRouter key" in desktop
    assert "VERA Pro" in overview
    assert "Use VERA Pro" in app_pkg
    assert "Local semantic (MiniLM)" in app_pkg
    assert "The default embedder is `hashing`" in readme
    assert "VERA Pro subscription" in readme
    assert "Desktop Convert defaults to" in agents
    assert "CLI default embedder is still hashing" in agents
    assert "Desktop Convert defaults to local MiniLM" in changelog


def test_chunk_parent_is_defined_in_the_ingest_sdk_spec():
    """The pipeline guide owns the parent key. Dropping it fails this test."""
    guide = (DOCS / "creating-an-ingest-pipeline.md").read_text(encoding="utf-8")
    assert "## Chunk parent" in guide
    assert 'metadata["parent"]' in guide
    assert "PARENT_METADATA_KEY" in guide
    assert "blank string" in guide


def test_ingest_plugins_and_the_plans_plugin_are_documented():
    """Settings > Plugins, VERA_PLUGIN_DIRS, and plans as an unbundled plugin."""
    desktop = (DOCS / "desktop-app-getting-started.md").read_text(encoding="utf-8")
    architecture = (DOCS / "desktop-app-architecture.md").read_text(encoding="utf-8")
    creating = (DOCS / "creating-an-ingest-pipeline.md").read_text(encoding="utf-8")
    conversion = (DOCS / "conversion.md").read_text(encoding="utf-8")
    libraries = (DOCS / "document-libraries.md").read_text(encoding="utf-8")
    skill_cli = (
        ROOT / "plugins" / "vera" / "skills" / "vera-search" / "references" / "cli-reference.md"
    ).read_text(encoding="utf-8")
    changelog = (ROOT / "CHANGELOG.md").read_text(encoding="utf-8")
    sidecar_build = (PACKAGES / "vera-app" / "scripts" / "build-sidecar.cjs").read_text(
        encoding="utf-8"
    )

    for text in (desktop, creating, changelog):
        assert "Settings → Plugins" in text
        assert "py3-none-any" in text
    for text in (desktop, architecture, creating, skill_cli, changelog):
        assert "VERA_PLUGIN_DIRS" in text
    for name in ("plugins_list", "plugin_install", "plugin_remove", "vera:request"):
        assert name in architecture
    assert "--parser vision" in conversion
    assert "--parser vision" in libraries
    assert "vera-ingest-vision" in conversion
    assert "OPENROUTER_API_KEY" in conversion
    assert "preflight_ingest_pipeline" in conversion
    assert "credential_env" in creating
    assert "vera-ingest-plans" not in sidecar_build
    assert "vera_ingest_plans" not in sidecar_build

    # The separate Python environment for pipelines the app does not include.
    docling = (DOCS / "packages" / "vera-ingest-docling.md").read_text(encoding="utf-8")
    cli = (DOCS / "cli-reference.md").read_text(encoding="utf-8")
    agents = (ROOT / "AGENTS.md").read_text(encoding="utf-8")
    main = (PACKAGES / "vera-app" / "electron" / "main.ts").read_text(encoding="utf-8")
    for text in (desktop, architecture, creating, cli, skill_cli, changelog, agents):
        assert "VERA_PIPELINE_PYTHON" in text
    for text in (desktop, architecture, creating, docling, changelog, agents):
        assert "Separate Python environment" in text
    assert 'pip install "vera[docling]>=0.3.0" "vera-doc[onnx]"' in desktop
    assert 'pip install "vera[docling]>=0.3.0" "vera-doc[onnx]"' in docling
    for name in ("pluginsChooseEnvironment", "pluginsClearEnvironment"):
        assert name in architecture
        assert name in main
    assert "pipeline-environment.json" in architecture
    assert "pipeline-environment.json" in main
    assert "never chosen by file extension" in cli
    assert "never by file extension" in skill_cli

    documented = [
        ROOT / "AGENTS.md",
        ROOT / "README.md",
        *DOCS.rglob("*.md"),
        *(ROOT / "plugins" / "vera" / "skills").rglob("*.md"),
    ]
    stale = [
        str(path.relative_to(ROOT))
        for path in documented
        if "--parser pymupdf:plans" in path.read_text(encoding="utf-8")
    ]
    assert stale == []


def _workspace_package_dirs() -> list[str]:
    """Return package directory names declared in root pyproject.toml workspace."""
    text = (ROOT / "pyproject.toml").read_text(encoding="utf-8")
    match = re.search(r"\[tool\.uv\.workspace\][\s\S]*?members\s*=\s*\[([\s\S]*?)\]", text)
    assert match is not None, "could not find [tool.uv.workspace] members in pyproject.toml"
    return [
        entry.removeprefix("packages/")
        for entry in re.findall(r'"(packages/[^"]+)"', match.group(1))
    ]


def _first_text_block_under(markdown: str, heading: str) -> str:
    assert heading in markdown, f"missing section {heading!r}"
    section = markdown.split(heading, 1)[1]
    return section.split("```text", 1)[1].split("```", 1)[0]


def test_developer_architecture_diagrams_and_adrs_stay_in_sync():
    """Keep developer package diagrams, MkDocs nav, SVGs, and ADRs aligned with the repo."""
    workspace_packages = [name for name in _workspace_package_dirs() if name != "vera-cli-compat"]
    assert "vera-ingest-ooxml" in workspace_packages

    contributing_diagram = _first_text_block_under(
        (ROOT / "CONTRIBUTING.md").read_text(encoding="utf-8"),
        "## Package layout",
    )
    architecture_diagram = _first_text_block_under(
        (DOCS / "architecture.md").read_text(encoding="utf-8"),
        "## Package boundaries",
    )
    desktop_diagram = _first_text_block_under(
        (DOCS / "desktop-app-architecture.md").read_text(encoding="utf-8"),
        "## Package Boundaries",
    )

    for pkg in workspace_packages:
        diagram_label = "vera" if pkg == "vera-cli" else pkg
        assert re.search(rf"\b{re.escape(diagram_label)}\b", contributing_diagram), (
            f"CONTRIBUTING.md package diagram is missing {diagram_label!r}"
        )
        assert re.search(rf"\b{re.escape(diagram_label)}\b", architecture_diagram), (
            f"docs/architecture.md package diagram is missing {diagram_label!r}"
        )
        assert f"{pkg}/" in desktop_diagram, (
            f"docs/desktop-app-architecture.md package tree is missing {pkg + '/'!r}"
        )

    mkdocs = (ROOT / "mkdocs.yml").read_text(encoding="utf-8")
    for page in (
        "vera-guide.md",
        "feature-diagrams.md",
        "architecture.md",
        "desktop-app-architecture.md",
        "conversion-flow.md",
        "creating-an-ingest-pipeline.md",
        "design/README.md",
        "design/0001-plugin-config-and-conversion-flow-naming.md",
        "design/construction-docs-ingest.md",
    ):
        assert (DOCS / page).is_file(), f"missing developer doc docs/{page}"
        assert page in mkdocs, f"docs/{page} is not wired into mkdocs.yml nav"

    design_readme = (DOCS / "design" / "README.md").read_text(encoding="utf-8")
    adrs = sorted((DOCS / "design").glob("[0-9][0-9][0-9][0-9]-*.md"))
    assert adrs, "expected at least one numbered ADR under docs/design/"
    for adr in adrs:
        assert adr.name in design_readme, f"ADR {adr.name} missing from docs/design/README.md"
        assert f"design/{adr.name}" in mkdocs, f"ADR design/{adr.name} missing from mkdocs.yml"

    all_doc_markdown = "\n".join(path.read_text(encoding="utf-8") for path in DOCS.rglob("*.md"))
    svgs = sorted((DOCS / "assets").glob("vera-*.svg"))
    assert svgs, "expected architecture SVGs under docs/assets/"
    for svg in svgs:
        assert svg.name in all_doc_markdown, (
            f"diagram docs/assets/{svg.name} is not embedded in any docs/ markdown page"
        )
