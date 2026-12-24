"""Memory and robustness of drawing extraction on heavy sheets.

On Dec 24 the 512 MB service was killed twice by drawings uploaded one after another:
each read inside the web process left memory behind (97 MB to 456 MB over ten drawings),
and a scanned A0 sheet alone peaked at about 464 MB in pdfium's grayscale renderer.
These tests read large multi-page PDFs through the real reader process and check that
the reader's peak stays well inside the container, that the web process does not grow
from one drawing to the next, and that a reader going over its allowance fails cleanly
(422, or 503 when another job holds the memory) while the service keeps answering.
"""
from __future__ import annotations

import asyncio
import os
import subprocess
import sys
import time

import httpx
import numpy as np
import pypdfium2 as pdfium
import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.routers import drawing_extraction
from app.services import drawing_extraction_runner as runner
from app.services import drawing_page_extraction
from app.services.drawing_vision import (
    MAX_OCR_CROP_PIXELS,
    MAX_OCR_REGIONS,
    GridRegion,
    bitmap_to_grayscale,
    crop_render_scale,
    rescale_runs,
)
from app.services.ocr_text import TextRun
from tests.heavy_pdf import build_heavy_pdf

SECRET = "test-secret"
# Well inside 512 MB, leaving room for the web process (about 100 MB idle) and the margin.
READER_PEAK_LIMIT_MB = 300


@pytest.fixture(scope="module")
def heavy_pdf(tmp_path_factory) -> bytes:
    """Four A0 pages: two scanned sheets and two line-dense plots."""
    return build_heavy_pdf(["scan", "vector", "scan", "vector"])


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setattr("app.main.settings.internal_service_secret", SECRET)
    return TestClient(app)


def serve(monkeypatch, body: bytes):
    transport = httpx.MockTransport(lambda req: httpx.Response(200, content=body))
    real = httpx.AsyncClient
    monkeypatch.setattr(drawing_extraction.httpx, "AsyncClient", lambda **kw: real(transport=transport, **kw))


def post(client, page: int):
    return client.post(
        "/drawings/extract-structured",
        json={"company_id": "c", "project_id": "p", "pdf_url": "https://storage.test/x.pdf", "page": page},
        headers={"X-Internal-Service-Secret": SECRET},
    )


def read(pdf_path, page: int, timeout_s: float = 120) -> runner.WorkerResult:
    return asyncio.run(runner.run_worker(pdf_path, page, False, pdf_path.parent, timeout_s))


class TestHeavyDrawingsStayInsideTheContainer:
    def test_every_page_of_a_large_multi_page_pdf_is_read_within_the_memory_limit(self, heavy_pdf, tmp_path):
        pdf_path = tmp_path / "heavy.pdf"
        pdf_path.write_bytes(heavy_pdf)
        assert len(heavy_pdf) > 10 * 1024 * 1024  # a genuinely large file, like the drawings that failed

        web_before = runner.memory_mb(os.getpid())
        for page in (1, 2, 3, 4):
            result = read(pdf_path, page)
            assert result.outcome == "ok", result.message
            assert result.result is not None and result.result["page_count"] == 4
            assert result.result["regions"], f"page {page}: the title-block grid was not found"
            assert 0 < result.peak_mb < READER_PEAK_LIMIT_MB, f"page {page}: reader peaked at {result.peak_mb:.0f} MB"
        # The reader's memory goes with its process: the web process does not grow per drawing.
        assert runner.memory_mb(os.getpid()) - web_before < 15

    def test_the_endpoint_reads_a_heavy_page_and_the_service_keeps_answering(self, client, monkeypatch, heavy_pdf):
        serve(monkeypatch, heavy_pdf)
        res = post(client, page=1)
        assert res.status_code == 200, res.text
        assert res.json()["page_count"] == 4
        assert client.get("/health").status_code == 200


class TestAReaderThatRunsOutOfRoomFailsCleanly:
    def test_a_reader_over_its_allowance_is_stopped_and_answered_422(self, client, monkeypatch, heavy_pdf):
        # Leave the reader about 40 MB: far less than a scanned A0 page needs.
        tight = runner.memory_mb(os.getpid()) + runner.settings.drawing_extraction_memory_margin_mb + 40
        monkeypatch.setattr(runner, "container_memory_limit_mb", lambda: tight)
        serve(monkeypatch, heavy_pdf)
        res = post(client, page=1)
        assert res.status_code == 422
        assert res.json()["detail"] == drawing_extraction.TOO_BIG
        assert client.get("/health").status_code == 200

    def test_a_reader_stopped_because_another_job_holds_the_memory_is_answered_503(self, client, monkeypatch, heavy_pdf):
        # Another job of this service (as GIS preparation would be) holding about 80 MB.
        hog = subprocess.Popen([sys.executable, "-c", "import time; b = bytearray(80 * 1024 * 1024); b[::4096] = b'x' * len(b[::4096]); time.sleep(60)"])
        try:
            deadline = time.monotonic() + 10
            while runner.memory_mb(hog.pid) < 70 and time.monotonic() < deadline:
                time.sleep(0.05)
            tight = runner.memory_mb(os.getpid()) + runner.memory_mb(hog.pid) + runner.settings.drawing_extraction_memory_margin_mb + 40
            monkeypatch.setattr(runner, "container_memory_limit_mb", lambda: tight)
            serve(monkeypatch, heavy_pdf)
            res = post(client, page=1)
            assert res.status_code == 503
            assert res.json()["detail"] == drawing_extraction.BUSY
        finally:
            hog.kill()
            hog.wait()

    def test_a_read_that_takes_too_long_is_stopped_and_answered_422(self, client, monkeypatch, heavy_pdf):
        monkeypatch.setattr(drawing_extraction.settings, "drawing_extraction_timeout_s", 0.5)
        serve(monkeypatch, heavy_pdf)
        res = post(client, page=2)
        assert res.status_code == 422
        assert res.json()["detail"] == drawing_extraction.TOO_SLOW

    def test_no_reader_or_tesseract_process_outlives_a_stopped_read(self, monkeypatch, heavy_pdf, tmp_path):
        pdf_path = tmp_path / "heavy.pdf"
        pdf_path.write_bytes(heavy_pdf)
        result = read(pdf_path, page=2, timeout_s=0.5)
        assert result.outcome == "timeout"
        time.sleep(0.2)
        assert runner.process_tree(os.getpid(), runner._children_by_parent()) == [os.getpid()]


class TestOcrWorkIsBounded:
    def test_only_the_first_candidates_are_ocrd_on_a_line_dense_sheet(self, monkeypatch, heavy_pdf, tmp_path):
        pdf_path = tmp_path / "heavy.pdf"
        pdf_path.write_bytes(heavy_pdf)
        crops: list[tuple[int, int]] = []

        def fake_ocr(gray, left, top):
            crops.append(gray.shape)
            return []

        monkeypatch.setattr("app.services.tesseract_engine.tesseract_ocr_cropped_image", fake_ocr)
        monkeypatch.setattr("app.services.tesseract_engine.tesseract_whole_page_ocr", lambda gray: ("", 0.0))
        result = drawing_page_extraction.extract_page(str(pdf_path), 2, deep_ocr=False)
        assert len(result["regions"]) > MAX_OCR_REGIONS  # the random strokes form many grid-like blobs
        assert len(crops) == MAX_OCR_REGIONS
        assert all(h * w <= MAX_OCR_CROP_PIXELS * 1.05 for h, w in crops)

    def test_a_large_region_is_rendered_below_300_dpi_and_a_small_one_at_it(self):
        official = 300 / 72
        assert crop_render_scale(GridRegion(0, 0, 2000, 1000), official) == official
        big = GridRegion(0, 0, 8000, 6000)
        scale = crop_render_scale(big, official)
        assert scale < official
        assert big.width * big.height * (scale / official) ** 2 == pytest.approx(MAX_OCR_CROP_PIXELS, rel=0.01)

    def test_runs_from_a_downscaled_crop_are_mapped_back_into_page_pixels(self):
        runs = [TextRun(text="A-101", left=10, top=20, width=30, height=8, conf=91.0, method="ocr")]
        [run] = rescale_runs(runs, 2.0, 100, 200)
        assert (run.left, run.top, run.width, run.height) == (120, 240, 60, 16)
        assert (run.text, run.conf, run.method) == ("A-101", 91.0, "ocr")


class TestBitmapToGrayscale:
    def test_a_colour_render_becomes_one_owned_grayscale_array(self):
        pdf = pdfium.PdfDocument.new()
        page = pdf.new_page(200, 100)
        gray = bitmap_to_grayscale(page.render(scale=1))
        assert gray.shape == (100, 200)
        assert gray.dtype == np.uint8
        assert gray.flags.owndata or gray.base is not None
        assert int(gray.min()) == 255  # a blank page is white
        page.close()
        pdf.close()


def test_the_reader_reports_a_page_beyond_the_document_as_rejected(tmp_path):
    pdf_path = tmp_path / "one-page.pdf"
    pdf_path.write_bytes(build_heavy_pdf(["vector"], strokes=10))
    result = read(pdf_path, page=3)
    assert result.outcome == "rejected"
    assert "page 3 does not exist in this 1-page PDF" in result.message
