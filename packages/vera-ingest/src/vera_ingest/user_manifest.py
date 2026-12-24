"""Read and backfill the per-file user manifest stored on each archive."""

from __future__ import annotations

import json
import sqlite3
from pathlib import Path
from typing import Any

from vera_doc import VeraDocument, index_database_path
from vera_doc.library import find_library_root, read_manifest

from .extraction import field_cards_document, validate_extraction_manifest

# Archives written before the rename stored the same object under this key.
_PREVIOUS_KEY = "metadata_map"


def stored_user_manifest(metadata: dict[str, Any] | None) -> dict[str, Any] | None:
    """Return the stored user manifest, including archives that use the previous key."""
    if not isinstance(metadata, dict):
        return None
    stored = metadata.get("user_manifest")
    if isinstance(stored, dict):
        return stored
    previous = metadata.get(_PREVIOUS_KEY)
    return previous if isinstance(previous, dict) else None


def map_fields(metadata: dict[str, Any] | None) -> list[dict[str, Any]]:
    """Return field cards already stored on an archive header."""
    stored = stored_user_manifest(metadata)
    if not isinstance(stored, dict):
        return []
    fields = stored.get("fields")
    if not isinstance(fields, list):
        return []
    return [dict(item) for item in fields if isinstance(item, dict) and item.get("name")]


def _legacy_map(cards: dict[str, Any]) -> dict[str, Any]:
    """Record a backfilled map without claiming its fields were embedded.

    The vectors already in the archive were built before this map existed.
    A manifest that asks for ``embed: true`` is remembered as ``declared_embed``
    and stored as filter-only until the file is converted again.
    """
    stored = dict(cards)
    fields: list[dict[str, Any]] = []
    for item in stored.get("fields") or []:
        if not isinstance(item, dict):
            continue
        card = dict(item)
        if card.get("embed") is True:
            card["embed"] = False
            card["declared_embed"] = True
        fields.append(card)
    stored["fields"] = fields
    stored["backfilled"] = True
    stored["embed_verified"] = False
    return stored


def backfill_user_manifest(path: str | Path) -> bool:
    """Write ``user_manifest`` onto a legacy archive when a manifest can supply it.

    Idempotent: an archive that already has field cards is left unchanged, including
    its chunks and embeddings. Returns True when this call wrote the map.
    """
    archive = Path(path)
    document = VeraDocument.open(archive, mode="write")
    try:
        metadata = document.metadata
        if map_fields(metadata):
            return False
        cards = _cards_for_archive(archive, metadata)
        if not cards.get("fields"):
            return False
        metadata["user_manifest"] = _legacy_map(cards)
        document.set_metadata(metadata)
    finally:
        document.close()
    _refresh_index_metadata(archive, metadata)
    return True


def _cards_for_archive(archive: Path, metadata: dict[str, Any]) -> dict[str, Any]:
    extraction_id = str(metadata.get("extraction_id") or "")
    root = find_library_root(archive)
    if root is not None and extraction_id:
        try:
            manifest = read_manifest(root)
        except (OSError, ValueError, TypeError, json.JSONDecodeError):
            manifest = None
        if isinstance(manifest, dict):
            block = manifest.get("extraction")
            configs = block.get("configs") if isinstance(block, dict) else None
            if isinstance(configs, list):
                for item in configs:
                    if isinstance(item, dict) and str(item.get("id") or "") == extraction_id:
                        try:
                            return field_cards_document(validate_extraction_manifest(item))
                        except ValueError:
                            break
    parser_name = str(metadata.get("parser_name") or "")
    if parser_name in {"vision", "plansheet"} or extraction_id == "construction":
        for module_name in ("vera_ingest_vision.manifest", "vera_ingest_plansheet.manifest"):
            try:
                module = __import__(module_name, fromlist=["user_manifest_document"])
            except ImportError:
                continue
            factory = getattr(module, "user_manifest_document", None) or getattr(
                module, "metadata_map_document", None
            )
            if callable(factory):
                return factory(None)
            return {"fields": []}
        return {"fields": []}
    return {"fields": []}


def _refresh_index_metadata(archive: Path, metadata: dict[str, Any]) -> None:
    """Best-effort update of the collection index copy of this archive header."""
    root = find_library_root(archive) or archive.parent
    database = index_database_path(root)
    if not database.is_file():
        return
    try:
        relative = archive.resolve().relative_to(root.resolve()).as_posix()
    except ValueError:
        return
    try:
        connection = sqlite3.connect(database)
    except sqlite3.Error:
        return
    try:
        row = connection.execute(
            "SELECT metadata_json FROM files WHERE relative_path = ?",
            (relative,),
        ).fetchone()
        if row is None:
            return
        try:
            stored = json.loads(row[0] or "{}")
        except json.JSONDecodeError:
            stored = {}
        if not isinstance(stored, dict):
            stored = {}
        stored["user_manifest"] = stored_user_manifest(metadata)
        connection.execute(
            "UPDATE files SET metadata_json = ? WHERE relative_path = ?",
            (json.dumps(stored, sort_keys=True), relative),
        )
        connection.commit()
    except sqlite3.Error:
        return
    finally:
        connection.close()
