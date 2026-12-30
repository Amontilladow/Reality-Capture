import asyncio
import logging
import shutil
import tempfile
from pathlib import Path

import httpx
from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from pydantic import BaseModel

from app.config import settings
from app.services.drawing_extraction_runner import run_worker

logger = logging.getLogger(__name__)
router = APIRouter()

CHUNK = 1024 * 1024

TOO_BIG = ("This drawing needs more memory than the drawing reader has, so it was not read. "
           "Enter its details by hand.")
BUSY = "The drawing reader is busy with another large job. Try again in a minute."
TOO_SLOW = "This drawing took too long to read, so it was not read. Enter its details by hand."


class DrawingExtractionRequest(BaseModel):
    company_id: str
    project_id: str
    # A short-lived, already-authorized URL (apps/api's own
    # StorageService.getReadUrl()) -- same contract as the old
    # /ocr/extract-text endpoint this replaces.
    pdf_url: str
    page: int = 1
    # Deep-OCR fallback tier: apps/api sets this only on a RETRY, after its
    # own plausibility check found nothing usable in a first, normal
    # (pytesseract-based) pass's result -- never on a first attempt. When
    # true, every OCR invocation below (per-region crop, whole-page
    # last-resort) uses ocr_chain.deep_ocr_cropped_image/deep_whole_page_ocr
    # (Indra first, then Unlimited OCR) instead of the pytesseract
    # functions; native-text handling is
    # completely unaffected either way, since a region with its own native
    # text never needed OCR of either kind.
    deep_ocr: bool = False


class TextRunWire(BaseModel):
    text: str
    left: int
    top: int
    width: int
    height: int
    conf: float
    method: str  # 'native' | 'ocr'


class RegionWire(BaseModel):
    left: int
    top: int
    width: int
    height: int
    runs: list[TextRunWire]


class DrawingExtractionResponse(BaseModel):
    page_count: int
    page_width: int
    page_height: int
    # The PDF's OWN declared page rotation (0/90/180/270) -- exact
    # metadata, never a guessed value (Phase 2's prior OSD-based guess was
    # confirmed unreliable; see this module's own docstring). Reported for
    # the caller to use in display/normalization decisions; this service
    # never rotates anything itself -- every run's (left, top) below is
    # always in the page's own unrotated coordinate space.
    page_rotation_degrees: int
    # Every candidate title-block-shaped grid region found, RANKED
    # (closest to a page edge, then largest) but not filtered -- the
    # caller tries each in turn with its own drawing-number-plausibility
    # check until one succeeds. Empty when no grid-shaped region was
    # found at all (a borderless/hand-drawn title block): the caller
    # falls back to whole_page_native_text/whole_page_ocr_text, the same
    # "whole-page as the last resort" structure the embedded-text path
    # already had before this engine existed.
    regions: list[RegionWire]
    whole_page_native_text: str
    # Computed only when truly nothing else produced any text at all
    # (every region came back empty AND the page's native text layer is
    # also insufficient) -- the genuinely last-resort path, never the
    # primary strategy. None when not attempted.
    whole_page_ocr_text: str | None = None
    whole_page_ocr_confidence: float | None = None
    # True only when req.deep_ocr was set AND a deep engine (Indra, or
    # Unlimited OCR after it) actually produced the result -- never true
    # just because it was requested. apps/api logs this so
    # "how often does the deep tier even engage, versus silently fall back
    # because the model failed to load" is answerable from real data, the
    # same discipline extract-drawing-fields.ts's own logExtractionOutcome()
    # already applies to the rest of this pipeline.
    deep_ocr_used: bool = False


# One read at a time: each reader process is given most of the container's free memory.
_EXTRACTION_SLOT = asyncio.Semaphore(1)


async def _download(req: DrawingExtractionRequest, target: Path) -> None:
    """Streams the PDF to `target` in chunks, so its bytes are never all in memory."""
    max_bytes = settings.drawing_extraction_max_pdf_mb * 1024 * 1024
    size = 0
    try:
        async with httpx.AsyncClient(timeout=30.0) as client:
            async with client.stream("GET", req.pdf_url) as resp:
                resp.raise_for_status()
                with open(target, "wb") as out:
                    async for chunk in resp.aiter_bytes(CHUNK):
                        size += len(chunk)
                        if size > max_bytes:
                            raise HTTPException(status_code=413, detail=f"the PDF is larger than {settings.drawing_extraction_max_pdf_mb} MB")
                        out.write(chunk)
    except httpx.HTTPError as err:
        logger.warning("drawing-extraction: failed to fetch PDF for project %s: %s", req.project_id, err)
        raise HTTPException(status_code=502, detail=f"could not fetch the PDF: {err}") from err


@router.post("/extract-structured", response_model=DrawingExtractionResponse)
async def extract_structured(req: DrawingExtractionRequest) -> DrawingExtractionResponse:
    workdir = Path(tempfile.mkdtemp(prefix="drawing-extract-"))
    try:
        pdf_path = workdir / "drawing.pdf"
        await _download(req, pdf_path)
        timeout_s = settings.drawing_extraction_deep_timeout_s if req.deep_ocr else settings.drawing_extraction_timeout_s
        async with _EXTRACTION_SLOT:
            run = await run_worker(pdf_path, req.page, req.deep_ocr, workdir, timeout_s)
    finally:
        shutil.rmtree(workdir, ignore_errors=True)

    logger.info("drawing-extraction: project %s page %s %s in %.1fs, reader peak %.0f MB",
                req.project_id, req.page, run.outcome, run.seconds, run.peak_mb)
    if run.outcome == "ok" and run.result is not None:
        return DrawingExtractionResponse.model_validate(run.result)
    if run.outcome == "rejected":
        raise HTTPException(status_code=422, detail=run.message)
    if run.outcome == "too_big":
        raise HTTPException(status_code=422, detail=TOO_BIG)
    if run.outcome == "busy":
        raise HTTPException(status_code=503, detail=BUSY)
    if run.outcome == "timeout":
        raise HTTPException(status_code=422, detail=TOO_SLOW)
    logger.warning("drawing-extraction: reader failed for project %s: %s", req.project_id, run.message)
    raise HTTPException(status_code=500, detail=f"the drawing reader failed: {run.message}")


DOCUMENT_MAX_BYTES = 25 * 1024 * 1024


@router.post("/document-text")
async def document_text(file: UploadFile = File(...), deep_ocr: bool = Form(False)) -> dict:
    """The text of a letter-style document (an RFI or its reply): PDF, Word or picture."""
    workdir = Path(tempfile.mkdtemp(prefix="document-text-"))
    try:
        path = workdir / "document"
        size = 0
        with open(path, "wb") as out:
            while chunk := await file.read(CHUNK):
                size += len(chunk)
                if size > DOCUMENT_MAX_BYTES:
                    raise HTTPException(status_code=413, detail="the file is larger than 25 MB")
                out.write(chunk)
        timeout_s = settings.drawing_extraction_deep_timeout_s if deep_ocr else 60
        async with _EXTRACTION_SLOT:
            run = await run_worker(path, 1, deep_ocr, workdir, timeout_s,
                                   module="app.services.document_text_worker", args=["1" if deep_ocr else "0"])
    finally:
        shutil.rmtree(workdir, ignore_errors=True)

    if run.outcome == "ok" and run.result is not None:
        return run.result
    logger.warning("document-text: %s %s", run.outcome, run.message)
    if run.outcome == "busy":
        raise HTTPException(status_code=503, detail=BUSY)
    raise HTTPException(status_code=422, detail=run.message if run.outcome == "rejected" else "the file could not be read")
