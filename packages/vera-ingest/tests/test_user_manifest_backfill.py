"""One-time user manifest backfill for archives converted before the map existed."""

from __future__ import annotations

import json

from vera_doc import ChunkRecord, VeraDocument
from vera_ingest.user_manifest import backfill_user_manifest


def test_backfill_is_idempotent_and_leaves_chunks(tmp_path):
    root = tmp_path / "library"
    vera_dir = root / ".vera"
    vera_dir.mkdir(parents=True)
    (vera_dir / "library.json").write_text(
        json.dumps(
            {
                "layout_version": 1,
                "trash_retention_days": 30,
                "extraction": {
                    "configs": [
                        {
                            "id": "site",
                            "version": 1,
                            "attributes": [
                                {
                                    "name": "city",
                                    "type": "string",
                                    "scope": "document",
                                    "embed": False,
                                    "hint": "City on the cover sheet.",
                                }
                            ],
                            "regions": [
                                {
                                    "name": "title_block",
                                    "hint": "Title block with the sheet id.",
                                }
                            ],
                        }
                    ]
                },
            }
        ),
        encoding="utf-8",
    )
    archive = root / "legacy.vera"
    with VeraDocument.create(archive, model="hashing") as document:
        document.add(
            [ChunkRecord(id="chunk_0001", text="Pond volume is fixed.", metadata={"page_start": 1})]
        )
        header = document.metadata
        header["extraction_id"] = "site"
        header["parser_name"] = "plansheet"
        document.set_metadata(header)

    before = VeraDocument.open(archive)
    try:
        chunk_text = next(before.iter_chunk_text())["text"]
        chunk_count = before.inspect()["chunks"]
        embedding_count = before._conn.execute("SELECT COUNT(*) FROM embeddings").fetchone()[0]
    finally:
        before.close()

    assert backfill_user_manifest(archive) is True
    assert backfill_user_manifest(archive) is False

    after = VeraDocument.open(archive)
    try:
        stored_map = after.metadata["user_manifest"]
        stored = stored_map["fields"][0]
        assert "regions" not in stored_map
        assert [item["name"] for item in stored_map["fields"]] == ["city", "title_block"]
        assert stored_map["fields"][1]["scope"] == "region"
        assert "location" not in stored_map["fields"][1]
        assert next(after.iter_chunk_text())["text"] == chunk_text
        assert after.inspect()["chunks"] == chunk_count
        assert (
            after._conn.execute("SELECT COUNT(*) FROM embeddings").fetchone()[0] == embedding_count
        )
    finally:
        after.close()
    assert stored["name"] == "city"
    assert stored["kind"] == "string"
    assert stored["scope"] == "document"
    assert stored["hint"] == "City on the cover sheet."
    assert after_map_flags(archive) == {"backfilled": True, "embed_verified": False}


def after_map_flags(archive):
    document = VeraDocument.open(archive)
    try:
        stored = document.metadata["user_manifest"]
        return {
            "backfilled": stored.get("backfilled"),
            "embed_verified": stored.get("embed_verified"),
        }
    finally:
        document.close()


def test_backfill_does_not_claim_legacy_vectors_embedded_declared_fields(tmp_path):
    root = tmp_path / "library"
    vera_dir = root / ".vera"
    vera_dir.mkdir(parents=True)
    (vera_dir / "library.json").write_text(
        json.dumps(
            {
                "layout_version": 1,
                "trash_retention_days": 30,
                "extraction": {
                    "configs": [
                        {
                            "id": "site",
                            "version": 1,
                            "attributes": [
                                {
                                    "name": "city",
                                    "type": "string",
                                    "scope": "document",
                                    "embed": True,
                                    "hint": "City on the cover sheet.",
                                }
                            ],
                            "regions": [{"name": "title_block", "hint": "Title block."}],
                        }
                    ]
                },
            }
        ),
        encoding="utf-8",
    )
    archive = root / "legacy.vera"
    with VeraDocument.create(archive, model="hashing") as document:
        document.add(
            [ChunkRecord(id="chunk_0001", text="Pond volume is fixed.", metadata={"page_start": 1})]
        )
        header = document.metadata
        header["extraction_id"] = "site"
        header["parser_name"] = "plansheet"
        document.set_metadata(header)

    before = VeraDocument.open(archive)
    try:
        embedding_count = before._conn.execute("SELECT COUNT(*) FROM embeddings").fetchone()[0]
        chunk_count = before.inspect()["chunks"]
    finally:
        before.close()

    assert backfill_user_manifest(archive) is True
    after = VeraDocument.open(archive)
    try:
        stored = after.metadata["user_manifest"]
        assert after.inspect()["chunks"] == chunk_count
        assert after._conn.execute("SELECT COUNT(*) FROM embeddings").fetchone()[0] == embedding_count
    finally:
        after.close()
    assert stored["backfilled"] is True
    assert stored["embed_verified"] is False
    assert stored["fields"][0]["embed"] is False
    assert stored["fields"][0]["declared_embed"] is True


def test_previous_stored_key_is_still_read(tmp_path):
    archive = tmp_path / "legacy.vera"
    with VeraDocument.create(archive, model="hashing") as document:
        document.add(
            [ChunkRecord(id="chunk_0001", text="Pond volume is fixed.", metadata={"page_start": 1})]
        )
        header = document.metadata
        header["metadata_map"] = {
            "fields": [
                {
                    "name": "city",
                    "kind": "string",
                    "scope": "document",
                    "embed": False,
                    "hint": "City.",
                }
            ]
        }
        document.set_metadata(header)

    from vera_ingest.user_manifest import map_fields

    opened = VeraDocument.open(archive)
    try:
        assert map_fields(opened.metadata)[0]["name"] == "city"
    finally:
        opened.close()
    assert backfill_user_manifest(archive) is False
