"""
Page vision for drawing extraction: native text, title-block region detection and
targeted OCR. apps/api owns field matching, row/column reconstruction and revision
rules; this module only hands it correctly scoped candidate text.

Libraries: pypdfium2 renders pages and reads the text layer (PyMuPDF is excluded for
its AGPL licence, see requirements.txt); OpenCV finds grid lines; Tesseract reads small
region crops, with whole-page OCR kept as the last resort.

A title block is almost always a bordered grid, so candidates are grid regions found
from pixels (which also works on scans with no text layer). Several are common: a
revision table is a grid too. They are returned ranked (near a page edge, then larger)
and apps/api tries each until one holds a plausible drawing number.
"""
from __future__ import annotations

import logging
from dataclasses import dataclass

import cv2
import numpy as np
import pytesseract
from PIL import Image

from app.services.ocr_text import TextRun

logger = logging.getLogger(__name__)

# The API's coordinate space: every region and run is reported at 300 DPI, the usual
# floor for Tesseract on small title-block text. Grid detection may render smaller
# (see MAX_GRID_DETECTION_LONG_SIDE_PX).
RASTERIZE_DPI = 300

# Memory bound: a whole A0 sheet at 300 DPI is ~140 MB per grayscale array, and grid
# detection holds several, which ran the 512 MB container out of memory. The array used
# for grid detection is capped on its longest side; native text and per-region OCR crops
# (rendered on their own, see region_crop_margins_pt) do not depend on sheet size.
MAX_GRID_DETECTION_LONG_SIDE_PX = 2200

# Smaller blobs are noise (stray lines, ticks, hatching), not a title block. In inches so
# the limit holds at any detection resolution; deliberately generous, since apps/api's
# drawing-number check filters false candidates.
MIN_CANDIDATE_WIDTH_INCHES = 0.5
MIN_CANDIDATE_HEIGHT_INCHES = 0.2

# A contour covering more than this share of the page is the sheet border (which can
# touch the title block and swallow it), never a candidate: detection descends into it.
OVERSIZED_CANDIDATE_AREA_FRACTION = 0.5


@dataclass
class GridRegion:
    """One candidate title-block-shaped grid, in pixel space."""
    left: int
    top: int
    width: int
    height: int


def _binarize(gray: np.ndarray) -> np.ndarray:
    """Inverted Otsu threshold (lines white on black), the input cv2 morphology expects."""
    _, binary = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)
    return binary


def grid_detection_scale(page_width_pt: float, page_height_pt: float, official_scale: float) -> float:
    """Pixels per point for grid detection: official_scale, capped so the longer side
    stays within MAX_GRID_DETECTION_LONG_SIDE_PX. Only ever scales down."""
    longer_side_pt = max(page_width_pt, page_height_pt)
    capped_scale = MAX_GRID_DETECTION_LONG_SIDE_PX / longer_side_pt
    return min(official_scale, capped_scale)


def rescale_region(region: GridRegion, from_scale: float, to_scale: float) -> GridRegion:
    """The same region in another pixel scale (e.g. detection scale back to official_scale)."""
    ratio = to_scale / from_scale
    return GridRegion(
        left=round(region.left * ratio), top=round(region.top * ratio),
        width=round(region.width * ratio), height=round(region.height * ratio),
    )


def detect_title_block_candidates(gray: np.ndarray, page_width: int, page_height: int, scale: float) -> list[GridRegion]:
    """
    Every bordered-grid region on the page, from pixels alone, best guess first.

    Long horizontal and vertical strokes are kept by morphological opening,
    combined and dilated so each grid becomes one blob, and each blob's box is a
    candidate. A revision table and the title block come back as separate
    candidates; apps/api picks the one holding a plausible drawing number.

    `scale` is the resolution `gray` was rendered at (see grid_detection_scale),
    used only to convert the minimum candidate size to pixels. Order: nearest a
    page edge, then largest. Nothing is filtered by position.
    """
    min_width_px = MIN_CANDIDATE_WIDTH_INCHES * 72 * scale
    min_height_px = MIN_CANDIDATE_HEIGHT_INCHES * 72 * scale

    binary = _binarize(gray)
    h, w = binary.shape
    horiz_kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (max(20, w // 40), 1))
    vert_kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (1, max(20, h // 40)))
    horiz_lines = cv2.morphologyEx(binary, cv2.MORPH_OPEN, horiz_kernel)
    vert_lines = cv2.morphologyEx(binary, cv2.MORPH_OPEN, vert_kernel)
    grid = cv2.bitwise_or(horiz_lines, vert_lines)
    dilated = cv2.dilate(grid, cv2.getStructuringElement(cv2.MORPH_RECT, (5, 5)), iterations=2)

    # RETR_TREE (not RETR_EXTERNAL) so a border/frame contour's nested
    # structure is still visible even when the frame itself gets rejected
    # below as oversized -- see OVERSIZED_CANDIDATE_AREA_FRACTION.
    contours, hierarchy = cv2.findContours(dilated, cv2.RETR_TREE, cv2.CHAIN_APPROX_SIMPLE)
    if not contours:
        return []
    hierarchy = hierarchy[0]
    page_area = w * h

    children_by_parent: dict[int, list[int]] = {}
    for idx in range(len(contours)):
        children_by_parent.setdefault(hierarchy[idx][3], []).append(idx)

    def box_of(idx: int) -> tuple[int, int, int, int]:
        return cv2.boundingRect(contours[idx])

    def is_oversized(idx: int) -> bool:
        _, _, cw, ch = box_of(idx)
        return cw * ch > OVERSIZED_CANDIDATE_AREA_FRACTION * page_area

    def resolve(idxs: list[int], under_rejected_ancestor: bool) -> list[tuple[int, int, int, int]]:
        """Candidate boxes for one sibling group of contours.

        An oversized contour (sheet border, or its blank interior) is never a
        candidate; its children are resolved instead. Top-level leaves are kept
        as they are. Leaves inside a rejected ancestor are re-merged within their
        own group only, so a grid's fragmented lines recombine without pulling in
        unrelated content.
        """
        results: list[tuple[int, int, int, int]] = []
        leaves: list[int] = []
        for idx in idxs:
            if is_oversized(idx):
                results.extend(resolve(children_by_parent.get(idx, []), under_rejected_ancestor=True))
            else:
                leaves.append(idx)

        if not under_rejected_ancestor:
            results.extend(box_of(idx) for idx in leaves)
        elif leaves:
            local_mask = np.zeros_like(dilated)
            for idx in leaves:
                x, y, cw, ch = box_of(idx)
                cv2.rectangle(local_mask, (x, y), (x + cw, y + ch), 255, thickness=-1)
            merge_gap_px = max(10, round(min(w, h) * 0.01))
            merge_kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (merge_gap_px, merge_gap_px))
            merged = cv2.dilate(local_mask, merge_kernel, iterations=1)
            merged_contours, _ = cv2.findContours(merged, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
            for contour in merged_contours:
                x, y, cw, ch = cv2.boundingRect(contour)
                # Sheet-wide content (dimensions, hatching) can re-merge into another
                # huge blob; that is never a title block.
                if cw * ch > OVERSIZED_CANDIDATE_AREA_FRACTION * page_area:
                    continue
                results.append((x, y, cw, ch))

        return results

    boxes = resolve(children_by_parent.get(-1, []), under_rejected_ancestor=False)
    candidates: list[GridRegion] = []
    for x, y, cw, ch in boxes:
        if cw < min_width_px or ch < min_height_px:
            continue
        candidates.append(GridRegion(left=x, top=y, width=cw, height=ch))

    def edge_distance(region: GridRegion) -> int:
        right_gap = page_width - (region.left + region.width)
        bottom_gap = page_height - (region.top + region.height)
        return min(region.left, right_gap, region.top, bottom_gap)

    candidates.sort(key=lambda r: (edge_distance(r), -(r.width * r.height)))
    return candidates


# Only `drawing no`/`drawing number`/`drawing title` are used as anchors in
# detect_title_block_region_from_native_text() below -- unlike `revision`/
# `rev.`, which can legitimately recur in an unrelated revision-history
# mini-table elsewhere on the same sheet, these never appear outside the
# title block itself.
TITLE_BLOCK_TEXT_ANCHORS = ('drawing no', 'dwg no', 'drawing number', 'drawing title')

# How far (official pixels) a title block's cells can sit from its label. Generous: this
# fallback runs only after grid detection found nothing usable.
TEXT_ANCHOR_PADDING_PX = round(4 * RASTERIZE_DPI)


def detect_title_block_region_from_native_text(native_runs: list[TextRun]) -> list[GridRegion]:
    """Title-block regions found from their label text rather than border lines.

    A fallback for sheets where the title block's border shares a line with another
    table, which contour detection cannot separate."""
    anchors = [
        run for run in native_runs
        if any(keyword in run.text.strip().lower() for keyword in TITLE_BLOCK_TEXT_ANCHORS)
    ]
    if not anchors:
        return []

    boxes = [
        (
            max(0, run.left - TEXT_ANCHOR_PADDING_PX),
            max(0, run.top - TEXT_ANCHOR_PADDING_PX),
            run.left + run.width + TEXT_ANCHOR_PADDING_PX,
            run.top + run.height + TEXT_ANCHOR_PADDING_PX,
        )
        for run in anchors
    ]

    # Merge overlapping padded boxes (repeat until stable): multiple
    # anchors belonging to the SAME title block collapse into one region;
    # two anchors too far apart for the padding to bridge stay separate.
    merged = True
    while merged:
        merged = False
        for i in range(len(boxes)):
            for j in range(i + 1, len(boxes)):
                a, b = boxes[i], boxes[j]
                if a[0] <= b[2] and b[0] <= a[2] and a[1] <= b[3] and b[1] <= a[3]:
                    boxes[i] = (min(a[0], b[0]), min(a[1], b[1]), max(a[2], b[2]), max(a[3], b[3]))
                    boxes.pop(j)
                    merged = True
                    break
            if merged:
                break

    return [GridRegion(left=x0, top=y0, width=x1 - x0, height=y1 - y0) for x0, y0, x1, y1 in boxes]


def native_text_runs_in_region(
    native_runs: list[TextRun], region: GridRegion, tolerance_px: int = 6,
) -> list[TextRun]:
    """Native runs whose box lies inside `region`, give or take `tolerance_px`.

    Plain containment: a run straddling the edge is more likely nearby unrelated text
    than a field value, so it is left out."""
    return [
        run for run in native_runs
        if run.left >= region.left - tolerance_px
        and run.top >= region.top - tolerance_px
        and run.left + run.width <= region.left + region.width + tolerance_px
        and run.top + run.height <= region.top + region.height + tolerance_px
    ]


def tesseract_ocr_cropped_image(gray_crop: np.ndarray, offset_left: int, offset_top: int) -> list[TextRun]:
    """Tesseract on one region's crop; runs offset back into page pixels.

    The caller renders the crop on its own at RASTERIZE_DPI (see
    region_crop_margins_pt), so memory does not grow with the sheet size."""
    crop = _binarize_for_ocr(gray_crop)
    data = pytesseract.image_to_data(crop, output_type=pytesseract.Output.DICT)
    runs: list[TextRun] = []
    n = len(data['text'])
    for i in range(n):
        conf = data['conf'][i]
        stripped = data['text'][i].strip()
        if conf is None or int(conf) < 0 or not stripped:
            continue
        runs.append(TextRun(
            text=stripped,
            left=offset_left + data['left'][i], top=offset_top + data['top'][i],
            width=data['width'][i], height=data['height'][i],
            conf=float(conf), method='ocr',
        ))
    return runs


def _binarize_for_ocr(gray_crop: np.ndarray) -> np.ndarray:
    """Otsu threshold, black text on white: what Tesseract expects (the opposite of _binarize)."""
    _, binary = cv2.threshold(gray_crop, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    return binary


def render_page_to_grayscale(pil_image: Image.Image) -> np.ndarray:
    return np.asarray(pil_image.convert('L'), dtype=np.uint8)


def region_crop_margins_pt(
    region: GridRegion, official_scale: float, page_width_pt: float, page_height_pt: float, padding_px: int = 10,
) -> tuple[tuple[float, float, float, float], int, int]:
    """The crop margins (left, bottom, right, top) in points that pypdfium2's
    render(crop=...) needs to render just `region`, plus the crop's top-left corner in
    official pixels for offsetting OCR results.

    Padding keeps edge characters whole and is clamped to the page, since pypdfium2
    rejects negative margins."""
    page_width_px = page_width_pt * official_scale
    page_height_px = page_height_pt * official_scale

    offset_left = max(0, round(region.left - padding_px))
    offset_top = max(0, round(region.top - padding_px))
    right_edge = min(page_width_px, region.left + region.width + padding_px)
    bottom_edge = min(page_height_px, region.top + region.height + padding_px)

    left_margin_pt = offset_left / official_scale
    top_margin_pt = offset_top / official_scale
    right_margin_pt = (page_width_px - right_edge) / official_scale
    bottom_margin_pt = (page_height_px - bottom_edge) / official_scale

    return (left_margin_pt, bottom_margin_pt, right_margin_pt, top_margin_pt), offset_left, offset_top


def pdf_rect_to_pixel_run(
    text: str, rect: tuple[float, float, float, float], page_height_pt: float, scale: float,
) -> TextRun:
    """A native text rect from pypdfium2 (points, origin bottom-left, ordered left,
    bottom, right, top) as a TextRun in pixels, origin top-left, at `scale`."""
    left, bottom, right, top = rect
    return TextRun(
        text=text.strip(),
        left=round(left * scale),
        top=round((page_height_pt - top) * scale),
        width=round((right - left) * scale),
        height=round((top - bottom) * scale),
        conf=100.0,  # the PDF's own text layer, not a recognition guess
        method='native',
    )


def tesseract_whole_page_ocr(gray: np.ndarray) -> tuple[str, float]:
    """Last resort when native text and every region came back empty: (text, confidence 0-1)."""
    binary = _binarize_for_ocr(gray)
    # One Tesseract pass: the text is rebuilt from the same word data the
    # confidence comes from, instead of a second full-page image_to_string run.
    data = pytesseract.image_to_data(binary, output_type=pytesseract.Output.DICT)
    confidences = [int(c) for c in data['conf'] if c is not None and int(c) >= 0]
    confidence = (sum(confidences) / len(confidences) / 100.0) if confidences else 0.0
    return _text_from_ocr_data(data), confidence


def _text_from_ocr_data(data: dict) -> str:
    """Rebuild page text from image_to_data output in Tesseract's reading order:
    words joined by spaces, lines by newlines, paragraphs and blocks by a blank line."""
    paragraphs: list[list[str]] = []
    current_para = None
    current_line = None
    for i, word in enumerate(data['text']):
        if not word or not word.strip():
            continue
        para = (data['block_num'][i], data['par_num'][i])
        line = (*para, data['line_num'][i])
        if para != current_para:
            paragraphs.append([])
            current_para, current_line = para, None
        if line != current_line:
            paragraphs[-1].append(word.strip())
            current_line = line
        else:
            paragraphs[-1][-1] += ' ' + word.strip()
    return '\n\n'.join('\n'.join(lines) for lines in paragraphs)
