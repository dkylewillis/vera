"""Page rasterization for lab reports."""

from __future__ import annotations

import base64
import re
from typing import Any


def parse_page_selection(
    pages: str | None,
    *,
    max_pages: int,
    page_count: int,
) -> tuple[list[int], bool]:
    """Return selected 1-based page numbers and whether any were omitted.

    ``pages`` may be a comma-separated list of numbers and ranges (``1-5,8``).
    When omitted, the first ``max_pages`` pages are selected.
    """
    if page_count <= 0:
        return [], False
    if pages:
        selected: set[int] = set()
        for part in pages.split(","):
            token = part.strip()
            if not token:
                continue
            if "-" in token:
                start_text, end_text = token.split("-", 1)
                start = int(start_text.strip())
                end = int(end_text.strip())
                if start > end:
                    start, end = end, start
                selected.update(range(start, end + 1))
            else:
                selected.add(int(token))
        ordered = [page for page in sorted(selected) if 1 <= page <= page_count]
        omitted = len(ordered) < page_count or any(
            page < 1 or page > page_count for page in selected
        )
        if len(ordered) > max_pages:
            ordered = ordered[:max_pages]
            omitted = True
        return ordered, omitted or len(ordered) < page_count

    limit = min(max_pages, page_count)
    return list(range(1, limit + 1)), limit < page_count


DEFAULT_MAX_PAGE_PX = 1600
DEFAULT_MAX_FIGURE_PX = 960
DEFAULT_JPEG_QUALITY = 82
_COMPACT_MIN_BYTES = 32 * 1024


def compact_image_data_url(
    data: bytes,
    mime_type: str | None,
    *,
    max_px: int = DEFAULT_MAX_FIGURE_PX,
    jpeg_quality: int = DEFAULT_JPEG_QUALITY,
) -> str:
    """Return a compact data URL for a figure preview inside the HTML report.

    Small images are kept verbatim. Large raster figures are scaled to fit
    ``max_px`` and re-encoded as JPEG so multi-sheet drawing sets do not bloat
    the self-contained HTML into hundreds of megabytes.
    """
    mime = mime_type or "application/octet-stream"
    if len(data) < _COMPACT_MIN_BYTES or not mime.startswith("image/") or mime == "image/svg+xml":
        return f"data:{mime};base64,{base64.b64encode(data).decode('ascii')}"
    try:
        import pymupdf as fitz

        doc = fitz.open(stream=data, filetype=mime.split("/", 1)[1])
        try:
            page = doc.load_page(0)
            longest = max(float(page.rect.width), float(page.rect.height), 1.0)
            scale = min(1.0, max_px / longest) if max_px > 0 else 1.0
            pixmap = page.get_pixmap(matrix=fitz.Matrix(scale, scale), alpha=False)
            jpeg = pixmap.tobytes("jpeg", jpg_quality=jpeg_quality)
        finally:
            doc.close()
        if len(jpeg) < len(data):
            return f"data:image/jpeg;base64,{base64.b64encode(jpeg).decode('ascii')}"
    except Exception:
        pass
    return f"data:{mime};base64,{base64.b64encode(data).decode('ascii')}"


def rasterize_pages(
    source_bytes: bytes,
    page_numbers: list[int],
    *,
    dpi: int = 96,
    max_px: int = DEFAULT_MAX_PAGE_PX,
    jpeg_quality: int = DEFAULT_JPEG_QUALITY,
) -> dict[int, dict[str, Any]]:
    """Render selected PDF pages to compact JPEG data URLs.

    Large-format sheets (such as 36×24" construction plans) are scaled so their
    longest pixel edge stays within ``max_px`` while ordinary letter/A4 pages
    render at the requested ``dpi``. Overlay coordinates use PDF page points,
    so scaling the raster never shifts bounding boxes.

    Returns a mapping of page_number -> {data_url, width, height}.
    """
    import pymupdf as fitz

    if dpi < 36 or dpi > 300:
        raise ValueError("dpi must be between 36 and 300")

    rendered: dict[int, dict[str, Any]] = {}
    document = fitz.open(stream=source_bytes, filetype="pdf")
    try:
        base_scale = dpi / 72.0
        for page_number in page_numbers:
            if page_number < 1 or page_number > document.page_count:
                continue
            page = document.load_page(page_number - 1)
            longest_pt = max(float(page.rect.width), float(page.rect.height), 1.0)
            scale = base_scale
            if max_px > 0 and longest_pt * scale > max_px:
                scale = max_px / longest_pt
            pixmap = page.get_pixmap(matrix=fitz.Matrix(scale, scale), alpha=False)
            jpeg = pixmap.tobytes("jpeg", jpg_quality=jpeg_quality)
            data_url = f"data:image/jpeg;base64,{base64.b64encode(jpeg).decode('ascii')}"
            rendered[page_number] = {
                "data_url": data_url,
                "width": pixmap.width,
                "height": pixmap.height,
            }
    finally:
        document.close()
    return rendered


_RANGE_RE = re.compile(r"^\d+(-\d+)?(,\d+(-\d+)?)*$")


def validate_pages_arg(pages: str | None) -> str | None:
    """Return ``pages`` after a light format check, or raise ValueError."""
    if pages is None or pages.strip() == "":
        return None
    cleaned = pages.replace(" ", "")
    if not _RANGE_RE.match(cleaned):
        raise ValueError(f"Invalid --pages value {pages!r}; expected forms like '1-5,8' or '3'")
    return cleaned
