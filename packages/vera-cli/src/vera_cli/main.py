from __future__ import annotations

import argparse

from .commands import (
    cmd_convert,
    cmd_eval,
    cmd_export,
    cmd_figures,
    cmd_filter,
    cmd_get,
    cmd_index_build,
    cmd_index_status,
    cmd_index_update,
    cmd_inspect,
    cmd_library_init,
    cmd_library_pipeline,
    cmd_library_restore,
    cmd_library_status,
    cmd_library_sync,
    cmd_library_trash_list,
    cmd_mcp,
    cmd_ocr_languages_download,
    cmd_ocr_languages_list,
    cmd_search,
    cmd_validate,
    str_to_bool,
)


def non_negative_int(value: str) -> int:
    parsed = int(value)
    if parsed < 0:
        raise argparse.ArgumentTypeError("must be non-negative")
    return parsed


def positive_int(value: str) -> int:
    parsed = int(value)
    if parsed <= 0:
        raise argparse.ArgumentTypeError("must be positive")
    return parsed


def pipeline_option(value: str) -> tuple[str, str]:
    """Parse ``KEY=VALUE`` pairs for ``--pipeline-option`` / ``--embedder-option``."""
    if "=" not in value:
        raise argparse.ArgumentTypeError("must be KEY=VALUE")
    key, raw = value.split("=", 1)
    key = key.strip()
    if not key:
        raise argparse.ArgumentTypeError("option key must be non-empty")
    return key, raw


embedder_option = pipeline_option


def build_parser() -> argparse.ArgumentParser:
    """Build the ``vera`` command-line argument parser."""
    parser = argparse.ArgumentParser(
        prog="vera", description="Vector-Embedded Retrieval Archive CLI"
    )
    sub = parser.add_subparsers(dest="command", required=True)

    convert_p = sub.add_parser(
        "convert",
        help="Convert a PDF, Markdown, Office/HTML (Docling extra), or a directory of sources to VERA files",
    )
    convert_p.add_argument(
        "input",
        help="PDF, Markdown, Office/HTML (with Docling), or directory containing supported source files",
    )
    convert_p.add_argument(
        "output", nargs="?", default=None, help="Output .vera path for a single source file"
    )
    convert_p.add_argument(
        "--model",
        default="hashing",
        help=(
            "Embedding model spec: provider:model-id "
            "(e.g. hashing, hashing:vera-hashing-384, "
            "sentence-transformers:all-MiniLM-L6-v2, "
            "openai:text-embedding-3-small). "
            "Unknown providers exit with an error."
        ),
    )
    convert_p.add_argument(
        "--parser",
        default=None,
        help=(
            "Ingest pipeline spec: provider[:variant] "
            "(omitted: choose from the file extension; PDF -> pymupdf, "
            "Markdown -> markdown, DOCX/PPTX/XLSX/HTML -> docling when "
            "vera-ingest-docling is installed; optional docling or docling:hybrid; "
            "vision for LLM layout and custom metadata when the vera-ingest-vision plugin is installed; "
            "plansheet is the previous name for vision). "
            "Unknown providers exit with an error."
        ),
    )
    convert_p.add_argument(
        "--chunk-size",
        type=int,
        default=None,
        help=(
            "Compatibility alias for pipeline chunk_size (PyMuPDF: whitespace-split "
            "words; Docling: whitespace tokens). Omitted uses the selected "
            "pipeline's default."
        ),
    )
    convert_p.add_argument(
        "--overlap",
        type=int,
        default=None,
        help=(
            "Compatibility alias for pipeline overlap (PyMuPDF: whitespace-split "
            "words; not forwarded to Docling). Omitted uses the selected "
            "pipeline's default."
        ),
    )
    convert_p.add_argument("--store-original", type=str_to_bool, default=True)
    convert_p.add_argument(
        "--ocr",
        dest="ocr_mode",
        choices=["auto", "off", "force"],
        default=None,
        help=(
            "OCR mode: auto scans image-based pages, off disables OCR, force OCRs "
            "every page. Compatibility alias; omitted uses the selected pipeline's default."
        ),
    )
    convert_p.add_argument(
        "--ocr-language",
        default=None,
        help=(
            "Tesseract language code (PyMuPDF compatibility alias; not "
            "forwarded to Docling/RapidOCR). Omitted uses the selected "
            "pipeline's default."
        ),
    )
    convert_p.add_argument(
        "--ocr-dpi",
        type=positive_int,
        default=None,
        help=(
            "OCR render resolution (compatibility alias). Omitted uses the "
            "selected pipeline's default."
        ),
    )
    convert_p.add_argument(
        "--ocr-allow-download",
        action="store_true",
        help=(
            "Fetch missing --ocr-language Tesseract data from VERA's curated, "
            "checksum-verified registry and cache it locally (PyMuPDF only; "
            "compatibility alias). See 'vera ocr-languages list'."
        ),
    )
    convert_p.add_argument(
        "--pipeline-option",
        dest="pipeline_options",
        action="append",
        type=pipeline_option,
        default=[],
        metavar="KEY=VALUE",
        help=(
            "Provider-owned ingest option (repeatable). Overrides compatibility "
            "aliases for the same key when the selected pipeline accepts it."
        ),
    )
    convert_p.add_argument(
        "--embedder-option",
        dest="embedder_options",
        action="append",
        type=embedder_option,
        default=[],
        metavar="KEY=VALUE",
        help=(
            "Provider-owned embedding option (repeatable). Forwarded to the "
            "selected embedding provider (for example --embedder-option "
            "batch_size=64 or --embedder-option dimension=256)."
        ),
    )
    convert_p.add_argument(
        "--metadata",
        dest="metadata",
        action="append",
        type=pipeline_option,
        default=[],
        metavar="KEY=VALUE",
        help=(
            "Caller metadata stamped onto the archive and every chunk "
            "(repeatable). Reserved ingest, citation, and format keys are rejected."
        ),
    )
    convert_p.add_argument(
        "--recursive",
        action="store_true",
        help="Discover supported source files recursively when input is a directory",
    )
    convert_p.add_argument(
        "--overwrite",
        action="store_true",
        help="Overwrite existing .vera files during directory conversion",
    )
    convert_p.add_argument("--json", action="store_true", help="Emit machine-readable JSON")
    convert_p.set_defaults(func=cmd_convert)

    inspect_p = sub.add_parser("inspect", help="Inspect a VERA file")
    inspect_p.add_argument("file")
    inspect_p.add_argument("--json", action="store_true", help="Emit machine-readable JSON")
    inspect_p.set_defaults(func=cmd_inspect)

    get_p = sub.add_parser("get", help="Fetch one chunk by id from a VERA file")
    get_p.add_argument("file", help="Path to a .vera file")
    get_p.add_argument("chunk_id", help="Exact chunk id (case-sensitive)")
    get_p.add_argument("--json", action="store_true", help="Emit machine-readable JSON")
    get_p.add_argument(
        "--figures", action="store_true", help="Include figure metadata/captions in --json output"
    )
    get_p.add_argument(
        "--regions",
        action="store_true",
        help="Include page/bbox highlight regions in --json output",
    )
    get_p.set_defaults(func=cmd_get)

    filter_p = sub.add_parser(
        "filter",
        help="List every chunk matching metadata, with its file and highlight location",
    )
    filter_p.add_argument("path", help="Path to a .vera file or a directory of .vera files")
    filter_p.add_argument(
        "--where",
        dest="where",
        action="append",
        type=pipeline_option,
        default=[],
        metavar="KEY=VALUE",
        help=(
            "Filter stored metadata (repeatable). Distinct keys are AND; "
            "comma-separated values are IN. Omit to list filter facets."
        ),
    )
    filter_p.add_argument(
        "--recursive",
        action="store_true",
        help="Include nested folders. A managed library already includes its archives.",
    )
    filter_p.add_argument("--json", action="store_true", help="Emit machine-readable JSON")
    filter_p.set_defaults(func=cmd_filter)

    search_p = sub.add_parser(
        "search", help="Search a VERA file, or a directory of VERA files as one corpus"
    )
    search_p.add_argument("file", help="Path to a .vera file or a directory containing .vera files")
    search_p.add_argument("query")
    search_p.add_argument("--mode", choices=["semantic", "keyword", "hybrid"], default="hybrid")
    search_p.add_argument("--top-k", type=non_negative_int, default=10)
    search_p.add_argument(
        "--context-chunks",
        type=non_negative_int,
        default=0,
        help="Include N chunks before and after each result in JSON or pretty output",
    )
    search_output = search_p.add_mutually_exclusive_group()
    search_output.add_argument("--json", action="store_true", help="Emit machine-readable JSON")
    search_output.add_argument(
        "--pretty",
        action="store_true",
        help="Emit readable context with headings, citations, and neighboring chunks",
    )
    search_p.add_argument(
        "--figures",
        action="store_true",
        help="Include figure metadata/captions in JSON or pretty output",
    )
    search_p.add_argument(
        "--recursive",
        action="store_true",
        help="Search nested .vera files when the target is an unindexed directory",
    )
    search_p.add_argument(
        "--exclude",
        action="append",
        default=None,
        help="Exclude a relative path or name pattern (repeatable)",
    )
    search_p.add_argument(
        "--include",
        action="append",
        default=None,
        help="Include only relative paths matching this pattern (repeatable; directory search)",
    )
    search_p.add_argument(
        "--where",
        dest="where",
        action="append",
        type=pipeline_option,
        default=[],
        metavar="KEY=VALUE",
        help=(
            "Filter stored metadata before top_k (repeatable). Distinct keys are AND; "
            "comma-separated values are IN."
        ),
    )
    search_p.add_argument(
        "--regions",
        action="store_true",
        help="Include page/bbox highlight regions for each result in --json output",
    )
    search_p.set_defaults(func=cmd_search)

    index_p = sub.add_parser("index", help="Build and manage a local VERA library index")
    index_sub = index_p.add_subparsers(dest="index_command", required=True)

    index_build_p = index_sub.add_parser("build", help="Build a library index")
    index_build_p.add_argument("directory", help="Root directory containing .vera files")
    index_build_p.add_argument(
        "--recursive", action="store_true", help="Discover .vera files recursively"
    )
    index_build_p.add_argument(
        "--exclude",
        action="append",
        default=None,
        help="Exclude a relative path or name pattern (repeatable)",
    )
    index_build_p.add_argument(
        "--include",
        action="append",
        default=None,
        help="Include only relative paths matching this pattern (repeatable)",
    )
    index_build_p.add_argument("--json", action="store_true", help="Emit machine-readable JSON")
    index_build_p.set_defaults(func=cmd_index_build)

    index_update_p = index_sub.add_parser("update", help="Update an existing library index")
    index_update_p.add_argument("directory", help="Indexed library root")
    index_update_p.add_argument("--json", action="store_true", help="Emit machine-readable JSON")
    index_update_p.set_defaults(func=cmd_index_update)

    index_status_p = index_sub.add_parser("status", help="Show library index freshness")
    index_status_p.add_argument("directory", help="Indexed library root")
    index_status_p.add_argument("--json", action="store_true", help="Emit machine-readable JSON")
    index_status_p.set_defaults(func=cmd_index_status)

    library_p = sub.add_parser("library", help="Create and sync a managed folder library")
    library_sub = library_p.add_subparsers(dest="library_command", required=True)

    library_init_p = library_sub.add_parser("init", help="Create a managed library in a folder")
    library_init_p.add_argument("directory", help="Folder of source documents")
    library_init_p.add_argument(
        "--adopt",
        action="store_true",
        help="Move matching sibling .vera files into .vera/archives",
    )
    library_init_p.add_argument("--model", default="hashing", help="Embedding model spec to store")
    library_init_p.add_argument(
        "--parser",
        default=None,
        help=(
            "Ingest pipeline spec for the whole library; only its formats are synced "
            "(default: choose by extension). Use 'vera library pipeline' for one folder."
        ),
    )
    library_init_p.add_argument(
        "--pipeline-option",
        dest="pipeline_options",
        action="append",
        type=pipeline_option,
        default=[],
        help="Pipeline option KEY=VALUE stored for later syncs (repeatable)",
    )
    library_init_p.add_argument(
        "--embedder-option",
        dest="embedder_options",
        action="append",
        type=embedder_option,
        default=[],
        help="Embedder option KEY=VALUE stored for later syncs (repeatable)",
    )
    library_init_p.add_argument(
        "--metadata",
        dest="metadata",
        action="append",
        type=pipeline_option,
        default=[],
        help="Metadata KEY=VALUE stamped on archives created by later syncs (repeatable)",
    )
    library_init_p.add_argument("--json", action="store_true", help="Emit machine-readable JSON")
    library_init_p.set_defaults(func=cmd_library_init)

    library_sync_p = library_sub.add_parser(
        "sync", help="Convert, move, and trash archives to match the folder"
    )
    library_sync_p.add_argument("directory", help="Managed library root, or a folder inside it")
    library_sync_p.add_argument(
        "--dry-run", action="store_true", help="Report the plan without changing files"
    )
    library_sync_p.add_argument(
        "--confirm-deletes",
        action="store_true",
        help="Trash archives when many source documents disappeared at once",
    )
    library_sync_p.add_argument(
        "--reconvert",
        action="store_true",
        help="Reconvert every source document, including unchanged files",
    )
    library_sync_p.add_argument("--json", action="store_true", help="Emit machine-readable JSON")
    library_sync_p.set_defaults(func=cmd_library_sync)

    library_pipeline_p = library_sub.add_parser(
        "pipeline",
        help="Show, set, or clear the ingest pipeline for a folder of a managed library",
    )
    library_pipeline_p.add_argument(
        "directory",
        help="Library root or a folder inside it; the rule applies to that folder and its subfolders",
    )
    library_pipeline_p.add_argument(
        "--folder",
        default=None,
        help="Library-relative folder instead of DIRECTORY; '*' matches one folder name (Projects/*/Plans)",
    )
    library_pipeline_p.add_argument(
        "--parser",
        default=None,
        help="Pipeline spec for the folder, for example pymupdf or a plugin such as plans (applies only to formats it reads)",
    )
    library_pipeline_p.add_argument(
        "--pipeline-option",
        dest="pipeline_options",
        action="append",
        type=pipeline_option,
        default=[],
        help="Pipeline option KEY=VALUE stored with the folder rule (repeatable)",
    )
    library_pipeline_p.add_argument("--clear", action="store_true", help="Remove the folder's rule")
    library_pipeline_p.add_argument(
        "--json", action="store_true", help="Emit machine-readable JSON"
    )
    library_pipeline_p.set_defaults(func=cmd_library_pipeline)

    library_status_p = library_sub.add_parser(
        "status", help="Show whether a folder is a managed library and what sync would do"
    )
    library_status_p.add_argument("directory")
    library_status_p.add_argument("--json", action="store_true", help="Emit machine-readable JSON")
    library_status_p.set_defaults(func=cmd_library_status)

    library_trash_p = library_sub.add_parser(
        "trash", help="List or inspect recoverable deleted archives"
    )
    library_trash_sub = library_trash_p.add_subparsers(dest="trash_command", required=True)
    library_trash_list_p = library_trash_sub.add_parser("list", help="List archives in .vera/trash")
    library_trash_list_p.add_argument("directory")
    library_trash_list_p.add_argument(
        "--json", action="store_true", help="Emit machine-readable JSON"
    )
    library_trash_list_p.set_defaults(func=cmd_library_trash_list)

    library_restore_p = library_sub.add_parser(
        "restore", help="Restore a trashed document and its archive"
    )
    library_restore_p.add_argument("directory")
    library_restore_p.add_argument("entry", help="Trash entry from 'vera library trash list'")
    library_restore_p.add_argument("--json", action="store_true", help="Emit machine-readable JSON")
    library_restore_p.set_defaults(func=cmd_library_restore)

    validate_p = sub.add_parser("validate", help="Validate a VERA file")
    validate_p.add_argument("file")
    validate_p.add_argument("--json", action="store_true", help="Emit machine-readable JSON")
    validate_p.set_defaults(func=cmd_validate)

    export_p = sub.add_parser("export", help="Export the original source document from a VERA file")
    export_p.add_argument("file")
    export_p.add_argument(
        "output",
        nargs="?",
        default=None,
        help="Output path or directory (default: stored filename)",
    )
    export_p.add_argument("--json", action="store_true", help="Emit machine-readable JSON")
    export_p.set_defaults(func=cmd_export)

    figures_p = sub.add_parser("figures", help="List or export figure attachments from a VERA file")
    figures_p.add_argument("file", help="Path to a .vera file")
    figures_p.add_argument(
        "--out-dir",
        default=None,
        help="Write figure image files to this directory and include paths in JSON",
    )
    figures_p.add_argument(
        "--asset-id",
        action="append",
        default=None,
        help="Limit to one figure attachment id (repeatable)",
    )
    figures_p.add_argument(
        "--page-start",
        type=int,
        default=None,
        help="Include figures on or after this 1-based page number",
    )
    figures_p.add_argument(
        "--page-end",
        type=int,
        default=None,
        help="Include figures on or before this 1-based page number",
    )
    figures_p.add_argument("--json", action="store_true", help="Emit machine-readable JSON")
    figures_p.set_defaults(func=cmd_figures)

    mcp_p = sub.add_parser(
        "mcp", help="Run the MCP server (stdio) exposing VERA tools to AI agents"
    )
    mcp_p.set_defaults(func=cmd_mcp)

    ocr_languages_p = sub.add_parser(
        "ocr-languages",
        help="List or download Tesseract OCR language data used by the pymupdf parser",
    )
    ocr_languages_sub = ocr_languages_p.add_subparsers(dest="ocr_languages_command", required=True)

    ocr_languages_list_p = ocr_languages_sub.add_parser(
        "list", help="List bundled, cached, and downloadable OCR language codes"
    )
    ocr_languages_list_p.add_argument(
        "language",
        nargs="?",
        default=None,
        help="Limit to specific '+'-joined codes (e.g. eng+fra); defaults to every known code",
    )
    ocr_languages_list_p.add_argument(
        "--json", action="store_true", help="Emit machine-readable JSON"
    )
    ocr_languages_list_p.set_defaults(func=cmd_ocr_languages_list)

    ocr_languages_download_p = ocr_languages_sub.add_parser(
        "download", help="Download one or more Tesseract language codes into the local cache"
    )
    ocr_languages_download_p.add_argument(
        "language", help="'+'-joined Tesseract language code(s) to fetch, e.g. fra or fra+deu"
    )
    ocr_languages_download_p.add_argument(
        "--json", action="store_true", help="Emit machine-readable JSON"
    )
    ocr_languages_download_p.set_defaults(func=cmd_ocr_languages_download)

    eval_p = sub.add_parser("eval", help="Evaluate retrieval quality against a query file")
    eval_p.add_argument("file")
    eval_p.add_argument("queries", help="JSON or YAML file with query cases")
    eval_p.add_argument("--mode", choices=["semantic", "keyword", "hybrid", "all"], default="all")
    eval_p.add_argument("--top-k", type=non_negative_int, default=5)
    eval_p.add_argument("--json", action="store_true", help="Emit machine-readable JSON")
    eval_p.set_defaults(func=cmd_eval)
    return parser


def main(argv: list[str] | None = None) -> int:
    """Run the ``vera`` CLI and return a process exit code.

    Args:
        argv: Optional argument list. Defaults to ``sys.argv[1:]``.

    Returns:
        Integer exit code (0 on success).
    """
    args = build_parser().parse_args(argv)
    return args.func(args)
