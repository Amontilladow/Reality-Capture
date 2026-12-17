"""Tesseract OCR: the fast first pass on region crops, and the whole-page last resort."""
from __future__ import annotations

import cv2
import numpy as np
import pytesseract

from app.services.ocr_text import TextRun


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
