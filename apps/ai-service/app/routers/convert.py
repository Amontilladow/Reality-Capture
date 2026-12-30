"""Magical converter (Toolbox): converts one file to another format with Filee's
command-line converter (MIT, https://github.com/KnifeLemon/Filee, built into
/opt/filee by the Dockerfile).

Filee is a desktop and command-line program (.NET), not a browser library, so it
runs here, beside GIS Preparation, and costs no extra Render instance. Only its
built-in engines are installed (ImageMagick, PDFium, PDFsharp, ACadSharp,
OpenXML writers and the like, plus Tesseract, which this image already has):
the optional ones (LibreOffice, FFmpeg, Pandoc, Ghostscript, calibre) are too
large for this 512 MB container, so every format list comes from the installed
converter itself and never promises a conversion it cannot do.

Same guard rails as routers/gis_prep.py: one run at a time, the converter's
real memory (RSS) watched and stopped over convert_memory_limit_mb, its .NET
heap capped, a time limit, the upload streamed to disk with a size cap, and a
clean environment: the converter reads files uploaded by users, so it never
inherits this service's secrets (API keys, the internal service secret).
"""
import asyncio
import io
import json
import logging
import mimetypes
import os
import re
import shutil
import sys
import tempfile
import zipfile
from pathlib import Path
from urllib.parse import quote

from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from fastapi.responses import Response

from app.config import settings
from app.services.pdf_pictures_worker import PILLOW_FORMATS

logger = logging.getLogger(__name__)
router = APIRouter()

CHUNK = 1024 * 1024
RSS_POLL_S = 0.1
LIST_TIMEOUT_S = 60
FORMAT_ID = re.compile(r"^[a-z0-9_]{1,24}$")
# Filee's settings and ImageMagick's config cache (a few hundred KB) live here, shared by every run.
FILEE_HOME = Path(tempfile.gettempdir()) / "filee-home"
UNAVAILABLE = "The converter is not installed on this server yet. Please try again after the next update."
TOO_BIG = "This file needs more memory than the converter is allowed on this server. Try a smaller file."
TOO_SLOW = "The conversion took too long on this server. Try a smaller file."
SERVICE_ROOT = Path(__file__).resolve().parents[2]

# One converter process at a time (format lists included): two would double the memory the cap is sized for.
_one_at_a_time = asyncio.Semaphore(1)
_formats_cache: list[dict] | None = None
_targets_cache: dict[str, list[str]] = {}


def _available() -> bool:
    cli = Path(settings.convert_cli)
    return cli.is_file() and os.access(cli, os.X_OK)


def _env() -> dict[str, str]:
    FILEE_HOME.mkdir(parents=True, exist_ok=True)
    home = str(FILEE_HOME)
    return {
        "PATH": "/usr/local/bin:/usr/bin:/bin",
        "HOME": home,
        "XDG_CONFIG_HOME": f"{home}/.config",
        "XDG_DATA_HOME": f"{home}/.local/share",
        "XDG_CACHE_HOME": f"{home}/.cache",
        "LANG": "C.UTF-8",
        # The image has no ICU; Filee's own texts are English either way.
        "DOTNET_SYSTEM_GLOBALIZATION_INVARIANT": "1",
        "DOTNET_GCHeapHardLimit": hex(settings.convert_gc_heap_mb * 1024 * 1024),
        "DOTNET_gcServer": "0",
        "DOTNET_CLI_TELEMETRY_OPTOUT": "1",
    }


def _rss_mb(pid: int) -> float:
    try:
        with open(f"/proc/{pid}/status", encoding="ascii") as fh:
            for line in fh:
                if line.startswith("VmRSS:"):
                    return int(line.split()[1]) / 1024
    except (FileNotFoundError, ProcessLookupError, ValueError):
        pass
    return 0.0


async def _watch_memory(proc: asyncio.subprocess.Process, exceeded: list[float]) -> None:
    while proc.returncode is None:
        rss = _rss_mb(proc.pid)
        if rss > settings.convert_memory_limit_mb:
            exceeded.append(rss)
            proc.kill()
            return
        await asyncio.sleep(RSS_POLL_S)


async def _run(args: list[str], timeout_s: float, cwd: str | None = None, program: list[str] | None = None,
               extra_env: dict[str, str] | None = None) -> tuple[int, str, str]:
    """Runs filee-cli under the guard rails above. Raises HTTPException for memory and time limits."""
    async with _one_at_a_time:
        proc = await asyncio.create_subprocess_exec(
            *(program or [settings.convert_cli]), *args, cwd=cwd, env={**_env(), **(extra_env or {})},
            stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
        )
        exceeded: list[float] = []
        watcher = asyncio.create_task(_watch_memory(proc, exceeded))
        try:
            stdout, stderr = await asyncio.wait_for(proc.communicate(), timeout=timeout_s)
        except asyncio.TimeoutError:
            proc.kill()
            await proc.wait()
            raise HTTPException(422, TOO_SLOW)
        finally:
            watcher.cancel()
    if exceeded:
        logger.warning("Converter stopped at %.0f MB RSS (limit %s MB)", exceeded[0], settings.convert_memory_limit_mb)
        raise HTTPException(422, TOO_BIG)
    return proc.returncode or 0, stdout.decode("utf-8", "replace"), stderr.decode("utf-8", "replace")


def _json_documents(text: str) -> list[dict]:
    """The JSON the converter printed: one document per line (progress events) and pretty-printed summaries."""
    docs: list[dict] = []
    decoder = json.JSONDecoder()
    i = 0
    while i < len(text):
        start = text.find("{", i)
        if start < 0:
            break
        try:
            doc, end = decoder.raw_decode(text, start)
        except ValueError:
            i = start + 1
            continue
        if isinstance(doc, dict):
            docs.append(doc)
        i = end
    return docs


def _error_message(stdout: str, stderr: str) -> str:
    for doc in reversed(_json_documents(stdout + "\n" + stderr)):
        if isinstance(doc.get("error"), str) and doc["error"]:
            return doc["error"]
        for f in doc.get("files") or []:
            if isinstance(f, dict) and isinstance(f.get("error"), str) and f["error"]:
                return f["error"]
    return ""


async def _formats() -> list[dict]:
    global _formats_cache
    if _formats_cache is None:
        code, out, err = await _run(["formats", "--json"], LIST_TIMEOUT_S)
        docs = _json_documents(out)
        if code != 0 or not docs or not isinstance(docs[0].get("formats"), list):
            logger.warning("Converter format list failed (exit %s): %s", code, (err or out)[-500:])
            raise HTTPException(503, UNAVAILABLE)
        _formats_cache = [
            {"id": f["id"], "name": f.get("name") or f["id"].upper(), "category": f.get("category") or "other",
             "extensions": [e for e in f.get("extensions") or [] if isinstance(e, str)]}
            for f in docs[0]["formats"] if isinstance(f, dict) and isinstance(f.get("id"), str)
        ]
    return _formats_cache


async def _targets(format_id: str) -> list[str]:
    if format_id not in _targets_cache:
        code, out, err = await _run(["formats", format_id, "--json"], LIST_TIMEOUT_S)
        docs = _json_documents(out)
        if code != 0 or not docs or not isinstance(docs[0].get("targets"), list):
            logger.warning("Converter targets for %s failed (exit %s): %s", format_id, code, (err or out)[-500:])
            raise HTTPException(503, UNAVAILABLE)
        _targets_cache[format_id] = [t for t in docs[0]["targets"] if isinstance(t, str)]
    return _targets_cache[format_id]


def _by_id(formats: list[dict], format_id: str) -> dict:
    return next((f for f in formats if f["id"] == format_id),
                {"id": format_id, "name": format_id.upper(), "category": "other", "extensions": [format_id]})


def _format_for_extension(formats: list[dict], ext: str) -> dict | None:
    ext = ext.lower()
    return next((f for f in formats if ext in f["extensions"] or f["id"] == ext), None)


def _safe_stem(filename: str) -> str:
    """The original name without its folder or extension; letters of any script kept (Arabic names stay)."""
    stem = Path(filename.replace("\\", "/")).stem
    stem = re.sub(r"[^\w.\- ()]", "_", stem).strip(" .")
    return stem[:80] or "file"


@router.get("/formats")
async def formats():
    if not _available():
        return {"available": False, "formats": []}
    return {"available": True, "formats": await _formats()}


@router.get("/targets/{format_id}")
async def targets(format_id: str):
    if not _available():
        raise HTTPException(503, UNAVAILABLE)
    if not FORMAT_ID.match(format_id):
        raise HTTPException(404, "Unknown format.")
    all_formats = await _formats()
    if not any(f["id"] == format_id for f in all_formats):
        raise HTTPException(404, "Unknown format.")
    return {"source": _by_id(all_formats, format_id),
            "targets": [_by_id(all_formats, t) for t in await _targets(format_id)]}


@router.post("/run")
async def run(file: UploadFile = File(...), target: str = Form(...)):
    if not _available():
        raise HTTPException(503, UNAVAILABLE)
    target = target.strip().lower()
    if not FORMAT_ID.match(target):
        raise HTTPException(422, "Choose a format to convert to.")
    filename = file.filename or "file"
    ext = Path(filename).suffix.lstrip(".").lower()
    all_formats = await _formats()
    source = _format_for_extension(all_formats, ext) if ext else None
    if source is None:
        raise HTTPException(422, f"The converter does not read .{ext or '(no extension)'} files.")
    if target not in await _targets(source["id"]):
        raise HTTPException(422, f"{source['name']} files cannot be converted to {_by_id(all_formats, target)['name']} on this server.")

    max_bytes = settings.convert_max_upload_mb * 1024 * 1024
    tmp = Path(tempfile.mkdtemp(prefix="convert-"))
    try:
        stem = _safe_stem(filename)
        src = tmp / "in" / f"{stem}.{ext}"
        out_dir = tmp / "out"
        src.parent.mkdir()
        out_dir.mkdir()
        size = 0
        with open(src, "wb") as out:              # streamed to disk, never held in memory
            while chunk := await file.read(CHUNK):
                size += len(chunk)
                if size > max_bytes:
                    raise HTTPException(413, f"This file is larger than {settings.convert_max_upload_mb} MB, the limit for the converter.")
                out.write(chunk)

        if ext == "pdf" and target in PILLOW_FORMATS:
            # One page at a time (see the worker); its message on stderr is the reason when it refuses a file.
            code, stdout, stderr = await _run(
                [str(src), str(out_dir), target, stem], settings.convert_timeout_s, cwd=str(tmp),
                program=[sys.executable, "-m", "app.services.pdf_pictures_worker"], extra_env={"PYTHONPATH": str(SERVICE_ROOT)})
            if code != 0:
                stdout = json.dumps({"error": stderr.strip() if code == 3 else "The file could not be converted."})
        else:
            code, stdout, stderr = await _run(
                ["convert", str(src), "--to", target, "-o", str(out_dir), "--json"], settings.convert_timeout_s, cwd=str(tmp))
        outputs = sorted(p for p in out_dir.rglob("*") if p.is_file())
        if code != 0 or not outputs:
            message = _error_message(stdout, stderr)
            logger.info("Conversion %s -> %s failed (exit %s): %s", source["id"], target, code, message or (stderr or stdout)[-500:])
            raise HTTPException(422, message or "The file could not be converted.")

        if len(outputs) == 1:
            name = outputs[0].name
            body = outputs[0].read_bytes()
            media = mimetypes.guess_type(name)[0] or "application/octet-stream"
        else:
            # Several files (e.g. one picture per PDF page): one ZIP, in page order.
            name = f"{stem}-{target}.zip"
            buf = io.BytesIO()
            with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
                for p in outputs:
                    zf.write(p, p.relative_to(out_dir).as_posix())
            body = buf.getvalue()
            media = "application/zip"
        return Response(body, media_type=media, headers={
            "X-Convert-Filename": quote(name, safe=""),
            "X-Convert-Files": str(len(outputs)),
        })
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
