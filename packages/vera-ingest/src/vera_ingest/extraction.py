"""Versioned extraction manifests shared by ingest plugins and libraries.

A manifest lists attribute fields and layout region types. Convert validates
it before a pipeline runs, including when that pipeline executes in a
separate Python environment: the mapping travels on
``pipeline_options["extraction_manifest"]``.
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
_UNIT = re.compile(
    r"(?i)\b(square\s*feet|sq\.?\s*ft\.?|sqft|s\.f\.|sf|acres?|ac)\b\.?"
)
_EDGE_PUNCT = re.compile(r"^[\s,;:]+|[\s,;:]+$")


class ExtractionManifestError(ValueError):
    """The extraction manifest is missing a required field or uses a reserved name."""


@dataclass(frozen=True)
class ExtractionAttribute:
    name: str
    type: str
    hint: str
    scope: str
    embed: bool = False
    values: tuple[str, ...] = ()


@dataclass(frozen=True)
class ExtractionRegion:
    name: str
    hint: str
    crop: bool = False


@dataclass(frozen=True)
class ExtractionManifest:
    id: str
    version: int
    attributes: tuple[ExtractionAttribute, ...]
    regions: tuple[ExtractionRegion, ...]

    def as_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "version": self.version,
            "attributes": [
                {
                    "name": item.name,
                    "type": item.type,
                    "hint": item.hint,
                    "scope": item.scope,
                    "embed": item.embed,
                    **({"values": list(item.values)} if item.values else {}),
                }
                for item in self.attributes
            ],
            "regions": [
                {"name": item.name, "hint": item.hint, "crop": item.crop}
                for item in self.regions
            ],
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
    return ExtractionAttribute(name, kind, hint, scope, embed, values)


def _region(raw: Any, seen: set[str]) -> ExtractionRegion:
    if not isinstance(raw, Mapping):
        raise ExtractionManifestError("each region must be an object")
    name = str(raw.get("name") or "").strip()
    if not _NAME.match(name):
        raise ExtractionManifestError(
            f"region name {name!r} must start with a letter and use letters, digits, or _"
        )
    if name in seen:
        raise ExtractionManifestError(f"duplicate region name {name!r}")
    seen.add(name)
    hint = str(raw.get("hint") or "").strip()
    if not hint:
        raise ExtractionManifestError(f"region {name!r} needs a hint")
    crop = raw.get("crop", False)
    if not isinstance(crop, bool):
        raise ExtractionManifestError(f"region {name!r} crop must be true or false")
    return ExtractionRegion(name, hint, crop)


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
    return isinstance(document.get("settings"), Mapping) and isinstance(document.get("extract"), Mapping)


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
    if require_regions and not raw_regions:
        raise ExtractionManifestError("manifest needs a regions list")
    if not raw_attributes and not raw_regions:
        raise ExtractionManifestError("manifest needs at least one attribute or region")
    seen_attributes: set[str] = set()
    attributes = tuple(_attribute(item, seen_attributes) for item in raw_attributes)
    seen_regions: set[str] = set()
    regions = tuple(_region(item, seen_regions) for item in raw_regions)
    return ExtractionManifest(manifest_id, version, attributes, regions)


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
    """Field cards stored on each archive as ``archive_metadata["metadata_map"]``.

    The shape matches a plansheet field card: name, kind, scope, embed, and hint.
    ``set`` and ``parent`` scopes are stored as ``document``.
    """
    if isinstance(manifest, ExtractionManifest):
        attributes: list[Any] = list(manifest.attributes)
    else:
        raw = manifest.get("attributes") or manifest.get("fields") or []
        attributes = list(raw) if isinstance(raw, list) else []
    fields: list[dict[str, Any]] = []
    for item in attributes:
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
        elif isinstance(item, Mapping):
            name = str(item.get("name") or "").strip()
            kind = str(item.get("kind") or item.get("type") or "string").strip()
            scope = str(item.get("scope") or "document").strip()
            embed = bool(item.get("embed", False))
            hint = str(item.get("hint") or "")
            values = item.get("values") or []
            title = str(item.get("title") or "")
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
        fields.append(card)
    return {"fields": fields}
