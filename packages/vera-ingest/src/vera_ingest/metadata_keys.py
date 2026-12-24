"""Canonical names for format, convert, chunk, and reserved metadata keys.

``vera-ingest`` and ``vera-lab`` import this module so the two packages cannot
drift on which keys convert owns, which keys a caller may stamp, and which
keys an extraction manifest may declare.
"""

from __future__ import annotations

from vera_doc.models import (
    METADATA_DOCUMENT_ID,
    METADATA_HEADING_PATH,
    METADATA_PAGE_END,
    METADATA_PAGE_START,
    METADATA_SOURCE_FILENAME,
)

# Named vera_metadata rows the lab shows as fields. ``archive_metadata`` is the
# JSON container, not one of these fields.
FORMAT_HEADER_FIELDS: tuple[tuple[str, str], ...] = (
    ("format_name", "string"),
    ("format_version", "string"),
    ("created_at", "string"),
    ("created_by", "string"),
    ("creator_library", "string"),
    ("default_embedding_model", "string"),
    ("default_embedding_dimension", "integer"),
    ("default_embedding_normalization", "string"),
)
FORMAT_HEADER_KEYS: tuple[str, ...] = tuple(name for name, _type in FORMAT_HEADER_FIELDS)

# Format rows a caller or manifest must not overwrite, including the JSON blob.
FORMAT_HEADER_RESERVED_KEYS = frozenset({*FORMAT_HEADER_KEYS, "archive_metadata"})

# Keys convert writes into archive_metadata and rejects from caller metadata.
# ``title`` is intentionally absent: ``--metadata title=...`` stays valid.
CONVERT_OWNED_ARCHIVE_KEYS = frozenset(
    {
        "source_file_hash",
        "source_file_name",
        "source_mime_type",
        "chunking_strategy",
        "parser_name",
        "parser_version",
        "ocr",
        "page_count",
        "viewer_pages_attachment_id",
        "viewer_blocks_attachment_id",
        "viewer_preview_attachment_id",
        "source_attachment_id",
        "ingest_warnings",
        "ingest_notes",
    }
)

# Display classification for the lab. ``title`` is convert-written when the
# caller did not override it, so the report treats it as a convert default.
CONVERT_ARCHIVE_DISPLAY_KEYS = CONVERT_OWNED_ARCHIVE_KEYS | {"title"}

# Conventional chunk metadata. The format does not require them; convert writes them.
BASE_CHUNK_FIELD_TYPES: dict[str, str] = {
    METADATA_DOCUMENT_ID: "string",
    METADATA_SOURCE_FILENAME: "string",
    METADATA_PAGE_START: "integer",
    METADATA_PAGE_END: "integer",
    METADATA_HEADING_PATH: "string",
    "token_count": "integer",
    "regions": "array<object>",
}
BASE_CHUNK_KEYS = frozenset(BASE_CHUNK_FIELD_TYPES)

DEFAULT_REGION_FIELD_TYPES: dict[str, str] = {
    "block_id": "string",
    "kind": "string",
    "page_number": "integer",
    "bbox": "number[4]",
    "page_width": "number",
    "page_height": "number",
}
DEFAULT_REGION_KEYS = frozenset(DEFAULT_REGION_FIELD_TYPES)

# CLI/MCP JSON locators and get-protocol keys. Stamping these onto chunks lets
# metadata overwrite vera get / search transport fields.
CLI_MCP_RESERVED_KEYS = frozenset({"file", "path", "ok", "error"})

RESERVED_CALLER_METADATA_KEYS = frozenset(
    {
        *FORMAT_HEADER_RESERVED_KEYS,
        *BASE_CHUNK_KEYS,
        *CLI_MCP_RESERVED_KEYS,
        *CONVERT_OWNED_ARCHIVE_KEYS,
    }
)


def is_reserved_metadata_key(key: str) -> bool:
    """True when a caller tag or extraction attribute must not use ``key``."""
    return (
        key in RESERVED_CALLER_METADATA_KEYS
        or key.startswith("_vera_")
        or key.startswith("default_embedding_")
    )
