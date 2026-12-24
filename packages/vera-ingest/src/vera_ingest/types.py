from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any


@dataclass
class ParsedPage:
    """Single page extracted from a source document."""

    page_number: int
    width: float | None
    height: float | None
    text: str


@dataclass
class ParsedBlock:
    """Layout block from a parser before a stable ``block_id`` is assigned.

    First-party pipelines (and most custom parsers) emit these, then convert
    with :meth:`IngestBlock.from_parsed` before returning
    :class:`IngestResult`. Pipelines that mint IDs while parsing can
    construct :class:`IngestBlock` directly.
    """

    page_number: int
    block_type: str
    text: str
    bbox: tuple[float, float, float, float] | None = None
    heading_level: int | None = None
    image_bytes: bytes | None = None
    image_ext: str = ""


@dataclass
class IngestBlock:
    """Normalized layout block produced by an ingest pipeline.

    ``block_id`` must be stable for the same source and pipeline. Bounding boxes
    use page points with a top-left origin.
    """

    block_id: str
    page_number: int
    block_type: str
    text: str
    bbox: tuple[float, float, float, float] | None = None
    heading_level: int | None = None
    image_bytes: bytes | None = None
    image_ext: str = ""
    regions: list[dict[str, Any]] = field(default_factory=list)

    @classmethod
    def from_parsed(
        cls,
        block_id: str,
        block: ParsedBlock,
        *,
        regions: list[dict[str, Any]] | None = None,
    ) -> IngestBlock:
        """Copy parser output into an archive-ready block with a stable id.

        Use this when a parser (including ``parse_pdf_structured``) returns
        :class:`ParsedBlock` values. Pipelines that mint IDs while parsing can
        construct :class:`IngestBlock` directly.
        """
        return cls(
            block_id=block_id,
            page_number=block.page_number,
            block_type=block.block_type,
            text=block.text,
            bbox=block.bbox,
            heading_level=block.heading_level,
            image_bytes=block.image_bytes,
            image_ext=block.image_ext,
            regions=list(regions or []),
        )


# Implements the chunk parent key defined in docs/creating-an-ingest-pipeline.md
# ("Chunk parent"). That section owns the name and its meaning.
PARENT_METADATA_KEY = "parent"


@dataclass
class IngestChunk:
    """Readable chunk text and its normalized provenance.

    ``embedding_text`` may provide contextualized text for embedding while
    leaving ``text`` readable and keyword-searchable in the archive.
    ``metadata`` may include :data:`PARENT_METADATA_KEY` when this chunk
    belongs with others under one citation heading. The pipeline guide's
    "Chunk parent" section defines that key.
    """

    chunk_id: str
    text: str
    page_start: int
    page_end: int
    heading_path: str
    token_count: int
    block_ids: list[str] = field(default_factory=list)
    embedding_text: str | None = None
    metadata: dict[str, Any] = field(default_factory=dict)


@dataclass
class IngestRequest:
    """Thin shared request passed to ingest pipelines.

    Provider-specific settings live in ``pipeline_options``. Chunking and OCR
    defaults are owned by each pipeline, not by this shared request.
    """

    variant: str = ""
    cancel: Any | None = None
    pipeline_options: dict[str, Any] = field(default_factory=dict)


@dataclass
class IngestOptions:
    """Deprecated Tesseract-shaped options retained for compatibility.

    Prefer :class:`IngestRequest` with ``pipeline_options``. Constructing this
    type still works for older plugins and tests; call :meth:`to_request` before
    invoking modern pipelines.
    """

    chunk_size: int = 500
    overlap: int = 75
    ocr_mode: str = "auto"
    ocr_language: str = "eng"
    ocr_dpi: int = 300
    variant: str = ""
    cancel: Any | None = None
    pipeline_options: dict[str, Any] = field(default_factory=dict)

    def to_request(self) -> IngestRequest:
        """Convert compatibility fields into a thin :class:`IngestRequest`.

        Tesseract-shaped aliases (``ocr_language``, ``ocr_dpi``) are not
        stuffed into ``pipeline_options``; put them on ``pipeline_options``
        (or use :func:`~vera_ingest.pipeline.prepare_pipeline_options`) so
        non-Tesseract pipelines keep their own language/DPI defaults.
        """
        merged = {
            "chunk_size": self.chunk_size,
            "overlap": self.overlap,
            "ocr_mode": self.ocr_mode,
        }
        merged.update(self.pipeline_options)
        return IngestRequest(
            variant=self.variant,
            cancel=self.cancel,
            pipeline_options=merged,
        )


def ensure_ingest_request(options: IngestRequest | IngestOptions) -> IngestRequest:
    """Return ``options`` as an :class:`IngestRequest`, converting deprecated :class:`IngestOptions`."""
    if isinstance(options, IngestRequest):
        return options
    return options.to_request()


@dataclass
class IngestPreview:
    """Viewer payload generated at ingest and stored beside the original file.

    Word stores a Markdown preview. Slides and sheets store JSON the desktop
    viewer renders directly. ``None`` leaves existing pipelines unchanged.
    """

    media_type: str
    filename: str
    data: bytes


@dataclass
class IngestAttachment:
    """Extra archive attachment emitted by a pipeline (for example a callout graph)."""

    id: str
    media_type: str
    filename: str
    data: bytes
    metadata: dict[str, Any] = field(default_factory=dict)


@dataclass
class IngestResult:
    """Normalized bundle consumed by VERA's shared archive writer."""

    pages: list[ParsedPage]
    blocks: list[IngestBlock]
    chunks: list[IngestChunk]
    parser_name: str
    parser_version: str
    chunking_strategy: str
    diagnostics: dict[str, Any] = field(default_factory=dict)
    viewer_preview: IngestPreview | None = None
    warnings: list[str] = field(default_factory=list)
    notes: list[str] = field(default_factory=list)
    attachments: list[IngestAttachment] = field(default_factory=list)
    # Scalar facts the pipeline wants on the archive header (set-level filters).
    archive_metadata: dict[str, Any] = field(default_factory=dict)
    # Per-file field cards (name, kind, scope, embed, hint). Stored as
    # archive_metadata["user_manifest"] because archive_metadata itself is scalar-only.
    user_manifest: dict[str, Any] | None = None
    # Older plugins still pass the previous field name.
    metadata_map: dict[str, Any] | None = field(default=None, repr=False)

    def __post_init__(self) -> None:
        if self.user_manifest is None and self.metadata_map is not None:
            self.user_manifest = self.metadata_map
