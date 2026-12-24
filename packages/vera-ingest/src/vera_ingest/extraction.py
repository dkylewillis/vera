"""Versioned extraction manifests shared by ingest plugins and libraries.

A manifest lists fields. A field may carry optional location (page, bounding
box, and page size). Older manifests that still list ``regions`` are read as
those fields. Convert validates the manifest before a pipeline runs, including
when that pipeline executes in a separate Python environment: the mapping
travels on ``pipeline_options["extraction_manifest"]``.
"""

from __future__ import annotations

import hashlib
import json
import re
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Any

EXTRACTION_OPTION_KEY = "extraction_manifest"
_NAME = re.compile(r"^[A-Za-z][A-Za-z0-9_]*$")
_TYPES = frozenset({"string", "number", "enum"})
_SCOPES = frozenset({"document", "sheet", "region", "set", "parent"})
_UNIT = re.compile(r"(?i)\b(square\s*feet|sq\.?\s*ft\.?|sqft|s\.f\.|sf|acres?|ac)\b\.?")
_EDGE_PUNCT = re.compile(r"^[\s,;:]+|[\s,;:]+$")


class ExtractionManifestError(ValueError):
    """The extraction manifest is missing a required field or uses a reserved name."""


@dataclass(frozen=True)
class FieldLocation:
    """Optional page and box for a field. Missing pieces stay unset."""

    block_id: str | None = None
    kind: str | None = None
    page_number: int | None = None
    bbox: tuple[float, float, float, float] | None = None
    page_width: float | None = None
    page_height: float | None = None

    def as_dict(self) -> dict[str, Any]:
        payload: dict[str, Any] = {}
        if self.block_id:
            payload["block_id"] = self.block_id
        if self.kind:
            payload["kind"] = self.kind
        if self.page_number is not None:
            payload["page_number"] = self.page_number
        if self.bbox is not None:
            payload["bbox"] = list(self.bbox)
        if self.page_width is not None:
            payload["page_width"] = self.page_width
        if self.page_height is not None:
            payload["page_height"] = self.page_height
        return payload


@dataclass(frozen=True)
class ExtractionAttribute:
    name: str
    type: str
    hint: str
    scope: str
    embed: bool = False
    values: tuple[str, ...] = ()
    crop: bool = False
    layout: bool = False
    location: FieldLocation | None = None


@dataclass(frozen=True)
class ExtractionRegion:
    """Compatibility view of a field that was declared as a layout region."""

    name: str
    hint: str
    crop: bool = False


@dataclass(frozen=True)
class ExtractionManifest:
    id: str
    version: int
    attributes: tuple[ExtractionAttribute, ...]

    @property
    def regions(self) -> tuple[ExtractionRegion, ...]:
        """Layout fields from a legacy ``regions`` list, as the old type."""
        return tuple(
            ExtractionRegion(item.name, item.hint, item.crop)
            for item in self.attributes
            if item.layout
        )

    def as_dict(self) -> dict[str, Any]:
        attributes: list[dict[str, Any]] = []
        for item in self.attributes:
            card: dict[str, Any] = {
                "name": item.name,
                "type": item.type,
                "hint": item.hint,
                "scope": item.scope,
                "embed": item.embed,
            }
            if item.values:
                card["values"] = list(item.values)
            if item.crop:
                card["crop"] = True
            if item.layout:
                card["layout"] = True
            if item.location is not None:
                location = item.location.as_dict()
                if location:
                    card["location"] = location
            attributes.append(card)
        return {
            "id": self.id,
            "version": self.version,
            "attributes": attributes,
        }

    def content_hash(self) -> str:
        """Hash of the fields and hints, ignoring ``version`` so a bump is explicit."""
        payload = self.as_dict()
        payload.pop("version", None)
        encoded = json.dumps(payload, sort_keys=True, separators=(",", ":"))
        return hashlib.sha256(encoded.encode("utf-8")).hexdigest()


def _reserved(name: str) -> bool:
    from .convert import _is_reserved_metadata_key

    return _is_reserved_metadata_key(name)


def _optional_number(raw: Any, label: str) -> float | None:
    if raw is None or raw == "":
        return None
    if isinstance(raw, bool) or not isinstance(raw, (int, float)):
        raise ExtractionManifestError(f"{label} must be a number")
    return float(raw)


def _field_location(raw: Any, label: str) -> FieldLocation | None:
    """Read optional location from a field or a legacy region object."""
    if raw is None:
        return None
    if not isinstance(raw, Mapping):
        raise ExtractionManifestError(f"{label} location must be an object")
    block_id = str(raw.get("block_id") or "").strip() or None
    kind = str(raw.get("kind") or "").strip() or None
    page = raw.get("page_number")
    page_number: int | None
    if page is None or page == "":
        page_number = None
    elif isinstance(page, bool) or not isinstance(page, int):
        raise ExtractionManifestError(f"{label} page_number must be an integer")
    else:
        page_number = page
    bbox_raw = raw.get("bbox")
    bbox: tuple[float, float, float, float] | None = None
    if bbox_raw is not None:
        if not isinstance(bbox_raw, list) or len(bbox_raw) != 4:
            raise ExtractionManifestError(f"{label} bbox must be four numbers")
        coords: list[float] = []
        for item in bbox_raw:
            number = _optional_number(item, f"{label} bbox")
            if number is None:
                raise ExtractionManifestError(f"{label} bbox must be four numbers")
            coords.append(number)
        bbox = (coords[0], coords[1], coords[2], coords[3])
    page_width = _optional_number(raw.get("page_width"), f"{label} page_width")
    page_height = _optional_number(raw.get("page_height"), f"{label} page_height")
    location = FieldLocation(block_id, kind, page_number, bbox, page_width, page_height)
    if not location.as_dict():
        return None
    return location


def _attribute(raw: Any, seen: set[str]) -> ExtractionAttribute:
    if not isinstance(raw, Mapping):
        raise ExtractionManifestError("each attribute must be an object")
    name = str(raw.get("name") or "").strip()
    if not _NAME.match(name):
        raise ExtractionManifestError(
            f"attribute name {name!r} must start with a letter and use letters, digits, or _"
        )
    if name in seen:
        raise ExtractionManifestError(f"duplicate attribute name {name!r}")
    if _reserved(name):
        raise ExtractionManifestError(f"attribute name {name!r} is reserved")
    seen.add(name)
    kind = str(raw.get("type") or "").strip().lower()
    if kind not in _TYPES:
        raise ExtractionManifestError(f"attribute {name!r} type must be string, number, or enum")
    scope = str(raw.get("scope") or "set").strip().lower()
    if scope not in _SCOPES:
        raise ExtractionManifestError(
            f"attribute {name!r} scope must be document, sheet, region, or set"
        )
    hint = str(raw.get("hint") or "").strip()
    if not hint:
        raise ExtractionManifestError(f"attribute {name!r} needs a hint")
    values_raw = raw.get("values") or []
    if values_raw and not isinstance(values_raw, list):
        raise ExtractionManifestError(f"attribute {name!r} values must be a list")
    values = tuple(str(item).strip() for item in values_raw if str(item).strip())
    if kind == "enum" and not values:
        raise ExtractionManifestError(f"attribute {name!r} needs enum values")
    embed = raw.get("embed", False)
    if not isinstance(embed, bool):
        raise ExtractionManifestError(f"attribute {name!r} embed must be true or false")
    crop = raw.get("crop", False)
    if not isinstance(crop, bool):
        raise ExtractionManifestError(f"attribute {name!r} crop must be true or false")
    layout = raw.get("layout", False)
    if not isinstance(layout, bool):
        raise ExtractionManifestError(f"attribute {name!r} layout must be true or false")
    location_raw = raw.get("location")
    if location_raw is None and any(
        key in raw for key in ("block_id", "page_number", "bbox", "page_width", "page_height")
    ):
        location_raw = raw
    location = _field_location(location_raw, f"attribute {name!r}")
    return ExtractionAttribute(name, kind, hint, scope, embed, values, crop, layout, location)


def _region_as_attribute(raw: Any, seen: set[str]) -> ExtractionAttribute:
    """Read a legacy region declaration as a field with optional location."""
    if not isinstance(raw, Mapping):
        raise ExtractionManifestError("each region must be an object")
    name = str(raw.get("name") or "").strip()
    if not _NAME.match(name):
        raise ExtractionManifestError(
            f"region name {name!r} must start with a letter and use letters, digits, or _"
        )
    if name in seen:
        raise ExtractionManifestError(f"duplicate field name {name!r}")
    seen.add(name)
    hint = str(raw.get("hint") or "").strip()
    if not hint:
        raise ExtractionManifestError(f"field {name!r} needs a hint")
    crop = raw.get("crop", False)
    if not isinstance(crop, bool):
        raise ExtractionManifestError(f"field {name!r} crop must be true or false")
    location = _field_location(raw, f"field {name!r}")
    return ExtractionAttribute(
        name,
        "string",
        hint,
        "region",
        False,
        (),
        crop,
        True,
        location,
    )


def is_json_schema_document(payload: Any) -> bool:
    """True when ``payload`` is a JSON Schema document the pipeline interprets."""
    document = _manifest_payload(payload) if isinstance(payload, str) else payload
    return isinstance(document, Mapping) and isinstance(document.get("$schema"), str)


def leaves_extraction_to_pipeline(payload: Any) -> bool:
    """True when the pipeline, not the core validator, owns this inputs document.

    A JSON Schema is the form. A ``settings`` plus ``extract`` object is the
    filled-in form. Both pass through to the pipeline that declared them.
    """
    document = _manifest_payload(payload) if isinstance(payload, str) else payload
    if not isinstance(document, Mapping):
        return False
    if isinstance(document.get("$schema"), str):
        return True
    return isinstance(document.get("settings"), Mapping) and isinstance(
        document.get("extract"), Mapping
    )


def _manifest_payload(payload: Any) -> Any:
    """Accept a mapping, a JSON object string, or a path to a JSON config."""
    if not isinstance(payload, str):
        return payload
    text = payload.strip()
    if text.startswith("{"):
        try:
            return json.loads(text)
        except json.JSONDecodeError as exc:
            raise ExtractionManifestError("extraction manifest JSON could not be read") from exc
    path = Path(text)
    try:
        raw = path.read_text(encoding="utf-8")
    except OSError as exc:
        raise ExtractionManifestError(
            "extraction_manifest must be an object or a path to a JSON config"
        ) from exc
    try:
        return json.loads(raw)
    except json.JSONDecodeError as exc:
        raise ExtractionManifestError("extraction manifest JSON could not be read") from exc


def validate_extraction_manifest(
    payload: Any,
    *,
    require_attributes: bool = False,
    require_regions: bool = False,
) -> ExtractionManifest:
    """Return a manifest or raise :class:`ExtractionManifestError`."""
    payload = _manifest_payload(payload)
    if not isinstance(payload, Mapping):
        raise ExtractionManifestError("extraction manifest must be an object")
    manifest_id = str(payload.get("id") or "").strip()
    if not _NAME.match(manifest_id):
        raise ExtractionManifestError("manifest id must start with a letter")
    version = payload.get("version", 1)
    if isinstance(version, bool) or not isinstance(version, int) or version < 1:
        raise ExtractionManifestError("manifest version must be an integer >= 1")
    raw_attributes = payload.get("attributes")
    raw_regions = payload.get("regions")
    if raw_attributes is None:
        raw_attributes = []
    if raw_regions is None:
        raw_regions = []
    if not isinstance(raw_attributes, list):
        raise ExtractionManifestError("manifest attributes must be a list")
    if not isinstance(raw_regions, list):
        raise ExtractionManifestError("manifest regions must be a list")
    if require_attributes and not raw_attributes:
        raise ExtractionManifestError("manifest needs an attributes list")
    seen: set[str] = set()
    attributes = [_attribute(item, seen) for item in raw_attributes]
    attributes.extend(_region_as_attribute(item, seen) for item in raw_regions)
    if require_regions and not any(item.layout or item.location is not None for item in attributes):
        raise ExtractionManifestError("manifest needs a field with location")
    if not attributes:
        raise ExtractionManifestError("manifest needs at least one field")
    return ExtractionManifest(manifest_id, version, tuple(attributes))


def manifest_from_options(
    options: Mapping[str, Any] | None,
    *,
    require_attributes: bool = False,
    require_regions: bool = False,
) -> ExtractionManifest | None:
    """Validate ``extraction_manifest`` when a caller passed one."""
    if not options or EXTRACTION_OPTION_KEY not in options:
        return None
    return validate_extraction_manifest(
        options.get(EXTRACTION_OPTION_KEY),
        require_attributes=require_attributes,
        require_regions=require_regions,
    )


def pop_extraction_manifest(
    options: dict[str, Any],
    *,
    require_attributes: bool = False,
    require_regions: bool = False,
) -> ExtractionManifest | None:
    """Remove and validate the manifest so pipeline option parsers ignore it."""
    if EXTRACTION_OPTION_KEY not in options:
        return None
    payload = options.pop(EXTRACTION_OPTION_KEY)
    return validate_extraction_manifest(
        payload,
        require_attributes=require_attributes,
        require_regions=require_regions,
    )


def coerce_number(value: Any) -> int | float | None:
    """Parse a model number, dropping commas and unit words. Unparseable values are ``None``."""
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, float):
        return value
    text = _UNIT.sub(" ", str(value or ""))
    text = text.replace(",", "")
    match = re.search(r"-?\d+(?:\.\d+)?", text)
    if not match:
        return None
    token = match.group(0)
    if "." in token:
        return float(token)
    return int(token)


def normalize_string(value: Any) -> str:
    """Trim a model string and drop stray edge punctuation."""
    text = " ".join(str(value or "").split())
    return _EDGE_PUNCT.sub("", text).strip()


def _embed_shown(value: Any) -> str:
    if value is None or value == "":
        return ""
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return str(value)
    if isinstance(value, str):
        return value.strip()
    if isinstance(value, list):
        parts = [_embed_shown(item) for item in value]
        return ", ".join(part for part in parts if part)
    return ""


def compose_embedding_text(
    chunk: Any,
    *,
    archive_metadata: Mapping[str, Any] | None = None,
    user_manifest: Mapping[str, Any] | None = None,
) -> str:
    """Build the text sent to the embedder, folding in ``embed: true`` fields.

    Starts from ``chunk.embedding_text`` when the pipeline already wrote one,
    otherwise ``chunk.text``. Each embedded field is appended as ``name: value``
    only when that line is not already in the text, so a plugin that folded the
    field in itself is not duplicated.
    """
    provided = getattr(chunk, "embedding_text", None)
    base = str(chunk.text if provided is None else provided or "")
    text = base
    if not isinstance(user_manifest, Mapping):
        return text
    fields = user_manifest.get("fields")
    if not isinstance(fields, list):
        return text
    header = archive_metadata if isinstance(archive_metadata, Mapping) else {}
    document = header.get("document")
    if not isinstance(document, Mapping):
        document = {}
    chunk_metadata = getattr(chunk, "metadata", None)
    if not isinstance(chunk_metadata, Mapping):
        chunk_metadata = {}
    for card in fields:
        if not isinstance(card, Mapping) or card.get("embed") is not True:
            continue
        name = str(card.get("name") or "").strip()
        if not name:
            continue
        scope = str(card.get("scope") or "document").strip().lower()
        if scope in {"document", "set", "parent"}:
            raw = header.get(name, document.get(name))
        else:
            raw = chunk_metadata.get(name)
        shown = _embed_shown(raw)
        if not shown:
            continue
        piece = f"{name}: {shown}"
        if piece in text:
            continue
        text = f"{text}\n{piece}" if text else piece
    return text


def embedding_preview(
    manifest: ExtractionManifest,
    values: Mapping[str, Any],
    *,
    region_name: str = "",
    raw_text: str = "",
    description_text: str = "",
) -> dict[str, Any]:
    """Show which attributes stay metadata-only and the text that would be embedded."""
    fields = []
    pieces = [part for part in (raw_text.strip(), description_text.strip()) if part]
    region = next((item for item in manifest.regions if item.name == region_name), None)
    if region is not None:
        phrase = " ".join(region.hint.split())
        if phrase and phrase not in "\n".join(pieces):
            pieces.append(phrase)
    for attribute in manifest.attributes:
        if attribute.scope != "set":
            continue
        raw = values.get(attribute.name)
        shown = "" if raw is None else str(raw)
        metadata_only = not attribute.embed
        fields.append(
            {
                "name": attribute.name,
                "value": raw,
                "embed": attribute.embed,
                "metadata_only": metadata_only,
            }
        )
        if attribute.embed and shown:
            piece = f"{attribute.name}: {shown}"
            if piece not in pieces:
                pieces.append(piece)
    return {
        "attributes": fields,
        "region_phrase": region.hint if region else "",
        "embedding_text": "\n".join(pieces),
    }


def _card_scope(scope: str) -> str:
    if scope in {"set", "parent"}:
        return "document"
    return scope


def field_cards_document(manifest: ExtractionManifest | Mapping[str, Any]) -> dict[str, Any]:
    """Field cards stored on each archive as ``archive_metadata["user_manifest"]``.

    The shape matches a vision field card: name, kind, scope, embed, and hint.
    A field may also carry ``crop`` and ``location`` (page, bbox, page size).
    A legacy ``regions`` list on a mapping is folded into those fields.
    ``set`` and ``parent`` scopes are stored as ``document``.
    """
    if isinstance(manifest, ExtractionManifest):
        attributes: list[Any] = list(manifest.attributes)
    else:
        raw = manifest.get("attributes") or manifest.get("fields") or []
        attributes = list(raw) if isinstance(raw, list) else []
    fields: list[dict[str, Any]] = []
    for item in attributes:
        location: dict[str, Any] | None = None
        crop = False
        if isinstance(item, ExtractionAttribute):
            name, kind, scope, embed, hint = (
                item.name,
                item.type,
                item.scope,
                item.embed,
                item.hint,
            )
            values: Any = list(item.values)
            title = ""
            crop = item.crop
            if item.location is not None:
                location = item.location.as_dict() or None
        elif isinstance(item, Mapping):
            name = str(item.get("name") or "").strip()
            kind = str(item.get("kind") or item.get("type") or "string").strip()
            scope = str(item.get("scope") or "document").strip()
            embed = bool(item.get("embed", False))
            hint = str(item.get("hint") or "")
            values = item.get("values") or []
            title = str(item.get("title") or "")
            crop = item.get("crop") is True
            raw_location = item.get("location")
            if isinstance(raw_location, Mapping):
                location = {
                    key: raw_location[key]
                    for key in (
                        "block_id",
                        "kind",
                        "page_number",
                        "bbox",
                        "page_width",
                        "page_height",
                    )
                    if raw_location.get(key) not in (None, "")
                } or None
        else:
            continue
        if not name:
            continue
        card: dict[str, Any] = {
            "name": name,
            "kind": kind,
            "scope": _card_scope(scope),
            "embed": embed,
            "hint": hint,
        }
        if title:
            card["title"] = title
        if values:
            card["values"] = list(values)
        if crop:
            card["crop"] = True
        if location:
            card["location"] = location
        fields.append(card)
    if isinstance(manifest, Mapping):
        existing = {card["name"] for card in fields}
        for region in manifest.get("regions") or []:
            if not isinstance(region, Mapping):
                continue
            try:
                folded = _region_as_attribute(region, set(existing))
            except ExtractionManifestError:
                continue
            existing.add(folded.name)
            folded_cards = field_cards_document(ExtractionManifest("folded", 1, (folded,)))
            fields.extend(folded_cards["fields"])
    return {"fields": fields}


def fields_from_region_records(records: list[Any] | None) -> list[dict[str, Any]]:
    """Project stored chunk ``regions`` arrays onto fields with location.

    Existing archives keep ``regions`` on chunk metadata. Callers that present
    extraction fields use this view instead of a separate region bucket.
    """
    grouped: dict[str, list[dict[str, Any]]] = {}
    for metadata in records or []:
        if not isinstance(metadata, Mapping):
            continue
        regions = metadata.get("regions")
        if not isinstance(regions, list):
            continue
        for region in regions:
            if not isinstance(region, Mapping):
                continue
            try:
                location = _field_location(region, "stored region")
            except ExtractionManifestError:
                location = None
            payload = location.as_dict() if location is not None else {}
            name = str(payload.get("kind") or "region")
            grouped.setdefault(name, []).append(payload)
    fields: list[dict[str, Any]] = []
    for name in sorted(grouped):
        locations = [item for item in grouped[name] if item]
        field: dict[str, Any] = {
            "name": name,
            "type": "string",
            "origin": "default",
            "present": True,
            "count": len(grouped[name]),
        }
        if locations:
            field["location"] = locations[0]
        if len(locations) > 1:
            field["locations"] = locations
        fields.append(field)
    return fields
