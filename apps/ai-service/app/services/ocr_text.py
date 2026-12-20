"""The text-run shape every OCR engine and the native text layer report."""
from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

RunMethod = Literal['native', 'ocr']


@dataclass
class TextRun:
    """One run of text and its pixel box at RASTERIZE_DPI, origin top-left.

    `method` says whether it came from the PDF's own text layer or from OCR;
    apps/api records it as the field's extraction method."""
    text: str
    left: int
    top: int
    width: int
    height: int
    conf: float  # 0-100
    method: RunMethod
