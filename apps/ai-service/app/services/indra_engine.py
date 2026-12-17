"""Indra OCR (datalab-to/indra): the first deep-OCR engine, CPU-only.

Tried only after the fast Tesseract pass found nothing usable, because it costs
seconds and resident memory the 512 MB container cannot spend on every request.
It handles rotation, skew and handwriting, so it targets old scans and
hand-annotated revision tables."""
from __future__ import annotations

import logging

import numpy as np

from app.services.ocr_text import TextRun

logger = logging.getLogger(__name__)

_indra_converter = None
_indra_load_failed = False


def _load_indra():
    """The process-wide Indra converter, loaded on first use; None if it cannot load.

    A load failure is logged once and remembered, so later requests skip the
    tier instead of retrying. math=False and threads=1 keep the model small on
    the 0.5-CPU container (see the Dockerfile's OMP/MKL thread settings)."""
    global _indra_converter, _indra_load_failed
    if _indra_converter is not None or _indra_load_failed:
        return _indra_converter
    try:
        import indra_ocr
        _indra_converter = indra_ocr.load(threads=1, math=False)
    except Exception:
        logger.exception("deep-OCR fallback: could not load indra-ocr; this tier will be skipped")
        _indra_load_failed = True
    return _indra_converter


def indra_ocr_cropped_image(gray_crop: np.ndarray, offset_left: int, offset_top: int) -> list[TextRun]:
    """Indra's version of tesseract_ocr_cropped_image(): runs offset into page pixels.

    [] when Indra could not be loaded; recognition errors propagate (ocr_chain
    catches them). The crop is not binarized: Indra is trained on real scans,
    and an Otsu threshold would drop the faint ink this tier exists to recover."""
    conv = _load_indra()
    if conv is None:
        return []
    page = conv.ocr(gray_crop)
    return [
        TextRun(
            text=line.text.strip(),
            left=offset_left + round(line.box[0]), top=offset_top + round(line.box[1]),
            width=round(line.box[2] - line.box[0]), height=round(line.box[3] - line.box[1]),
            conf=round(line.conf * 100, 1),  # Indra reports 0-1
            method='ocr',
        )
        for line in page.lines
        if line.text.strip()
    ]


def indra_whole_page_ocr(gray: np.ndarray) -> tuple[str, float]:
    """Indra's version of tesseract_whole_page_ocr(): (text, mean confidence 0-1).

    ('', 0.0) when Indra could not be loaded; recognition errors propagate."""
    conv = _load_indra()
    if conv is None:
        return '', 0.0
    page = conv.ocr(gray)
    if not page.lines:
        return '', 0.0
    confidence = sum(line.conf for line in page.lines) / len(page.lines)
    return page.text, confidence
