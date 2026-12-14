"""One-time metadata map backfill for archives converted before the map existed."""

from __future__ import annotations

import json

from vera_doc import ChunkRecord, VeraDocument
from vera_ingest.metadata_map import backfill_metadata_map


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

    assert backfill_metadata_map(archive) is True
    assert backfill_metadata_map(archive) is False

    after = VeraDocument.open(archive)
    try:
        stored = after.metadata["metadata_map"]["fields"][0]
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
