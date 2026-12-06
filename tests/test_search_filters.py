"""Convert metadata stamps and search --where / --include filters."""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

import pytest

from vera_cli.commands import _where_from_args
from vera_cli.main import build_parser
from vera_doc import ChunkRecord, VeraCorpus, VeraDocument, build_library_index
from vera_doc._where import metadata_matches, metadata_value_matches
from vera_doc.collection import CHUNK_METADATA_FILTER_REASON, discover_vera_files
from vera_doc.corpus import _archive_where_skips
from vera_ingest import ReservedMetadataKeyError, convert


def _run_cli(*argv: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, "-m", "vera_cli", *argv],
        text=True,
        capture_output=True,
        check=False,
    )


def _write_capacity_markdown(path: Path, company: str, sections: int = 8) -> None:
    blocks = [
        f"# {company} capacity {index}\n\n"
        f"{company} adding capacity discussion {index} unique_{company}_{index}.\n"
        for index in range(sections)
    ]
    path.write_text("\n".join(blocks), encoding="utf-8")


def _convert_company(path: Path, company: str, sections: int = 8) -> Path:
    source = path.with_suffix(".md")
    _write_capacity_markdown(source, company, sections=sections)
    convert(
        str(source),
        str(path),
        model="hashing",
        metadata={"company": company, "document_type": "filings"},
    )
    return path


def test_convert_stamps_archive_and_chunk_metadata(tmp_path: Path) -> None:
    source = tmp_path / "notes.md"
    source.write_text("# Detention\n\nPonds must detain the 25-year storm.\n", encoding="utf-8")
    out = tmp_path / "notes.vera"
    convert(str(source), str(out), metadata={"company": "GRID", "source_id": "src_aaa"})
    with VeraDocument.open(str(out)) as document:
        assert document.metadata["company"] == "GRID"
        assert document.metadata["source_id"] == "src_aaa"
        inspect = document.inspect()
        assert inspect["company"] == "GRID"
        chunks = document.get()
        assert chunks
        assert all(chunk.metadata["company"] == "GRID" for chunk in chunks)
        hits = document.search("detain", mode="keyword", where={"company": "GRID"})
        assert hits
        assert document.search("detain", mode="keyword", where={"company": "PWRX"}) == []


def test_convert_rejects_reserved_metadata_keys(tmp_path: Path) -> None:
    source = tmp_path / "notes.md"
    source.write_text("# Detention\n\nPonds must detain the 25-year storm.\n", encoding="utf-8")
    out = tmp_path / "notes.vera"
    with pytest.raises(ReservedMetadataKeyError, match="page_start"):
        convert(str(source), str(out), metadata={"page_start": 1})
    with pytest.raises(ReservedMetadataKeyError, match="source_file_hash"):
        convert(str(source), str(out), metadata={"source_file_hash": "abc"})
    for key in ("file", "path", "ok", "error"):
        with pytest.raises(ReservedMetadataKeyError, match=key):
            convert(str(source), str(out), metadata={key: "spoofed"})
    with pytest.raises(ReservedMetadataKeyError, match="_vera_"):
        convert(str(source), str(out), metadata={"_vera_internal": "x"})
    with pytest.raises(ReservedMetadataKeyError, match="default_embedding_"):
        convert(str(source), str(out), metadata={"default_embedding_foo": "x"})
    with pytest.raises(ReservedMetadataKeyError, match="format_name"):
        convert(str(source), str(out), metadata={"format_name": "VERA"})
    assert not out.exists()


def test_convert_rejects_non_scalar_and_empty_metadata_keys(tmp_path: Path) -> None:
    source = tmp_path / "notes.md"
    source.write_text("# Detention\n\nPonds.\n", encoding="utf-8")
    out = tmp_path / "notes.vera"
    with pytest.raises(ValueError, match="JSON scalar"):
        convert(str(source), str(out), metadata={"tags": ["GRID", "PWRX"]})
    with pytest.raises(ValueError, match="JSON scalar"):
        convert(str(source), str(out), metadata={"nested": {"company": "GRID"}})
    with pytest.raises(ValueError, match="JSON scalar"):
        convert(str(source), str(out), metadata={"score": float("nan")})
    with pytest.raises(ValueError, match="non-empty strings"):
        convert(str(source), str(out), metadata={"": "GRID"})
    assert not out.exists()


def test_cli_convert_metadata_and_where(tmp_path: Path) -> None:
    source = tmp_path / "notes.md"
    source.write_text("# Detention\n\nPonds must detain the 25-year storm.\n", encoding="utf-8")
    out = tmp_path / "notes.vera"
    converted = _run_cli(
        "convert",
        str(source),
        str(out),
        "--metadata",
        "company=GRID",
        "--json",
    )
    assert converted.returncode == 0, converted.stderr
    inspected = _run_cli("inspect", str(out), "--json")
    info = json.loads(inspected.stdout)
    assert info["company"] == "GRID"
    hit = _run_cli("search", str(out), "detain", "--where", "company=GRID", "--json")
    assert hit.returncode == 0, hit.stderr
    assert json.loads(hit.stdout)["results"]
    miss = _run_cli("search", str(out), "detain", "--where", "company=PWRX", "--json")
    assert miss.returncode == 0, miss.stderr
    assert json.loads(miss.stdout)["results"] == []


def test_cli_reserved_metadata_exits_2(tmp_path: Path) -> None:
    source = tmp_path / "notes.md"
    source.write_text("# Detention\n\nPonds.\n", encoding="utf-8")
    out = tmp_path / "notes.vera"
    proc = _run_cli(
        "convert",
        str(source),
        str(out),
        "--metadata",
        "page_start=1",
        "--json",
    )
    assert proc.returncode == 2
    payload = json.loads(proc.stdout)
    assert payload["ok"] is False
    assert "page_start" in payload["error"]


def test_cli_where_comma_in_and_empty_value(tmp_path: Path) -> None:
    library = tmp_path / "archives"
    library.mkdir()
    _convert_company(library / "grid.vera", "GRID", sections=3)
    _convert_company(library / "pwrx.vera", "PWRX", sections=3)
    both = _run_cli(
        "search",
        str(library),
        "adding capacity",
        "--mode",
        "keyword",
        "--top-k",
        "6",
        "--where",
        "company=GRID,PWRX",
        "--json",
    )
    assert both.returncode == 0, both.stderr
    files = {Path(hit["file"]).name for hit in json.loads(both.stdout)["results"]}
    assert files == {"grid.vera", "pwrx.vera"}

    empty = _run_cli(
        "search",
        str(library),
        "adding capacity",
        "--where",
        "company=",
        "--json",
    )
    assert empty.returncode == 2
    payload = json.loads(empty.stdout)
    assert payload["ok"] is False
    assert "empty" in payload["error"]


def test_cli_include_on_file_exits_2(tmp_path: Path) -> None:
    source = tmp_path / "notes.md"
    out = tmp_path / "notes.vera"
    source.write_text("# Detention\n\nPonds.\n", encoding="utf-8")
    convert(str(source), str(out))
    proc = _run_cli(
        "search",
        str(out),
        "Ponds",
        "--include",
        "notes.vera",
        "--json",
    )
    assert proc.returncode == 2
    payload = json.loads(proc.stdout)
    assert payload["ok"] is False
    assert "--include" in payload["error"]


def test_cli_where_without_equals_exits_2() -> None:
    parser = build_parser()
    with pytest.raises(SystemExit) as exc:
        parser.parse_args(["search", "library", "query", "--where", "company"])
    assert exc.value.code == 2


def test_where_from_args_comma_in_repeat_union_and_coercion() -> None:
    assert _where_from_args([]) is None
    assert _where_from_args([("company", "GRID")]) == {"company": "GRID"}
    assert _where_from_args([("company", "GRID,PWRX")]) == {"company": ["GRID", "PWRX"]}
    assert _where_from_args([("company", "GRID"), ("company", "PWRX")]) == {
        "company": ["GRID", "PWRX"]
    }
    assert _where_from_args([("company", "GRID"), ("company", "GRID")]) == {"company": "GRID"}
    assert _where_from_args([("enabled", "true"), ("page_start", "12")]) == {
        "enabled": True,
        "page_start": 12,
    }
    assert _where_from_args([("version", "3.10")]) == {"version": "3.10"}
    assert _where_from_args([("lot_acres.gte", "1"), ("lot_acres.lte", "5")]) == {
        "lot_acres": {"gte": 1, "lte": 5}
    }
    with pytest.raises(ValueError, match="must not be empty"):
        _where_from_args([("company", "")])
    with pytest.raises(ValueError, match="must not be empty"):
        _where_from_args([("company", "GRID,")])


def test_metadata_matches_missing_keys_in_and_stored_lists() -> None:
    assert metadata_matches(None, None) is True
    assert metadata_matches({}, {}) is True
    assert metadata_matches({"company": "GRID"}, None) is True
    assert metadata_matches({}, {"company": "GRID"}) is False
    assert metadata_matches({"company": "GRID"}, {"company": "GRID"}) is True
    assert metadata_matches({"company": "GRID"}, {"company": ["GRID", "PWRX"]}) is True
    assert metadata_matches({"company": "GRID"}, {"company": ["PWRX"]}) is False
    assert (
        metadata_matches(
            {"company": "GRID", "kind": "filing"}, {"company": "GRID", "kind": "slide"}
        )
        is False
    )
    assert metadata_matches({"tags": ["GRID", "PWRX"]}, {"tags": "GRID"}) is False
    assert metadata_value_matches("GRID", set()) is False
    assert metadata_value_matches(None, [None]) is True


def test_corpus_where_fills_top_k_from_matching_files(tmp_path: Path) -> None:
    library = tmp_path / "archives"
    library.mkdir()
    _convert_company(library / "grid.vera", "GRID", sections=8)
    _convert_company(library / "pwrx.vera", "PWRX", sections=8)
    with VeraCorpus.open(str(library), use_index=False) as corpus:
        mixed = corpus.search("adding capacity", mode="keyword", top_k=6)
        assert {Path(hit.file).name for hit in mixed} == {"grid.vera", "pwrx.vera"}
        grid = corpus.search(
            "adding capacity",
            mode="keyword",
            top_k=5,
            where={"company": "GRID"},
        )
        assert len(grid) == 5
        assert all(Path(hit.file).name == "grid.vera" for hit in grid)
        both = corpus.search(
            "adding capacity",
            mode="keyword",
            top_k=6,
            where={"company": ["GRID", "PWRX"]},
        )
        assert {Path(hit.file).name for hit in both} == {"grid.vera", "pwrx.vera"}
        and_filter = corpus.search(
            "adding capacity",
            mode="keyword",
            top_k=5,
            where={"company": "GRID", "document_type": "filings"},
        )
        assert and_filter
        assert all(Path(hit.file).name == "grid.vera" for hit in and_filter)
        miss = corpus.search(
            "adding capacity",
            mode="keyword",
            top_k=5,
            where={"company": "GRID", "document_type": "slides"},
        )
        assert miss == []
        # Convert-owned archive headers are not copied onto chunks, so a
        # where key that exists only on the archive matches no hits.
        assert (
            corpus.search(
                "adding capacity",
                mode="keyword",
                top_k=5,
                where={"source_file_name": "grid.md"},
            )
            == []
        )
        by_citation = corpus.search(
            "adding capacity",
            mode="keyword",
            top_k=5,
            where={"source_filename": "pwrx.md"},
        )
        assert by_citation
        assert all(Path(hit.file).name == "pwrx.vera" for hit in by_citation)


def test_archive_where_skips_only_keys_present_on_the_archive(tmp_path: Path) -> None:
    path = _convert_company(tmp_path / "grid.vera", "GRID", sections=2)
    with VeraDocument.open(str(path)) as document:
        assert _archive_where_skips(document, None) is False
        assert _archive_where_skips(document, {"company": "GRID"}) is False
        assert _archive_where_skips(document, {"company": "PWRX"}) is True
        assert _archive_where_skips(document, {"discipline": "civil"}) is False
        assert _archive_where_skips(document, {"company": "GRID", "discipline": "civil"}) is False


def test_include_exclude_discovery_matrix(tmp_path: Path) -> None:
    root = tmp_path / "proposals"
    (root / "utilities" / "2023").mkdir(parents=True)
    (root / "transportation" / "2024").mkdir(parents=True)
    (root / "archive").mkdir()
    _convert_company(root / "utilities" / "2023" / "water.vera", "WATER", sections=2)
    _convert_company(root / "transportation" / "2024" / "roadway.vera", "ROAD", sections=2)
    _convert_company(root / "archive" / "old.vera", "OLD", sections=2)

    all_recursive = discover_vera_files(root, recursive=True)
    assert len(all_recursive) == 3

    utilities = discover_vera_files(root, recursive=True, includes=["utilities/**"])
    assert [path.name for path in utilities] == ["water.vera"]

    included_then_excluded = discover_vera_files(
        root,
        recursive=True,
        includes=["archive"],
        excludes=["archive"],
    )
    assert included_then_excluded == []

    mixed = discover_vera_files(
        root,
        recursive=True,
        includes=["utilities/**", "archive"],
        excludes=["archive"],
    )
    assert [path.name for path in mixed] == ["water.vera"]

    no_includes = discover_vera_files(root, recursive=True, excludes=["archive"])
    assert {path.name for path in no_includes} == {"water.vera", "roadway.vera"}


def test_numeric_range_where_on_archive_and_chunk(tmp_path: Path) -> None:
    library = tmp_path / "lots"
    library.mkdir()
    small = library / "small.md"
    large = library / "large.md"
    small.write_text("# Site\n\nPeachtree City industrial lot acreage.\n", encoding="utf-8")
    large.write_text("# Site\n\nPeachtree City industrial lot acreage.\n", encoding="utf-8")
    convert(str(small), str(library / "small.md.vera"), model="hashing", metadata={"lot_acres": 2})
    convert(str(large), str(library / "large.md.vera"), model="hashing", metadata={"lot_acres": 12})
    build_library_index(str(library))
    with VeraCorpus.open(str(library)) as corpus:
        results = corpus.search(
            "acreage",
            mode="keyword",
            top_k=5,
            where={"lot_acres": {"gte": 1, "lte": 5}},
        )
        assert corpus.uses_index is True
        assert [Path(hit.file).name for hit in results] == ["small.md.vera"]

    only = tmp_path / "chunk.vera"
    with VeraDocument.create(only) as document:
        document.add(
            [
                ChunkRecord(
                    id="chunk_0001",
                    text="Peachtree City industrial lot acreage.",
                    metadata={
                        "document_id": "document_0001",
                        "source_filename": only.name,
                        "page_start": 1,
                        "page_end": 1,
                        "heading_path": "Site",
                        "lot_acres": 2,
                    },
                )
            ]
        )
    with VeraDocument.open(only) as document:
        assert document.search("acreage", mode="keyword", where={"lot_acres": {"gte": 1, "lte": 5}})
        assert document.search("acreage", mode="keyword", where={"lot_acres": {"gte": 10}}) == []


def test_indexed_archive_where_and_chunk_fallback(tmp_path: Path) -> None:
    library = tmp_path / "library"
    library.mkdir()
    _convert_company(library / "grid.vera", "GRID", sections=6)
    _convert_company(library / "pwrx.vera", "PWRX", sections=6)
    build_library_index(str(library))

    with VeraCorpus.open(str(library)) as corpus:
        results = corpus.search(
            "adding capacity",
            mode="keyword",
            top_k=4,
            where={"company": "GRID"},
        )
        assert corpus.uses_index is True
        assert all(Path(hit.file).name == "grid.vera" for hit in results)
        assert len(results) == 4

    civil = library / "civil.vera"
    electrical = library / "electrical.vera"
    _chunk_only_archive(civil, "civil", "Civil adding capacity for the pond.")
    _chunk_only_archive(electrical, "electrical", "Electrical adding capacity for the feeder.")
    build_library_index(str(library))

    with VeraCorpus.open(str(library)) as corpus:
        results = corpus.search(
            "adding capacity",
            mode="keyword",
            top_k=4,
            where={"discipline": "civil"},
        )
        report = corpus.index_search_report()
        assert report["used"] is False
        assert CHUNK_METADATA_FILTER_REASON in report["reasons"]
        assert results
        assert all(hit.record.metadata.get("discipline") == "civil" for hit in results)

    with VeraCorpus.open(str(library)) as corpus:
        cited = corpus.search(
            "adding capacity",
            mode="keyword",
            top_k=3,
            where={"source_filename": "grid.md"},
        )
        report = corpus.index_search_report()
        assert report["used"] is True
        assert cited
        assert all(hit.record.metadata.get("source_filename") == "grid.md" for hit in cited)

        archive_name = corpus.search(
            "adding capacity",
            mode="keyword",
            top_k=3,
            where={"source_file_name": "grid.md"},
        )
        assert corpus.uses_index is True
        assert archive_name
        assert all(Path(hit.file).name == "grid.vera" for hit in archive_name)

        empty = corpus.search(
            "adding capacity",
            mode="keyword",
            top_k=0,
            where={"company": "GRID"},
        )
        report = corpus.index_search_report()
        assert empty == []
        assert report["used"] is True
        assert CHUNK_METADATA_FILTER_REASON not in (report.get("reasons") or [])

        empty_chunk = corpus.search(
            "adding capacity",
            mode="keyword",
            top_k=0,
            where={"discipline": "civil"},
        )
        report = corpus.index_search_report()
        assert empty_chunk == []
        assert report["used"] is False
        assert CHUNK_METADATA_FILTER_REASON in report["reasons"]


def test_include_scope_uses_unscoped_library_index(tmp_path: Path) -> None:
    library = tmp_path / "library"
    (library / "projects" / "smith").mkdir(parents=True)
    _convert_company(library / "grid.vera", "GRID", sections=6)
    _convert_company(library / "projects" / "smith" / "pwrx.vera", "PWRX", sections=6)
    build_library_index(str(library), recursive=True)

    with VeraCorpus.open(str(library), includes=["projects/smith/**"]) as corpus:
        assert [Path(path).name for path in corpus.paths] == ["pwrx.vera"]
        results = corpus.search("adding capacity", mode="hybrid", top_k=4)
        assert corpus.uses_index is True
        assert len(results) == 4
        assert all(Path(hit.file).name == "pwrx.vera" for hit in results)
        summary = corpus.inspect_summary()
        assert summary["discovered_file_count"] == 1

    with VeraCorpus.open(str(library), includes=["nowhere/**"], allow_empty=True) as corpus:
        assert corpus.paths == []
        assert corpus.search("adding capacity", mode="keyword", top_k=4) == []


def test_escaped_include_matches_folder_with_glob_characters(tmp_path: Path) -> None:
    library = tmp_path / "library"
    (library / "Phase [1]").mkdir(parents=True)
    (library / "Phase 1").mkdir()
    _convert_company(library / "Phase [1]" / "grid.vera", "GRID", sections=2)
    _convert_company(library / "Phase 1" / "pwrx.vera", "PWRX", sections=2)
    build_library_index(str(library), recursive=True)

    with VeraCorpus.open(str(library), includes=["Phase [[]1]/**"]) as corpus:
        assert [Path(path).name for path in corpus.paths] == ["grid.vera"]
        assert corpus.uses_index is True


def _chunk_only_archive(path: Path, discipline: str, text: str) -> None:
    with VeraDocument.create(path) as document:
        document.add(
            [
                ChunkRecord(
                    id="chunk_0001",
                    text=text,
                    metadata={
                        "document_id": "document_0001",
                        "source_filename": path.name,
                        "page_start": 1,
                        "page_end": 1,
                        "heading_path": "Notes",
                        "discipline": discipline,
                    },
                )
            ]
        )


@pytest.mark.anyio
async def test_mcp_search_where_and_corpus_include(tmp_path: Path) -> None:
    from vera_mcp import build_server

    library = tmp_path / "library"
    nested = library / "companies" / "GRID" / "archives"
    nested.mkdir(parents=True)
    other = library / "companies" / "PWRX" / "archives"
    other.mkdir(parents=True)
    _convert_company(nested / "grid.vera", "GRID", sections=3)
    _convert_company(other / "pwrx.vera", "PWRX", sections=3)

    server = build_server()

    def payload(result):
        if isinstance(result, tuple):
            content, structured = result
            if structured is not None:
                return structured.get("result", structured)
            return json.loads(content[0].text)
        return result

    single = payload(
        await server.call_tool(
            "vera_search",
            {
                "file": str(nested / "grid.vera"),
                "query": "adding capacity",
                "mode": "keyword",
                "where": {"company": "GRID"},
                "top_k": 2,
            },
        )
    )
    assert single["results"]

    corpus = payload(
        await server.call_tool(
            "vera_corpus_search",
            {
                "directory": str(library),
                "query": "adding capacity",
                "mode": "keyword",
                "recursive": True,
                "includes": ["companies/GRID/archives/**"],
                "where": {"company": "GRID"},
                "top_k": 3,
            },
        )
    )
    assert corpus["results"]
    assert all(hit["file"].endswith("grid.vera") for hit in corpus["results"])


@pytest.fixture
def anyio_backend():
    return "asyncio"
