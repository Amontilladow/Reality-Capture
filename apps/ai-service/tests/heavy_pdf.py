"""Builds heavy, drawing-like PDFs at test time (no reportlab: the PDF is written by hand).

Two kinds of page reproduce what ran the service out of memory:
- a scanned sheet: one large JPEG covering the page and no text layer;
- a line-dense CAD plot: many thousands of short strokes and a title-block grid, with
  its text drawn as strokes too (like AutoCAD's SHX fonts), so there is no text layer
  and every title-block candidate goes to OCR.
"""
from __future__ import annotations

import io
import random
import zlib

from PIL import Image, ImageDraw

A0_LANDSCAPE_PT = (3370.0, 2384.0)


def _scan_image(width_px: int, height_px: int, rnd: random.Random) -> bytes:
    img = Image.new("L", (width_px, height_px), 255)
    draw = ImageDraw.Draw(img)
    for _ in range(3000):
        x, y = rnd.randrange(width_px), rnd.randrange(height_px)
        draw.line((x, y, x + rnd.randrange(-200, 200), y + rnd.randrange(-200, 200)), fill=0, width=3)
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=70)
    return buf.getvalue()


def _title_block_strokes(w_pt: float) -> list[str]:
    x, y = w_pt - 620, 20
    ops = ["2 w 20 20 %.1f %.1f re S" % (w_pt - 40, A0_LANDSCAPE_PT[1] - 40), f"1 w {x} {y} 600 220 re S"]
    ops += [f"{x} {y + i * 36.6:.1f} m {x + 600} {y + i * 36.6:.1f} l S" for i in range(1, 6)]
    ops.append(f"{x + 200} {y} m {x + 200} {y + 220} l S")
    return ops


def build_heavy_pdf(pages: list[str], strokes: int = 150_000, scan_px: int = 12_000, seed: int = 1) -> bytes:
    """A PDF with one A0 page per entry of `pages`: 'scan' or 'vector'."""
    rnd = random.Random(seed)
    w_pt, h_pt = A0_LANDSCAPE_PT
    objects: list[bytes] = []

    def add(body: bytes) -> int:
        objects.append(body)
        return len(objects)

    page_parts: list[tuple[int, str]] = []
    for kind in pages:
        ops: list[str] = []
        resources = ""
        if kind == "scan":
            height_px = round(scan_px * h_pt / w_pt)
            data = _scan_image(scan_px, height_px, rnd)
            image_id = add(b"<< /Type /XObject /Subtype /Image /Width %d /Height %d /ColorSpace /DeviceGray "
                           b"/BitsPerComponent 8 /Filter /DCTDecode /Length %d >>\nstream\n" % (scan_px, height_px, len(data))
                           + data + b"\nendstream")
            ops.append(f"q {w_pt} 0 0 {h_pt} 0 0 cm /Im0 Do Q")
            resources = f"/XObject << /Im0 {image_id} 0 R >>"
        else:
            ops.append("0.2 w")
            for _ in range(strokes):
                x, y = rnd.uniform(20, w_pt - 20), rnd.uniform(20, h_pt - 20)
                ops.append(f"{x:.2f} {y:.2f} m {x + rnd.uniform(-30, 30):.2f} {y + rnd.uniform(-30, 30):.2f} l S")
        ops += _title_block_strokes(w_pt)
        stream = zlib.compress("\n".join(ops).encode(), 6)
        page_parts.append((add(b"<< /Length %d /Filter /FlateDecode >>\nstream\n" % len(stream) + stream + b"\nendstream"), resources))

    pages_id = len(objects) + len(page_parts) + 1
    page_ids = [
        add(f"<< /Type /Page /Parent {pages_id} 0 R /MediaBox [0 0 {w_pt} {h_pt}] /Contents {content} 0 R "
            f"/Resources << {resources} >> >>".encode())
        for content, resources in page_parts
    ]
    kids = " ".join(f"{i} 0 R" for i in page_ids)
    add(f"<< /Type /Pages /Kids [{kids}] /Count {len(page_ids)} >>".encode())
    catalog = add(f"<< /Type /Catalog /Pages {pages_id} 0 R >>".encode())

    out = io.BytesIO()
    out.write(b"%PDF-1.7\n")
    offsets = []
    for number, body in enumerate(objects, 1):
        offsets.append(out.tell())
        out.write(b"%d 0 obj\n" % number + body + b"\nendobj\n")
    xref = out.tell()
    out.write(b"xref\n0 %d\n0000000000 65535 f \n" % (len(objects) + 1))
    for offset in offsets:
        out.write(b"%010d 00000 n \n" % offset)
    out.write(b"trailer\n<< /Size %d /Root %d 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objects) + 1, catalog, xref))
    return out.getvalue()
