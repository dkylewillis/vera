from __future__ import annotations

import json
import sys
from pathlib import Path

from vera_doc import Citation, UnknownEmbeddingModelError
from vera_doc.collection import build_library_index, library_index_status, update_library_index
from vera_doc.corpus import VeraCorpus
from vera_doc.document import VeraDocument
from vera_doc.library import sibling_archive_path
from vera_embed_openai import (
    OpenAIEmbedderError,
)
from vera_embed_openai import (
    ensure_registered as ensure_openai_embedder_registered,
)
from vera_ingest import (
    ReservedMetadataKeyError,
    UnknownIngestPipelineError,
    batch_convert,
    convert,
)
from vera_ingest.convert import _claim_legacy_sibling, read_ingest_notes, read_ingest_warnings
from vera_ingest.library import (
    LibraryBusyError,
    LibraryExistsError,
    LibraryNotFoundError,
    NestedLibraryError,
    init_library,
    library_pipelines,
    library_status,
    list_trash,
    restore_from_trash,
    set_folder_pipeline,
    sync_library,
)
from vera_ingest.viewer import (
    ensure_requested_figures,
    export_figures,
    export_source_document,
    figures,
    filter_records,
    format_search_context,
    get_chunk_json,
    get_source_document,
    result_payload,
)
from vera_ingest_pymupdf import (
    OCRLanguageDownloadError,
    UnknownOCRLanguageError,
    describe_ocr_languages,
    download_ocr_language_data,
)

ensure_openai_embedder_registered()

_TRUE_TOKENS = {"1", "true", "yes", "y", "on"}
_FALSE_TOKENS = {"0", "false", "no", "n", "off", ""}


def str_to_bool(value: str) -> bool:
    lowered = str(value).strip().lower()
    if lowered in _TRUE_TOKENS:
        return True
    if lowered in _FALSE_TOKENS:
        return False
    raise ValueError(f"invalid boolean value: {value!r}")


def _document_for(target, result) -> VeraDocument:
    if isinstance(target, VeraCorpus):
        return target.document(result.file)
    return target


def _archive_locator(requested: str, document: VeraDocument) -> dict[str, str]:
    return {"file": requested, "path": str(Path(document.path).resolve())}


def _pipeline_options_from_args(args) -> dict[str, object]:
    return _key_value_options_from_args(getattr(args, "pipeline_options", []) or [])


def _embedder_options_from_args(args) -> dict[str, object]:
    return _key_value_options_from_args(getattr(args, "embedder_options", []) or [])


def _coerce_range_value(raw: str) -> int | float:
    text = str(raw).strip().replace(",", "")
    if not text or text.lower() in {"true", "false", "yes", "no", "on", "off"}:
        raise ValueError("where range bounds must be numbers")
    if text.isdigit() or (text.startswith("-") and text[1:].isdigit()):
        return int(text)
    try:
        number = float(text)
    except ValueError as exc:
        raise ValueError("where range bounds must be numbers") from exc
    return number


def _coerce_option_value(raw: str) -> object:
    """Coerce a KEY=VALUE token without ``float()``.

    Dotted tokens such as ``3.10`` or ``ocr_language=1.0`` stay strings.
    Whole-digit tokens become ints; ``true``/``false``/``yes``/``no``/``on``/
    ``off`` become bools.
    """
    text = str(raw).strip()
    lowered = text.lower()
    if lowered in {"true", "yes", "y", "on"}:
        return True
    if lowered in {"false", "no", "n", "off"}:
        return False
    if text.isdigit() or (text.startswith("-") and text[1:].isdigit()):
        return int(text)
    return text


def _key_value_options_from_args(pairs) -> dict[str, object]:
    options: dict[str, object] = {}
    for key, raw in pairs:
        options[key] = _coerce_option_value(raw)
    return options


def _metadata_from_args(args) -> dict[str, object] | None:
    pairs = getattr(args, "metadata", None) or []
    return _key_value_options_from_args(pairs) or None


def _where_from_args(pairs) -> dict[str, object] | None:
    """Parse ``--where KEY=VALUE`` pairs: AND across keys, comma IN, union repeats."""
    if not pairs:
        return None
    where: dict[str, object] = {}
    for key, raw in pairs:
        # Split the range operator from the right so document.lot_acres.gte stays intact.
        if "." in key:
            field, operator = key.rsplit(".", 1)
            if operator in {"gte", "lte"}:
                if not field.strip():
                    raise ValueError("where values must not be empty")
                bucket = where.get(field)
                if bucket is None:
                    bucket = {}
                    where[field] = bucket
                if not isinstance(bucket, dict):
                    raise ValueError(f"where key {field!r} cannot mix a range with an exact value")
                bucket[operator] = _coerce_range_value(str(raw))
                continue
        parts = str(raw).split(",")
        if any(not part.strip() for part in parts):
            raise ValueError("where values must not be empty")
        values = [_coerce_option_value(part.strip()) for part in parts]
        existing = where.get(key)
        if existing is None:
            where[key] = values[0] if len(values) == 1 else values
            continue
        current = existing if isinstance(existing, list) else [existing]
        for value in values:
            if value not in current:
                current.append(value)
        where[key] = current[0] if len(current) == 1 else current
    return where


def cmd_convert(args) -> int:
    input_path = Path(args.input)
    pipeline_options = _pipeline_options_from_args(args)
    embedder_options = _embedder_options_from_args(args)
    metadata = _metadata_from_args(args)
    try:
        if input_path.is_dir():
            if args.output:
                message = (
                    "Directory conversion creates a <filename>.vera archive beside each "
                    "source file (manual.pdf becomes manual.pdf.vera); "
                    "do not provide an output path."
                )
                if args.json:
                    print(json.dumps({"ok": False, "error": message}))
                else:
                    print(message, file=sys.stderr)
                return 2
            report = batch_convert(
                args.input,
                recursive=args.recursive,
                overwrite=args.overwrite,
                model=args.model,
                parser=args.parser,
                chunk_size=args.chunk_size,
                overlap=args.overlap,
                store_original=args.store_original,
                ocr_mode=args.ocr_mode,
                ocr_language=args.ocr_language,
                ocr_dpi=args.ocr_dpi,
                ocr_download=args.ocr_allow_download,
                pipeline_options=pipeline_options or None,
                embedder_options=embedder_options or None,
                metadata=metadata,
            )
            unsuccessful = report["failed"] + report["malformed"]
            if args.json:
                print(json.dumps({"ok": unsuccessful == 0, **report}))
            else:
                print(
                    f"Found {report['discovered']} files: {report['converted']} converted, "
                    f"{report['skipped']} skipped, {report['renamed']} renamed, "
                    f"{report['malformed']} malformed, "
                    f"{report['failed']} failed"
                )
                for entry in report.get("renamed_existing") or []:
                    print(f"Renamed {entry['from']} -> {entry['to']}")
                for entry in report["malformed_existing"]:
                    issues = "; ".join(entry["issues"])
                    print(f"Malformed {entry['output']}: {issues}", file=sys.stderr)
                for entry in report["errors"]:
                    print(f"Failed {entry['input']}: {entry['error']}", file=sys.stderr)
                for entry in report.get("warnings") or []:
                    for message in entry.get("warnings") or []:
                        print(f"Warning {entry['input']}: {message}", file=sys.stderr)
            return 1 if unsuccessful else 0

        if args.output:
            output = args.output
        else:
            destination = sibling_archive_path(input_path)
            _claim_legacy_sibling(input_path, destination)
            output = str(destination)
        path = convert(
            args.input,
            output,
            model=args.model,
            parser=args.parser,
            chunk_size=args.chunk_size,
            overlap=args.overlap,
            store_original=args.store_original,
            ocr_mode=args.ocr_mode,
            ocr_language=args.ocr_language,
            ocr_dpi=args.ocr_dpi,
            ocr_download=args.ocr_allow_download,
            pipeline_options=pipeline_options or None,
            embedder_options=embedder_options or None,
            metadata=metadata,
        )
    except (
        UnknownIngestPipelineError,
        UnknownEmbeddingModelError,
        ReservedMetadataKeyError,
    ) as exc:
        if args.json:
            print(json.dumps({"ok": False, "error": str(exc)}))
        else:
            print(str(exc), file=sys.stderr)
        return 2
    except (ValueError, FileNotFoundError, OpenAIEmbedderError) as exc:
        if args.json:
            print(json.dumps({"ok": False, "error": str(exc)}))
        else:
            print(str(exc), file=sys.stderr)
        return 1
    warnings = read_ingest_warnings(path)
    notes = read_ingest_notes(path)
    if args.json:
        payload: dict[str, object] = {"ok": True, "output": str(path)}
        if warnings:
            payload["warnings"] = warnings
        if notes:
            payload["notes"] = notes
        print(json.dumps(payload))
    else:
        print(f"Created {path}")
        for message in notes:
            print(f"Note: {message}", file=sys.stderr)
        for message in warnings:
            print(f"Warning: {message}", file=sys.stderr)
    return 0


def cmd_inspect(args) -> int:
    doc = VeraDocument.open(args.file)
    try:
        info = doc.inspect()
        if args.json:
            print(json.dumps({**info, **_archive_locator(args.file, doc)}))
            return 0
        print(f"File: {args.file}")
        print(f"Format: {info.get('format_name', 'VERA')} v{info.get('format_version')}")
        print(f"Source: {info.get('source_file_name') or info.get('source')}")
        print(f"Pages: {info.get('pages')}")
        print(f"Chunks: {info.get('chunks')}")
        print(f"Embedding model: {info.get('default_embedding_model')}")
        print(f"Embedding dimensions: {info.get('default_embedding_dimension')}")
        print(f"Embedding normalization: {info.get('default_embedding_normalization', 'unknown')}")
        print(f"Parser: {info.get('parser_name')}")
        print(f"Created: {info.get('created_at')}")
    finally:
        doc.close()
    return 0


def _chunk_not_found_message(chunk_id: str) -> str:
    return f"chunk not found: {chunk_id}"


def _emit_get_error(args, message: str) -> int:
    if args.json:
        print(json.dumps({"ok": False, "error": message}))
    else:
        print(message, file=sys.stderr)
    return 1


def _print_location(metadata, page_start, page_end) -> None:
    raw = metadata
    if isinstance(raw, str):
        raw = json.loads(raw)
    label = raw.get("citation_label") if isinstance(raw, dict) else None
    if isinstance(label, str) and label.strip():
        print(f"Location: {label.strip()}")
        return
    page = page_start if page_start == page_end else f"{page_start}-{page_end}"
    print(f"Page: {page}")


def cmd_get(args) -> int:
    chunk_id = args.chunk_id
    if not str(chunk_id).strip():
        return _emit_get_error(args, _chunk_not_found_message(chunk_id))

    doc = VeraDocument.open(args.file)
    try:
        try:
            records = doc.get(ids=[chunk_id])
            if not records:
                return _emit_get_error(args, _chunk_not_found_message(chunk_id))
            payload = get_chunk_json(
                args.file,
                doc,
                records[0],
                include_figures=args.figures,
                include_regions=args.regions,
            )
        except ValueError as exc:
            return _emit_get_error(args, str(exc))
        if args.json:
            print(json.dumps(payload))
            return 0
        citation = Citation.from_metadata(records[0].metadata)
        print(f"Source: {citation.source_filename}")
        _print_location(records[0].metadata, citation.page_start, citation.page_end)
        print(f"Heading: {citation.heading_path or ''}")
        print()
        print(records[0].text)
    finally:
        doc.close()
    return 0


def _emit_cli_error(args, message: str, *, code: int = 1) -> int:
    if getattr(args, "json", False):
        print(json.dumps({"ok": False, "error": message}))
    else:
        print(message, file=sys.stderr)
    return code


def cmd_filter(args) -> int:
    try:
        where = _where_from_args(getattr(args, "where", None) or [])
    except ValueError as exc:
        return _emit_cli_error(args, str(exc))
    recursive = True if getattr(args, "recursive", False) else None
    try:
        payload = filter_records(args.path, where, recursive=recursive)
    except (FileNotFoundError, NotADirectoryError, OSError) as exc:
        return _emit_cli_error(args, str(exc))
    if args.json:
        print(json.dumps(payload))
        return 0
    if where:
        print(f"{payload['total']} chunks")
        for record in payload["records"]:
            metadata = record.get("metadata") or {}
            place = str(metadata.get("cd_sheet_number") or "")
            page = record.get("page_start")
            page_label = f"p. {page}" if page is not None else ""
            label = str(metadata.get("record_label") or record["chunk_id"])
            parts = (record["chunk_id"], place, page_label, label)
            print("  ".join(part for part in parts if part))
            print(f"  {record['file']}")
        return 0
    if not payload["facets"]:
        print("No filter facets")
        return 0
    for facet in payload["facets"]:
        distinct = facet.get("distinct")
        label = f"{facet['key']}: {facet['count']} chunks"
        if distinct is not None:
            label = f"{label}, {distinct} values"
        print(label)
        for item in facet.get("values") or []:
            print(f"  {item['value']}: {item['count']}")
    return 0


def cmd_search(args) -> int:
    target_path = Path(args.file)
    includes = getattr(args, "include", None)
    if includes and not target_path.is_dir():
        return _emit_cli_error(args, "--include applies to directory search only", code=2)
    try:
        where = _where_from_args(getattr(args, "where", None) or [])
    except ValueError as exc:
        return _emit_cli_error(args, str(exc), code=2)
    target = (
        VeraCorpus.open(
            args.file,
            recursive=True if getattr(args, "recursive", False) else None,
            excludes=getattr(args, "exclude", None),
            includes=includes,
        )
        if target_path.is_dir()
        else VeraDocument.open(args.file)
    )
    try:
        try:
            results = target.search(
                text=args.query,
                mode=args.mode,
                top_k=args.top_k,
                context_chunks=args.context_chunks,
                where=where,
            )
        except OpenAIEmbedderError as exc:
            return _emit_cli_error(args, str(exc), code=1)
        if args.json or args.pretty:
            payload = []
            for result in results:
                entry = result_payload(
                    result,
                    document=_document_for(target, result),
                    include_figures=args.figures,
                    include_regions=args.regions,
                )
                payload.append(entry)
            if args.json:
                response = {"query": args.query, "mode": args.mode, "results": payload}
                if isinstance(target, VeraCorpus):
                    response["index"] = target.index_search_report()
                    response["skipped_files"] = target.invalid_files
                    response["skipped_semantic_model_groups"] = target.skipped_semantic_model_groups
                print(json.dumps(response))
                return 0
        if isinstance(target, VeraCorpus):
            report = target.index_search_report()
            if report.get("used"):
                print(f"Index: {report.get('index')} (active)")
            elif report.get("exists"):
                reasons = "; ".join(report.get("reasons", []))
                print(f"Index: fallback ({reasons})")
            for group in target.skipped_semantic_model_groups:
                print(
                    "Warning: skipped semantic model group "
                    f"{group['model_name']} ({group['dimension']} dimensions): "
                    f"{group['error']}"
                )
        if args.pretty:
            print(format_search_context(payload))
            return 0
        for result in results:
            print(f"Score: {result.score:.4f}")
            file = getattr(result, "file", None)
            if file:
                print(f"File: {file}")
            source_path = getattr(result, "source_path", None)
            if source_path:
                print(f"Source path: {source_path}")
            citation = result.citation
            print(f"Source: {citation.source_filename}")
            _print_location(result.record.metadata, citation.page_start, citation.page_end)
            print(f"Heading: {citation.heading_path or ''}")
            print()
            print(result.record.text)
            print("-" * 72)
    finally:
        target.close()
    return 0


def _print_index_report(report: dict) -> None:
    print(f"Index: {report['index']}")
    print(f"Directory: {report['directory']}")
    if "fresh" in report:
        print(f"Status: {'fresh' if report['fresh'] else 'stale'}")
        for reason in report.get("reasons", []):
            print(f"- {reason}")
        return
    print(f"Files: {report['indexed']}/{report['discovered']}")
    print(f"Chunks: {report['chunks']}")
    print(
        "Changes: "
        f"{report['added']} added, {report['changed']} changed, "
        f"{report['moved']} moved, {report['removed']} removed"
    )
    for category in ("invalid", "incompatible"):
        for item in report.get(category, []):
            print(f"{category.title()}: {item['file']}: {item['reason']}")


def cmd_index_build(args) -> int:
    report = build_library_index(
        args.directory,
        recursive=args.recursive,
        excludes=args.exclude or (),
        includes=args.include or (),
    )
    if args.json:
        print(json.dumps(report))
    else:
        _print_index_report(report)
    return 0


def cmd_index_update(args) -> int:
    report = update_library_index(args.directory)
    if args.json:
        print(json.dumps(report))
    else:
        _print_index_report(report)
    return 0


def cmd_index_status(args) -> int:
    report = library_index_status(args.directory)
    if args.json:
        print(json.dumps(report))
    else:
        _print_index_report(report)
    return 0 if report.get("fresh") else 1


def cmd_validate(args) -> int:
    doc = VeraDocument.open(args.file)
    try:
        report = doc.validate()
    finally:
        doc.close()
    if args.json:
        print(json.dumps({**report, **_archive_locator(args.file, doc)}))
        return 0 if report["ok"] else 1
    print(f"VERA validation: {'PASS' if report['ok'] else 'FAIL'}")
    print(f"File: {args.file}")
    counts = report["counts"]
    print(f"Chunks: {counts['chunks']}")
    print(f"Embeddings: {counts['embeddings']}")
    print(f"Attachments: {counts['attachments']}")
    print(f"FTS rows: {counts['fts_rows']}")
    print(
        f"Original document: {'present' if report['checks']['original_document_present'] else 'missing'}"
    )
    print(f"Issues: {len(report['issues'])}")
    for issue in report["issues"]:
        print(f"- {issue}")
    return 0 if report["ok"] else 1


def cmd_export(args) -> int:
    doc = VeraDocument.open(args.file)
    try:
        try:
            path = export_source_document(doc, args.output)
        except ValueError as exc:
            if args.json:
                print(json.dumps({"ok": False, "error": str(exc)}))
            else:
                print(f"Error: {exc}", file=sys.stderr)
            return 1
        source = get_source_document(doc)
    finally:
        doc.close()
    if args.json:
        print(
            json.dumps(
                {
                    "ok": True,
                    "output": path,
                    "filename": source.filename,
                    "mime_type": source.media_type,
                    "hash": source.checksum,
                }
            )
        )
    else:
        print(f"Exported {path}")
    return 0


def cmd_figures(args) -> int:
    doc = VeraDocument.open(args.file)
    try:
        requested = list(args.asset_id) if args.asset_id else None
        try:
            if args.out_dir:
                items = export_figures(
                    doc,
                    args.out_dir,
                    asset_ids=requested,
                    page_start=args.page_start,
                    page_end=args.page_end,
                )
            else:
                items = figures(
                    doc,
                    page_start=args.page_start,
                    page_end=args.page_end,
                    attachment_ids=requested,
                )
                ensure_requested_figures(requested, items)
        except ValueError as exc:
            if args.json:
                print(json.dumps({"ok": False, "error": str(exc)}))
            else:
                print(f"Error: {exc}", file=sys.stderr)
            return 1
    finally:
        doc.close()
    if args.json:
        print(
            json.dumps(
                {
                    "ok": True,
                    "file": args.file,
                    "out_dir": args.out_dir,
                    "figures": items,
                }
            )
        )
        return 0
    if args.out_dir:
        noun = "figure" if len(items) == 1 else "figures"
        print(f"Wrote {len(items)} {noun} to {args.out_dir}")
    elif not items:
        print("No figures")
        return 0
    for item in items:
        location = item.get("path") or item.get("asset_id")
        page = item.get("page_number")
        caption = item.get("caption") or ""
        line = f"{location}  page {page}"
        if caption:
            line = f"{line}  {caption}"
        print(line)
    return 0


def cmd_mcp(args) -> int:
    try:
        from vera_mcp import main as mcp_main
    except ImportError:
        print(
            "vera mcp requires the optional MCP extra. "
            "Install with: python -m pip install 'vera[mcp]>=0.3.2'",
            file=sys.stderr,
        )
        return 2
    return mcp_main()


def cmd_ocr_languages_list(args) -> int:
    entries = describe_ocr_languages(args.language)
    if args.json:
        print(json.dumps({"ok": True, "languages": entries}))
        return 0
    for entry in entries:
        state = "bundled" if entry["bundled"] else ("cached" if entry["cached"] else "not cached")
        size = entry.get("size_bytes")
        size_note = f", {size / (1024 * 1024):.1f} MB" if isinstance(size, int) else ""
        downloadable = "" if entry["downloadable"] else " (manual TESSDATA_PREFIX install required)"
        print(f"{entry['code']:<8} {entry['name']:<24} {state}{size_note}{downloadable}")
    return 0


def cmd_ocr_languages_download(args) -> int:
    downloaded: list[str] = []

    def report_progress(code: str, downloaded_bytes: int, total_bytes: int) -> None:
        if args.json or total_bytes <= 0:
            return
        percent = min(100, int(downloaded_bytes * 100 / total_bytes))
        print(f"\r{code}: {percent}%", end="", file=sys.stderr, flush=True)

    try:
        cache_dir = download_ocr_language_data(args.language, progress=report_progress)
    except (UnknownOCRLanguageError, OCRLanguageDownloadError) as exc:
        if args.json:
            print(json.dumps({"ok": False, "error": str(exc)}))
        else:
            print(str(exc), file=sys.stderr)
        return 2
    if not args.json:
        print(file=sys.stderr)  # newline after the last progress line
    downloaded = [part.strip() for part in args.language.split("+") if part.strip()]
    if args.json:
        print(
            json.dumps(
                {
                    "ok": True,
                    "language": args.language,
                    "downloaded": downloaded,
                    "cache_dir": cache_dir,
                }
            )
        )
    else:
        print(f"Downloaded {', '.join(downloaded)} into {cache_dir}")
    return 0


def cmd_eval(args) -> int:
    from vera_cli.evaluate import evaluate

    summary = evaluate(args.file, args.queries, mode=args.mode, top_k=args.top_k)
    all_ok = all(report["hits"] == report["total"] for report in summary["reports"])
    if args.json:
        print(json.dumps(summary))
        return 0 if all_ok else 1
    print(f"File: {summary['file']}")
    print(f"Queries: {summary['queries_file']}")
    for report in summary["reports"]:
        print()
        print(f"Mode: {report['mode']}  (top_k={report['top_k']})")
        for entry in report["queries"]:
            status = f"HIT rank={entry['rank']}" if entry["hit"] else "MISS"
            note = f"  # {entry['note']}" if entry["note"] else ""
            print(f"  [{status:>10}] {entry['query']}{note}")
        print(
            f"  Hits: {report['hits']}/{report['total']} ({report['hit_rate']:.0%})  MRR: {report['mrr']:.3f}"
        )
    return 0 if all_ok else 1


def _print_library_report(report: dict) -> None:
    print(f"Library: {report.get('directory', '')}")
    if report.get("managed") is False:
        print("Managed: no")
        adoptable = report.get("adoptable") or []
        if adoptable:
            print(f"Adoptable archives: {len(adoptable)}")
        return
    print(
        "Sync: "
        f"{report.get('converted', 0)} converted, "
        f"{report.get('moved', 0)} moved, "
        f"{report.get('trashed', 0)} trashed, "
        f"{report.get('pending_trash', 0)} pending delete, "
        f"{report.get('skipped', 0)} unchanged, "
        f"{report.get('failed', 0)} failed"
    )
    repipelined = sum(
        1 for action in report.get("actions") or [] if action.get("reason") == "pipeline"
    )
    if repipelined:
        print(
            f"Folder pipeline changed: {repipelined} file{'s' if repipelined != 1 else ''} reconverted"
        )
    if report.get("needs_confirmation"):
        print(
            "Confirmation required before deleting that many archives. "
            "Re-run with --confirm-deletes."
        )
    for entry in report.get("errors") or []:
        print(f"Failed {entry.get('input')}: {entry.get('error')}", file=sys.stderr)
    for entry in report.get("warnings") or []:
        for message in entry.get("warnings") or []:
            print(f"Warning {entry.get('input')}: {message}", file=sys.stderr)
    if report.get("error"):
        print(str(report["error"]), file=sys.stderr)


def _library_exit(args, report: dict) -> int:
    if getattr(args, "json", False):
        print(json.dumps(report))
    else:
        _print_library_report(report)
    if report.get("error") or report.get("failed"):
        return 1
    return 0


def _library_error(args, exc: BaseException) -> int:
    return _emit_cli_error(args, str(exc), code=1)


def cmd_library_init(args) -> int:
    try:
        report = init_library(
            args.directory,
            adopt=args.adopt,
            model=args.model,
            parser=args.parser,
            pipeline_options=_pipeline_options_from_args(args) or None,
            embedder_options=_embedder_options_from_args(args) or None,
            metadata=_metadata_from_args(args),
        )
    except (LibraryExistsError, NestedLibraryError, NotADirectoryError, ValueError, OSError) as exc:
        return _library_error(args, exc)
    if args.json:
        print(json.dumps(report))
    else:
        print(f"Library: {report['directory']}")
        print(f"Id: {report['library_id']}")
        print(f"Adopted: {len(report['adopted'])}")
        for entry in report["errors"]:
            print(f"Failed {entry['input']}: {entry['error']}", file=sys.stderr)
    return 1 if report["failed"] else 0


def cmd_library_sync(args) -> int:
    try:
        report = sync_library(
            args.directory,
            dry_run=args.dry_run,
            confirm_deletes=args.confirm_deletes,
            reconvert=args.reconvert,
        )
    except (LibraryNotFoundError, LibraryBusyError, NotADirectoryError, ValueError, OSError) as exc:
        return _library_error(args, exc)
    return _library_exit(args, report)


def cmd_library_pipeline(args) -> int:
    options = _pipeline_options_from_args(args)
    try:
        if args.clear and (args.parser or options):
            raise ValueError("--clear cannot be combined with --parser or --pipeline-option")
        if args.clear or args.parser:
            report = set_folder_pipeline(
                args.directory,
                folder=args.folder,
                parser=args.parser,
                pipeline_options=options or None,
                clear=args.clear,
            )
        elif options or args.folder is not None:
            raise ValueError("Pass --parser to set a folder rule, or --clear to remove one")
        else:
            report = library_pipelines(args.directory)
    except (LibraryNotFoundError, NotADirectoryError, ValueError, OSError) as exc:
        return _library_error(args, exc)
    if args.json:
        print(json.dumps(report))
        return 0
    print(f"Library: {report['directory']}")
    print(f"Default: {report['parser'] or 'by file extension'}")
    if not report["rules"]:
        print("Folder rules: none")
    for rule in report["rules"]:
        options_text = " ".join(f"{key}={value}" for key, value in rule["pipeline_options"].items())
        folder = rule["folder"] or "(whole library)"
        print(f"{folder}: {rule['parser']}{'  ' + options_text if options_text else ''}")
    if args.clear or args.parser:
        print("Run 'vera library sync' to reconvert files whose pipeline changed.")
    return 0


def cmd_library_status(args) -> int:
    try:
        report = library_status(args.directory)
    except (LibraryNotFoundError, NotADirectoryError, ValueError, OSError) as exc:
        return _library_error(args, exc)
    return _library_exit(args, report)


def cmd_library_trash_list(args) -> int:
    try:
        report = list_trash(args.directory)
    except (LibraryNotFoundError, NotADirectoryError, ValueError, OSError) as exc:
        return _library_error(args, exc)
    if args.json:
        print(json.dumps(report))
    else:
        entries = report["entries"]
        print(f"Trash: {len(entries)}")
        for entry in entries:
            print(f"{entry['trashed_at']}  {entry['source_path']}")
    return 0


def cmd_library_restore(args) -> int:
    try:
        report = restore_from_trash(args.directory, args.entry)
    except (
        LibraryNotFoundError,
        NotADirectoryError,
        FileNotFoundError,
        FileExistsError,
        ValueError,
        OSError,
    ) as exc:
        return _library_error(args, exc)
    if args.json:
        print(json.dumps(report))
    else:
        print(f"Restored {report['restored']}")
    return 0
