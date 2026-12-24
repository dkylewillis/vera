"""Classify stored .vera keys into format, convert, and pipeline layers."""

from __future__ import annotations

from typing import Any

from vera_ingest.extraction import fields_from_region_records
from vera_ingest.metadata_keys import (
    BASE_CHUNK_FIELD_TYPES,
    BASE_CHUNK_KEYS,
    CONVERT_ARCHIVE_DISPLAY_KEYS as CONVERT_ARCHIVE_KEYS,
    FORMAT_HEADER_FIELDS,
    FORMAT_HEADER_KEYS,
)

# JSON record shapes written into attachments by vera-ingest convert.
VIEWER_PAGES_FIELDS: tuple[tuple[str, str], ...] = (
    ("page_number", "integer"),
    ("width", "number"),
    ("height", "number"),
    ("text", "string"),
)

VIEWER_BLOCKS_FIELDS: tuple[tuple[str, str], ...] = (
    ("block_id", "string"),
    ("page_number", "integer"),
    ("block_type", "string"),
    ("text", "string"),
    ("bbox", "number[4]"),
    ("heading_level", "integer"),
    ("sort_order", "integer"),
)

TABLE_FIELDS: dict[str, tuple[tuple[str, str], ...]] = {
    "vera_metadata": (
        ("key", "TEXT"),
        ("value", "TEXT"),
    ),
    "chunks": (
        ("chunk_id", "TEXT"),
        ("text", "TEXT"),
        ("metadata_json", "TEXT"),
        ("created_at", "TEXT"),
        ("updated_at", "TEXT"),
    ),
    "embeddings": (
        ("chunk_id", "TEXT"),
        ("model_name", "TEXT"),
        ("model_dimension", "INTEGER"),
        ("vector", "BLOB"),
        ("vector_format", "TEXT"),
        ("created_at", "TEXT"),
    ),
    "attachments": (
        ("attachment_id", "TEXT"),
        ("mime_type", "TEXT"),
        ("filename", "TEXT"),
        ("data", "BLOB"),
        ("hash", "TEXT"),
        ("metadata_json", "TEXT"),
        ("created_at", "TEXT"),
    ),
    "chunk_attachments": (
        ("chunk_id", "TEXT"),
        ("attachment_id", "TEXT"),
        ("role", "TEXT"),
    ),
    "chunks_fts": (
        ("chunk_id", "TEXT"),
        ("text", "TEXT"),
    ),
}

TABLES: dict[str, list[str]] = {
    table: [name for name, _ in columns] for table, columns in TABLE_FIELDS.items()
}

SCHEMA_EDGES: tuple[dict[str, str], ...] = (
    {
        "after": "vera_metadata",
        "from": "vera_metadata.archive_metadata.*_attachment_id",
        "to": "attachments.attachment_id",
        "cardinality": "many → one",
        "label": "*_attachment_id → attachment_id",
    },
    {
        "after": "attachments",
        "from": "chunks.metadata_json.regions.block_id",
        "to": "attachments.viewer_blocks.block_id",
        "cardinality": "many → one",
        "label": "field.block_id → block_id · many → one",
    },
    {
        "after": "chunks",
        "from": "embeddings.chunk_id",
        "to": "chunks.chunk_id",
        "cardinality": "many → one",
        "label": "embeddings.chunk_id → chunks.chunk_id · many → one",
    },
    {
        "after": "embeddings",
        "from": "chunk_attachments",
        "to": "chunks, attachments",
        "cardinality": "many ↔ many",
        "label": "chunk_id → chunks · attachment_id → attachments · many ↔ many",
    },
    {
        "after": "chunk_attachments",
        "from": "chunks_fts.chunk_id",
        "to": "chunks.chunk_id",
        "cardinality": "one → one",
        "label": "chunks_fts.chunk_id → chunks.chunk_id · one → one",
    },
)


def _infer_value_type(value: Any) -> str:
    if value is None:
        return "null"
    if isinstance(value, bool):
        return "boolean"
    if isinstance(value, int):
        return "integer"
    if isinstance(value, float):
        return "number"
    if isinstance(value, str):
        return "string"
    if isinstance(value, dict):
        return "object"
    if isinstance(value, list):
        if not value:
            return "array"
        element_types = {_infer_value_type(item) for item in value}
        if element_types == {"object"}:
            return "array<object>"
        if element_types == {"string"}:
            return "array<string>"
        if element_types == {"integer"}:
            return "array<integer>"
        if element_types <= {"integer", "number"}:
            return "array<number>"
        if element_types == {"boolean"}:
            return "array<boolean>"
        return "array"
    return "any"


def _merge_types(types: set[str]) -> str:
    meaningful = {t for t in types if t and t != "null"}
    if not meaningful:
        return "any"
    if len(meaningful) == 1:
        return next(iter(meaningful))
    if meaningful == {"integer", "number"}:
        return "number"
    if len(meaningful) <= 2:
        return " | ".join(sorted(meaningful))
    return "mixed"


def _is_object_list(value: Any) -> bool:
    return isinstance(value, list) and any(isinstance(item, dict) for item in value)


def _extract_embed_flags(archive_metadata: dict[str, Any]) -> dict[str, bool]:
    """Return ``{field_name: embed}`` from ``archive_metadata["user_manifest"]``."""
    stored = archive_metadata.get("user_manifest")
    if not isinstance(stored, dict):
        stored = archive_metadata.get("metadata_map")
    if not isinstance(stored, dict):
        return {}
    fields = stored.get("fields")
    if not isinstance(fields, list):
        return {}
    flags: dict[str, bool] = {}
    for item in fields:
        if not isinstance(item, dict):
            continue
        name = str(item.get("name") or "").strip()
        if not name:
            continue
        flags[name] = item.get("embed") is True
    return flags


def _build_array_of_objects_node(
    name: str,
    items: list[Any],
    *,
    origin: str,
    card_kind: str | None = None,
) -> dict[str, Any]:
    key_types: dict[str, set[str]] = {}
    dict_items = [item for item in items if isinstance(item, dict)]
    for item in dict_items:
        for key, val in item.items():
            key_types.setdefault(str(key), set()).add(_infer_value_type(val))
    fields = [
        {
            "name": key,
            "type": _merge_types(key_types[key]),
            "origin": origin,
            "present": True,
        }
        for key in sorted(key_types)
    ]
    node: dict[str, Any] = {
        "id": name,
        "name": name,
        "kind": "array",
        "origin": origin,
        "cardinality": "many",
        "count": len(items),
        "fields": fields,
        "items": items,
        "children": [],
    }
    if card_kind:
        node["card_kind"] = card_kind
    return node


def _build_object_node(
    node_id: str,
    name: str,
    entries: list[tuple[str, Any, str]],
    *,
    kind: str = "object",
    origin: str = "default",
    embed_flags: dict[str, bool] | None = None,
) -> dict[str, Any]:
    fields: list[dict[str, Any]] = []
    children: list[dict[str, Any]] = []
    flags = embed_flags or {}
    for key, value, item_origin in sorted(entries, key=lambda item: item[0]):
        if isinstance(value, dict):
            nested_entries = [(str(k), v, item_origin) for k, v in value.items()]
            nested_flags = flags if key == "document" else None
            children.append(
                _build_object_node(
                    key,
                    key,
                    nested_entries,
                    kind="object",
                    origin=item_origin,
                    embed_flags=nested_flags,
                )
            )
        elif _is_object_list(value):
            card_kind = "user_manifest_fields" if node_id == "user_manifest" and key == "fields" else None
            children.append(
                _build_array_of_objects_node(
                    key,
                    value,
                    origin=item_origin,
                    card_kind=card_kind,
                )
            )
        else:
            field_entry: dict[str, Any] = {
                "name": key,
                "type": _infer_value_type(value),
                "origin": item_origin,
                "present": True,
                "value": value,
            }
            if key in flags:
                field_entry["embed"] = flags[key]
            fields.append(field_entry)
    return {
        "id": node_id,
        "name": name,
        "kind": kind,
        "origin": origin,
        "cardinality": "single",
        "fields": fields,
        "children": children,
    }


def _table_fields(table_name: str) -> list[dict[str, Any]]:
    return [
        {
            "name": col_name,
            "type": col_type,
            "origin": "default",
            "present": True,
        }
        for col_name, col_type in TABLE_FIELDS[table_name]
    ]


_DOCUMENT_FIELDS = (
    "title",
    "source_file_name",
    "source_file_hash",
    "source_mime_type",
    "page_count",
)
_EXTRACTION_FIELDS = (
    "parser_name",
    "parser_version",
    "chunking_strategy",
    "ocr",
    "ingest_warnings",
    "ingest_notes",
)
_EMBEDDING_FIELDS = (
    "default_embedding_model",
    "default_embedding_dimension",
    "default_embedding_normalization",
)


def _named_fields(fields: list[dict[str, Any]], names: tuple[str, ...]) -> list[dict[str, Any]]:
    wanted = set(names)
    return [field for field in fields if field.get("name") in wanted]


def _child(node: dict[str, Any], node_id: str) -> dict[str, Any] | None:
    for child in node.get("children") or []:
        if child.get("id") == node_id:
            return child
    return None


def _leaf(node_id: str, name: str, fields: list[dict[str, Any]], *, origin: str = "default") -> dict[str, Any]:
    return {
        "id": node_id,
        "name": name,
        "kind": "object",
        "origin": origin,
        "cardinality": "single",
        "fields": fields,
        "children": [],
    }


def _section(
    section_id: str,
    title: str,
    subtitle: str,
    nodes: list[dict[str, Any]],
    *,
    collapsed: bool = False,
    edges: list[dict[str, str]] | None = None,
) -> dict[str, Any]:
    return {
        "id": section_id,
        "title": title,
        "subtitle": subtitle,
        "collapsed_by_default": collapsed,
        "nodes": nodes,
        "edges": edges or [],
    }


def _narrative_sections(
    *,
    vera_fields: list[dict[str, Any]],
    archive_node: dict[str, Any],
    metadata_json: dict[str, Any],
    embeddings_count: int | None,
    embed_flags: dict[str, bool],
    user_manifest: Any,
    located_fields: list[dict[str, Any]],
    storage_nodes: list[dict[str, Any]],
    storage_edges: list[dict[str, str]],
) -> list[dict[str, Any]]:
    """Group the same model into Document, Extraction, Embedding, and Storage."""
    archive_fields = list(archive_node.get("fields") or [])
    provenance = _named_fields(vera_fields, ("created_at",)) + _named_fields(
        archive_fields, _DOCUMENT_FIELDS
    )
    caller_fields = [field for field in archive_fields if field.get("origin") == "pipeline"]
    document_child = _child(archive_node, "document")
    field_children = [document_child] if document_child else []
    document_nodes = [_leaf("provenance", "File", provenance)]
    if caller_fields or field_children:
        document_nodes.append(
            {
                **_leaf("fields", "Fields", caller_fields, origin="pipeline"),
                "children": field_children,
            }
        )

    extraction_children: list[dict[str, Any]] = []
    user_manifest_child = _child(archive_node, "user_manifest")
    if user_manifest_child:
        extraction_children.append(user_manifest_child)
    pipeline_child = _child(metadata_json, "pipeline")
    if pipeline_child:
        extraction_children.append(pipeline_child)
    if located_fields:
        extraction_children.append(
            _leaf("extraction_fields", "Fields", located_fields, origin="default")
        )
    extraction_nodes = [
        {
            **_leaf("parser", "Parser", _named_fields(archive_fields, _EXTRACTION_FIELDS)),
            "children": extraction_children,
        }
    ]

    embedded = [
        {
            "name": name,
            "type": "string",
            "origin": "pipeline",
            "present": True,
            "embed": True,
        }
        for name, flag in sorted(embed_flags.items())
        if flag
    ]
    filter_only = [
        {
            "name": name,
            "type": "string",
            "origin": "pipeline",
            "present": True,
            "embed": False,
        }
        for name, flag in sorted(embed_flags.items())
        if not flag
    ]
    routing_children = []
    if embedded:
        routing_children.append(_leaf("embedded", "Embedded into vectors", embedded, origin="pipeline"))
    if filter_only:
        routing_children.append(_leaf("filter_only", "Filter-only metadata", filter_only))
    stored_map = user_manifest if isinstance(user_manifest, dict) else {}
    if stored_map.get("embed_verified") is True:
        routing_note = "Embed flags were applied when these vectors were built."
    elif stored_map.get("backfilled"):
        routing_note = (
            "This map was added after conversion. Vectors were not rebuilt, "
            "so declared embed fields stay filter-only until reconvert."
        )
    else:
        routing_note = "Fields with no extraction card are structural and are not embedded as metadata."
    vector_fields = _named_fields(vera_fields, _EMBEDDING_FIELDS)
    if embeddings_count is not None:
        vector_fields = [
            *vector_fields,
            {
                "name": "embeddings",
                "type": "integer",
                "origin": "default",
                "present": True,
                "value": embeddings_count,
            },
        ]
    embedding_nodes = [
        _leaf("embedding_config", "Vectors", vector_fields),
        {
            **_leaf("embed_routing", "Where fields go", []),
            "children": routing_children,
            "note": routing_note,
        },
    ]

    return [
        _section(
            "document",
            "Document",
            "The file and the facts extracted about it.",
            document_nodes,
        ),
        _section(
            "extraction",
            "Extraction",
            "How the pipeline read the file and which fields it declared.",
            extraction_nodes,
        ),
        _section(
            "embedding",
            "Embedding",
            "Which of those fields were promised to the vectors.",
            embedding_nodes,
        ),
        _section(
            "storage",
            "Storage — Under the hood",
            "The SQLite tables and joins the sections above are stored in.",
            storage_nodes,
            collapsed=True,
            edges=storage_edges,
        ),
    ]


def build_key_schema(
    *,
    header: dict[str, Any] | None = None,
    archive_metadata: dict[str, Any] | None = None,
    chunk_metadata: list[dict[str, Any]] | None = None,
    parser_name: str = "",
    parser_version: str = "",
    counts: dict[str, int] | None = None,
) -> dict[str, Any]:
    """Return stored key names and a unified schema/metadata model tree."""
    header = header or {}
    archive_metadata = dict(archive_metadata or {})
    if "user_manifest" not in archive_metadata and isinstance(archive_metadata.get("metadata_map"), dict):
        archive_metadata["user_manifest"] = archive_metadata.pop("metadata_map")
    records = [item for item in (chunk_metadata or []) if isinstance(item, dict)]
    counts = dict(counts or {})

    format_keys = {
        key: header[key] for key in FORMAT_HEADER_KEYS if header.get(key) not in (None, "")
    }
    convert_keys: dict[str, Any] = {}
    caller_keys: dict[str, Any] = {}
    for key, value in archive_metadata.items():
        if value is None:
            continue
        if key in CONVERT_ARCHIVE_KEYS or key.endswith("_attachment_id"):
            convert_keys[key] = value
        else:
            caller_keys[key] = value

    present_base: set[str] = set()
    region_keys: set[str] = set()
    pipeline_stats: dict[str, dict[str, Any]] = {}
    for metadata in records:
        record_type = metadata.get("record_type")
        record_label = record_type if isinstance(record_type, str) and record_type else ""
        for key, value in metadata.items():
            if key in BASE_CHUNK_KEYS:
                present_base.add(key)
                if key == "regions" and isinstance(value, list):
                    for region in value:
                        if isinstance(region, dict):
                            region_keys.update(str(name) for name in region)
                continue
            stat = pipeline_stats.setdefault(
                key,
                {"chunks": 0, "values": {}, "record_types": set(), "types": set()},
            )
            stat["chunks"] += 1
            stat["types"].add(_infer_value_type(value))
            if record_label:
                stat["record_types"].add(record_label)
            if isinstance(value, (str, int, float, bool)) and not isinstance(value, bool):
                text = str(value)
                if len(text) <= 48:
                    counts_map: dict[str, int] = stat["values"]
                    counts_map[text] = counts_map.get(text, 0) + 1
            elif isinstance(value, bool):
                text = "true" if value else "false"
                counts_map = stat["values"]
                counts_map[text] = counts_map.get(text, 0) + 1

    embed_flags = _extract_embed_flags(archive_metadata)

    pipeline_keys: list[dict[str, Any]] = []
    pipeline_field_nodes: list[dict[str, Any]] = []
    for key in sorted(pipeline_stats):
        stat = pipeline_stats[key]
        values: dict[str, int] = stat["values"]
        entry: dict[str, Any] = {"key": key, "chunks": stat["chunks"]}
        if values and len(values) <= 12 and all(len(name) <= 48 for name in values):
            entry["values"] = dict(sorted(values.items(), key=lambda item: (-item[1], item[0])))
        record_types = sorted(stat["record_types"])
        if record_types:
            entry["record_types"] = record_types
        if key in embed_flags:
            entry["embed"] = embed_flags[key]
        pipeline_keys.append(entry)

        field_node: dict[str, Any] = {
            "name": key,
            "type": _merge_types(stat["types"]),
            "origin": "pipeline",
            "present": True,
            "chunks": stat["chunks"],
        }
        if "values" in entry:
            field_node["values"] = entry["values"]
        if "record_types" in entry:
            field_node["record_types"] = entry["record_types"]
        if key in embed_flags:
            field_node["embed"] = embed_flags[key]
        pipeline_field_nodes.append(field_node)

    parser_name = str(archive_metadata.get("parser_name") or parser_name or "")
    parser_version = str(archive_metadata.get("parser_version") or parser_version or "")

    # --- Unified schema / metadata model tree ---
    vera_metadata_fields: list[dict[str, Any]] = []
    for field_name, field_type in FORMAT_HEADER_FIELDS:
        if field_name in format_keys:
            vera_metadata_fields.append(
                {
                    "name": field_name,
                    "type": field_type,
                    "origin": "default",
                    "present": True,
                    "value": format_keys[field_name],
                }
            )
        else:
            vera_metadata_fields.append(
                {
                    "name": field_name,
                    "type": field_type,
                    "origin": "default",
                    "present": False,
                }
            )

    archive_entries: list[tuple[str, Any, str]] = [
        *((k, v, "default") for k, v in convert_keys.items()),
        *((k, v, "pipeline") for k, v in caller_keys.items()),
    ]
    archive_metadata_node = _build_object_node(
        "archive_metadata",
        "archive_metadata",
        archive_entries,
        kind="json",
        origin="default",
        embed_flags=embed_flags,
    )
    vera_metadata_node: dict[str, Any] = {
        "id": "vera_metadata",
        "name": "vera_metadata",
        "kind": "table",
        "origin": "default",
        "cardinality": "single",
        "fields": vera_metadata_fields,
        "children": [archive_metadata_node],
    }

    viewer_pages_node: dict[str, Any] = {
        "id": "viewer_pages",
        "name": "viewer_pages",
        "kind": "attachment",
        "origin": "default",
        "cardinality": "many",
        "count": counts.get("pages"),
        "count_key": "page_count",
        "fields": [
            {"name": name, "type": ftype, "origin": "default", "present": True}
            for name, ftype in VIEWER_PAGES_FIELDS
        ],
        "children": [],
    }
    viewer_blocks_node: dict[str, Any] = {
        "id": "viewer_blocks",
        "name": "viewer_blocks",
        "kind": "attachment",
        "origin": "default",
        "cardinality": "many",
        "count": counts.get("blocks"),
        "count_key": "block_count",
        "fields": [
            {"name": name, "type": ftype, "origin": "default", "present": True}
            for name, ftype in VIEWER_BLOCKS_FIELDS
        ],
        "children": [],
    }
    attachments_node: dict[str, Any] = {
        "id": "attachments",
        "name": "attachments",
        "kind": "table",
        "origin": "default",
        "cardinality": "many",
        "count": counts.get("attachments"),
        "fields": _table_fields("attachments"),
        "children": [viewer_pages_node, viewer_blocks_node],
    }

    chunk_count = counts.get("chunks", len(records)) if (counts.get("chunks") is not None or records) else None
    base_chunk_fields = [
        {
            "name": key,
            "type": BASE_CHUNK_FIELD_TYPES.get(key, "any"),
            "origin": "default",
            "present": True,
        }
        for key in sorted(present_base)
        if key != "regions"
    ]
    metadata_children: list[dict[str, Any]] = []
    if pipeline_field_nodes:
        pipeline_label = " ".join(part for part in (parser_name, parser_version) if part) or "pipeline"
        metadata_children.append(
            {
                "id": "pipeline",
                "name": pipeline_label,
                "kind": "pipeline",
                "origin": "pipeline",
                "cardinality": "many",
                "count": chunk_count,
                "count_key": "chunk_count",
                "fields": pipeline_field_nodes,
                "children": [],
            }
        )

    metadata_json_node: dict[str, Any] = {
        "id": "metadata_json",
        "name": "metadata_json",
        "kind": "json",
        "origin": "default",
        "cardinality": "many",
        "count": chunk_count,
        "count_key": "chunk_count",
        "fields": base_chunk_fields,
        "children": metadata_children,
    }
    chunks_node: dict[str, Any] = {
        "id": "chunks",
        "name": "chunks",
        "kind": "table",
        "origin": "default",
        "cardinality": "many",
        "count": chunk_count,
        "count_key": "chunk_count",
        "fields": _table_fields("chunks"),
        "children": [metadata_json_node],
    }

    embeddings_node: dict[str, Any] = {
        "id": "embeddings",
        "name": "embeddings",
        "kind": "table",
        "origin": "default",
        "cardinality": "many",
        "count": counts.get("embeddings"),
        "fields": _table_fields("embeddings"),
        "children": [],
    }
    chunk_attachments_node: dict[str, Any] = {
        "id": "chunk_attachments",
        "name": "chunk_attachments",
        "kind": "table",
        "origin": "default",
        "cardinality": "many",
        "count": counts.get("chunk_attachments"),
        "fields": _table_fields("chunk_attachments"),
        "children": [],
    }
    chunks_fts_node: dict[str, Any] = {
        "id": "chunks_fts",
        "name": "chunks_fts",
        "kind": "table",
        "origin": "default",
        "cardinality": "many",
        "count": counts.get("chunks_fts"),
        "fields": _table_fields("chunks_fts"),
        "children": [],
    }

    storage_nodes = [
        vera_metadata_node,
        attachments_node,
        chunks_node,
        embeddings_node,
        chunk_attachments_node,
        chunks_fts_node,
    ]
    model = {
        "nodes": storage_nodes,
        "edges": [dict(edge) for edge in SCHEMA_EDGES],
        "sections": _narrative_sections(
            vera_fields=vera_metadata_fields,
            archive_node=archive_metadata_node,
            metadata_json=metadata_json_node,
            embeddings_count=counts.get("embeddings"),
            embed_flags=embed_flags,
            user_manifest=caller_keys.get("user_manifest"),
            located_fields=fields_from_region_records(records),
            storage_nodes=storage_nodes,
            storage_edges=[dict(edge) for edge in SCHEMA_EDGES],
        ),
    }

    return {
        "format_keys": format_keys,
        "convert_keys": convert_keys,
        "caller_keys": caller_keys,
        "base_chunk_keys": sorted(present_base),
        "region_keys": sorted(region_keys),
        "pipeline": {
            "name": parser_name,
            "version": parser_version,
            "keys": pipeline_keys,
        },
        "tables": TABLES,
        "embed_flags": embed_flags,
        "model": model,
    }
