"""What the prepare and convert workflows share before their own work starts: the job-folder lifecycle and turning
the uploaded drawing into a DXF the engine can read. Each workflow reports an intake problem in its own way
(a Collector finding for prepare, a blocker line for convert)."""
from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import TypeVar

from m4adm.adapters import STATUS_UNAVAILABLE, DWGConverter, dxf_size_blocker
from m4adm.audit import AuditLog
from m4adm.export import JobWorkspace
from m4adm.io import FileIdentity, identify

T = TypeVar("T")

# Why a drawing could not be read; each workflow words its own advice per reason.
NO_CONVERTER = "no_converter"
CONVERSION_FAILED = "conversion_failed"
UNSUPPORTED = "unsupported"
TOO_BIG = "too_big"


def run_in_workspace(jobs_root: Path, body: Callable[[JobWorkspace, AuditLog], T]) -> T:
    """Run `body` in a new job folder; on any error the failure is audited, the folder is marked failed, and the
    error propagates."""
    ws = JobWorkspace(Path(jobs_root))
    audit = AuditLog(ws.dir / "audit.jsonl")
    try:
        return body(ws, audit)
    except Exception as exc:
        audit.record("job_failed", error=f"{type(exc).__name__}: {exc}")
        ws.fail(exc)
        raise


@dataclass
class Intake:
    readable: Path | None            # the DXF to read, or None when the drawing cannot be read
    problem: str | None = None       # one of the reasons above
    detail: str = ""                 # the converter's or size check's own message
    conversion: dict | None = None   # what converted a DWG, when one was converted


def open_readable(copy: Path, ident: FileIdentity, ws: JobWorkspace, audit: AuditLog,
                  conv: DWGConverter | None = None) -> Intake:
    """DXF is read as is; DWG goes through the installed converter, whose output must itself be DXF."""
    readable = copy
    conversion = None
    if ident.format == "DWG":
        conv = conv or DWGConverter.from_env()
        if conv.status() == STATUS_UNAVAILABLE:
            return Intake(None, NO_CONVERTER)
        try:
            readable = conv.to_dxf(copy, ws.dir / "work")
            converted = identify(readable)
            if not converted.format.startswith("DXF"):
                raise RuntimeError(f"converter output is {converted.format}, not DXF")
        except RuntimeError as exc:
            audit.record("dwg_conversion_failed", error=str(exc))
            return Intake(None, CONVERSION_FAILED, str(exc))
        conversion = {"converter": conv.describe(), "kind": conv.kind, "dxf": str(readable.relative_to(ws.dir)),
                      "dxf_sha256": converted.sha256, "dxf_version": converted.version_code}
        audit.record("dwg_converted", **conversion)
    elif not ident.format.startswith("DXF"):
        return Intake(None, UNSUPPORTED, ident.format)
    if too_big := dxf_size_blocker(readable):
        audit.record("dxf_too_large", error=too_big)
        return Intake(None, TOO_BIG, too_big, conversion)
    return Intake(readable, conversion=conversion)
