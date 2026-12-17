"""Optional last-resort OCR tier: Baidu's Unlimited OCR 2 (github.com/baidu/Unlimited-OCR).

The model needs a CUDA GPU, so it is NOT run in this container. It is reached over an
OpenAI-compatible chat-completions endpoint (the model's own SGLang server) that the
operator hosts and configures with UNLIMITED_OCR_BASE_URL. Unset = disabled: nothing is
sent anywhere and this tier is skipped.

It only ever runs after the earlier engines (Tesseract, then Indra) found nothing in a
region, and it never raises: any failure (not configured, timeout, HTTP error, bad
response) returns "no result", exactly like an engine that read nothing, so a request
degrades instead of failing.

The model returns text, not word boxes. A region's text is split into lines and the
lines are laid out evenly down the crop so the API's line-grouping works; the box
positions are therefore approximate and the confidence is a fixed neutral 50 (the
model reports none)."""
from __future__ import annotations

import base64
import io
import logging

import httpx
import numpy as np
from PIL import Image

from app.config import Settings, settings
from app.services.ocr_text import TextRun

logger = logging.getLogger(__name__)

# The model reports no confidence. Text runs use this module's 0-100 scale; the whole-page
# contract (tesseract_whole_page_ocr, indra_whole_page_ocr) returns 0-1.
NEUTRAL_RUN_CONFIDENCE = 50.0
NEUTRAL_PAGE_CONFIDENCE = 0.5


def _settings() -> Settings:
    # The shared, import-time settings like every other module; tests swap this function out.
    return settings


def is_configured() -> bool:
    return bool(_settings().unlimited_ocr_base_url.strip())


def _client() -> httpx.Client:  # replaced in tests
    return httpx.Client(timeout=_settings().unlimited_ocr_timeout_seconds)


def _to_data_url(gray: np.ndarray, max_edge: int) -> str:
    img = Image.fromarray(gray)
    longest = max(img.size)
    if longest > max_edge:
        k = max_edge / longest
        img = img.resize((max(1, round(img.width * k)), max(1, round(img.height * k))), Image.Resampling.LANCZOS)
    buf = io.BytesIO()
    img.save(buf, format='PNG')
    return 'data:image/png;base64,' + base64.b64encode(buf.getvalue()).decode()


def _read_text(gray: np.ndarray) -> str:
    """One round trip to the configured endpoint. '' on any failure or when disabled."""
    cfg = _settings()
    if not cfg.unlimited_ocr_base_url.strip():
        return ''
    headers = {'Content-Type': 'application/json'}
    if cfg.unlimited_ocr_api_key:
        headers['Authorization'] = f'Bearer {cfg.unlimited_ocr_api_key}'
    body = {
        'model': cfg.unlimited_ocr_model,
        'temperature': 0,
        'max_tokens': 4096,
        'messages': [{'role': 'user', 'content': [
            {'type': 'image_url', 'image_url': {'url': _to_data_url(gray, cfg.unlimited_ocr_max_edge_px)}},
            {'type': 'text', 'text': cfg.unlimited_ocr_prompt},
        ]}],
    }
    try:
        with _client() as client:
            res = client.post(cfg.unlimited_ocr_base_url.rstrip('/') + '/chat/completions', headers=headers, json=body)
            res.raise_for_status()
            text = res.json()['choices'][0]['message']['content']
        return text.strip() if isinstance(text, str) else ''
    except Exception:
        logger.warning('Unlimited OCR tier failed; skipping it', exc_info=True)
        return ''


def unlimited_ocr_cropped_image(gray_crop: np.ndarray, offset_left: int, offset_top: int) -> list[TextRun]:
    """Same contract as tesseract_ocr_cropped_image()/indra_ocr_cropped_image(): an already-cropped region in, runs out."""
    text = _read_text(gray_crop)
    lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
    if not lines:
        return []
    height, width = gray_crop.shape[:2]
    row = max(1, height // len(lines))
    return [
        TextRun(text=ln, left=offset_left, top=offset_top + i * row, width=width, height=row, conf=NEUTRAL_RUN_CONFIDENCE, method='ocr')
        for i, ln in enumerate(lines)
    ]


def unlimited_whole_page_ocr(gray: np.ndarray) -> tuple[str, float]:
    text = _read_text(gray)
    return (text, NEUTRAL_PAGE_CONFIDENCE) if text else ('', 0.0)
