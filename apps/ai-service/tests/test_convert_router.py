"""routers/convert.py (Magical converter) against a fake filee-cli: the HTTP
boundary, the format checks, the size cap, error messages, multi-file ZIPs and
the clean environment the converter runs in. The router is mounted standalone,
as in test_gis_prep_router.py, so none of the heavier routers load.
"""
from __future__ import annotations

import io
import os
import stat
import zipfile
from pathlib import Path
from urllib.parse import unquote

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.config import settings
from app.routers import convert

# Speaks just enough of filee-cli: "formats --json", "formats <id> --json" and
# "convert <file> --to <fmt> -o <dir> --json". FAKE_MODE in the file name of the
# input picks a behaviour, so each test drives it through the upload alone.
FAKE_CLI = r'''#!/usr/bin/env python3
import json, os, sys
from pathlib import Path
args = sys.argv[1:]
FORMATS = [
    {"id": "pdf", "name": "PDF", "category": "pdf", "extensions": ["pdf"], "writable": True},
    {"id": "png", "name": "PNG", "category": "image", "extensions": ["png"], "writable": True},
    {"id": "dwg", "name": "DWG", "category": "cad", "extensions": ["dwg"], "writable": True},
    {"id": "docx", "name": "DOCX", "category": "document", "extensions": ["docx"], "writable": True},
]
TARGETS = {"pdf": ["png", "docx"], "dwg": ["pdf", "png"], "png": ["pdf"], "docx": []}
if args[0] == "formats" and len(args) == 2:
    print(json.dumps({"formats": FORMATS}, indent=2)); sys.exit(0)
if args[0] == "formats":
    print(json.dumps({"id": args[1], "targets": TARGETS[args[1]], "withEngines": [], "needsEngines": {}})); sys.exit(0)
src = Path(args[1]); to = args[args.index("--to") + 1]; out = Path(args[args.index("-o") + 1])
if "fail" in src.name:
    print('{"event":"file","source":"x","state":"failed","outputs":[],"error":"The drawing could not be written."}', file=sys.stderr)
    print(json.dumps({"failed": 1, "files": [{"state": "failed", "error": "The drawing could not be written."}]}, indent=2))
    sys.exit(1)
if "pages" in src.name:
    for i in (1, 2, 3):
        (out / f"{src.stem}-{i}.{to}").write_bytes(b"page %d" % i)
    sys.exit(0)
if "env" in src.name:
    (out / f"{src.stem}.{to}").write_text(json.dumps(dict(os.environ)))
    sys.exit(0)
(out / f"{src.stem}.{to}").write_bytes(b"converted:" + src.read_bytes())
sys.exit(0)
'''


@pytest.fixture
def client(monkeypatch, tmp_path):
    cli = tmp_path / "filee-cli"
    cli.write_text(FAKE_CLI)
    cli.chmod(cli.stat().st_mode | stat.S_IEXEC)
    monkeypatch.setattr(settings, "convert_cli", str(cli))
    monkeypatch.setattr(settings, "convert_max_upload_mb", 1)
    monkeypatch.setattr(convert, "_formats_cache", None)
    monkeypatch.setattr(convert, "_targets_cache", {})
    app = FastAPI()
    app.include_router(convert.router)
    with TestClient(app) as c:
        yield c


def test_reports_unavailable_when_the_converter_is_not_installed(client, monkeypatch):
    monkeypatch.setattr(settings, "convert_cli", "/nonexistent/filee-cli")
    assert client.get("/formats").json() == {"available": False, "formats": []}
    assert client.post("/run", files={"file": ("a.pdf", b"x")}, data={"target": "png"}).status_code == 503


def test_lists_formats_and_the_targets_of_one(client):
    body = client.get("/formats").json()
    assert body["available"] is True
    assert [f["id"] for f in body["formats"]] == ["pdf", "png", "dwg", "docx"]
    targets = client.get("/targets/dwg").json()
    assert targets["source"]["name"] == "DWG"
    assert [t["id"] for t in targets["targets"]] == ["pdf", "png"]
    assert client.get("/targets/zzz").status_code == 404
    assert client.get("/targets/..%2Fetc").status_code == 404


def test_converts_one_file_and_keeps_an_arabic_name(client):
    res = client.post("/run", files={"file": ("مخطط الطابق.dwg", b"DWGDATA")}, data={"target": "pdf"})
    assert res.status_code == 200
    assert res.content == b"converted:DWGDATA"
    assert res.headers["content-type"] == "application/pdf"
    assert unquote(res.headers["x-convert-filename"]) == "مخطط الطابق.pdf"


def test_strips_folders_and_odd_characters_from_the_name(client):
    res = client.post("/run", files={"file": ("../../etc/pass;wd.dwg", b"x")}, data={"target": "png"})
    assert res.status_code == 200
    assert unquote(res.headers["x-convert-filename"]) == "pass_wd.png"


def test_several_outputs_come_back_as_one_zip(client):
    res = client.post("/run", files={"file": ("pages.dwg", b"x")}, data={"target": "png"})
    assert res.status_code == 200
    assert res.headers["content-type"] == "application/zip"
    assert res.headers["x-convert-files"] == "3"
    names = zipfile.ZipFile(io.BytesIO(res.content)).namelist()
    assert names == ["pages-1.png", "pages-2.png", "pages-3.png"]


def test_refuses_unknown_types_and_unsupported_targets_before_converting(client):
    res = client.post("/run", files={"file": ("notes.xyz", b"x")}, data={"target": "pdf"})
    assert res.status_code == 422 and ".xyz" in res.json()["detail"]
    res = client.post("/run", files={"file": ("report.docx", b"x")}, data={"target": "pdf"})
    assert res.status_code == 422 and "DOCX files cannot be converted to PDF" in res.json()["detail"]
    res = client.post("/run", files={"file": ("a.pdf", b"x")}, data={"target": "../png"})
    assert res.status_code == 422


def test_refuses_a_file_over_the_size_cap(client):
    res = client.post("/run", files={"file": ("big.pdf", b"x" * (2 * 1024 * 1024))}, data={"target": "png"})
    assert res.status_code == 413
    assert "1 MB" in res.json()["detail"]


def test_passes_on_the_converters_own_error(client):
    res = client.post("/run", files={"file": ("fail.dwg", b"x")}, data={"target": "pdf"})
    assert res.status_code == 422
    assert res.json()["detail"] == "The drawing could not be written."


def test_the_converter_never_sees_this_services_secrets(client, monkeypatch):
    monkeypatch.setenv("INTERNAL_SERVICE_SECRET", "s3cret")
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-test")
    res = client.post("/run", files={"file": ("env.dwg", b"x")}, data={"target": "png"})
    assert res.status_code == 200
    env = res.json()
    assert "INTERNAL_SERVICE_SECRET" not in env and "ANTHROPIC_API_KEY" not in env
    assert env["DOTNET_GCHeapHardLimit"] == hex(settings.convert_gc_heap_mb * 1024 * 1024)
    assert Path(env["HOME"]).name == "filee-home"
    assert not any("s3cret" in v for v in env.values())
    assert os.environ["INTERNAL_SERVICE_SECRET"] == "s3cret"


def _pdf(pages: int) -> bytes:
    from PIL import Image

    sheets = [Image.new("RGB", (1684, 1191), "white") for _ in range(pages)]
    buf = io.BytesIO()
    sheets[0].save(buf, format="PDF", save_all=True, append_images=sheets[1:], resolution=101.6)
    return buf.getvalue()


def test_pdf_to_tiff_keeps_every_page_in_one_file_without_the_converter(client):
    from PIL import Image

    res = client.post("/run", files={"file": ("plans.pdf", _pdf(3))}, data={"target": "png"})
    assert res.status_code == 200
    assert zipfile.ZipFile(io.BytesIO(res.content)).namelist() == ["plans-1.png", "plans-2.png", "plans-3.png"]
    convert._targets_cache["pdf"] = ["tiff"]
    res = client.post("/run", files={"file": ("plans.pdf", _pdf(3))}, data={"target": "tiff"})
    assert res.status_code == 200
    with Image.open(io.BytesIO(res.content)) as picture:
        assert picture.n_frames == 3


@pytest.mark.parametrize("target", sorted(convert.PILLOW_FORMATS))
def test_a_pdf_page_keeps_its_size_and_colour_in_every_picture_format(client, target):
    from PIL import Image

    page = io.BytesIO()
    Image.new("RGB", (400, 200), (200, 30, 30)).save(page, format="PDF", resolution=100)
    convert._targets_cache["pdf"] = [target]
    res = client.post("/run", files={"file": ("red.pdf", page.getvalue())}, data={"target": target})
    assert res.status_code == 200
    with Image.open(io.BytesIO(res.content)) as picture:
        assert picture.format == convert.PILLOW_FORMATS[target]
        assert picture.size == (800, 400)
        pixel = picture.convert("RGB").getpixel((400, 200))
    assert all(abs(a - b) <= 6 for a, b in zip(pixel, (200, 30, 30)))


def test_a_damaged_pdf_says_why(client):
    res = client.post("/run", files={"file": ("broken.pdf", b"not a pdf")}, data={"target": "png"})
    assert res.status_code == 422
    assert "could not be opened" in res.json()["detail"]
