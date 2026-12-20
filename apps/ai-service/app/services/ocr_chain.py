"""The deep-OCR tier as an ordered chain: Indra first, then (only if configured) Unlimited OCR.

Each engine is tried only when the one before it produced nothing or failed, so a broken or
empty engine never blocks the next one. Both functions never raise: an engine error is
logged and treated as no result."""
from __future__ import annotations

import logging

import numpy as np

from app.services.indra_engine import indra_ocr_cropped_image, indra_whole_page_ocr
from app.services.ocr_text import TextRun
from app.services.unlimited_ocr import (
    is_configured,
    unlimited_ocr_cropped_image,
    unlimited_whole_page_ocr,
)

logger = logging.getLogger(__name__)


def deep_ocr_cropped_image(gray_crop: np.ndarray, offset_left: int, offset_top: int) -> list[TextRun]:
    try:
        runs = indra_ocr_cropped_image(gray_crop, offset_left, offset_top)
    except Exception:
        logger.warning('Indra OCR failed on a region; trying the next engine', exc_info=True)
        runs = []
    if runs or not is_configured():
        return runs
    return unlimited_ocr_cropped_image(gray_crop, offset_left, offset_top)


def deep_whole_page_ocr(gray: np.ndarray) -> tuple[str, float]:
    try:
        text, conf = indra_whole_page_ocr(gray)
    except Exception:
        logger.warning('Indra OCR failed on the page; trying the next engine', exc_info=True)
        text, conf = '', 0.0
    if text or not is_configured():
        return text, conf
    return unlimited_whole_page_ocr(gray)
