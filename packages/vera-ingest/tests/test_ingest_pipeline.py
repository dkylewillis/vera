import importlib
import json
import sqlite3
import threading
from importlib.metadata import version

import numpy as np
import pytest

from vera_doc import VeraDocument
from vera_ingest import (
    IngestBlock,
    IngestChunk,
    IngestOptions,
    IngestRequest,
    IngestResult,
    ParsedBlock,
    ParsedPage,
    PipelineCapabilities,
    PipelineDescriptor,
    PipelineField,
    PipelineOptions,
    UnknownIngestPipelineError,
    batch_convert,
    convert,
    describe_ingest_pipeline,
    get_chunk_regions,
    get_ingest_pipeline,
    list_ingest_pipeline_descriptors,
    list_ingest_pipeline_load_errors,
    list_ingest_pipelines,
    prepare_pipeline_options,
    register_ingest_pipeline,
    register_ingest_pipeline_descriptor,
    reset_ingest_pipeline_registry,
)
from vera_ingest.chunking import build_chunks_from_blocks
from vera_ingest.convert import ReservedMetadataKeyError
from vera_ingest.metadata_keys import is_reserved_metadata_key
from vera_ingest.pipeline import parse_ingest_pipeline_spec
from vera_ingest_pymupdf.options import PyMuPDFOptions


@pytest.fixture(autouse=True)
def isolated_pipeline_registry():
    reset_ingest_pipeline_registry()
    yield
    reset_ingest_pipeline_registry()


def test_builtin_pipeline_is_cached_and_listed():
    first = get_ingest_pipeline("pymupdf")
    second = get_ingest_pipeline("PYMUPDF")
    third = get_ingest_pipeline("pymupdf:default")

    assert first is second is third
    assert "pymupdf" in list_ingest_pipelines()
    assert parse_ingest_pipeline_spec("pymupdf:default") == ("pymupdf", "")


def test_plansheet_alias_resolves_to_vision_when_only_vision_is_installed():
    def create_pipeline(variant: str = ""):
        def ingest(source_path: str, request: IngestRequest) -> IngestResult:
            raise AssertionError("not called")

        return ingest

    register_ingest_pipeline("vision", create_pipeline, replace=True)
    register_ingest_pipeline_descriptor(
        "vision",
        lambda variant="": PipelineDescriptor(
            provider="vision", variant="", spec="vision", label="vision"
        ),
        replace=True,
    )
    assert get_ingest_pipeline("plansheet") is get_ingest_pipeline("vision")
    assert describe_ingest_pipeline("plansheet").provider == "vision"
    assert "plansheet" not in list_ingest_pipelines()


def test_canonical_ingest_pipeline_spec_maps_retired_plansheet_unless_it_is_installed():
    from vera_ingest.pipeline import canonical_ingest_pipeline_spec

    assert canonical_ingest_pipeline_spec("plansheet") == "vision"
    assert canonical_ingest_pipeline_spec("PLANSheet") == "vision"
    assert canonical_ingest_pipeline_spec("vision") == "vision"
    assert canonical_ingest_pipeline_spec(None) == ""

    def create_pipeline(variant: str = ""):
        del variant

        def ingest(source_path: str, request: IngestRequest) -> IngestResult:
            raise AssertionError("not called")

        return ingest

    register_ingest_pipeline("plansheet", create_pipeline, replace=True)
    assert canonical_ingest_pipeline_spec("plansheet") == "plansheet"


def test_pymupdf_ensure_registered_works_without_entry_points(monkeypatch):
    """Frozen sidecars often lack dist-info; import-time registration must suffice."""
    monkeypatch.setattr("vera_ingest.pipeline._load_entry_point_group", lambda _group: [])
    reset_ingest_pipeline_registry()
    assert list_ingest_pipelines() == []

    from vera_ingest_pymupdf import ensure_registered

    ensure_registered()

    assert "pymupdf" in list_ingest_pipelines()
    assert get_ingest_pipeline("pymupdf") is get_ingest_pipeline("pymupdf")
    assert describe_ingest_pipeline("pymupdf").provider == "pymupdf"


def test_entry_point_load_failures_are_reported(monkeypatch):
    class BrokenEntry:
        name = "broken"

        def load(self):
            raise ImportError("missing extra")

    monkeypatch.setattr(
        "vera_ingest.pipeline._load_entry_point_group",
        lambda group: [BrokenEntry()] if group == "vera.ingest_pipelines" else [],
    )
    reset_ingest_pipeline_registry()
    assert list_ingest_pipelines() == []
    errors = list_ingest_pipeline_load_errors()
    assert errors
    assert "broken" in errors[0]
    assert "missing extra" in errors[0]


def test_builtin_conversion_records_real_pymupdf_version(tmp_path):
    import fitz

    pdf = tmp_path / "source.pdf"
    out = tmp_path / "source.vera"
    source = fitz.open()
    page = source.new_page()
    page.insert_text((72, 72), "Searchable built-in pipeline text.")
    source.save(pdf)
    source.close()

    convert(str(pdf), str(out), store_original=False)

    with VeraDocument.open(str(out)) as document:
        assert document.inspect()["parser_version"] == version("PyMuPDF")


def test_registry_forwards_variants_and_docling_defaults_to_hybrid():
    variants = []

    class Pipeline:
        def ingest(self, source_path, options):
            raise AssertionError("not called")

    def factory(variant):
        variants.append(variant)
        return Pipeline()

    register_ingest_pipeline("docling", factory)

    assert get_ingest_pipeline("docling") is get_ingest_pipeline("docling:hybrid")
    assert variants == ["hybrid"]


def test_duplicate_registration_is_rejected():
    register_ingest_pipeline("custom", lambda _variant: object())

    with pytest.raises(ValueError, match="already registered"):
        register_ingest_pipeline("custom", lambda _variant: object())


def test_get_ingest_pipeline_instantiates_outside_registry_lock():
    started = threading.Event()
    release = threading.Event()

    class Pipeline:
        def ingest(self, source_path, options):
            raise AssertionError("not called")

    def factory(_variant):
        started.set()
        assert release.wait(timeout=5), "factory was not released"
        return Pipeline()

    register_ingest_pipeline("locking", factory)

    worker = threading.Thread(target=lambda: get_ingest_pipeline("locking"))
    worker.start()
    assert started.wait(timeout=5), "factory did not start"
    register_ingest_pipeline("other", lambda _variant: Pipeline())
    release.set()
    worker.join(timeout=5)
    assert not worker.is_alive()
    assert isinstance(get_ingest_pipeline("locking"), Pipeline)


def test_describe_ingest_pipeline_instantiates_outside_registry_lock():
    started = threading.Event()
    release = threading.Event()

    class Pipeline:
        def ingest(self, source_path, options):
            raise AssertionError("not called")

    def descriptor_factory(_variant):
        started.set()
        assert release.wait(timeout=5), "descriptor factory was not released"
        return PipelineDescriptor(
            provider="locking-desc", variant="", spec="locking-desc", label="locking-desc"
        )

    register_ingest_pipeline("locking-desc", lambda _variant: Pipeline())
    register_ingest_pipeline_descriptor("locking-desc", descriptor_factory)

    worker = threading.Thread(target=lambda: describe_ingest_pipeline("locking-desc"))
    worker.start()
    assert started.wait(timeout=5), "descriptor factory did not start"
    register_ingest_pipeline("other-desc", lambda _variant: Pipeline())
    release.set()
    worker.join(timeout=5)
    assert not worker.is_alive()
    assert describe_ingest_pipeline("locking-desc").label == "locking-desc"


def test_register_ingest_pipeline_works_as_a_decorator():
    class Pipeline:
        def ingest(self, source_path, options):
            raise AssertionError("not called")

    @register_ingest_pipeline("decorated")
    def create_pipeline(variant: str = "") -> Pipeline:
        return Pipeline()

    # The decorator returns the wrapped factory unchanged.
    assert create_pipeline("") is not None
    assert isinstance(get_ingest_pipeline("decorated"), Pipeline)

    @register_ingest_pipeline_descriptor("decorated")
    def create_descriptor(variant: str = "") -> PipelineDescriptor:
        return PipelineDescriptor(
            provider="decorated", variant="", spec="decorated", label="decorated"
        )

    assert describe_ingest_pipeline("decorated").label == "decorated"


def test_bare_callable_pipeline_is_supported(tmp_path):
    """A pipeline may be a plain function; ``.ingest()`` is not required."""
    pdf = tmp_path / "source.pdf"
    out = tmp_path / "source.vera"
    pdf.write_bytes(b"%PDF bare-callable pipeline test")

    def bare_pipeline(source_path: str, options: IngestRequest) -> IngestResult:
        assert source_path == str(pdf)
        return IngestResult(
            pages=[ParsedPage(1, 1.0, 1.0, "text")],
            blocks=[IngestBlock(block_id="b1", page_number=1, block_type="paragraph", text="text")],
            chunks=[
                IngestChunk(
                    chunk_id="c1",
                    text="text",
                    page_start=1,
                    page_end=1,
                    heading_path="",
                    token_count=1,
                    block_ids=["b1"],
                )
            ],
            parser_name="bare",
            parser_version="1",
            chunking_strategy="bare",
        )

    register_ingest_pipeline("bare", lambda _variant: bare_pipeline)
    assert get_ingest_pipeline("bare") is bare_pipeline

    convert(str(pdf), str(out), parser="bare", store_original=False)
    with VeraDocument.open(str(out)) as document:
        assert document.inspect()["parser_name"] == "bare"


def test_entry_points_are_discovered_lazily(monkeypatch):
    pipeline_module = importlib.import_module("vera_ingest.pipeline")
    loaded = []

    class Pipeline:
        def ingest(self, source_path, options):
            raise AssertionError("not called")

    class EntryPoint:
        name = "example"

        def load(self):
            loaded.append(True)
            return lambda variant: Pipeline()

    reset_ingest_pipeline_registry()

    def fake_entry_points(**kwargs):
        group = kwargs.get("group")
        if group == "vera.ingest_pipelines":
            return [EntryPoint()]
        return []

    monkeypatch.setattr(pipeline_module, "entry_points", fake_entry_points)

    assert loaded == []
    assert "example" in list_ingest_pipelines()
    assert loaded == [True]
    assert isinstance(get_ingest_pipeline("example"), Pipeline)


def test_failing_entry_point_is_logged_and_not_registered(monkeypatch, caplog):
    import logging

    pipeline_module = importlib.import_module("vera_ingest.pipeline")

    class BrokenEntry:
        name = "broken-docling"

        def load(self):
            raise ImportError("Docling native library missing")

    class GoodEntry:
        name = "example"

        def load(self):
            class Pipeline:
                def ingest(self, source_path, options):
                    raise AssertionError("not called")

            return lambda variant: Pipeline()

    def fake_entry_points(**kwargs):
        group = kwargs.get("group")
        if group == "vera.ingest_pipelines":
            return [BrokenEntry(), GoodEntry()]
        return []

    reset_ingest_pipeline_registry()
    monkeypatch.setattr(pipeline_module, "entry_points", fake_entry_points)

    with caplog.at_level(logging.WARNING, logger="vera_ingest.pipeline"):
        providers = list_ingest_pipelines()

    assert "broken-docling" not in providers
    assert "example" in providers
    warning_text = " ".join(
        record.getMessage() for record in caplog.records if record.levelno == logging.WARNING
    )
    assert "broken-docling" in warning_text
    assert "Docling native library missing" in warning_text
    assert "example" not in warning_text


def test_unknown_pipeline_is_strict_and_does_not_parse(tmp_path, monkeypatch):
    pdf = tmp_path / "source.pdf"
    pdf.write_bytes(b"not parsed")
    parser_module = importlib.import_module("vera_ingest_pymupdf.parser")

    def boom(*args, **kwargs):
        raise AssertionError("parsing must not run")

    monkeypatch.setattr(parser_module, "parse_pdf_structured", boom)
    with pytest.raises(UnknownIngestPipelineError, match="entry-point group"):
        convert(str(pdf), str(tmp_path / "out.vera"), parser="missing")


def test_batch_rejects_unknown_pipeline_before_discovery(tmp_path):
    with pytest.raises(UnknownIngestPipelineError, match="entry-point group"):
        batch_convert(str(tmp_path / "missing"), parser="missing")


def test_custom_pipeline_keeps_readable_text_and_embeds_context(tmp_path):
    pdf = tmp_path / "source.pdf"
    out = tmp_path / "source.vera"
    pdf.write_bytes(b"%PDF fake source retained as an attachment")

    class Pipeline:
        def ingest(self, source_path: str, options: IngestOptions) -> IngestResult:
            assert source_path == str(pdf)
            assert options.variant == "special"
            return IngestResult(
                pages=[
                    ParsedPage(1, 612.0, 792.0, "Readable text"),
                    ParsedPage(2, 612.0, 792.0, "Continued text"),
                ],
                blocks=[
                    IngestBlock(
                        block_id="stable-block",
                        page_number=1,
                        block_type="paragraph",
                        text="Readable text",
                        bbox=(10.0, 20.0, 100.0, 40.0),
                        regions=[
                            {"page_number": 1, "bbox": (10.0, 20.0, 100.0, 40.0)},
                            {"page_number": 2, "bbox": (10.0, 30.0, 100.0, 50.0)},
                        ],
                    )
                ],
                chunks=[
                    IngestChunk(
                        chunk_id="stable-chunk",
                        text="Readable text",
                        embedding_text="Heading context: Readable text",
                        page_start=1,
                        page_end=2,
                        heading_path="Heading context",
                        token_count=2,
                        block_ids=["stable-block"],
                    )
                ],
                parser_name="example",
                parser_version="1.2.3",
                chunking_strategy="example-native",
                diagnostics={"mode": "fixture"},
            )

    class RecordingEmbedder:
        model_name = "recording"
        dimension = 2
        normalization = "l2"

        def __init__(self):
            self.calls = []

        def embed(self, texts):
            self.calls.append(list(texts))
            return np.asarray([[1.0, 0.0] for _ in texts], dtype=np.float32)

    register_ingest_pipeline("example", lambda variant: Pipeline())
    embedder = RecordingEmbedder()
    convert(
        str(pdf),
        str(out),
        parser="example:special",
        embedding_function=embedder,
    )

    assert embedder.calls == [["Heading context: Readable text"]]
    with VeraDocument.open(str(out), embedding_function=embedder) as document:
        info = document.inspect()
        assert info["parser_name"] == "example"
        assert info["chunking_strategy"] == "example-native"
        result = document.search("Readable", mode="keyword", top_k=1)[0]
        assert result.chunk_id == "stable-chunk"
        assert result.text == "Readable text"
        regions = get_chunk_regions(document, result.chunk_id)
        assert regions[0]["block_id"] == "stable-block"
        assert [region["page_number"] for region in regions] == [1, 2]
    with sqlite3.connect(out) as connection:
        metadata = json.loads(
            connection.execute(
                "SELECT value FROM vera_metadata WHERE key='archive_metadata'"
            ).fetchone()[0]
        )
        assert metadata["parser_version"] == "1.2.3"


def test_embed_step_includes_chunks_without_contextualized_text(tmp_path):
    pdf = tmp_path / "source.pdf"
    out = tmp_path / "source.vera"
    pdf.write_bytes(b"%PDF body")

    class Pipeline:
        def ingest(self, source_path: str, options: IngestOptions) -> IngestResult:
            del source_path, options
            return IngestResult(
                pages=[ParsedPage(1, 612.0, 792.0, "Plain body")],
                blocks=[],
                chunks=[
                    IngestChunk(
                        chunk_id="plain",
                        text="Plain body",
                        page_start=1,
                        page_end=1,
                        heading_path="",
                        token_count=2,
                    )
                ],
                parser_name="plain",
                parser_version="1",
                chunking_strategy="plain",
            )

    class RecordingEmbedder:
        model_name = "recording"
        dimension = 2
        normalization = "l2"

        def __init__(self):
            self.calls: list[list[str]] = []

        def embed(self, texts):
            self.calls.append(list(texts))
            return np.asarray([[1.0, 0.0] for _ in texts], dtype=np.float32)

    register_ingest_pipeline("plain-body", lambda variant: Pipeline())
    embedder = RecordingEmbedder()
    convert(str(pdf), str(out), parser="plain-body", embedding_function=embedder)
    assert embedder.calls == [["Plain body"]]


def test_pipeline_result_rejects_unknown_block_references(tmp_path):
    pdf = tmp_path / "source.pdf"
    pdf.write_bytes(b"source")

    class Pipeline:
        def ingest(self, source_path, options):
            return IngestResult(
                pages=[ParsedPage(1, 1.0, 1.0, "text")],
                blocks=[],
                chunks=[
                    IngestChunk(
                        chunk_id="chunk",
                        text="text",
                        page_start=1,
                        page_end=1,
                        heading_path="",
                        token_count=1,
                        block_ids=["missing"],
                    )
                ],
                parser_name="broken",
                parser_version="1",
                chunking_strategy="broken",
            )

    register_ingest_pipeline("broken", lambda variant: Pipeline())
    with pytest.raises(ValueError, match="unknown block IDs"):
        convert(
            str(pdf),
            str(tmp_path / "out.vera"),
            parser="broken",
            embedding_function=type(
                "Embedder",
                (),
                {
                    "model_name": "unused",
                    "dimension": 1,
                    "normalization": "l2",
                    "embed": lambda self, texts: np.ones((len(texts), 1)),
                },
            )(),
        )


def test_pymupdf_descriptor_and_strict_options():
    descriptor = describe_ingest_pipeline("pymupdf")
    assert descriptor.spec == "pymupdf"
    assert {field.key for field in descriptor.fields} == {
        "chunk_size",
        "overlap",
        "ocr_mode",
        "ocr_language",
        "ocr_dpi",
        "ocr_download",
    }
    assert descriptor.variants == ()
    with pytest.raises(ValueError, match="Unknown PyMuPDF option"):
        PyMuPDFOptions.from_mapping({"ocr_drawn_text": "off"})
    with pytest.raises(UnknownIngestPipelineError, match="Unknown PyMuPDF pipeline variant"):
        describe_ingest_pipeline("pymupdf:plans")
    assert "pymupdf:plans" not in [
        item.spec for item in list_ingest_pipeline_descriptors(include_variants=True)
    ]
    assert descriptor.as_dict()["capabilities"]["ocr_engine"] == "tesseract"
    assert descriptor.capabilities.chunk_unit == "words"
    chunk_size = next(field for field in descriptor.fields if field.key == "chunk_size")
    overlap = next(field for field in descriptor.fields if field.key == "overlap")
    assert chunk_size.unit == "words"
    assert overlap.unit == "words"
    ocr_language = next(field for field in descriptor.fields if field.key == "ocr_language")
    assert ocr_language.type == "enum"
    assert ocr_language.allow_custom is True
    choice_values = [choice.value for choice in ocr_language.choices]
    assert choice_values[0] == "eng"
    assert "spa" in choice_values
    assert "fra" in choice_values
    assert any(choice.label == "Spanish (spa)" for choice in ocr_language.choices)
    options = PyMuPDFOptions.from_mapping({"chunk_size": 250, "overlap": 25})
    assert options.chunk_size == 250
    assert options.overlap == 25
    assert options.ocr_mode == "auto"
    # Combinations and unknown codes remain valid strings for CLI / custom installs.
    assert PyMuPDFOptions.from_mapping({"ocr_language": "eng+spa"}).ocr_language == "eng+spa"
    with pytest.raises(ValueError, match="Unknown PyMuPDF option"):
        PyMuPDFOptions.from_mapping({"chunk_size": 250, "bogus": 1})
    assert PyMuPDFOptions.from_mapping({"chunk_size": 100}).chunk_size == 100
    assert PyMuPDFOptions.from_mapping({"chunk_size": 3000}).chunk_size == 3000
    with pytest.raises(ValueError, match="chunk_size must be between 100 and 3000"):
        PyMuPDFOptions.from_mapping({"chunk_size": 0})
    with pytest.raises(ValueError, match="chunk_size must be between 100 and 3000"):
        PyMuPDFOptions.from_mapping({"chunk_size": 99})
    with pytest.raises(ValueError, match="chunk_size must be between 100 and 3000"):
        PyMuPDFOptions.from_mapping({"chunk_size": 99999})


def test_fields_from_dataclass_derives_descriptor_fields_from_metadata():
    from dataclasses import dataclass, field

    from vera_ingest.descriptors import fields_from_dataclass

    @dataclass(frozen=True)
    class Options:
        chunk_size: int = field(default=250, metadata={"label": "Chunk size", "minimum": 10})
        ocr_mode: str = field(
            default="auto", metadata={"type": "enum", "choices": (("auto", "Auto"),)}
        )
        internal: str = "not advertised"  # no metadata: omitted from the descriptor

    fields = fields_from_dataclass(Options)

    assert [item.key for item in fields] == ["chunk_size", "ocr_mode"]
    chunk_size_field = fields[0]
    assert chunk_size_field.label == "Chunk size"
    assert chunk_size_field.type == "integer"  # inferred from the `int` annotation
    assert chunk_size_field.default == 250
    assert chunk_size_field.minimum == 10
    ocr_mode_field = fields[1]
    assert ocr_mode_field.type == "enum"  # explicit override
    assert [choice.value for choice in ocr_mode_field.choices] == ["auto"]


def test_pipeline_options_mixin_derives_from_mapping_from_metadata():
    from dataclasses import dataclass, field

    @dataclass(frozen=True)
    class WidgetOptions(PipelineOptions):
        chunk_size: int = field(default=250, metadata={"label": "Chunk size", "minimum": 10})
        overlap: int = field(default=0, metadata={"label": "Overlap", "minimum": 0})
        ocr_mode: str = field(
            default="auto", metadata={"choices": (("auto", "Auto"), ("off", "Off"))}
        )
        ocr_language: str = field(
            default="eng",
            metadata={"choices": (("eng", "English"),), "allow_custom": True},
        )
        verbose: bool = field(default=False, metadata={"label": "Verbose"})

    # No from_mapping written anywhere above — it's inherited.
    assert "from_mapping" not in WidgetOptions.__dict__

    assert WidgetOptions.from_mapping(None) == WidgetOptions()
    assert WidgetOptions.from_mapping({"chunk_size": 500, "verbose": True}) == WidgetOptions(
        chunk_size=500, verbose=True
    )
    # minimum=10 is enforced as a floor; minimum=0 still allows overlap=0.
    assert WidgetOptions.from_mapping({"overlap": 0}).overlap == 0
    assert WidgetOptions.from_mapping({"chunk_size": 10}).chunk_size == 10
    with pytest.raises(ValueError, match="chunk_size must be at least 10"):
        WidgetOptions.from_mapping({"chunk_size": 0})
    # choices without allow_custom is enforced strictly.
    with pytest.raises(ValueError, match="Unsupported ocr_mode"):
        WidgetOptions.from_mapping({"ocr_mode": "bogus"})
    # choices with allow_custom accepts values outside the advertised list.
    assert WidgetOptions.from_mapping({"ocr_language": "eng+spa"}).ocr_language == "eng+spa"
    with pytest.raises(ValueError, match="Unknown Widget option"):
        WidgetOptions.from_mapping({"bogus": 1})


def test_pipeline_options_ignored_keys_are_dropped_not_rejected():
    from dataclasses import dataclass, field

    @dataclass(frozen=True)
    class WidgetOptions(PipelineOptions):
        ignored_keys = frozenset({"legacy_only"})

        chunk_size: int = field(default=250, metadata={"label": "Chunk size"})

    # A legacy compatibility key that isn't a real field is silently dropped...
    assert WidgetOptions.from_mapping({"legacy_only": 1}) == WidgetOptions()
    # ...but a key that's neither a real field nor ignored is still rejected.
    with pytest.raises(ValueError, match="Unknown Widget option"):
        WidgetOptions.from_mapping({"typo": 1})


def test_descriptor_fallback_for_undescribed_plugins():
    register_ingest_pipeline("opaque", lambda _variant: object())
    descriptor = describe_ingest_pipeline("opaque")
    assert isinstance(descriptor, PipelineDescriptor)
    assert descriptor.fields == ()
    assert "did not publish" in descriptor.notes[0]
    specs = [item.spec for item in list_ingest_pipeline_descriptors()]
    assert "opaque" in specs
    assert "pymupdf" in specs


def test_prepare_pipeline_options_respects_descriptor_and_explicit_overrides():
    merged = prepare_pipeline_options(
        spec="pymupdf",
        legacy_options={
            "chunk_size": 400,
            "overlap": 50,
            "ocr_mode": "force",
            "ocr_language": "eng",
            "ocr_dpi": 200,
        },
        pipeline_options={"chunk_size": 900, "ocr_language": "deu"},
    )
    assert merged == {
        "chunk_size": 900,
        "overlap": 50,
        "ocr_mode": "force",
        "ocr_language": "deu",
        "ocr_dpi": 200,
    }


def test_convert_forwards_thin_request_and_isolates_legacy_keys(tmp_path):
    pdf = tmp_path / "source.pdf"
    pdf.write_bytes(b"%PDF isolated")

    class Capturing:
        def __init__(self):
            self.request = None

        def ingest(self, source_path, options):
            self.request = options
            return IngestResult(
                pages=[ParsedPage(1, 1.0, 1.0, "readable")],
                blocks=[
                    IngestBlock(
                        block_id="b1",
                        page_number=1,
                        block_type="paragraph",
                        text="readable",
                    )
                ],
                chunks=[
                    IngestChunk(
                        chunk_id="c1",
                        text="readable",
                        page_start=1,
                        page_end=1,
                        heading_path="",
                        token_count=1,
                        block_ids=["b1"],
                    )
                ],
                parser_name="capture",
                parser_version="1",
                chunking_strategy="capture",
            )

    undescribed = Capturing()
    described = Capturing()
    register_ingest_pipeline("undescribed", lambda _variant: undescribed)
    register_ingest_pipeline("described", lambda _variant: described)
    register_ingest_pipeline_descriptor(
        "described",
        lambda _variant: PipelineDescriptor(
            provider="described",
            variant="",
            spec="described",
            label="described",
            fields=(
                PipelineField(
                    key="chunk_size",
                    label="Chunk size",
                    type="integer",
                    default=500,
                ),
            ),
        ),
    )

    class Embedder:
        model_name = "isolation-test"
        dimension = 2
        normalization = "l2"

        def embed(self, texts):
            return np.asarray([[1.0, 0.0] for _ in texts], dtype=np.float32)

    convert(
        str(pdf),
        str(tmp_path / "u.vera"),
        parser="undescribed",
        embedding_function=Embedder(),
        overlap=33,
        ocr_dpi=222,
        store_original=False,
    )
    convert(
        str(pdf),
        str(tmp_path / "d.vera"),
        parser="described",
        embedding_function=Embedder(),
        overlap=33,
        ocr_dpi=222,
        chunk_size=321,
        pipeline_options={"chunk_size": 654},
        store_original=False,
    )

    assert isinstance(undescribed.request, IngestRequest)
    assert undescribed.request.pipeline_options["overlap"] == 33
    assert "ocr_dpi" not in undescribed.request.pipeline_options
    assert "ocr_language" not in undescribed.request.pipeline_options
    assert "ocr_download" not in undescribed.request.pipeline_options
    assert isinstance(described.request, IngestRequest)
    assert described.request.pipeline_options == {"chunk_size": 654}
    assert "overlap" not in described.request.pipeline_options
    assert "ocr_dpi" not in described.request.pipeline_options


def test_prepare_does_not_forward_tesseract_legacy_keys_to_non_tesseract():
    register_ingest_pipeline("rapidocr", lambda _variant: object())
    register_ingest_pipeline_descriptor(
        "rapidocr",
        lambda _variant: PipelineDescriptor(
            provider="rapidocr",
            variant="",
            spec="rapidocr",
            label="rapidocr",
            capabilities=PipelineCapabilities(
                overlap_supported=False,
                ocr_engine="rapidocr",
                ocr_dpi_supported=False,
            ),
            fields=(
                PipelineField(
                    key="chunk_size",
                    label="Chunk size",
                    type="integer",
                    default=500,
                ),
                PipelineField(
                    key="ocr_mode",
                    label="OCR mode",
                    type="enum",
                    default="auto",
                ),
                PipelineField(
                    key="ocr_language",
                    label="OCR language",
                    type="string",
                    default="en",
                ),
            ),
        ),
    )

    merged = prepare_pipeline_options(
        spec="rapidocr",
        legacy_options={
            "chunk_size": 500,
            "overlap": 75,
            "ocr_mode": "auto",
            "ocr_language": "eng",
            "ocr_dpi": 300,
            "ocr_download": False,
        },
    )
    assert merged == {"chunk_size": 500, "ocr_mode": "auto"}
    assert "ocr_language" not in merged
    assert "ocr_dpi" not in merged
    assert "ocr_download" not in merged

    overridden = prepare_pipeline_options(
        spec="rapidocr",
        legacy_options={"ocr_language": "eng", "ocr_mode": "auto"},
        pipeline_options={"ocr_language": "fr"},
    )
    assert overridden["ocr_language"] == "fr"
    assert overridden["ocr_mode"] == "auto"

    explicit_eng = prepare_pipeline_options(
        spec="rapidocr",
        legacy_options={"ocr_language": "eng"},
        pipeline_options={"ocr_language": "eng"},
    )
    assert explicit_eng["ocr_language"] == "eng"


def test_convert_does_not_leak_tesseract_ocr_language_to_non_tesseract(tmp_path):
    pdf = tmp_path / "source.pdf"
    pdf.write_bytes(b"%PDF isolated")

    class Capturing:
        def __init__(self):
            self.request = None

        def ingest(self, source_path, options):
            self.request = options
            return IngestResult(
                pages=[ParsedPage(1, 1.0, 1.0, "readable")],
                blocks=[
                    IngestBlock(
                        block_id="b1",
                        page_number=1,
                        block_type="paragraph",
                        text="readable",
                    )
                ],
                chunks=[
                    IngestChunk(
                        chunk_id="c1",
                        text="readable",
                        page_start=1,
                        page_end=1,
                        heading_path="",
                        token_count=1,
                        block_ids=["b1"],
                    )
                ],
                parser_name="rapidocr",
                parser_version="1",
                chunking_strategy="capture",
            )

    capturing = Capturing()
    register_ingest_pipeline("rapidocr", lambda _variant: capturing)
    register_ingest_pipeline_descriptor(
        "rapidocr",
        lambda _variant: PipelineDescriptor(
            provider="rapidocr",
            variant="",
            spec="rapidocr",
            label="rapidocr",
            capabilities=PipelineCapabilities(ocr_engine="rapidocr"),
            fields=(
                PipelineField(
                    key="ocr_language",
                    label="OCR language",
                    type="string",
                    default="en",
                ),
                PipelineField(
                    key="ocr_mode",
                    label="OCR mode",
                    type="enum",
                    default="auto",
                ),
            ),
        ),
    )

    class Embedder:
        model_name = "isolation-test"
        dimension = 2
        normalization = "l2"

        def embed(self, texts):
            return np.asarray([[1.0, 0.0] for _ in texts], dtype=np.float32)

    convert(
        str(pdf),
        str(tmp_path / "out.vera"),
        parser="rapidocr",
        embedding_function=Embedder(),
        store_original=False,
    )

    assert capturing.request.pipeline_options.get("ocr_language") != "eng"
    assert "ocr_language" not in capturing.request.pipeline_options
    assert "ocr_mode" not in capturing.request.pipeline_options


def test_ingest_options_to_request_preserves_explicit_pipeline_options():
    request = IngestOptions(
        chunk_size=100,
        overlap=1,
        pipeline_options={"chunk_size": 777, "custom": True},
    ).to_request()
    assert request.pipeline_options["chunk_size"] == 777
    assert request.pipeline_options["custom"] is True
    assert request.pipeline_options["overlap"] == 1
    assert "ocr_language" not in request.pipeline_options
    assert "ocr_dpi" not in request.pipeline_options


def test_descriptor_entry_points_are_discovered_lazily(monkeypatch):
    pipeline_module = importlib.import_module("vera_ingest.pipeline")

    class Pipeline:
        def ingest(self, source_path, options):
            raise AssertionError("not called")

    class PipelineEntry:
        name = "hinted"

        def load(self):
            return lambda variant: Pipeline()

    class DescriptorEntry:
        name = "hinted"

        def load(self):
            return lambda variant: PipelineDescriptor(
                provider="hinted",
                variant="",
                spec="hinted",
                label="hinted",
                fields=(),
            )

    reset_ingest_pipeline_registry()

    def fake_entry_points(**kwargs):
        group = kwargs.get("group")
        if group == "vera.ingest_pipelines":
            return [PipelineEntry()]
        if group == "vera.ingest_pipeline_descriptors":
            return [DescriptorEntry()]
        return []

    monkeypatch.setattr(pipeline_module, "entry_points", fake_entry_points)
    descriptor = describe_ingest_pipeline("hinted")
    assert descriptor.spec == "hinted"
    assert descriptor.label == "hinted"


def _readable_ingest_result(parser_name: str = "capture") -> IngestResult:
    return IngestResult(
        pages=[ParsedPage(1, 1.0, 1.0, "readable")],
        blocks=[
            IngestBlock(
                block_id="b1",
                page_number=1,
                block_type="paragraph",
                text="readable",
            )
        ],
        chunks=[
            IngestChunk(
                chunk_id="c1",
                text="readable",
                page_start=1,
                page_end=1,
                heading_path="",
                token_count=1,
                block_ids=["b1"],
            )
        ],
        parser_name=parser_name,
        parser_version="1",
        chunking_strategy="capture",
    )


class _TinyEmbedder:
    model_name = "isolation-test"
    dimension = 2
    normalization = "l2"

    def embed(self, texts):
        return np.asarray([[1.0, 0.0] for _ in texts], dtype=np.float32)


def test_convert_omitted_legacy_kwargs_use_pipeline_default(tmp_path):
    pdf = tmp_path / "source.pdf"
    pdf.write_bytes(b"%PDF isolated")
    captured = {}

    class Capturing:
        def ingest(self, source_path, options):
            captured["options"] = options
            return _readable_ingest_result("wide")

    register_ingest_pipeline("wide", lambda _variant: Capturing())
    register_ingest_pipeline_descriptor(
        "wide",
        lambda _variant: PipelineDescriptor(
            provider="wide",
            variant="",
            spec="wide",
            label="wide",
            fields=(
                PipelineField(
                    key="chunk_size",
                    label="Chunk size",
                    type="integer",
                    default=2000,
                ),
            ),
        ),
    )

    convert(
        str(pdf),
        str(tmp_path / "out.vera"),
        parser="wide",
        embedding_function=_TinyEmbedder(),
        store_original=False,
    )
    assert "chunk_size" not in captured["options"].pipeline_options

    convert(
        str(pdf),
        str(tmp_path / "explicit.vera"),
        parser="wide",
        embedding_function=_TinyEmbedder(),
        chunk_size=321,
        store_original=False,
    )
    assert captured["options"].pipeline_options["chunk_size"] == 321


def test_overlap_carry_does_not_exceed_chunk_size():
    first = " ".join(f"a{i}" for i in range(8))
    second = " ".join(f"b{i}" for i in range(6))
    blocks = [
        ("b1", ParsedBlock(1, "paragraph", first)),
        ("b2", ParsedBlock(1, "paragraph", second)),
    ]
    chunk_size = 10
    chunks = build_chunks_from_blocks(blocks, chunk_size=chunk_size, overlap=5)
    assert chunks
    assert all(chunk.token_count <= chunk_size for chunk in chunks)
    assert max(chunk.token_count for chunk in chunks) == chunk_size


def test_entry_point_load_does_not_hold_registry_lock(monkeypatch):
    pipeline_module = importlib.import_module("vera_ingest.pipeline")
    started = threading.Event()
    release = threading.Event()

    class Pipeline:
        def ingest(self, source_path, options):
            raise AssertionError("not called")

    class SlowEntry:
        name = "slow"

        def load(self):
            started.set()
            assert release.wait(timeout=5), "entry.load was not released"
            return lambda variant: Pipeline()

    reset_ingest_pipeline_registry()

    def fake_entry_points(**kwargs):
        group = kwargs.get("group")
        if group == "vera.ingest_pipelines":
            return [SlowEntry()]
        return []

    monkeypatch.setattr(pipeline_module, "entry_points", fake_entry_points)

    worker = threading.Thread(target=list_ingest_pipelines)
    worker.start()
    assert started.wait(timeout=5), "entry.load did not start"
    register_ingest_pipeline("other-ep", lambda _variant: Pipeline())
    release.set()
    worker.join(timeout=5)
    assert not worker.is_alive()
    assert "slow" in list_ingest_pipelines()


def test_chunk_parent_metadata_survives_convert(tmp_path):
    """A plugin parent string is stored and flattened onto the search hit."""
    from vera_ingest import PARENT_METADATA_KEY
    from vera_ingest.viewer import result_payload

    assert PARENT_METADATA_KEY == "parent"
    pdf = tmp_path / "source.pdf"
    pdf.write_bytes(b"%PDF parent")

    class Pipeline:
        def ingest(self, source_path, options):
            return IngestResult(
                pages=[ParsedPage(1, 1.0, 1.0, "grouped plain")],
                blocks=[
                    IngestBlock(
                        block_id="b1",
                        page_number=1,
                        block_type="paragraph",
                        text="grouped plain",
                    )
                ],
                chunks=[
                    IngestChunk(
                        chunk_id="grouped",
                        text="grouped alpha passage",
                        page_start=1,
                        page_end=1,
                        heading_path="Sheet",
                        token_count=3,
                        block_ids=["b1"],
                        metadata={PARENT_METADATA_KEY: "set-a"},
                    ),
                    IngestChunk(
                        chunk_id="plain",
                        text="plain beta passage",
                        page_start=1,
                        page_end=1,
                        heading_path="Sheet",
                        token_count=3,
                        block_ids=["b1"],
                    ),
                ],
                parser_name="parent",
                parser_version="1",
                chunking_strategy="parent",
            )

    register_ingest_pipeline("parent-meta", lambda _variant: Pipeline())

    class Embedder:
        model_name = "parent-test"
        dimension = 2
        normalization = "l2"

        def embed(self, texts):
            return np.asarray([[1.0, 0.0] for _ in texts], dtype=np.float32)

    out = tmp_path / "parent.vera"
    convert(
        str(pdf),
        str(out),
        parser="parent-meta",
        embedding_function=Embedder(),
        store_original=False,
    )
    doc = VeraDocument.open(str(out))
    try:
        stored = {row["chunk_id"]: row["metadata"] for row in doc.iter_chunk_metadata()}
        assert stored["grouped"]["parent"] == "set-a"
        assert "parent" not in stored["plain"]
        grouped = doc.search("grouped alpha", mode="keyword", top_k=1)[0]
        plain = doc.search("plain beta", mode="keyword", top_k=1)[0]
        grouped_payload = result_payload(grouped)
        plain_payload = result_payload(plain)
        assert grouped_payload["parent"] == "set-a"
        assert "parent" not in plain_payload
    finally:
        doc.close()


def test_convert_stores_pipeline_user_manifest(tmp_path):
    pdf = tmp_path / "source.pdf"
    out = tmp_path / "source.vera"
    pdf.write_bytes(b"%PDF body")
    cards = {
        "fields": [
            {
                "name": "lot_acres",
                "kind": "number",
                "scope": "document",
                "embed": False,
                "hint": "Lot area in acres from the cover sheet.",
            }
        ]
    }

    class Pipeline:
        def ingest(self, source_path: str, options: IngestOptions) -> IngestResult:
            del source_path, options
            return IngestResult(
                pages=[ParsedPage(1, 612.0, 792.0, "Lot is 2 acres")],
                blocks=[],
                chunks=[
                    IngestChunk(
                        chunk_id="chunk-1",
                        text="Lot is 2 acres",
                        page_start=1,
                        page_end=1,
                        heading_path="",
                        token_count=4,
                    )
                ],
                parser_name="example",
                parser_version="1",
                chunking_strategy="example",
                user_manifest=cards,
            )

    class Embedder:
        model_name = "map-test"
        dimension = 2
        normalization = "l2"

        def embed(self, texts):
            return np.asarray([[1.0, 0.0] for _ in texts], dtype=np.float32)

    register_ingest_pipeline("map-example", lambda _variant: Pipeline())
    try:
        convert(str(pdf), str(out), parser="map-example", embedding_function=Embedder())
        document = VeraDocument.open(out)
        try:
            stored = document.metadata["user_manifest"]["fields"][0]
        finally:
            document.close()
    finally:
        reset_ingest_pipeline_registry()
    assert stored["name"] == "lot_acres"
    assert stored["kind"] == "number"
    assert stored["scope"] == "document"
    assert stored["embed"] is False
    assert stored["hint"] == "Lot area in acres from the cover sheet."


def test_metadata_keys_reserve_preview_id_and_allow_title():
    assert is_reserved_metadata_key("viewer_preview_attachment_id")
    assert not is_reserved_metadata_key("title")


def test_convert_rejects_reserved_preview_id_and_keeps_title(tmp_path):
    pdf = tmp_path / "source.pdf"
    pdf.write_bytes(b"%PDF body")

    class Pipeline:
        def ingest(self, source_path: str, options: IngestOptions) -> IngestResult:
            del source_path, options
            return IngestResult(
                pages=[ParsedPage(1, 612.0, 792.0, "Title page")],
                blocks=[],
                chunks=[
                    IngestChunk(
                        chunk_id="chunk-1",
                        text="Title page",
                        page_start=1,
                        page_end=1,
                        heading_path="",
                        token_count=2,
                    )
                ],
                parser_name="example",
                parser_version="1",
                chunking_strategy="example",
            )

    class Embedder:
        model_name = "key-test"
        dimension = 2
        normalization = "l2"

        def embed(self, texts):
            return np.asarray([[1.0, 0.0] for _ in texts], dtype=np.float32)

    register_ingest_pipeline("key-example", lambda _variant: Pipeline())
    try:
        with pytest.raises(ReservedMetadataKeyError):
            convert(
                str(pdf),
                str(tmp_path / "blocked.vera"),
                parser="key-example",
                embedding_function=Embedder(),
                metadata={"viewer_preview_attachment_id": "nope"},
            )
        out = tmp_path / "titled.vera"
        convert(
            str(pdf),
            str(out),
            parser="key-example",
            embedding_function=Embedder(),
            metadata={"title": "Cover"},
        )
        document = VeraDocument.open(out)
        try:
            assert document.metadata["title"] == "Cover"
        finally:
            document.close()
    finally:
        reset_ingest_pipeline_registry()


def test_convert_folds_embed_true_fields_into_vectors(tmp_path):
    pdf = tmp_path / "source.pdf"
    out = tmp_path / "source.vera"
    pdf.write_bytes(b"%PDF body")
    seen: list[str] = []

    class Pipeline:
        def ingest(self, source_path: str, options: IngestOptions) -> IngestResult:
            del source_path, options
            return IngestResult(
                pages=[ParsedPage(1, 612.0, 792.0, "Lot is 2 acres")],
                blocks=[],
                chunks=[
                    IngestChunk(
                        chunk_id="chunk-1",
                        text="Lot is 2 acres",
                        page_start=1,
                        page_end=1,
                        heading_path="",
                        token_count=4,
                    ),
                    IngestChunk(
                        chunk_id="chunk-2",
                        text="Already folded",
                        embedding_text="city: Peachtree City\nAlready folded",
                        page_start=1,
                        page_end=1,
                        heading_path="",
                        token_count=2,
                    ),
                ],
                parser_name="example",
                parser_version="1",
                chunking_strategy="example",
                archive_metadata={"city": "Peachtree City"},
                user_manifest={
                    "fields": [
                        {
                            "name": "city",
                            "kind": "string",
                            "scope": "document",
                            "embed": True,
                            "hint": "City on the cover sheet.",
                        }
                    ]
                },
            )

    class Embedder:
        model_name = "embed-flag-test"
        dimension = 2
        normalization = "l2"

        def embed(self, texts):
            seen.extend(texts)
            return np.asarray([[1.0, 0.0] for _ in texts], dtype=np.float32)

    register_ingest_pipeline("embed-flag-example", lambda _variant: Pipeline())
    try:
        convert(str(pdf), str(out), parser="embed-flag-example", embedding_function=Embedder())
        document = VeraDocument.open(out)
        try:
            stored = document.metadata["user_manifest"]
        finally:
            document.close()
    finally:
        reset_ingest_pipeline_registry()
    assert seen[0] == "Lot is 2 acres\ncity: Peachtree City"
    assert seen[1] == "city: Peachtree City\nAlready folded"
    assert seen[1].count("city: Peachtree City") == 1
    assert stored["embed_verified"] is True
    assert stored["fields"][0]["embed"] is True
