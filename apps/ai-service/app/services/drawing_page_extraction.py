"""Reads one page of a drawing PDF: native text, title-block candidates and targeted OCR.

This is the work behind POST /drawings/extract-structured. It runs in its own short-lived
process (app/services/drawing_extraction_worker.py, started by drawing_extraction_runner.py),
never inside the web service: pdfium, OpenCV and Tesseract allocate hundreds of MB on a
heavy sheet, and memory freed inside a long-running Python process is mostly not handed
back to the system, so drawings read one after another used to ratchet the 512 MB
container up until it was killed (Dec 24: 97 MB to 456 MB over ten drawings, then two
restarts). A process that exits returns everything.

The result is a plain dict in the shape of routers/drawing_extraction.py's
DrawingExtractionResponse, so it can cross the process boundary as JSON.
"""
from __future__ import annotations

import logging
from dataclasses import asdict
from typing import Any

import pypdfium2 as pdfium

from app.services.drawing_vision import (
    MAX_OCR_REGIONS,
    RASTERIZE_DPI,
    bitmap_to_grayscale,
    crop_render_scale,
    detect_title_block_candidates,
    detect_title_block_region_from_native_text,
    grid_detection_scale,
    native_text_runs_in_region,
    pdf_rect_to_pixel_run,
    region_crop_margins_pt,
    rescale_region,
    rescale_runs,
)
from app.services.ocr_text import TextRun

logger = logging.getLogger(__name__)

# Below this, the page's own native text layer is treated as having nothing useful at
# all -- mirrors apps/api's MIN_USABLE_TEXT_LENGTH (pdf-text-extractor.ts); it only gates
# whether the whole-page OCR last resort is worth attempting.
MIN_USABLE_NATIVE_TEXT_LENGTH = 20


class ExtractionRejected(Exception):
    """The file or the request cannot be read (not a PDF, no such page): the caller's 422."""


def _ocr_functions(deep_ocr: bool):
    # Imported here so a normal (Tesseract) read never loads the deep-OCR chain's modules.
    if deep_ocr:
        from app.services.ocr_chain import deep_ocr_cropped_image, deep_whole_page_ocr
        return deep_ocr_cropped_image, deep_whole_page_ocr
    from app.services.tesseract_engine import tesseract_ocr_cropped_image, tesseract_whole_page_ocr
    return tesseract_ocr_cropped_image, tesseract_whole_page_ocr


def _run_dict(run: TextRun) -> dict[str, Any]:
    return asdict(run)


def extract_page(pdf_path: str, page_number: int, deep_ocr: bool) -> dict[str, Any]:
    """Reads page `page_number` (1-based) of the PDF at `pdf_path`.

    pdfium reads the file from disk as it needs it (the bytes are never all held in
    memory), each pdfium object is closed as soon as it is no longer needed, and only one
    page bitmap exists at a time."""
    try:
        pdf = pdfium.PdfDocument(pdf_path)
    except Exception as err:  # pypdfium2 raises PdfiumError for a corrupt/non-PDF file
        raise ExtractionRejected(f"could not open the PDF: {err}") from err
    try:
        page_count = len(pdf)
        page_index = page_number - 1
        if page_index < 0 or page_index >= page_count:
            raise ExtractionRejected(f"page {page_number} does not exist in this {page_count}-page PDF")
        page = pdf[page_index]
        try:
            return _extract_loaded_page(page, page_count, deep_ocr)
        finally:
            page.close()
    finally:
        pdf.close()


def _extract_loaded_page(page: Any, page_count: int, deep_ocr: bool) -> dict[str, Any]:
    rotation = page.get_rotation()
    page_width_pt, page_height_pt = page.get_size()

    # The API's own coordinate space: every region/run lives here, whatever (lower)
    # resolution is actually rendered for grid detection or a large crop.
    official_scale = RASTERIZE_DPI / 72
    page_width_px = round(page_width_pt * official_scale)
    page_height_px = round(page_height_pt * official_scale)

    textpage = page.get_textpage()
    try:
        whole_page_native_text = textpage.get_text_bounded()
        native_runs = []
        for i in range(textpage.count_rects()):
            rect = textpage.get_rect(i)
            text = textpage.get_text_bounded(*rect)
            if text.strip():
                native_runs.append(pdf_rect_to_pixel_run(text, rect, page_height_pt, official_scale))
    finally:
        textpage.close()

    # The only full-page bitmap, at the capped detection scale. It serves grid detection
    # and the whole-page OCR last resort; regions needing OCR get their own crop render.
    detection_scale = grid_detection_scale(page_width_pt, page_height_pt, official_scale)
    detection_gray = bitmap_to_grayscale(page.render(scale=detection_scale))

    candidates_at_detection_scale = detect_title_block_candidates(
        detection_gray, detection_gray.shape[1], detection_gray.shape[0], detection_scale,
    )
    candidates = [rescale_region(c, detection_scale, official_scale) for c in candidates_at_detection_scale]
    # Label-text candidates go last: tried only after every grid candidate.
    candidates += detect_title_block_region_from_native_text(native_runs)

    crop_ocr_fn, whole_page_fn = _ocr_functions(deep_ocr)
    deep_ocr_used = False
    ocr_regions_done = 0

    regions: list[dict[str, Any]] = []
    for region in candidates:
        runs = native_text_runs_in_region(native_runs, region)
        if not runs and ocr_regions_done < MAX_OCR_REGIONS:
            ocr_regions_done += 1
            scale = crop_render_scale(region, official_scale)
            crop_margins, offset_left, offset_top = region_crop_margins_pt(region, official_scale, page_width_pt, page_height_pt)
            crop_gray = bitmap_to_grayscale(page.render(scale=scale, crop=crop_margins))
            if scale == official_scale:
                runs = crop_ocr_fn(crop_gray, offset_left, offset_top)
            else:
                runs = rescale_runs(crop_ocr_fn(crop_gray, 0, 0), official_scale / scale, offset_left, offset_top)
            del crop_gray
            if deep_ocr and runs:
                deep_ocr_used = True
        regions.append({
            'left': region.left, 'top': region.top, 'width': region.width, 'height': region.height,
            'runs': [_run_dict(r) for r in runs],
        })

    any_region_has_runs = any(region['runs'] for region in regions)
    whole_page_ocr_text = None
    whole_page_ocr_confidence = None
    if not any_region_has_runs and len(whole_page_native_text.strip()) < MIN_USABLE_NATIVE_TEXT_LENGTH:
        # The rare, deepest last resort: reuses the capped-resolution array already
        # rendered above rather than a second, full-resolution whole-page render.
        whole_page_ocr_text, whole_page_ocr_confidence = whole_page_fn(detection_gray)
        if deep_ocr and whole_page_ocr_text:
            deep_ocr_used = True

    return {
        'page_count': page_count,
        'page_width': page_width_px,
        'page_height': page_height_px,
        'page_rotation_degrees': rotation,
        'regions': regions,
        'whole_page_native_text': whole_page_native_text,
        'whole_page_ocr_text': whole_page_ocr_text,
        'whole_page_ocr_confidence': whole_page_ocr_confidence,
        'deep_ocr_used': deep_ocr_used,
    }
