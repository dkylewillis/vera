"""Exact-equality and IN filters for top-level metadata keys."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any  # noqa: F401 — used by metadata mappings

from .models import (
    METADATA_DOCUMENT_ID,
    METADATA_HEADING_PATH,
    METADATA_PAGE_END,
    METADATA_PAGE_START,
    METADATA_SOURCE_FILENAME,
)

INDEX_CITATION_COLUMNS = frozenset(
    {
        METADATA_DOCUMENT_ID,
        METADATA_SOURCE_FILENAME,
        METADATA_PAGE_START,
        METADATA_PAGE_END,
        METADATA_HEADING_PATH,
    }
)

CHUNK_METADATA_FILTER_REASON = "chunk metadata filter not in collection index"


_RANGE_OPS = frozenset({"gte", "lte"})


def _as_number(value: Any) -> int | float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    return value


def metadata_value_matches(actual: Any, expected: Any) -> bool:
    """Return whether ``actual`` satisfies equality, IN, or a ``gte``/``lte`` range."""
    if isinstance(expected, (list, tuple, set)):
        return any(actual == item for item in expected)
    if isinstance(expected, Mapping) and expected and set(expected).issubset(_RANGE_OPS):
        number = _as_number(actual)
        if number is None:
            return False
        lower = expected.get("gte")
        upper = expected.get("lte")
        if lower is not None and number < lower:
            return False
        if upper is not None and number > upper:
            return False
        return True
    return actual == expected


def metadata_matches(
    metadata: Mapping[str, Any] | None,
    where: Mapping[str, Any] | None,
) -> bool:
    """AND across keys; a list/tuple/set value is IN, a scalar is ``==``.

    Missing keys fail the predicate (``dict.get`` yields ``None``). An empty
    or omitted ``where`` matches every record. List-valued *stored* metadata
    is not an IN clause; IN applies to the filter value only.
    """
    if not where:
        return True
    data = metadata or {}
    return all(metadata_value_matches(data.get(key), expected) for key, expected in where.items())
