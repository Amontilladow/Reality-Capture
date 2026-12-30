"""PDF to pictures, one page at a time: `python -m app.services.pdf_pictures_worker in.pdf out_dir format stem`.

Used by routers/convert.py in place of Filee for PDF input, because Filee holds every page in memory at once and a
small PDF with a few large sheets went over the converter's memory limit. Here only one page is ever in memory, and a
multi-page TIFF is appended to on disk. Runs as its own process so the router's memory and time limits apply.
"""
import math
import sys
from typing import Any
from pathlib import Path

import pypdfium2 as pdfium
from PIL import Image, TiffImagePlugin

DPI = 200                  # sharp enough to read drawing text
MAX_PIXELS = 20_000_000    # about 60 MB per page in RGB; larger sheets are drawn at a lower resolution
EXIT_REJECTED = 3
PILLOW_FORMATS = {"png": "PNG", "jpg": "JPEG", "webp": "WEBP", "tiff": "TIFF", "bmp": "BMP", "gif": "GIF"}


def page_scale(width_pt: float, height_pt: float) -> float:
    scale = DPI / 72
    pixels = width_pt * scale * height_pt * scale
    return scale if pixels <= MAX_PIXELS else scale * math.sqrt(MAX_PIXELS / pixels)


def page_picture(pdf: pdfium.PdfDocument, index: int) -> Image.Image:
    page = pdf[index]
    try:
        bitmap = page.render(scale=page_scale(*page.get_size()))
        try:
            return bitmap.to_pil().convert("RGB")   # a copy, so the bitmap can be freed now
        finally:
            bitmap.close()
    finally:
        page.close()


def render(src: Path, out_dir: Path, target: str, stem: str) -> None:
    pdf = pdfium.PdfDocument(str(src))
    try:
        count = len(pdf)
        options: dict[str, Any] = {"dpi": (DPI, DPI)}
        if target == "tiff":
            options["compression"] = "tiff_deflate"
        elif target in ("jpg", "webp"):
            options["quality"] = 90
        if target == "tiff":
            with TiffImagePlugin.AppendingTiffWriter(str(out_dir / f"{stem}.tiff"), True) as tiff:
                for index in range(count):
                    page_picture(pdf, index).save(tiff, format="TIFF", **options)
                    tiff.newFrame()
        else:
            for index in range(count):
                suffix = "" if count == 1 else f"-{index + 1:0{len(str(count))}d}"
                page_picture(pdf, index).save(out_dir / f"{stem}{suffix}.{target}", format=PILLOW_FORMATS[target], **options)
    finally:
        pdf.close()


if __name__ == "__main__":
    source, output, fmt, name = sys.argv[1:5]
    try:
        render(Path(source), Path(output), fmt, name)
    except pdfium.PdfiumError:
        print("This PDF could not be opened. It may be damaged or password protected.", file=sys.stderr)
        sys.exit(EXIT_REJECTED)
