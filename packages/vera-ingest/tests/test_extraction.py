"""Extraction manifest validation and library config identity."""

import json
from pathlib import Path

import pytest

from vera_doc.library import read_manifest
from vera_ingest import (
    ExtractionTemplate,
    PipelineCapabilities,
    PipelineDescriptor,
    convert,
    preview_ingest_extraction,
    register_ingest_pipeline,
    reset_ingest_pipeline_registry,
)
from vera_ingest.extraction import (
    ExtractionManifestError,
    coerce_number,
    normalize_string,
    validate_extraction_manifest,
)
from vera_ingest.library import (
    _PipelineResolver,
    _stored_extraction_identity,
    init_library,
    library_pipelines,
    save_extraction_config,
)


def _manifest() -> dict:
    return {
        "id": "construction",
        "version": 1,
        "attributes": [
            {
                "name": "city",
                "type": "string",
                "scope": "set",
                "embed": False,
                "hint": "City of the site.",
            }
        ],
        "regions": [{"name": "table", "hint": "A table.", "crop": False}],
    }


def test_manifest_rejects_reserved_and_duplicate_names():
    payload = _manifest()
    payload["attributes"].append(
        {"name": "regions", "type": "string", "scope": "set", "embed": False, "hint": "nope"}
    )
    with pytest.raises(ExtractionManifestError, match="reserved"):
        validate_extraction_manifest(payload)
    payload = _manifest()
    payload["attributes"].append(dict(payload["attributes"][0]))
    with pytest.raises(ExtractionManifestError, match="duplicate"):
        validate_extraction_manifest(payload)


def test_manifest_loads_from_a_json_file(tmp_path: Path):
    path = tmp_path / "construction.json"
    path.write_text(json.dumps(_manifest()), encoding="utf-8")
    loaded = validate_extraction_manifest(str(path))
    assert loaded.id == "construction"
    assert loaded.attributes[0].name == "city"


def test_number_and_string_coercion():
    assert coerce_number("142,500 SF") == 142500
    assert coerce_number("2.45 acres") == 2.45
    assert coerce_number("none") is None
    assert normalize_string("  Peachtree City, ") == "Peachtree City"


def test_legacy_regions_become_fields_with_location():
    loaded = validate_extraction_manifest(
        {
            "id": "site",
            "version": 1,
            "regions": [
                {
                    "name": "title_block",
                    "hint": "Title block.",
                    "crop": True,
                    "page_number": 1,
                    "bbox": [0, 0, 10, 20],
                    "page_width": 612,
                    "page_height": 792,
                    "block_id": "block_000001",
                }
            ],
        }
    )
    assert loaded.regions[0].name == "title_block"
    field = loaded.attributes[0]
    assert field.layout is True
    assert field.scope == "region"
    assert field.location is not None
    assert field.location.page_number == 1
    assert field.location.bbox == (0.0, 0.0, 10.0, 20.0)
    stored = loaded.as_dict()
    assert "regions" not in stored
    again = validate_extraction_manifest(stored)
    assert again.attributes[0].location == field.location
    assert again.regions[0].crop is True


def test_manifest_allows_fields_only_unless_regions_are_required():
    fields_only = {
        "id": "contracts",
        "version": 1,
        "attributes": [
            {
                "name": "counterparty",
                "type": "string",
                "scope": "set",
                "embed": False,
                "hint": "Other party on the agreement.",
            }
        ],
    }
    loaded = validate_extraction_manifest(fields_only)
    assert loaded.id == "contracts"
    assert loaded.regions == ()
    with pytest.raises(ExtractionManifestError, match="location"):
        validate_extraction_manifest(fields_only, require_regions=True)
    with pytest.raises(ExtractionManifestError, match="at least one field"):
        validate_extraction_manifest({"id": "empty", "version": 1, "attributes": [], "regions": []})


def test_descriptor_round_trips_extraction_capabilities_and_templates():
    descriptor = PipelineDescriptor(
        provider="contracts",
        variant="",
        spec="contracts",
        label="Contracts",
        capabilities=PipelineCapabilities(
            extraction_supported=True,
            extraction_regions_supported=False,
            extraction_preview_supported=True,
        ),
        extraction_templates=(
            ExtractionTemplate(
                id="msa",
                label="Master services agreement",
                description="Standard commercial fields.",
                manifest=_manifest(),
            ),
        ),
    )
    rebuilt = PipelineDescriptor.from_dict(descriptor.as_dict())
    assert rebuilt == descriptor


def test_preview_ingest_extraction_dispatches_to_registered_plugin():
    reset_ingest_pipeline_registry()
    try:

        def fake_pipeline(_source_path, _options):
            raise AssertionError("not called")

        def fake_preview(source_path, *, page_number=1, manifest=None, pipeline_options=None):
            return {
                "ok": True,
                "path": source_path,
                "page_number": page_number,
                "manifest_id": manifest["id"] if manifest else "",
                "options": pipeline_options,
            }

        fake_pipeline.preview_extraction = fake_preview
        register_ingest_pipeline("contracts", lambda _variant: fake_pipeline, replace=True)
        result = preview_ingest_extraction(
            "contracts",
            "agreement.pdf",
            page_number=2,
            manifest=_manifest(),
            pipeline_options={"temperature": 0},
        )
        assert result == {
            "ok": True,
            "path": "agreement.pdf",
            "page_number": 2,
            "manifest_id": "construction",
            "options": {"temperature": 0},
        }
    finally:
        reset_ingest_pipeline_registry()


def test_saved_config_changes_the_pipeline_key_and_options(tmp_path: Path):
    init_library(str(tmp_path))
    save_extraction_config(
        str(tmp_path), _manifest(), folder="Plans", parser="contracts", assign=True
    )
    manifest = read_manifest(tmp_path)
    resolver = _PipelineResolver(manifest)
    parser, options = resolver.resolve("Plans/site.pdf")
    assert parser == "contracts"
    assert options["extraction_manifest"]["id"] == "construction"
    assert resolver.extraction_identity("Plans/site.pdf") == "construction@1"
    assert "construction@1" in resolver.wanted_key("Plans/site.pdf")
    listed = library_pipelines(str(tmp_path))
    assert listed["extraction_configs"][0]["id"] == "construction"

    changed = _manifest()
    changed["attributes"][0]["hint"] = "City or town of the site."
    saved = save_extraction_config(
        str(tmp_path), changed, folder="Plans", parser="contracts", assign=True
    )
    assert saved["config"]["version"] == 2

    source = tmp_path / "notes.md"
    source.write_text("# Site\n\nPeachtree City acreage.\n", encoding="utf-8")
    archive = tmp_path / "notes.md.vera"
    convert(
        str(source),
        str(archive),
        model="hashing",
        metadata={"extraction_id": "construction", "extraction_version": 1},
    )
    assert _stored_extraction_identity(archive) == "construction@1"
    resolver = _PipelineResolver(read_manifest(tmp_path))
    wanted = resolver.wanted_key("Plans/site.pdf")
    recorded = resolver.key(
        "contracts",
        "Plans/site.pdf",
        identity=_stored_extraction_identity(archive),
    )
    assert wanted.endswith("construction@2")
    assert recorded.endswith("construction@1")
    assert wanted != recorded
