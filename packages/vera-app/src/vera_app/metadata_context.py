"""Readable per-file user manifests for the chat system message.

Each call reads ``archive_metadata["user_manifest"]`` from the persisted archive
(or the collection index copy of that header). Nothing is cached in memory, so a
retried answer re-resolves the map. Archives written before the map existed are
backfilled once when a manifest can supply field cards, and skipped otherwise.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from vera_app.documents import library_entries, resolve_target
from vera_app.library_set import LibrarySet
from vera_app.types import Request
from vera_doc import VeraDocument
from vera_doc.corpus import VeraCorpus

_DOCUMENT_CAP = 12
_HEADER_KEYS = (
    "title",
    "source_file_name",
    "parser_name",
    "page_count",
    "extraction_id",
)


def user_manifest_block(request: Request) -> str:
    """Return the system-message block for the archives in this answer's scope."""
    if not _has_scope(request):
        return ""
    try:
        target = resolve_target(request)
    except (KeyError, OSError, ValueError, FileNotFoundError):
        return ""
    try:
        headers = list(_archive_headers(target))
    finally:
        _close_target(target)
    if not headers:
        return ""
    return _render(request, headers)


def _has_scope(request: Request) -> bool:
    if library_entries(request):
        return True
    paths = request.get("paths")
    if isinstance(paths, list) and any(str(path).strip() for path in paths):
        return True
    return bool(str(request.get("path") or "").strip())


def _close_target(target: Any) -> None:
    close = getattr(target, "close", None)
    if callable(close):
        close()


def _archive_headers(target: Any) -> list[tuple[str, dict[str, Any]]]:
    if isinstance(target, VeraDocument):
        return [(_label(target.path), _ensure_map(target.path, target.metadata))]
    if isinstance(target, LibrarySet):
        rows: list[tuple[str, dict[str, Any]]] = []
        for corpus in target.corpora:
            rows.extend(_corpus_headers(corpus))
        return rows
    if isinstance(target, VeraCorpus):
        return _corpus_headers(target)
    return []


def _corpus_headers(corpus: VeraCorpus) -> list[tuple[str, dict[str, Any]]]:
    index = getattr(corpus, "_collection_index", None)
    if index is not None:
        rows: list[tuple[str, dict[str, Any]]] = []
        root = Path(corpus.directory)
        for record in index.conn.execute("SELECT relative_path, metadata_json FROM files"):
            try:
                metadata = json.loads(record["metadata_json"] or "{}")
            except (TypeError, json.JSONDecodeError):
                metadata = {}
            if not isinstance(metadata, dict):
                metadata = {}
            path = root / str(record["relative_path"])
            rows.append((_label(path), _ensure_map(path, metadata)))
        if rows:
            return rows
    headers: list[tuple[str, dict[str, Any]]] = []
    for archive in corpus.paths:
        document = VeraDocument.open(archive)
        try:
            headers.append((_label(archive), _ensure_map(archive, document.metadata)))
        finally:
            document.close()
    return headers


def _ensure_map(path: str | Path, metadata: dict[str, Any]) -> dict[str, Any]:
    """Re-read after a one-time backfill when this archive has no stored map."""
    try:
        from vera_ingest.user_manifest import map_fields
    except ImportError:
        map_fields = None
    if map_fields is not None and map_fields(metadata):
        return metadata
    stored = metadata.get("user_manifest")
    if isinstance(stored, dict) and stored.get("fields"):
        return metadata
    archive = Path(path)
    if not archive.is_file():
        return metadata
    try:
        from vera_ingest.user_manifest import backfill_user_manifest, map_fields
    except ImportError:
        return metadata
    if map_fields(metadata):
        return metadata
    if not backfill_user_manifest(archive):
        return metadata
    document = VeraDocument.open(archive)
    try:
        return document.metadata
    finally:
        document.close()


def _label(path: str | Path) -> str:
    return Path(path).name


def _render(request: Request, headers: list[tuple[str, dict[str, Any]]]) -> str:
    library = _library_name(request, headers)
    lines = ["User manifest for the open scope."]
    if library:
        lines.append(f"Library: {library}")
    shown = headers[:_DOCUMENT_CAP]
    names = ", ".join(name for name, _metadata in shown)
    extra = len(headers) - len(shown)
    if extra > 0:
        names = f"{names}, and {extra} more"
    lines.append(f"Documents: {names}")
    for name, metadata in shown:
        bits = _file_facts(metadata)
        if bits:
            lines.append(f"{name}: {', '.join(bits)}")
    for names_in_group, fields in _grouped_fields(shown):
        lines.append(f"Fields for {names_in_group}:")
        for card in fields:
            scope = card.get("scope") or "document"
            kind = card.get("kind") or card.get("type") or "string"
            searchable = "searchable" if card.get("embed") else "filterable"
            hint = str(card.get("hint") or "").strip()
            line = f"- {card.get('name')} ({scope}, {kind}, {searchable})"
            if hint:
                line = f"{line}: {hint}"
            lines.append(line)
    return "\n".join(lines)


def _file_facts(metadata: dict[str, Any]) -> list[str]:
    """Per-file header values. These are not part of the shared map identity."""
    bits: list[str] = []
    for key in _HEADER_KEYS:
        value = metadata.get(key)
        if value not in (None, "", [], {}):
            bits.append(f"{key}={value}")
    document = metadata.get("document")
    if isinstance(document, dict):
        for key, value in document.items():
            if value not in (None, "", [], {}):
                bits.append(f"document.{key}={value}")
    return bits


def _grouped_fields(
    headers: list[tuple[str, dict[str, Any]]],
) -> list[tuple[str, list[dict[str, Any]]]]:
    """One field-card list per distinct map, with the files that share it.

    Files with no map are omitted so an empty card list is not repeated.
    Card order does not matter: the comparison uses a sorted canonical form.
    """
    groups: dict[str, tuple[list[str], list[dict[str, Any]]]] = {}
    for name, metadata in headers:
        fields = _fields(metadata)
        if not fields:
            continue
        key = _frozen_fields(fields)
        names, cards = groups.get(key, ([], fields))
        names.append(name)
        groups[key] = (names, cards)
    return [(", ".join(names), cards) for names, cards in groups.values()]


def _frozen_fields(fields: list[dict[str, Any]]) -> str:
    """Order-independent identity of field cards, ignoring per-file values."""
    cards = [json.dumps(card, sort_keys=True, default=str) for card in fields]
    return "\n".join(sorted(cards))


def _fields(metadata: dict[str, Any]) -> list[dict[str, Any]]:
    try:
        from vera_ingest.user_manifest import map_fields
    except ImportError:
        stored = metadata.get("user_manifest")
        if not isinstance(stored, dict):
            return []
        fields = stored.get("fields")
        if not isinstance(fields, list):
            return []
        return [item for item in fields if isinstance(item, dict) and item.get("name")]
    return map_fields(metadata)


def _library_name(request: Request, headers: list[tuple[str, dict[str, Any]]]) -> str:
    entries = library_entries(request)
    if len(entries) == 1:
        return Path(str(entries[0].get("path") or "")).name
    if len(entries) > 1:
        return ", ".join(Path(str(entry.get("path") or "")).name for entry in entries)
    path = str(request.get("path") or "").strip()
    if path and Path(path).is_dir():
        return Path(path).name
    if len(headers) == 1:
        return headers[0][0]
    return ""
