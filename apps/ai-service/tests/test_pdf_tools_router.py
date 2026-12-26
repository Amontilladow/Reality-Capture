"""routers/pdf_tools.py (PDF Forge) against a fake Paperbat that records its
arguments, plus, when PDF_FORGE_REAL_CLI points at a built Paperbat (the
pdf-forge workflow does), every tool against the real program. The router is
mounted standalone, as in test_convert_router.py.
"""
from __future__ import annotations

import io
import json
import os
import stat
import zipfile
from pathlib import Path
from urllib.parse import unquote

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.config import settings
from app.routers import pdf_tools

# Writes its arguments and environment into the output it was asked for, so each
# test can see exactly what the router passed. "fail" in a value makes it fail.
FAKE_CLI = r'''#!/usr/bin/env python3
import json, os, sys
from pathlib import Path
args = sys.argv[1:]
record = json.dumps({"args": args, "env": dict(os.environ)})
if any("fail" in a for a in args):
    print("error: PDF structure error: something broke in /tmp/pdf-forge-x/in/main.pdf", file=sys.stderr); sys.exit(1)
if any("badpass" in a for a in args):
    print("error: PDF structure error: invalid password for encrypted PDF", file=sys.stderr); sys.exit(1)
if args[0] in ("inspect", "preflight", "forms"):
    print(json.dumps({"file_path": "/tmp/x/in/main.pdf", "page_count": 3, "score": 90, "record": record})); sys.exit(0)
if args[0] == "compare":
    out = next(a.split("=", 1)[1] for a in args if a.startswith("--diff-output="))
    Path(out).write_bytes(b"\x89PNG fake")
    print(json.dumps({"diff_pixel_percent": 1.5, "diff_output": out, "added_lines": ["x"]})); sys.exit(0)
if args[0] == "to-images":
    out = Path(next(a.split("=", 1)[1] for a in args if a.startswith("--output-dir=")))
    for i in (1, 2):
        (out / f"main_page_{i:03d}.png").write_bytes(b"png %d" % i)
    sys.exit(0)
out = next(a.split("=", 1)[1] for a in args if a.startswith("--output="))
Path(out).write_text(record)
'''

PDF = b"%PDF-1.4 fake"


@pytest.fixture
def client(monkeypatch, tmp_path):
    cli = tmp_path / "paperbat"
    cli.write_text(FAKE_CLI)
    cli.chmod(cli.stat().st_mode | stat.S_IEXEC)
    monkeypatch.setattr(settings, "pdf_tools_cli", str(cli))
    monkeypatch.setattr(settings, "pdf_tools_max_upload_mb", 1)
    app = FastAPI()
    app.include_router(pdf_tools.router)
    with TestClient(app) as c:
        yield c


def run(client, op, options=None, name="drawing.pdf", body=PDF, extra=None):
    files = [("file", (name, body))] + [("extra", e) for e in (extra or [])]
    return client.post("/run", data={"op": op, "options": json.dumps(options or {})}, files=files)


def recorded(res) -> dict:
    assert res.status_code == 200, res.text
    return json.loads(res.content)


def test_reports_unavailable_when_paperbat_is_not_installed(client, monkeypatch):
    monkeypatch.setattr(settings, "pdf_tools_cli", "/nonexistent/paperbat")
    assert client.get("/status").json()["available"] is False
    assert run(client, "rotate").status_code == 503


def test_status_lists_the_tools(client):
    body = client.get("/status").json()
    assert body["available"] is True
    assert {"rotate", "sign", "compress", "compare", "export_docx"} <= set(body["operations"])


def test_rotate_passes_each_option_as_one_argument_and_names_the_result(client):
    res = run(client, "rotate", {"degrees": 180, "pages": "1-2, 5"})
    rec = recorded(res)
    assert rec["args"][0] == "rotate"
    assert "--degrees=180" in rec["args"] and "--pages=1-2,5" in rec["args"]
    assert unquote(res.headers["x-pdf-filename"]) == "drawing-rotated.pdf"
    assert res.headers["content-type"] == "application/pdf"


def test_text_a_user_types_never_becomes_another_option(client):
    rec = recorded(run(client, "watermark", {"text": "-o /etc/passwd --size 9"}))
    assert "--text=-o /etc/passwd --size 9" in rec["args"]
    assert not any(a == "-o" for a in rec["args"])


def test_user_file_names_never_reach_the_command_line(client):
    rec = recorded(run(client, "merge", name="; rm -rf x.pdf", extra=[("--output=evil.pdf", PDF)]))
    assert all(";" not in a and "evil" not in a for a in rec["args"])
    assert any(a.endswith("/in/main.pdf") for a in rec["args"]) and any(a.endswith("/in/extra-01.pdf") for a in rec["args"])


def test_runs_with_a_clean_environment(client, monkeypatch):
    monkeypatch.setenv("INTERNAL_SERVICE_SECRET", "s3cret")
    env = recorded(run(client, "sanitize"))["env"]
    assert "INTERNAL_SERVICE_SECRET" not in env and "s3cret" not in json.dumps(env)


@pytest.mark.parametrize("op,options,message", [
    ("rotate", {"degrees": 45}, "degrees"),
    ("rotate", {"pages": "1; rm"}, "Pages must look like"),
    ("keep_pages", {}, "Choose the pages"),
    ("watermark", {}, "text is needed"),
    ("watermark", {"text": "a\nb"}, "one line"),
    ("crop", {"top": 0.9}, "between"),
    ("compress", {"preset": "max"}, "preset"),
    ("protect", {"password": "ab"}, "at least 4"),
    ("number", {}, "Choose page numbers"),
    ("sign", {"x": 2}, "Add one signature picture"),
    ("fill_forms", {"fields": {}}, "Fill in at least one"),
    ("nope", {}, "Unknown PDF Forge tool"),
])
def test_refuses_bad_settings_with_a_clear_message(client, op, options, message):
    res = run(client, op, options)
    assert res.status_code == 422
    assert message in res.json()["detail"]


def test_sign_needs_a_png_and_passes_the_box(client):
    assert run(client, "sign", {}, extra=[("sig.jpg", b"x")]).status_code == 422
    rec = recorded(run(client, "sign", {"page": 2, "x": 0.5, "y": 0.75, "width": 0.3, "height": 0.1}, extra=[("sig.png", b"x")]))
    assert "--page=2" in rec["args"] and "--x=0.5000" in rec["args"] and "--height=0.1000" in rec["args"]


def test_only_pdfs_are_opened_except_for_pictures_to_pdf(client):
    assert run(client, "rotate", name="photo.png").status_code == 422
    rec = recorded(run(client, "from_images", name="a.png", extra=[("b.jpg", b"x")]))
    assert rec["args"][0] == "from-images"
    assert run(client, "from_images", name="a.png", extra=[("b.pdf", b"x")]).status_code == 422


def test_fill_forms_sends_each_field(client):
    rec = recorded(run(client, "fill_forms", {"fields": {"Contractor": "M4", "Date": "26/12/2026"}}))
    assert "--field=Contractor=M4" in rec["args"] and "--field=Date=26/12/2026" in rec["args"]


def test_size_cap_covers_all_files_together(client):
    big = b"x" * (700 * 1024)
    res = run(client, "merge", body=big, extra=[("b.pdf", big)])
    assert res.status_code == 413


def test_failure_message_hides_server_paths_and_wrong_passwords_read_plainly(client):
    res = run(client, "watermark", {"text": "fail"})
    assert res.status_code == 422 and "/tmp" not in res.json()["detail"]
    res = run(client, "unlock", {"password": "badpass"})
    assert res.json()["detail"] == "The password is not right for this PDF."


def test_json_tools_drop_the_server_path(client):
    body = run(client, "inspect").json()
    assert body["op"] == "inspect" and body["result"]["page_count"] == 3 and "file_path" not in body["result"]


def test_compare_returns_the_numbers_and_the_difference_picture(client):
    body = run(client, "compare", {"page": 1}, extra=[("rev-b.pdf", PDF)]).json()
    assert body["result"]["diff_pixel_percent"] == 1.5 and "diff_output" not in body["result"]
    assert body["diffPng"]


def test_pictures_of_pages_come_as_one_zip(client):
    res = run(client, "to_images", {"format": "png", "dpi": 150})
    assert res.headers["content-type"] == "application/zip"
    assert unquote(res.headers["x-pdf-filename"]) == "drawing-pages.zip"
    assert sorted(zipfile.ZipFile(io.BytesIO(res.content)).namelist()) == ["main_page_001.png", "main_page_002.png"]


# ---- the real program (only where PDF_FORGE_REAL_CLI is set, as in the pdf-forge workflow) ----

REAL = os.environ.get("PDF_FORGE_REAL_CLI")


@pytest.fixture
def real(monkeypatch, tmp_path):
    if not REAL:
        pytest.skip("PDF_FORGE_REAL_CLI not set")
    import subprocess
    sample = tmp_path / "sample.pdf"
    subprocess.run([REAL, "sample", "-o", str(sample), "--pages", "4"], check=True, capture_output=True)
    monkeypatch.setattr(settings, "pdf_tools_cli", REAL)
    app = FastAPI()
    app.include_router(pdf_tools.router)
    with TestClient(app) as c:
        yield c, sample.read_bytes(), _png(40, 16)


def _png(width: int, height: int) -> bytes:
    """A small dark-blue picture with a transparent edge, like a signature cut out of a scan."""
    import struct
    import zlib
    rows = b"".join(b"\x00" + b"".join(
        (b"\x12\x26\x6e\xff" if 2 <= x < width - 2 and 2 <= y < height - 2 else b"\x00\x00\x00\x00")
        for x in range(width)) for y in range(height))
    def chunk(kind: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b""))


def test_every_tool_works_with_the_real_program(real):
    c, pdf, png = real
    for op, options, extra in [
        ("rotate", {"degrees": 90, "pages": "1-2"}, []),
        ("keep_pages", {"pages": "1,3"}, []),
        ("insert_blank", {"after": 1}, []),
        ("merge", {}, [("b.pdf", pdf)]),
        ("watermark", {"text": "APPROVED FOR CONSTRUCTION"}, []),
        ("number", {"prefix": "YBV-", "pageNumbers": True}, []),
        ("crop", {"top": 0.05, "bottom": 0.05, "left": 0, "right": 0}, []),
        ("compress", {"preset": "balanced"}, []),
        ("protect", {"password": "m4os-test"}, []),
        ("sanitize", {}, []),
        ("export_docx", {}, []),
        ("export_md", {}, []),
        ("export_html", {}, []),
        ("to_images", {"dpi": 72, "pages": "1-2"}, []),
    ]:
        res = c.post("/run", data={"op": op, "options": json.dumps(options)},
                     files=[("file", ("sample.pdf", pdf))] + [("extra", e) for e in extra])
        assert res.status_code == 200, f"{op}: {res.text}"
        assert len(res.content) > 100, op
    for op in ("sign", "insert_image"):
        res = c.post("/run", data={"op": op, "options": "{}"},
                     files=[("file", ("sample.pdf", pdf)), ("extra", ("sig.png", png))])
        assert res.status_code == 200, f"{op}: {res.text}"
    res = c.post("/run", data={"op": "from_images", "options": "{}"},
                 files=[("file", ("a.png", png)), ("extra", ("b.png", png))])
    assert res.status_code == 200 and res.content.startswith(b"%PDF")
    # A real A0 drawing sheet from the drawing-reader tests.
    sheet = (Path(__file__).parent / "fixtures" / "large_a0_sheet.pdf").read_bytes()
    for op, options in [("compress", {"preset": "balanced"}), ("number", {"prefix": "YBV-SD-"}), ("rotate", {"degrees": 270})]:
        res = c.post("/run", data={"op": op, "options": json.dumps(options)}, files=[("file", ("sheet.pdf", sheet))])
        assert res.status_code == 200 and res.content.startswith(b"%PDF"), f"{op}: {res.text}"
    for op in ("inspect", "preflight", "forms"):
        res = c.post("/run", data={"op": op, "options": "{}"}, files=[("file", ("sample.pdf", pdf))])
        assert res.status_code == 200, f"{op}: {res.text}"
    body = c.post("/run", data={"op": "inspect", "options": "{}"}, files=[("file", ("s.pdf", pdf))]).json()
    assert body["result"]["page_count"] == 4
    res = c.post("/run", data={"op": "compare", "options": "{}"},
                 files=[("file", ("a.pdf", pdf)), ("extra", ("b.pdf", pdf))])
    assert res.status_code == 200 and res.json()["result"]["diff_pixel_percent"] == 0
    locked = c.post("/run", data={"op": "protect", "options": json.dumps({"password": "m4os-test"})},
                    files=[("file", ("s.pdf", pdf))]).content
    wrong = c.post("/run", data={"op": "unlock", "options": json.dumps({"password": "wrong"})},
                   files=[("file", ("s.pdf", locked))])
    assert wrong.status_code == 422 and wrong.json()["detail"] == "The password is not right for this PDF."
    right = c.post("/run", data={"op": "unlock", "options": json.dumps({"password": "m4os-test"})},
                   files=[("file", ("s.pdf", locked))])
    assert right.status_code == 200
