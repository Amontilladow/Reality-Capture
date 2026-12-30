"""Reads the text of a letter-style document (an RFI or its reply), in its own short-lived process.

    python -m app.services.document_text_worker <path> <deep_ocr 0|1>

PDF: each page's own text, OCR for pages without one. Pictures: OCR. Word (.docx): its paragraphs.
Prints {"text": ..., "ocr_used": ...}. Exit codes as drawing_extraction_worker.
"""
from __future__ import annotations

import json
import re
import sys
import zipfile
from html import unescape

MAX_PAGES = 8
MIN_NATIVE_CHARS = 40
OCR_DPI = 200
MAX_DOCX_XML_BYTES = 20 * 1024 * 1024


def _ocr(gray, deep: bool) -> str:
    if deep:
        from app.services.ocr_chain import deep_whole_page_ocr
        return deep_whole_page_ocr(gray)[0]
    from app.services.tesseract_engine import tesseract_whole_page_ocr
    return tesseract_whole_page_ocr(gray)[0]


def _docx_text(path: str) -> str:
    with zipfile.ZipFile(path) as archive:
        if archive.getinfo("word/document.xml").file_size > MAX_DOCX_XML_BYTES:
            raise ValueError("the Word file is too large to read")
        xml = archive.read("word/document.xml").decode("utf-8", "replace")
    # A table cell ends with a tab so "Subject | Slab edge" stays on one line.
    xml = re.sub(r"</w:p>\s*</w:tc>", "\t", xml)
    xml = re.sub(r"</w:tr>|</w:p>|<w:br/>", "\n", xml)
    return unescape(re.sub(r"<[^>]+>", "", xml))


def read_text(path: str, deep: bool) -> dict:
    with open(path, "rb") as fh:
        head = fh.read(8)
    if head.startswith(b"PK"):
        return {"text": _docx_text(path), "ocr_used": False}

    from app.services.drawing_vision import bitmap_to_grayscale
    if not head.startswith(b"%PDF"):
        import cv2
        gray = cv2.imread(path, cv2.IMREAD_GRAYSCALE)
        if gray is None:
            raise ValueError("this file type can't be read; use a PDF, Word file or picture")
        return {"text": _ocr(gray, deep), "ocr_used": True}

    import pypdfium2 as pdfium
    import pypdfium2.raw as pdfium_c
    pdf = pdfium.PdfDocument(path)
    pages, ocr_used = [], False
    try:
        for index in range(min(len(pdf), MAX_PAGES)):
            page = pdf[index]
            # A reply is often typed on top of the form as PDF comment boxes (FreeText), which are not part of
            # the page's text until they are flattened into it. Only this in-memory copy changes.
            if pdfium_c.FPDFPage_Flatten(page, pdfium_c.FLAT_NORMALDISPLAY) == pdfium_c.FLATTEN_SUCCESS:
                page.close()
                page = pdf[index]
            textpage = page.get_textpage()
            text = textpage.get_text_bounded()
            textpage.close()
            if len(text.strip()) < MIN_NATIVE_CHARS:
                width, height = page.get_size()
                scale = min(OCR_DPI / 72, 3000 / max(width, height))
                text = _ocr(bitmap_to_grayscale(page.render(scale=scale)), deep)
                ocr_used = True
            page.close()
            pages.append(text)
    finally:
        pdf.close()
    return {"text": "\n".join(pages), "ocr_used": ocr_used}


def main(argv: list[str]) -> int:
    path, deep = argv[0], argv[1] == "1"
    try:
        result = read_text(path, deep)
    except MemoryError:
        print("out of memory", file=sys.stderr)
        return 3
    except Exception as err:  # a corrupt or unsupported file
        print(str(err), file=sys.stderr)
        return 2
    json.dump(result, sys.stdout)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
