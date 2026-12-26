"""PDF Forge (Toolbox): edits, signs, stamps, shrinks, secures, checks and exports
PDFs with Paperbat's command-line program (MIT, https://github.com/TargetZero1/paperbat,
built into /opt/paperbat by the Dockerfile).

Paperbat is a pure-Rust desktop and command-line PDF program (no network access,
no unsafe code in its PDF engine), not a browser library, so it runs here, beside
the Magical converter, and costs no extra Render instance. The browser keeps the
working copy and shows its pages with pdf.js; every edit is one call to this
router, which returns the new PDF, so edits chain and can be undone in the page.

Guard rails, as in routers/convert.py: it shares the converter's one-at-a-time
slot (so the two never double the memory this 512 MB container is sized for),
the program's real memory (RSS) is watched and it is stopped over
pdf_tools_memory_limit_mb, a time limit, every upload streamed to disk with a
size cap, and a clean environment: the program reads files uploaded by users,
so it never inherits this service's secrets. Each option is checked against a
fixed list and passed as one "--name=value" argument, never through a shell,
so no text a user types can become another option or a command.
"""
import asyncio
import base64
import io
import json
import logging
import math
import mimetypes
import os
import re
import shutil
import tempfile
import zipfile
from pathlib import Path
from typing import Any, Callable
from urllib.parse import quote

from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from fastapi.responses import JSONResponse, Response

from app.config import settings
from app.routers.convert import _one_at_a_time, _rss_mb, _safe_stem

logger = logging.getLogger(__name__)
router = APIRouter()

CHUNK = 1024 * 1024
RSS_POLL_S = 0.1
MAX_EXTRA_FILES = 20
UNAVAILABLE = "PDF Forge is not installed on this server yet. Please try again after the next update."
TOO_BIG = "This PDF needs more memory than PDF Forge is allowed on this server. Try a smaller file."
TOO_SLOW = "This took too long on this server. Try a smaller file."
PAGES = re.compile(r"^\s*\d{1,5}(\s*-\s*\d{1,5})?(\s*,\s*\d{1,5}(\s*-\s*\d{1,5})?){0,199}\s*$")
FIELD_NAME = re.compile(r"^[^\x00-\x1f=]{1,200}$")
IMAGE_EXT = {"png", "jpg", "jpeg", "webp"}
INSERT_EXT = {"pdf", "docx"} | IMAGE_EXT


class _Bad(Exception):
    """An option the user chose is not valid; the message is shown to them."""


# ---- option readers: each returns a value that is safe to pass as one argument ----

def _num(opts: dict, key: str, default: float, lo: float, hi: float) -> float:
    value = opts.get(key, default)
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        raise _Bad(f"{key} must be a number.")
    if not lo <= value <= hi:
        raise _Bad(f"{key} must be between {lo:g} and {hi:g}.")
    return float(value)


def _int(opts: dict, key: str, default: int, lo: int, hi: int) -> int:
    value = opts.get(key, default)
    if isinstance(value, bool) or not isinstance(value, int):
        raise _Bad(f"{key} must be a whole number.")
    if not lo <= value <= hi:
        raise _Bad(f"{key} must be between {lo} and {hi}.")
    return value


def _text(opts: dict, key: str, max_len: int, required: bool = False) -> str | None:
    value = opts.get(key)
    if value is None or value == "":
        if required:
            raise _Bad(f"{key} is needed.")
        return None
    if not isinstance(value, str) or len(value) > max_len or any(ord(c) < 32 for c in value):
        raise _Bad(f"{key} must be one line of at most {max_len} characters.")
    return value


def _pages(opts: dict, key: str = "pages", required: bool = False) -> str | None:
    value = opts.get(key)
    if value is None or value == "" or value == "all":
        if required:
            raise _Bad("Choose the pages first.")
        return None
    if not isinstance(value, str) or not PAGES.match(value):
        raise _Bad("Pages must look like 1-3, 5, 8.")
    return re.sub(r"\s+", "", value)


def _choice(opts: dict, key: str, default: str, allowed: tuple[str, ...]) -> str:
    value = opts.get(key, default)
    if value not in allowed:
        raise _Bad(f"{key} must be one of {', '.join(allowed)}.")
    return value


def _box(opts: dict, dx: float, dy: float, dw: float, dh: float) -> list[str]:
    x = _num(opts, "x", dx, 0, 1)
    y = _num(opts, "y", dy, 0, 1)
    w = _num(opts, "width", dw, 0.01, 1)
    h = _num(opts, "height", dh, 0.01, 1)
    return [f"--x={x:.4f}", f"--y={y:.4f}", f"--width={w:.4f}", f"--height={h:.4f}"]


# ---- operations ----------------------------------------------------------------
# Each builder gets (options, main input, extra inputs, output folder) and returns
# (arguments, kind of result). Kinds: "pdf" (one PDF back), "file" (one file of
# another type), "zip" (every file in the output folder), "json" (what the program
# printed), "compare" (JSON plus a picture of the differences).

Builder = Callable[[dict, Path, list[Path], Path], tuple[list[str], str]]


def _one_extra(extra: list[Path], allowed: set[str], what: str) -> Path:
    if len(extra) != 1:
        raise _Bad(f"Add one {what}.")
    if extra[0].suffix.lstrip(".").lower() not in allowed:
        raise _Bad(f"The {what} must be a {', '.join(sorted(e.upper() for e in allowed))} file.")
    return extra[0]


def _rotate(o, src, extra, out):
    degrees = _int(o, "degrees", 90, 90, 270)
    if degrees not in (90, 180, 270):
        raise _Bad("degrees must be 90, 180 or 270.")
    args = ["rotate", str(src), f"--degrees={degrees}", f"--output={out / 'out.pdf'}"]
    if (pages := _pages(o)) is not None:
        args.append(f"--pages={pages}")
    return args, "pdf"


def _keep_pages(o, src, extra, out):
    return ["split", str(src), f"--pages={_pages(o, required=True)}", f"--output={out / 'out.pdf'}"], "pdf"


def _insert_blank(o, src, extra, out):
    return ["insert-blank", str(src), f"--after={_int(o, 'after', 0, 0, 99999)}", f"--output={out / 'out.pdf'}"], "pdf"


def _insert_file(o, src, extra, out):
    add = _one_extra(extra, INSERT_EXT, "file to insert")
    return ["insert-file", str(src), f"--file={add}", f"--after={_int(o, 'after', 0, 0, 99999)}",
            f"--output={out / 'out.pdf'}"], "pdf"


def _merge(o, src, extra, out):
    if not extra:
        raise _Bad("Add at least one more PDF to join.")
    if any(p.suffix.lower() != ".pdf" for p in extra):
        raise _Bad("Only PDF files can be joined.")
    return ["merge", f"--output={out / 'out.pdf'}", str(src), *map(str, extra)], "pdf"


def _sign(o, src, extra, out):
    sig = _one_extra(extra, {"png"}, "signature picture")
    args = ["sign", str(src), f"--signature={sig}", f"--page={_int(o, 'page', 1, 1, 99999)}",
            *_box(o, 0.60, 0.80, 0.25, 0.08), f"--output={out / 'out.pdf'}"]
    if (pages := _pages(o)) is not None:
        args.append(f"--pages={pages}")
    return args, "pdf"


def _insert_image(o, src, extra, out):
    img = _one_extra(extra, IMAGE_EXT, "picture")
    return ["insert-image", str(src), f"--image={img}", f"--page={_int(o, 'page', 1, 1, 99999)}",
            *_box(o, 0.10, 0.10, 0.35, 0.25), f"--output={out / 'out.pdf'}"], "pdf"


def _watermark(o, src, extra, out):
    return ["watermark", str(src), f"--text={_text(o, 'text', 60, required=True)}",
            f"--opacity={_num(o, 'opacity', 0.22, 0.05, 1):.3f}", f"--size={_num(o, 'size', 54, 8, 160):.1f}",
            f"--output={out / 'out.pdf'}"], "pdf"


def _number(o, src, extra, out):
    header, footer, prefix = _text(o, "header", 120), _text(o, "footer", 120), _text(o, "prefix", 30)
    page_numbers = o.get("pageNumbers", False) is True
    if not (header or footer or prefix or page_numbers):
        raise _Bad("Choose page numbers, a reference prefix, a header or a footer.")
    args = ["bates", str(src), f"--start={_int(o, 'start', 1, 0, 9999999)}",
            f"--font-size={_num(o, 'fontSize', 9, 5, 36):.1f}", f"--output={out / 'out.pdf'}"]
    if header:
        args.append(f"--header={header}")
    if footer:
        args.append(f"--footer={footer}")
    if prefix:
        args.append(f"--prefix={prefix}")
    if page_numbers:
        args.append("--page-numbers")
    return args, "pdf"


def _crop(o, src, extra, out):
    args = ["crop", str(src), *(f"--{side}={_num(o, side, 0.05, 0, 0.4):.4f}" for side in ("top", "bottom", "left", "right")),
            f"--output={out / 'out.pdf'}"]
    if (pages := _pages(o)) is not None:
        args.append(f"--pages={pages}")
    return args, "pdf"


def _compress(o, src, extra, out):
    preset = _choice(o, "preset", "balanced", ("light", "balanced", "extreme"))
    return ["compress", str(src), f"--preset={preset}", f"--output={out / 'out.pdf'}"], "pdf"


def _password(o) -> str:
    value = o.get("password")
    if not isinstance(value, str) or not 1 <= len(value) <= 128 or any(ord(c) < 32 for c in value):
        raise _Bad("Type a password of up to 128 characters.")
    return value


def _protect(o, src, extra, out):
    if len(_password(o)) < 4:
        raise _Bad("Use a password of at least 4 characters.")
    return ["protect", str(src), f"--password={_password(o)}", f"--output={out / 'out.pdf'}"], "pdf"


def _unlock(o, src, extra, out):
    return ["unlock", str(src), f"--password={_password(o)}", f"--output={out / 'out.pdf'}"], "pdf"


def _sanitize(o, src, extra, out):
    return ["sanitize", str(src), f"--output={out / 'out.pdf'}"], "pdf"


def _fill_forms(o, src, extra, out):
    fields = o.get("fields")
    if not isinstance(fields, dict) or not fields or len(fields) > 500:
        raise _Bad("Fill in at least one field.")
    args = ["fill-forms", str(src), f"--output={out / 'out.pdf'}"]
    for name, value in fields.items():
        if not isinstance(name, str) or not FIELD_NAME.match(name):
            raise _Bad("A form field has a name PDF Forge cannot fill.")
        if not isinstance(value, str) or len(value) > 2000 or "\x00" in value:
            raise _Bad(f"The value for {name[:40]} is too long.")
        args.append(f"--field={name}={value}")
    return args, "pdf"


def _from_images(o, src, extra, out):
    images = [src, *extra]
    if any(p.suffix.lstrip(".").lower() not in IMAGE_EXT for p in images):
        raise _Bad("Only PNG, JPG and WebP pictures can be made into a PDF.")
    return ["from-images", f"--output={out / 'out.pdf'}", *map(str, images)], "pdf"


def _export(kind: str, ext: str) -> Builder:
    def build(o, src, extra, out):
        return [kind, str(src), f"--output={out / ('out.' + ext)}"], "file"
    return build


def _to_images(o, src, extra, out):
    fmt = _choice(o, "format", "png", ("png", "jpeg"))
    args = ["to-images", str(src), f"--output-dir={out}", f"--format={fmt}",
            f"--dpi={_int(o, 'dpi', 150, 50, 300)}"]
    if (pages := _pages(o)) is not None:
        args.append(f"--pages={pages}")
    return args, "zip"


def _inspect(o, src, extra, out):
    return ["inspect", str(src), "--json"], "json"


def _preflight(o, src, extra, out):
    return ["preflight", str(src), "--json"], "json"


def _forms(o, src, extra, out):
    return ["forms", str(src), "--json"], "json"


def _compare(o, src, extra, out):
    other = _one_extra(extra, {"pdf"}, "PDF to compare with")
    return ["compare", str(src), str(other), f"--page={_int(o, 'page', 1, 1, 99999)}",
            f"--diff-output={out / 'diff.png'}", "--json"], "compare"


OPERATIONS: dict[str, Builder] = {
    "rotate": _rotate,
    "keep_pages": _keep_pages,
    "insert_blank": _insert_blank,
    "insert_file": _insert_file,
    "merge": _merge,
    "sign": _sign,
    "insert_image": _insert_image,
    "watermark": _watermark,
    "number": _number,
    "crop": _crop,
    "compress": _compress,
    "protect": _protect,
    "unlock": _unlock,
    "sanitize": _sanitize,
    "fill_forms": _fill_forms,
    "from_images": _from_images,
    "export_docx": _export("export-docx", "docx"),
    "export_md": _export("export-md", "md"),
    "export_html": _export("export-html", "html"),
    "to_images": _to_images,
    "inspect": _inspect,
    "preflight": _preflight,
    "forms": _forms,
    "compare": _compare,
}
# Suffix of the name the result gets, by operation (e.g. "drawing-signed.pdf").
SUFFIX = {
    "rotate": "rotated", "keep_pages": "pages", "insert_blank": "edited", "insert_file": "edited", "merge": "joined",
    "sign": "signed", "insert_image": "stamped", "watermark": "watermarked", "number": "numbered", "crop": "cropped",
    "compress": "compressed", "protect": "protected", "unlock": "unlocked", "sanitize": "clean", "fill_forms": "filled",
    "from_images": "pictures", "to_images": "pages",
}


def _available() -> bool:
    cli = Path(settings.pdf_tools_cli)
    return cli.is_file() and os.access(cli, os.X_OK)


def _env(home: Path) -> dict[str, str]:
    return {"PATH": "/usr/local/bin:/usr/bin:/bin", "HOME": str(home), "LANG": "C.UTF-8", "RAYON_NUM_THREADS": "1"}


async def _watch_memory(proc: asyncio.subprocess.Process, exceeded: list[float]) -> None:
    while proc.returncode is None:
        rss = _rss_mb(proc.pid)
        if rss > settings.pdf_tools_memory_limit_mb:
            exceeded.append(rss)
            proc.kill()
            return
        await asyncio.sleep(RSS_POLL_S)


async def _run(args: list[str], cwd: Path, timeout_s: float) -> tuple[int, str, str]:
    async with _one_at_a_time:
        proc = await asyncio.create_subprocess_exec(
            settings.pdf_tools_cli, *args, cwd=str(cwd), env=_env(cwd),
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
        logger.warning("PDF Forge stopped at %.0f MB RSS (limit %s MB)", exceeded[0], settings.pdf_tools_memory_limit_mb)
        raise HTTPException(422, TOO_BIG)
    return proc.returncode or 0, stdout.decode("utf-8", "replace"), stderr.decode("utf-8", "replace")


def _first_json(text: str) -> Any:
    start = min((i for i in (text.find("{"), text.find("[")) if i >= 0), default=-1)
    if start < 0:
        return None
    try:
        return json.JSONDecoder().raw_decode(text, start)[0]
    except ValueError:
        return None


def _error_message(stdout: str, stderr: str) -> str:
    """Paperbat prints "Error: <reason>" on failure; that line is shown to the user, without file paths."""
    for line in reversed((stderr + "\n" + stdout).splitlines()):
        line = line.strip()
        if line.lower().startswith("error"):
            message = line.split(":", 1)[1].strip() if ":" in line else line
            message = re.sub(r"(/[^\s'\"]+)+", "the file", message)
            if "password" in message.lower():
                return "The password is not right for this PDF."
            return message[:300] or ""
    return ""


async def _save(upload: UploadFile, dest: Path, budget: list[int]) -> None:
    with open(dest, "wb") as out:                     # streamed to disk, never held in memory
        while chunk := await upload.read(CHUNK):
            budget[0] -= len(chunk)
            if budget[0] < 0:
                raise HTTPException(413, f"These files are larger than {settings.pdf_tools_max_upload_mb} MB together, the limit for PDF Forge.")
            out.write(chunk)


def _ext(filename: str) -> str:
    return Path(filename.replace("\\", "/")).suffix.lstrip(".").lower()[:8]


@router.get("/status")
async def status():
    return {"available": _available(), "operations": sorted(OPERATIONS)}


@router.post("/run")
async def run(
    op: str = Form(...),
    options: str = Form("{}"),
    file: UploadFile = File(...),
    extra: list[UploadFile] | None = File(None),
):
    if not _available():
        raise HTTPException(503, UNAVAILABLE)
    builder = OPERATIONS.get(op)
    if builder is None:
        raise HTTPException(422, "Unknown PDF Forge tool.")
    try:
        opts = json.loads(options) if options else {}
    except ValueError:
        raise HTTPException(422, "The tool's settings could not be read.")
    if not isinstance(opts, dict) or len(options) > 200_000:
        raise HTTPException(422, "The tool's settings could not be read.")
    extras = list(extra or [])
    if len(extras) > MAX_EXTRA_FILES:
        raise HTTPException(422, f"Add at most {MAX_EXTRA_FILES} files at a time.")

    filename = file.filename or "document.pdf"
    main_ext = _ext(filename) or "pdf"
    if op != "from_images" and main_ext != "pdf":
        raise HTTPException(422, "Open a PDF file first.")

    tmp = Path(tempfile.mkdtemp(prefix="pdf-forge-"))
    try:
        stem = _safe_stem(filename)
        (tmp / "in").mkdir()
        out_dir = tmp / "out"
        out_dir.mkdir()
        budget = [settings.pdf_tools_max_upload_mb * 1024 * 1024]
        # Plain numbered names on disk: what the user called a file never reaches the command line.
        src = tmp / "in" / f"main.{main_ext}"
        await _save(file, src, budget)
        extra_paths: list[Path] = []
        for i, up in enumerate(extras, start=1):
            ext = _ext(up.filename or "") or "bin"
            path = tmp / "in" / f"extra-{i:02d}.{ext}"
            await _save(up, path, budget)
            extra_paths.append(path)

        try:
            args, kind = builder(opts, src, extra_paths, out_dir)
        except _Bad as bad:
            raise HTTPException(422, str(bad))

        code, stdout, stderr = await _run(args, tmp, settings.pdf_tools_timeout_s)
        if code != 0:
            message = _error_message(stdout, stderr)
            logger.info("PDF Forge %s failed (exit %s): %s", op, code, message or (stderr or stdout)[-300:])
            raise HTTPException(422, message or "PDF Forge could not do this with this file.")

        if kind == "json":
            data = _first_json(stdout)
            if data is None:
                raise HTTPException(422, "PDF Forge could not read this file.")
            if isinstance(data, dict):
                # The server's own temporary path and file name mean nothing to the user.
                data = {k: v for k, v in data.items() if k not in ("file_path", "file_name")}
            return JSONResponse({"op": op, "result": data})
        if kind == "compare":
            data = _first_json(stdout)
            if isinstance(data, dict):
                data.pop("diff_output", None)
            diff = out_dir / "diff.png"
            return JSONResponse({
                "op": op, "result": data if data is not None else {},
                "diffPng": base64.b64encode(diff.read_bytes()).decode("ascii") if diff.is_file() else None,
            })

        outputs = sorted(p for p in out_dir.rglob("*") if p.is_file())
        if not outputs:
            raise HTTPException(422, "PDF Forge did not produce a file. Try another file.")
        if kind == "zip" and len(outputs) > 1:
            name = f"{stem}-{SUFFIX.get(op, op)}.zip"
            buf = io.BytesIO()
            with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
                for p in outputs:
                    zf.write(p, p.relative_to(out_dir).as_posix())
            body, media = buf.getvalue(), "application/zip"
        else:
            result = outputs[0]
            ext = result.suffix.lstrip(".")
            name = f"{stem}-{SUFFIX[op]}.{ext}" if op in SUFFIX else f"{stem}.{ext}"
            body = result.read_bytes()
            media = mimetypes.guess_type(f"x.{ext}")[0] or "application/octet-stream"
        return Response(body, media_type=media, headers={
            "X-Pdf-Filename": quote(name, safe=""),
            "X-Pdf-Files": str(len(outputs)),
        })
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
