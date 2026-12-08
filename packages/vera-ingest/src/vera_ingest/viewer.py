"""Read ingest-produced viewer metadata from a VERA archive.

``vera-doc`` stores opaque chunks and attachments. This module interprets the
attachment and metadata conventions written by :mod:`vera_ingest.convert`:

- archive metadata keys ``viewer_pages_attachment_id``,
  ``viewer_blocks_attachment_id``, ``viewer_preview_attachment_id``, and
  ``source_attachment_id``
- figure attachments with ``metadata.role == "figure"``
- chunk metadata ``regions`` for visual grounding
"""

from __future__ import annotations

import base64
import json
import os
from collections import Counter
from collections.abc import Iterable, Mapping
from pathlib import Path
from typing import Any

from vera_doc import AttachmentRecord, ChunkRecord, QueryResult, VeraDocument
from vera_doc._where import metadata_matches
from vera_doc.corpus import VeraCorpus
from vera_doc.models import thaw_json

# Top-level JSON keys owned by CLI/MCP transport, not caller chunk metadata.
_JSON_TRANSPORT_KEYS = frozenset({"file", "path", "ok", "error"})


def get_viewer_preview(document: VeraDocument) -> AttachmentRecord | None:
    """Return the ingest-generated preview, when the pipeline stored one."""
    attachment_id = document.metadata.get("viewer_preview_attachment_id")
    if not attachment_id:
        return None
    return document.get_attachment(str(attachment_id))


def get_source_document(document: VeraDocument) -> AttachmentRecord:
    """Return the attachment identified as the archive's source document."""
    attachment_id = document.metadata.get("source_attachment_id")
    if not attachment_id:
        raise ValueError("Original source document is not stored in this archive")
    return document.get_attachment(str(attachment_id))


def chunk_payload(
    record: ChunkRecord,
    *,
    document: VeraDocument | None = None,
    include_figures: bool = False,
    include_regions: bool = False,
    include_figure_data: bool = False,
    figure_data_urls: bool = False,
) -> dict[str, Any]:
    """Flatten a stored chunk for CLI/MCP JSON (metadata keys at the top level).

    Citation fields such as ``page_start`` and ``heading_path`` sit beside
    ``chunk_id`` and ``text``. The embedding vector and retrieval scores are
    omitted. Optional figure and region enrichment matches
    :func:`result_payload`.
    """
    metadata = {
        key: value
        for key, value in thaw_json(record.metadata).items()
        if key not in _JSON_TRANSPORT_KEYS
    }
    payload: dict[str, Any] = {**metadata, "chunk_id": record.id, "text": record.text}
    if document is not None:
        if include_regions:
            payload["regions"] = get_chunk_regions(document, record.id)
        if include_figures:
            attachment_ids = sorted(
                ref.attachment_id for ref in record.attachments if ref.role == "figure"
            )
            figures_list = figures(
                document,
                include_data=include_figure_data or figure_data_urls,
                attachment_ids=attachment_ids,
            )
            if figure_data_urls:
                figures_list = [figure_data_url(figure) for figure in figures_list]
            payload["figures"] = figures_list
    return payload


def result_payload(
    result: QueryResult,
    *,
    document: VeraDocument | None = None,
    include_figures: bool = False,
    include_regions: bool = False,
    include_figure_data: bool = False,
    figure_data_urls: bool = False,
) -> dict[str, Any]:
    """Flatten a search hit for CLI/MCP/app JSON (metadata keys at the top level).

    Optional figure and region enrichment uses ingest viewer helpers. Sidecar
    callers can set ``figure_data_urls`` to replace raw figure bytes with a
    ``data_url`` instead of forking the serializer. Extra ``as_dict()`` keys such
    as corpus ``file`` are preserved.
    """
    payload = chunk_payload(
        result.record,
        document=document,
        include_figures=include_figures,
        include_regions=include_regions,
        include_figure_data=include_figure_data,
        figure_data_urls=figure_data_urls,
    )
    data = result.as_dict()
    data.pop("metadata", None)
    for key in ("before_chunks", "after_chunks"):
        items = data.pop(key, None)
        if items is not None:
            payload[key] = [
                {
                    **{
                        meta_key: meta_value
                        for meta_key, meta_value in item.pop("metadata", {}).items()
                        if meta_key not in _JSON_TRANSPORT_KEYS
                    },
                    **item,
                }
                for item in items
            ]
    payload.update(data)
    return payload


def format_search_context(results: Iterable[Mapping[str, Any]]) -> str:
    """Format flattened search results as readable, citation-ready context.

    The formatter accepts the same dictionaries returned by
    :func:`result_payload`, which keeps CLI and MCP presentation identical.
    Retrieval scores, chunk ids, and source regions remain available in the
    structured results but are intentionally omitted here.
    """
    result_list = list(results)
    if not result_list:
        return "No results."

    sections: list[str] = []
    for index, result in enumerate(result_list, start=1):
        lines = [f"## Result {index}"]
        archive = result.get("file")
        if archive:
            lines.append(f"Archive: {archive}")
        source_path = result.get("source_path")
        if source_path:
            lines.append(f"Source path: {source_path}")

        before = result.get("before_chunks") or []
        after = result.get("after_chunks") or []
        if before or after:
            for neighbor_index, chunk in enumerate(before, start=1):
                _append_context_chunk(
                    lines,
                    chunk,
                    _numbered_context_label("Previous context", neighbor_index, len(before)),
                )
            _append_context_chunk(lines, result, "Matching text")
            for neighbor_index, chunk in enumerate(after, start=1):
                _append_context_chunk(
                    lines,
                    chunk,
                    _numbered_context_label("Following context", neighbor_index, len(after)),
                )
        else:
            _append_chunk_details(lines, result)

        figures_list = result.get("figures") or []
        if figures_list:
            lines.extend(["", "Figures:"])
            for figure in figures_list:
                caption = figure.get("caption") or figure.get("filename") or "Figure"
                page = figure.get("page_number")
                suffix = f" (p. {page})" if page is not None else ""
                lines.append(f"- {caption}{suffix}")

        sections.append("\n".join(lines))
    return "\n\n---\n\n".join(sections)


def _numbered_context_label(label: str, index: int, count: int) -> str:
    return f"{label} {index}" if count > 1 else label


def _append_context_chunk(lines: list[str], chunk: Mapping[str, Any], label: str) -> None:
    lines.extend(["", f"### {label}"])
    _append_chunk_details(lines, chunk)


def _append_chunk_details(lines: list[str], chunk: Mapping[str, Any]) -> None:
    heading = chunk.get("heading_path")
    if heading:
        lines.append(f"Heading: {heading}")

    source = chunk.get("source_filename")
    page = _citation_label(chunk)
    if source and page:
        lines.append(f"Source: {source} ({page})")
    elif source:
        lines.append(f"Source: {source}")
    elif page:
        lines.append(f"Source: {page}")

    text = str(chunk.get("text") or "").strip()
    lines.extend(["", text])


def _citation_label(chunk: Mapping[str, Any]) -> str | None:
    """Prefer a pipeline citation, then slide or sheet regions, then a page span."""
    explicit = chunk.get("citation_label")
    if isinstance(explicit, str) and explicit.strip():
        return explicit.strip()
    sheets: list[str] = []
    slides: list[int] = []
    for region in chunk.get("regions") or []:
        if not isinstance(region, Mapping):
            continue
        kind = region.get("kind")
        if kind == "sheet_range":
            sheet = region.get("sheet")
            cell_range = region.get("range")
            if isinstance(sheet, str) and sheet and isinstance(cell_range, str) and cell_range:
                label = _sheet_citation(sheet, cell_range)
                if label not in sheets:
                    sheets.append(label)
        elif kind == "slide" and isinstance(region.get("slide"), int):
            slides.append(int(region["slide"]))
    if sheets:
        return ", ".join(sheets)
    if slides:
        start, end = min(slides), max(slides)
        return f"slide {start}" if start == end else f"slides {start}-{end}"
    return _page_label(chunk.get("page_start"), chunk.get("page_end"))


def _sheet_citation(name: str, cell_range: str) -> str:
    if name.replace("_", "").isalnum() and name[:1].isalpha():
        return f"{name}!{cell_range}"
    escaped = name.replace("'", "''")
    return f"'{escaped}'!{cell_range}"


def _page_label(page_start: Any, page_end: Any) -> str | None:
    if page_start is None and page_end is None:
        return None
    if page_start is None:
        return f"p. {page_end}"
    if page_end is None or page_start == page_end:
        return f"p. {page_start}"
    return f"pp. {page_start}-{page_end}"


def _metadata_text(metadata: Mapping[str, Any], key: str) -> str:
    value = metadata.get(key)
    if isinstance(value, str):
        return value.strip()
    return ""


def _scalar_metadata(metadata: Mapping[str, Any]) -> dict[str, Any]:
    """Scalar metadata, including nested ``document`` and ``sheet`` fields.

    Nested fields are exposed as ``document.lot_acres`` so facet listing and
    filters see them. Other nested objects, including ``regions``, stay out.
    """
    scalars: dict[str, Any] = {}

    def add(key: str, value: Any) -> None:
        if isinstance(value, str):
            if not value.strip():
                return
            scalars[key] = value
            return
        if isinstance(value, (bool, int, float)):
            scalars[key] = value

    for key, value in metadata.items():
        if key == "regions":
            continue
        if key in {"document", "sheet"} and isinstance(value, Mapping):
            for inner_key, inner_value in value.items():
                if isinstance(inner_value, (Mapping, list, tuple)):
                    continue
                add(f"{key}.{inner_key}", inner_value)
            continue
        if isinstance(value, (Mapping, list, tuple)):
            continue
        add(key, value)
    return scalars


def _filter_row(metadata: Mapping[str, Any], chunk_id: str, archive: str) -> dict[str, Any]:
    """Locator for one matching chunk. The body and figure bytes stay on ``vera get``."""
    regions = metadata.get("regions")
    return {
        "file": archive,
        "path": str(Path(archive).resolve()),
        "source_filename": _metadata_text(metadata, "source_filename") or None,
        "chunk_id": chunk_id,
        "page_start": metadata.get("page_start"),
        "page_end": metadata.get("page_end"),
        "heading_path": _metadata_text(metadata, "heading_path") or None,
        "regions": [dict(region) for region in regions if isinstance(region, Mapping)]
        if isinstance(regions, list)
        else [],
        "metadata": _scalar_metadata(metadata),
    }


# Locator fields written for every chunk. They are not useful filter facets.
_LOCATOR_KEYS = frozenset(
    {
        "document_id",
        "source_filename",
        "page_start",
        "page_end",
        "heading_path",
        "token_count",
        "regions",
    }
)
# Distinct values at or below this count are listed. Larger sets name the key only.
_FACET_VALUE_LIMIT = 32


def _facet(key: str, count: int, bucket: Counter[Any]) -> dict[str, Any]:
    facet: dict[str, Any] = {"key": key, "count": count, "distinct": len(bucket)}
    if len(bucket) <= _FACET_VALUE_LIMIT:
        facet["values"] = [
            {"value": value, "count": value_count}
            for value, value_count in sorted(
                bucket.items(), key=lambda item: (-item[1], str(item[0]))
            )
        ]
    return facet


def _facets_from(counts: Counter[str], buckets: dict[str, Counter[Any]]) -> list[dict[str, Any]]:
    return [_facet(key, counts[key], buckets.get(key, Counter())) for key in sorted(counts)]


def combine_facets(groups: list[list[dict[str, Any]]]) -> list[dict[str, Any]]:
    """Merge facet lists from several archives. A truncated key stays truncated."""
    counts: Counter[str] = Counter()
    buckets: dict[str, Counter[Any]] = {}
    omitted: set[str] = set()
    for group in groups:
        for facet in group:
            key = str(facet.get("key") or "")
            if not key:
                continue
            counts[key] += int(facet.get("count") or 0)
            listed = facet.get("values")
            if not isinstance(listed, list):
                omitted.add(key)
                continue
            bucket = buckets.setdefault(key, Counter())
            for item in listed:
                if isinstance(item, dict) and "value" in item:
                    bucket[item["value"]] += int(item.get("count") or 0)
    facets: list[dict[str, Any]] = []
    for key in sorted(counts):
        if key in omitted:
            facets.append({"key": key, "count": counts[key]})
            continue
        facets.append(_facet(key, counts[key], buckets.get(key, Counter())))
    return facets


def _scan_chunks(
    document: VeraDocument,
    archive: str,
    where: Mapping[str, Any] | None,
) -> tuple[Counter[str], dict[str, Counter[Any]], list[dict[str, Any]]]:
    counts: Counter[str] = Counter()
    buckets: dict[str, Counter[Any]] = {}
    rows: list[dict[str, Any]] = []
    for item in document.iter_chunk_metadata():
        metadata = item["metadata"]
        if not isinstance(metadata, Mapping):
            continue
        for key, value in _scalar_metadata(metadata).items():
            if key in _LOCATOR_KEYS:
                continue
            counts[key] += 1
            buckets.setdefault(key, Counter())[value] += 1
        if where and metadata_matches(metadata, where):
            rows.append(_filter_row(metadata, str(item["chunk_id"]), archive))
    return counts, buckets, rows


def filter_records(
    requested: str,
    where: Mapping[str, Any] | None = None,
    *,
    recursive: bool | None = None,
) -> dict[str, Any]:
    """List every chunk matching ``where``, or the filter facets when it is omitted.

    ``where`` is the same predicate as search: distinct keys are AND, a scalar is
    exact equality, and a list value is IN. An omitted or empty filter does not
    return the corpus. It returns ``facets``: metadata keys other than the
    locator fields, with their values when few distinct values exist.

    A directory is discovered the same way directory search discovers archives.
    The collection index is not used. Malformed archives are skipped and reported.
    Each row is a locator plus the chunk's scalar metadata. Chunk text and figure
    bytes are omitted.
    """
    active = dict(where) if where else None
    target = Path(requested)
    counts: Counter[str] = Counter()
    buckets: dict[str, Counter[Any]] = {}
    records: list[dict[str, Any]] = []
    skipped: list[dict[str, str]] = []
    resolved = str(target.resolve()) if target.exists() else requested

    if target.is_dir():
        corpus = VeraCorpus.open(
            requested,
            recursive=recursive,
            use_index=False,
        )
        try:
            resolved = str(Path(corpus.directory).resolve())
            for archive in corpus.paths:
                if corpus._is_invalid(archive):
                    continue
                try:
                    document = VeraDocument.open(archive)
                except Exception as exc:
                    corpus._record_invalid(archive, str(exc))
                    continue
                try:
                    file_counts, file_buckets, rows = _scan_chunks(document, archive, active)
                except Exception as exc:
                    corpus._record_invalid(archive, str(exc))
                    continue
                finally:
                    document.close()
                counts.update(file_counts)
                for key, bucket in file_buckets.items():
                    buckets.setdefault(key, Counter()).update(bucket)
                records.extend(rows)
            skipped = [dict(entry) for entry in corpus.invalid_files]
        finally:
            corpus.close()
    else:
        document = VeraDocument.open(requested)
        try:
            resolved = str(Path(document.path).resolve())
            file_counts, file_buckets, rows = _scan_chunks(document, requested, active)
            counts.update(file_counts)
            buckets.update(file_buckets)
            records.extend(rows)
        finally:
            document.close()

    payload: dict[str, Any] = {
        "ok": True,
        "file": requested,
        "path": resolved,
        "facets": _facets_from(counts, buckets),
        "skipped_files": skipped,
    }
    if active:
        payload["where"] = active
        payload["total"] = len(records)
        payload["records"] = records
    return payload


def get_chunk_json(
    requested: str,
    document: VeraDocument,
    record: ChunkRecord,
    **kwargs: Any,
) -> dict[str, Any]:
    """Return citation-ready get JSON with transport locators after metadata.

    ``ok``, ``file``, and ``path`` are written last so caller chunk tags cannot
    spoof a failed get or attribute the chunk to another archive.
    """
    payload = chunk_payload(record, document=document, **kwargs)
    return {
        **payload,
        "file": requested,
        "path": str(Path(document.path).resolve()),
        "ok": True,
    }


def figure_data_url(figure: dict[str, Any]) -> dict[str, Any]:
    """Replace raw figure bytes with a ``data_url`` field when present."""
    data = figure.pop("data", None)
    if data is not None:
        mime_type = figure.get("mime_type") or "application/octet-stream"
        figure["data_url"] = f"data:{mime_type};base64,{base64.b64encode(data).decode('ascii')}"
    return figure


def _safe_stored_filename(stored: str | None) -> str:
    """Return a basename-only stored filename, rejecting traversal."""
    raw = stored or "source_document"
    candidate = Path(raw)
    if candidate.is_absolute() or any(part == ".." for part in candidate.parts):
        raise ValueError(f"Stored source filename {raw!r} is not a safe relative name")
    name = candidate.name
    if not name or name in {".", ".."}:
        raise ValueError(f"Stored source filename {raw!r} is not a safe relative name")
    return name


def _confine_to_directory(target: Path, root: Path) -> Path:
    resolved_root = root.resolve()
    resolved = target.resolve()
    if not resolved.is_relative_to(resolved_root):
        raise ValueError(f"Export path {str(target)!r} is outside the allowed directory")
    return resolved


def export_source_document(
    document: VeraDocument,
    path: str | os.PathLike[str] | None = None,
) -> str:
    """Write the source attachment to disk and return its path.

    The stored filename is used as ``Path(...).name`` only. Absolute names and
    ``..`` segments are rejected. When ``path`` is omitted the file is written
    under the current working directory; when ``path`` is a directory the file
    stays under that directory. An explicit file path is the caller's chosen
    output location.
    """
    source = get_source_document(document)
    filename = _safe_stored_filename(source.filename)
    if path is None:
        root = Path.cwd()
        target = _confine_to_directory(root / filename, root)
    else:
        specified = Path(path)
        if specified.is_dir():
            target = _confine_to_directory(specified / filename, specified)
        else:
            target = specified
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(source.data)
    return str(target)


_IMAGE_EXTENSIONS = {
    "image/png": ".png",
    "image/jpeg": ".jpg",
    "image/jpg": ".jpg",
    "image/gif": ".gif",
    "image/webp": ".webp",
}


def _figure_extension(mime_type: str | None, filename: str | None) -> str:
    """Return a leading-dot image extension for a stored figure."""
    if filename:
        suffix = Path(filename).suffix.lower()
        if suffix == ".jpeg":
            return ".jpg"
        if suffix in {".png", ".jpg", ".gif", ".webp"}:
            return suffix
    mime = (mime_type or "").strip().lower()
    if mime in _IMAGE_EXTENSIONS:
        return _IMAGE_EXTENSIONS[mime]
    if mime.startswith("image/"):
        subtype = mime.split("/", 1)[1]
        if subtype.isalnum():
            return f".{subtype}"
    return ".bin"


def _safe_asset_stem(asset_id: str) -> str:
    """Return a basename-only asset id, rejecting traversal."""
    raw = str(asset_id)
    candidate = Path(raw)
    if (
        not raw
        or raw in {".", ".."}
        or "/" in raw
        or "\\" in raw
        or candidate.is_absolute()
        or any(part == ".." for part in candidate.parts)
        or candidate.name != raw
    ):
        raise ValueError(f"Figure asset id {raw!r} is not a safe relative name")
    return raw


def _missing_figure_error(missing: list[str]) -> ValueError:
    if len(missing) == 1:
        return ValueError(f"Figure {missing[0]!r} was not found")
    listed = ", ".join(repr(item) for item in missing)
    return ValueError(f"Figures not found: {listed}")


def ensure_requested_figures(
    requested: Iterable[str] | None,
    items: list[dict[str, Any]],
) -> None:
    """Raise ``ValueError`` when a requested asset id is missing or not a figure."""
    if requested is None:
        return
    wanted = [str(item_id) for item_id in requested]
    if not wanted:
        return
    found = {item["asset_id"] for item in items}
    missing = [item_id for item_id in wanted if item_id not in found]
    if missing:
        raise _missing_figure_error(missing)


def export_figures(
    document: VeraDocument,
    directory: str | os.PathLike[str],
    *,
    asset_ids: Iterable[str] | None = None,
    page_start: int | None = None,
    page_end: int | None = None,
) -> list[dict[str, Any]]:
    """Write figure attachments under ``directory`` and return metadata plus paths.

    Output names are ``{asset_id}.{ext}``. ``ext`` comes from the stored mime
    type or filename. Requested ids that are missing or not figure attachments
    raise ``ValueError`` so a source PDF id cannot leak. Raw ``data`` is never
    included in the returned dicts.
    """
    root = Path(directory)
    if root.exists() and not root.is_dir():
        raise ValueError(f"Export path {str(directory)!r} is not a directory")
    root.mkdir(parents=True, exist_ok=True)
    requested = None if asset_ids is None else list(dict.fromkeys(str(item) for item in asset_ids))
    items = figures(
        document,
        page_start=page_start,
        page_end=page_end,
        include_data=True,
        attachment_ids=requested,
    )
    ensure_requested_figures(requested, items)
    exported: list[dict[str, Any]] = []
    for item in items:
        data = item.pop("data")
        name = _safe_asset_stem(str(item["asset_id"])) + _figure_extension(
            item.get("mime_type"),
            item.get("filename"),
        )
        target = _confine_to_directory(root / name, root)
        target.write_bytes(data)
        exported.append({**item, "path": str(target)})
    return exported


def get_page(document: VeraDocument, page_number: int) -> dict[str, Any] | None:
    """Return ingest-provided viewer data for one page."""
    for page in _viewer_payload(document, "viewer_pages_attachment_id"):
        if page.get("page_number") == page_number:
            return {"page_id": f"page_{page_number:06d}", **page}
    return None


def get_blocks(
    document: VeraDocument,
    page_number: int | None = None,
) -> list[dict[str, Any]]:
    """Return ingest-provided layout blocks."""
    blocks = _viewer_payload(document, "viewer_blocks_attachment_id")
    if page_number is None:
        return blocks
    return [block for block in blocks if block.get("page_number") == page_number]


def get_chunk_regions(document: VeraDocument, chunk_id: str) -> list[dict[str, Any]]:
    """Return ingest-provided highlight regions for a chunk."""
    records = document.get([chunk_id])
    if not records:
        return []
    return list(thaw_json(records[0].metadata).get("regions", []))


def regions_for(document: VeraDocument, result: QueryResult) -> list[dict[str, Any]]:
    """Return ingest-provided highlight regions for a query result."""
    return get_chunk_regions(document, result.record.id)


def figures(
    document: VeraDocument,
    page_start: int | None = None,
    page_end: int | None = None,
    include_data: bool = False,
    attachment_ids: Iterable[str] | None = None,
) -> list[dict[str, Any]]:
    """Return figure attachments produced during ingest."""
    attachments = document.attachment_metadata(
        attachment_ids,
        where={"role": "figure"},
    )
    if not attachments:
        return []
    pages = {
        page["page_number"]: page
        for page in _viewer_payload(document, "viewer_pages_attachment_id")
    }
    caption_blocks = [
        block
        for block in _viewer_payload(document, "viewer_blocks_attachment_id")
        if block.get("block_type") == "caption"
    ]
    results: list[dict[str, Any]] = []
    for attachment in attachments:
        metadata = thaw_json(attachment["metadata"])
        page_number = metadata.get("page_number")
        if page_start is not None and page_number is not None and page_number < page_start:
            continue
        if page_end is not None and page_number is not None and page_number > page_end:
            continue
        page = pages.get(page_number, {})
        bbox = metadata.get("bbox")
        figure: dict[str, Any] = {
            "block_id": attachment["id"].removeprefix("image_"),
            "page_number": page_number,
            "bbox": bbox,
            "page_width": page.get("width"),
            "page_height": page.get("height"),
            "asset_id": attachment["id"],
            "mime_type": attachment["media_type"],
            "filename": attachment["filename"],
            "caption": _caption_for_figure(caption_blocks, page_number, bbox),
        }
        if include_data:
            figure["data"] = document.get_attachment(attachment["id"]).data
        results.append(figure)
    return results


def figures_for(
    document: VeraDocument,
    result: QueryResult,
    include_data: bool = False,
) -> list[dict[str, Any]]:
    """Return figure attachments linked to a query result."""
    attachment_ids = {
        ref.attachment_id for ref in result.record.attachments if ref.role == "figure"
    }
    return figures(
        document,
        include_data=include_data,
        attachment_ids=sorted(attachment_ids),
    )


def _caption_for_figure(
    caption_blocks: list[dict[str, Any]],
    page_number: Any,
    bbox: Any,
) -> str | None:
    """Pick the caption on the same page nearest below the figure bbox."""
    candidates = [block for block in caption_blocks if block.get("page_number") == page_number]
    if not candidates:
        return None
    if len(candidates) == 1 or not isinstance(bbox, (list, tuple)) or len(bbox) < 4:
        return candidates[0].get("text")
    figure_bottom = float(bbox[3])

    def sort_key(block: dict[str, Any]) -> tuple[float, float]:
        box = block.get("bbox") or ()
        if not isinstance(box, (list, tuple)) or len(box) < 2:
            return (float("inf"), float("inf"))
        below = float(box[1]) - figure_bottom
        return (0.0 if below >= 0 else 1.0, abs(below))

    return min(candidates, key=sort_key).get("text")


def _viewer_payload(document: VeraDocument, metadata_key: str) -> list[dict[str, Any]]:
    attachment_id = document.metadata.get(metadata_key)
    if not attachment_id:
        return []
    attachment = document.get_attachment(str(attachment_id))
    payload = json.loads(attachment.data)
    return payload if isinstance(payload, list) else []
