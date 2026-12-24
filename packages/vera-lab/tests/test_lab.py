"""Tests for vera-lab lint, stats, report payload, and archive round-trip."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from helpers.pdfs import make_structured_pdf
from vera_ingest import convert
from vera_ingest.types import IngestBlock, IngestChunk, IngestResult, ParsedPage
from vera_lab.archive import load_archive_document
from vera_lab.cli import main as lab_main
from vera_lab.lint import lint_document, lint_ingest_result
from vera_lab.model import LabBlock, LabChunk, LabDocument, LabPage, lab_document_from_ingest_result
from vera_lab.report import build_report
from vera_lab.run import load_live_document, validate_pipeline_options
from vera_lab.schema import (
    FORMAT_HEADER_KEYS,
    SCHEMA_EDGES,
    VIEWER_BLOCKS_FIELDS,
    VIEWER_PAGES_FIELDS,
    build_key_schema,
)
from vera_lab.stats import compute_stats


def _minimal_result(**overrides) -> IngestResult:
    pages = overrides.pop(
        "pages",
        [ParsedPage(page_number=1, width=612.0, height=792.0, text="Hello")],
    )
    blocks = overrides.pop(
        "blocks",
        [
            IngestBlock(
                block_id="block_000001",
                page_number=1,
                block_type="paragraph",
                text="Hello",
                bbox=(72.0, 72.0, 200.0, 100.0),
            )
        ],
    )
    chunks = overrides.pop(
        "chunks",
        [
            IngestChunk(
                chunk_id="chunk_000001",
                text="Hello",
                page_start=1,
                page_end=1,
                heading_path="",
                token_count=1,
                block_ids=["block_000001"],
            )
        ],
    )
    return IngestResult(
        pages=pages,
        blocks=blocks,
        chunks=chunks,
        parser_name=overrides.pop("parser_name", "test"),
        parser_version=overrides.pop("parser_version", "0.0"),
        chunking_strategy=overrides.pop("chunking_strategy", "test"),
        diagnostics=overrides.pop("diagnostics", {}),
    )


def test_lint_ingest_result_reports_all_convert_invariants():
    result = _minimal_result(
        blocks=[
            IngestBlock(block_id="", page_number=1, block_type="paragraph", text="a"),
            IngestBlock(block_id="dup", page_number=1, block_type="paragraph", text="b"),
            IngestBlock(block_id="dup", page_number=1, block_type="paragraph", text="c"),
        ],
        chunks=[
            IngestChunk(
                chunk_id="",
                text="x",
                page_start=1,
                page_end=1,
                heading_path="",
                token_count=1,
                block_ids=["missing"],
            ),
            IngestChunk(
                chunk_id="same",
                text="   ",
                page_start=1,
                page_end=1,
                heading_path="",
                token_count=0,
                block_ids=["dup"],
            ),
            IngestChunk(
                chunk_id="same",
                text="ok",
                page_start=1,
                page_end=1,
                heading_path="",
                token_count=1,
                block_ids=["dup"],
            ),
        ],
    )
    codes = {issue.code for issue in lint_ingest_result(result)}
    assert "empty_block_id" in codes
    assert "duplicate_block_id" in codes
    assert "empty_chunk_id" in codes
    assert "duplicate_chunk_id" in codes
    assert "unknown_block_ids" in codes
    assert "empty_chunk_text" in codes


def test_lint_ingest_result_parity_with_convert_validator():
    """When convert would raise, lab reports a matching error code/message fragment."""
    from vera_ingest.convert import _validate_ingest_result

    bad = _minimal_result(
        chunks=[
            IngestChunk(
                chunk_id="chunk_000001",
                text="",
                page_start=1,
                page_end=1,
                heading_path="",
                token_count=0,
                block_ids=["block_000001"],
            )
        ]
    )
    with pytest.raises(ValueError, match="no readable text"):
        _validate_ingest_result(bad)
    issues = lint_ingest_result(bad)
    assert any(issue.code == "empty_chunk_text" for issue in issues)


def test_layout_lint_rules_fire_on_seeded_violations():
    document = LabDocument(
        source_path="x.pdf",
        source_bytes=b"%PDF",
        pages=[
            LabPage(page_number=1, width=612.0, height=792.0, text=""),
            LabPage(page_number=2, width=612.0, height=792.0, text=""),
        ],
        blocks=[
            LabBlock(
                block_id="img1",
                page_number=1,
                block_type="image",
                text="",
                bbox=[10.0, 10.0, 50.0, 50.0],
                has_image=True,
            ),
            LabBlock(
                block_id="para1",
                page_number=1,
                block_type="paragraph",
                text="orphan",
                bbox=None,
            ),
            LabBlock(
                block_id="table1",
                page_number=1,
                block_type="table",
                text="| a |",
                bbox=[0.0, 0.0, 0.0, 10.0],
            ),
            LabBlock(
                block_id="cap1",
                page_number=2,
                block_type="caption",
                text="Figure 1",
                bbox=[60.0, 60.0, 100.0, 80.0],
            ),
            LabBlock(
                block_id="linked",
                page_number=1,
                block_type="paragraph",
                text="covered but no bbox",
                bbox=None,
            ),
            LabBlock(
                block_id="ov1",
                page_number=1,
                block_type="paragraph",
                text="a",
                bbox=[200.0, 200.0, 300.0, 300.0],
            ),
            LabBlock(
                block_id="ov2",
                page_number=1,
                block_type="paragraph",
                text="b",
                bbox=[205.0, 205.0, 295.0, 295.0],
            ),
        ],
        chunks=[
            LabChunk(
                chunk_id="c1",
                text="covered but no bbox",
                page_start=1,
                page_end=2,
                heading_path="",
                token_count=4,
                block_ids=["linked", "ov1", "ov2"],
            )
        ],
        figures=[],
    )
    codes = {issue.code for issue in lint_document(document)}
    assert "unlinked_image_block" in codes
    assert "uncovered_block" in codes
    assert "orphan_table_text" in codes
    assert "caption_without_figure" in codes
    assert "cross_page_chunk" in codes
    assert "missing_bbox" in codes
    assert "degenerate_bbox" in codes
    assert "overlapping_bboxes" in codes


def test_stats_token_histogram_and_counts():
    document = LabDocument(
        source_path="x.pdf",
        source_bytes=b"%PDF",
        pages=[LabPage(page_number=1, width=1.0, height=1.0, text="")],
        blocks=[
            LabBlock(block_id="b1", page_number=1, block_type="paragraph", text="a"),
            LabBlock(block_id="b2", page_number=1, block_type="heading", text="H"),
        ],
        chunks=[
            LabChunk(
                chunk_id="c1",
                text="one two",
                page_start=1,
                page_end=1,
                heading_path="",
                token_count=10,
                block_ids=["b1"],
            ),
            LabChunk(
                chunk_id="c2",
                text="three",
                page_start=1,
                page_end=1,
                heading_path="",
                token_count=60,
                block_ids=["b1", "b2"],
            ),
        ],
        figures=[],
    )
    stats = compute_stats(document)
    assert stats["block_count"] == 2
    assert stats["table_block_count"] == 0
    assert stats["chunk_count"] == 2
    assert stats["blocks_by_type"] == {"heading": 1, "paragraph": 1}
    assert stats["token_count"]["min"] == 10
    assert stats["token_count"]["max"] == 60
    assert stats["token_count"]["median"] == 35.0
    assert stats["chunk_block_linkage"]["single_block"] == 1
    assert stats["chunk_block_linkage"]["multi_block"] == 1
    assert stats["token_count"]["histogram"]


def test_live_report_payload_keys(tmp_path: Path):
    pdf = make_structured_pdf(tmp_path / "sample.pdf")
    output = tmp_path / "report.html"
    build_report(pdf, output, parsers=["pymupdf"], dpi=72, max_pages=2)
    html = output.read_text(encoding="utf-8")
    assert "window.__VERA_LAB__" in html
    start = html.index("window.__VERA_LAB__ = ") + len("window.__VERA_LAB__ = ")
    end = html.index(";\n", start)
    payload = json.loads(html[start:end])
    assert "runs" in payload
    assert "selected_pages" in payload
    run = payload["runs"][0]
    assert set(run) >= {"label", "document", "issues", "stats", "rendered_pages"}
    document = run["document"]
    assert set(document) >= {
        "pages",
        "blocks",
        "chunks",
        "figures",
        "parser_name",
        "mode",
    }
    assert document["mode"] == "live"
    assert run["rendered_pages"]
    assert 'id="archive-nav"' in html
    assert 'data-layout="viewer"' in html
    assert 'id="inspector"' in html
    assert 'id="full-stage"' in html


def test_archive_round_trip(tmp_path: Path):
    pdf = make_structured_pdf(tmp_path / "sample.pdf")
    archive = tmp_path / "sample.vera"
    convert(str(pdf), str(archive), model="hashing", store_original=True, parser="pymupdf")
    document = load_archive_document(archive)
    assert document.mode == "archive"
    assert document.pages
    assert document.chunks
    assert document.source_bytes.startswith(b"%PDF")
    output = tmp_path / "archive.html"
    build_report(archive, output, dpi=72, max_pages=2)
    html = output.read_text(encoding="utf-8")
    assert output.is_file()
    assert 'id="archive"' in html
    assert 'id="pager"' in html
    start = html.index("window.__VERA_LAB__ = ") + len("window.__VERA_LAB__ = ")
    end = html.index(";\n", start)
    payload = json.loads(html[start:end])
    document = payload["runs"][0]["document"]
    archive_info = document["archive"]
    assert archive_info["default_embedding_model"]
    assert archive_info["parser_name"] == "pymupdf"
    assert archive_info["pages"] >= 1
    assert "metadata" in document["chunks"][0]
    schema = document["schema"]
    assert schema["format_keys"]["format_version"]
    assert schema["convert_keys"]["parser_name"] == "pymupdf"
    assert "page_start" in schema["base_chunk_keys"]
    assert "chunks" in schema["tables"]
    model = schema["model"]
    assert [node["id"] for node in model["nodes"]] == [
        "vera_metadata",
        "attachments",
        "chunks",
        "embeddings",
        "chunk_attachments",
        "chunks_fts",
    ]
    assert len(model["edges"]) == len(SCHEMA_EDGES) == 5
    nodes_by_id = {node["id"]: node for node in model["nodes"]}
    vera_fields = {f["name"]: f for f in nodes_by_id["vera_metadata"]["fields"]}
    assert set(vera_fields) == set(FORMAT_HEADER_KEYS)
    assert vera_fields["format_name"]["present"] is True
    assert vera_fields["format_version"]["value"] == schema["format_keys"]["format_version"]
    attachments_children = {c["id"]: c for c in nodes_by_id["attachments"]["children"]}
    assert attachments_children["viewer_pages"]["count"] == len(document["pages"])
    assert attachments_children["viewer_blocks"]["count"] == len(document["blocks"])
    assert nodes_by_id["chunks"]["count"] == len(document["chunks"])
    assert 'id="metadata-expand"' in html
    assert 'id="schema-expand"' in html


def test_key_schema_splits_format_convert_and_pipeline():
    schema = build_key_schema(
        header={
            "format_version": "0.2",
            "default_embedding_model": "hashing",
            "archive_metadata": "{}",
        },
        archive_metadata={
            "parser_name": "vision",
            "parser_version": "0.2.0",
            "source_file_name": "site.pdf",
            "company": "GRID",
            "ocr": {"ocr_engine": "tesseract"},
        },
        chunk_metadata=[
            {
                "page_start": 1,
                "page_end": 1,
                "record_type": "detail",
                "cd_sheet_number": "C100",
                "cd_description": "A long description that should not be tallied as a value.",
                "regions": [{"kind": "page_bbox", "page_number": 1, "bbox": [0, 0, 1, 1]}],
            },
            {
                "page_start": 2,
                "record_type": "sheet",
                "cd_sheet_number": "C000",
            },
        ],
    )
    assert "archive_metadata" not in schema["format_keys"]
    assert schema["format_keys"]["format_version"] == "0.2"
    assert schema["convert_keys"]["parser_name"] == "vision"
    assert schema["convert_keys"]["ocr"]["ocr_engine"] == "tesseract"
    assert schema["caller_keys"] == {"company": "GRID"}
    assert schema["pipeline"]["name"] == "vision"
    assert schema["base_chunk_keys"] == ["page_end", "page_start", "regions"]
    assert "kind" in schema["region_keys"]
    by_key = {item["key"]: item for item in schema["pipeline"]["keys"]}
    assert by_key["record_type"]["values"] == {"detail": 1, "sheet": 1}
    assert by_key["cd_sheet_number"]["values"]["C100"] == 1
    assert "values" not in by_key["cd_description"]
    assert by_key["cd_description"]["record_types"] == ["detail"]

    # Reconciled model tree shares one structure between Schema and Metadata.
    model = schema["model"]
    assert [node["id"] for node in model["nodes"]] == [
        "vera_metadata",
        "attachments",
        "chunks",
        "embeddings",
        "chunk_attachments",
        "chunks_fts",
    ]
    assert [edge["label"] for edge in model["edges"]] == [edge["label"] for edge in SCHEMA_EDGES]

    nodes_by_id = {node["id"]: node for node in model["nodes"]}
    vera_node = nodes_by_id["vera_metadata"]
    vera_fields = {field["name"]: field for field in vera_node["fields"]}
    assert list(vera_fields) == list(FORMAT_HEADER_KEYS)
    assert vera_fields["format_version"]["type"] == "string"
    assert vera_fields["format_version"]["present"] is True
    assert vera_fields["format_version"]["value"] == "0.2"
    assert vera_fields["default_embedding_dimension"]["type"] == "integer"
    assert vera_fields["created_at"]["present"] is False
    assert "value" not in vera_fields["created_at"]

    archive_node = vera_node["children"][0]
    assert archive_node["id"] == "archive_metadata"
    archive_fields = {field["name"]: field for field in archive_node["fields"]}
    assert archive_fields["parser_name"]["origin"] == "default"
    assert archive_fields["parser_name"]["value"] == "vision"
    assert archive_fields["company"]["origin"] == "pipeline"
    assert archive_fields["company"]["value"] == "GRID"
    ocr_node = next(child for child in archive_node["children"] if child["id"] == "ocr")
    assert ocr_node["fields"][0]["name"] == "ocr_engine"
    assert ocr_node["fields"][0]["value"] == "tesseract"

    attachments_children = {child["id"]: child for child in nodes_by_id["attachments"]["children"]}
    assert [f["name"] for f in attachments_children["viewer_pages"]["fields"]] == [
        name for name, _ in VIEWER_PAGES_FIELDS
    ]
    assert [f["name"] for f in attachments_children["viewer_blocks"]["fields"]] == [
        name for name, _ in VIEWER_BLOCKS_FIELDS
    ]

    metadata_json = nodes_by_id["chunks"]["children"][0]
    assert metadata_json["id"] == "metadata_json"
    assert [f["name"] for f in metadata_json["fields"]] == ["page_end", "page_start"]
    meta_children = {child["id"]: child for child in metadata_json["children"]}
    assert meta_children["pipeline"]["name"] == "vision 0.2.0"
    pipeline_fields = {f["name"]: f for f in meta_children["pipeline"]["fields"]}
    assert pipeline_fields["record_type"]["type"] == "string"
    assert pipeline_fields["record_type"]["values"] == {"detail": 1, "sheet": 1}
    assert "regions" not in meta_children
    sections = {section["id"]: section for section in schema["model"]["sections"]}
    assert list(sections) == ["document", "extraction", "embedding", "storage"]
    assert sections["storage"]["collapsed_by_default"] is True
    extraction_children = {
        child["id"]: child for child in sections["extraction"]["nodes"][0]["children"]
    }
    located = {field["name"]: field for field in extraction_children["extraction_fields"]["fields"]}
    assert located["page_bbox"]["location"] == {
        "kind": "page_bbox",
        "page_number": 1,
        "bbox": [0.0, 0.0, 1.0, 1.0],
    }


def test_key_schema_live_mode_keeps_format_fields_absent():
    schema = build_key_schema(
        chunk_metadata=[{"page_start": 1, "page_end": 1}],
        parser_name="pymupdf",
        counts={"pages": 2, "blocks": 5, "chunks": 1},
    )
    vera_node = schema["model"]["nodes"][0]
    assert vera_node["id"] == "vera_metadata"
    assert [f["name"] for f in vera_node["fields"]] == list(FORMAT_HEADER_KEYS)
    assert all(f["present"] is False for f in vera_node["fields"])
    assert vera_node["children"][0]["id"] == "archive_metadata"


def test_key_schema_propagates_user_manifest_embed_flags():
    schema = build_key_schema(
        archive_metadata={
            "parser_name": "vision",
            "document": {"city": "Peachtree City"},
            "user_manifest": {
                "fields": [
                    {
                        "name": "city",
                        "title": "City",
                        "kind": "string",
                        "scope": "document",
                        "embed": False,
                        "hint": "City on the cover sheet.",
                    },
                    {
                        "name": "cd_detail_type",
                        "title": "Detail type",
                        "kind": "enum",
                        "scope": "region",
                        "embed": True,
                        "hint": "What the detail draws.",
                    },
                ]
            },
        },
        chunk_metadata=[
            {
                "page_start": 1,
                "cd_detail_type": "section",
            }
        ],
    )
    assert schema["embed_flags"] == {"city": False, "cd_detail_type": True}
    nodes_by_id = {node["id"]: node for node in schema["model"]["nodes"]}
    archive_node = nodes_by_id["vera_metadata"]["children"][0]
    archive_children = {child["id"]: child for child in archive_node["children"]}
    city_field = next(f for f in archive_children["document"]["fields"] if f["name"] == "city")
    assert city_field["embed"] is False
    mm_fields_node = archive_children["user_manifest"]["children"][0]
    assert mm_fields_node["id"] == "fields"
    assert mm_fields_node["card_kind"] == "user_manifest_fields"
    sections = {section["id"]: section for section in schema["model"]["sections"]}
    assert [section["id"] for section in schema["model"]["sections"]] == [
        "document",
        "extraction",
        "embedding",
        "storage",
    ]
    routing = next(node for node in sections["embedding"]["nodes"] if node["id"] == "embed_routing")
    routed = {child["id"]: child for child in routing["children"]}
    assert [field["name"] for field in routed["embedded"]["fields"]] == ["cd_detail_type"]
    assert [field["name"] for field in routed["filter_only"]["fields"]] == ["city"]

    metadata_json = nodes_by_id["chunks"]["children"][0]
    pipeline_node = next(c for c in metadata_json["children"] if c["id"] == "pipeline")
    detail_field = next(f for f in pipeline_node["fields"] if f["name"] == "cd_detail_type")
    assert detail_field["embed"] is True


def test_compare_mode_emits_multiple_runs(tmp_path: Path):
    pdf = make_structured_pdf(tmp_path / "sample.pdf")
    output = tmp_path / "compare.html"
    # Comparing the same parser twice should de-dupe to one run.
    build_report(pdf, output, parsers=["pymupdf", "pymupdf"], dpi=72, max_pages=1)
    html = output.read_text(encoding="utf-8")
    start = html.index("window.__VERA_LAB__ = ") + len("window.__VERA_LAB__ = ")
    end = html.index(";\n", start)
    payload = json.loads(html[start:end])
    assert len(payload["runs"]) == 1


def test_cli_writes_report(tmp_path: Path):
    pdf = make_structured_pdf(tmp_path / "sample.pdf")
    output = tmp_path / "cli.html"
    assert lab_main([str(pdf), "-o", str(output), "--dpi", "72", "--max-pages", "1"]) == 0
    assert output.is_file()


def test_validate_pipeline_options_rejects_unknown():
    with pytest.raises(ValueError, match="Unknown pipeline option"):
        validate_pipeline_options("pymupdf", {"not_a_real_option": 1})


def test_region_derivation_skips_image_blocks(tmp_path: Path):
    pdf = make_structured_pdf(tmp_path / "sample.pdf", with_image=True)
    document = load_live_document(pdf, parser="pymupdf")
    for chunk in document.chunks:
        for region in chunk.regions:
            block = next(b for b in document.blocks if b.block_id == region.block_id)
            assert block.block_type != "image"


def test_lab_document_from_ingest_result_copies_figures():
    result = _minimal_result(
        blocks=[
            IngestBlock(
                block_id="img",
                page_number=1,
                block_type="image",
                text="",
                bbox=(10.0, 10.0, 40.0, 40.0),
                image_bytes=b"\x89PNG\r\n\x1a\n",
                image_ext="png",
            ),
            IngestBlock(
                block_id="cap",
                page_number=1,
                block_type="caption",
                text="A figure",
                bbox=(10.0, 50.0, 40.0, 60.0),
            ),
            IngestBlock(
                block_id="p1",
                page_number=1,
                block_type="paragraph",
                text="body",
                bbox=(10.0, 70.0, 100.0, 90.0),
            ),
        ],
        chunks=[
            IngestChunk(
                chunk_id="c1",
                text="body",
                page_start=1,
                page_end=1,
                heading_path="",
                token_count=1,
                block_ids=["p1", "img"],
            )
        ],
    )
    document = lab_document_from_ingest_result(
        result,
        source_path="x.pdf",
        source_bytes=b"%PDF",
        pipeline_spec="test",
    )
    assert len(document.figures) == 1
    assert document.figures[0].caption == "A figure"
    assert document.figures[0].data_url
