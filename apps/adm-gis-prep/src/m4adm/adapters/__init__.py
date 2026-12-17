"""Integration points for files and tools M4 does not have yet.

Every adapter here is an interface plus configuration. None of them fabricates the
official artefact it stands in for:

* ``DWGConverter``      - DWG <-> DXF through ODA File Converter or LibreDWG dwg2dxf when the
                          engineer installs one (env M4ADM_ODA_CONVERTER / M4ADM_DWG2DXF or PATH).
                          Not installed in this build -> status UNAVAILABLE.
* ``OfficialTemplate``  - loads the official ADM template (as DXF) and compares its layers and
                          attribute block definitions with the manifest. PENDING: no template yet.
* ``OfficialQC``        - the official ADM QC tool is an AutoCAD .FAS (compiled LISP) that runs
                          inside AutoCAD. It cannot run here and must not be re-created. This
                          adapter only archives the real output of a manual run.
"""
from __future__ import annotations

import os
import shutil
import subprocess
import sys
from dataclasses import dataclass, field
from pathlib import Path

import ezdxf

from m4adm.io import sha256_file
from m4adm.models import Category
from m4adm.rules import Manifest

STATUS_UNAVAILABLE = "UNAVAILABLE"
STATUS_AVAILABLE_UNTESTED = "AVAILABLE_UNTESTED"
STATUS_PENDING = "PENDING_OFFICIAL_FILE"
STATUS_LOADED = "LOADED"



def _rss_mb(pid: int) -> float:
    """Resident memory of a process in MB (Linux /proc); 0.0 where it cannot be read."""
    try:
        with open(f"/proc/{pid}/status", encoding="ascii") as fh:
            for line in fh:
                if line.startswith("VmRSS:"):
                    return int(line.split()[1]) / 1024
    except (OSError, ValueError):
        pass
    return 0.0


def exit_hint(returncode: int) -> str:
    """Plain words for converter exit codes that mean something specific."""
    if returncode in (0xC0000135, -1073741515):       # STATUS_DLL_NOT_FOUND
        return (" The converter could not start because a library file it needs (a .dll) is missing. Keep every file "
                "that came in the zip together in one folder, next to m4adm.exe.")
    if returncode in (0xC0000005, -1073741819):       # access violation
        return " The converter crashed while reading this drawing."
    return ""


def dxf_size_blocker(path: Path) -> str | None:
    """A message when the DXF is larger than this installation can hold in memory (env M4ADM_MAX_DXF_MB, unset on the
    desktop). Loading a DXF takes roughly 100 MB plus 9 MB per MB of file, measured on the M19B drawings, and the
    cloud service has to leave room for itself; a drawing past the limit would be killed by the memory limit and take
    the whole service with it, so it is refused up front instead."""
    limit = float(os.environ.get("M4ADM_MAX_DXF_MB", "0") or 0)
    if not limit:
        return None
    mb = Path(path).stat().st_size / (1024 * 1024)
    if mb <= limit:
        return None
    return (f"The drawing is {mb:.0f} MB as DXF; this server processes drawings up to {limit:.0f} MB. "
            "Use the desktop tool (m4adm ui) for this drawing.")


class ConverterLimitExceeded(RuntimeError):
    """The DWG converter was stopped for using too much memory or time."""


def run_limited(cmd: list[str], *, rss_limit_mb: float | None, timeout_s: float, poll_s: float = 0.1,
                address_space_mb: float | None = None) -> subprocess.CompletedProcess:
    """Run `cmd`, killing it when its resident memory passes `rss_limit_mb` or it runs past `timeout_s`.
    The service that hosts the engine shares its memory with other work, so a converter must never be left to
    grow until the whole container is killed."""
    import time

    if sys.platform == "win32":
        import ctypes

        # SEM_FAILCRITICALERRORS | SEM_NOGPFAULTERRORBOX, inherited by the converter: a missing library or a crash then
        # makes it exit with an error code instead of opening a modal "System Error" box that waits for a click.
        ctypes.windll.kernel32.SetErrorMode(0x0001 | 0x0002)

    limit = int(address_space_mb * 1024 * 1024) if address_space_mb else 0

    def _ceiling() -> None:     # runs in the child before exec: from here malloc beyond the ceiling just fails
        import resource
        resource.setrlimit(resource.RLIMIT_AS, (limit, limit))

    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
                            preexec_fn=_ceiling if address_space_mb else None)
    start, peak, reason = time.monotonic(), 0.0, None
    while proc.poll() is None:
        rss = _rss_mb(proc.pid)
        peak = max(peak, rss)
        if rss_limit_mb and rss > rss_limit_mb:
            reason = f"used more than {rss_limit_mb:.0f} MB of memory"
        elif time.monotonic() - start > timeout_s:
            reason = f"ran longer than {timeout_s:.0f} s"
        if reason:
            proc.kill()
            break
        time.sleep(poll_s)
    out, err = proc.communicate()
    if reason:
        raise ConverterLimitExceeded(f"stopped: it {reason} (peak {peak:.0f} MB)")
    return subprocess.CompletedProcess(cmd, proc.returncode, out, err)


# --------------------------------------------------------------------------- DWG conversion
@dataclass
class DWGConverter:
    """DWG <-> DXF conversion through an external, separately installed converter.

    Supported converters (used as separate programs, never linked into this tool):
      * ODA File Converter (free download from opendesign.com) - env M4ADM_ODA_CONVERTER or on PATH.
        CLI: ODAFileConverter <in_dir> <out_dir> <out_version> <out_type> <recurse> <audit> [filter]
      * LibreDWG ``dwg2dxf`` (GPL, open source) - env M4ADM_DWG2DXF or on PATH. DWG -> DXF only.
    ODA is preferred when both are present. Neither is bundled; status AVAILABLE_UNTESTED means a
    converter was found but its output has not been validated on this installation (see
    tests/test_reference_drm.py::test_dwg_conversion_matches_autocad_dxf).
    """

    executable: str | None = None
    kind: str = "oda"            # oda | libredwg

    @classmethod
    def from_env(cls) -> "DWGConverter":
        oda = os.environ.get("M4ADM_ODA_CONVERTER") or shutil.which("ODAFileConverter")
        if oda:
            return cls(oda, "oda")
        lib = os.environ.get("M4ADM_DWG2DXF") or shutil.which("dwg2dxf") or cls._beside_program()
        if lib:
            return cls(lib, "libredwg")
        return cls(None, "oda")

    @staticmethod
    def _beside_program() -> str | None:
        """The packaged desktop program ships dwg2dxf(.exe) next to itself; find it there."""
        import sys

        if not getattr(sys, "frozen", False):
            return None
        for folder in (Path(sys.executable).parent, Path(getattr(sys, "_MEIPASS", "."))):
            for name in ("dwg2dxf.exe", "dwg2dxf"):
                if (folder / name).is_file():
                    return str(folder / name)
        return None

    def status(self) -> str:
        if self.executable and Path(self.executable).exists():
            return STATUS_AVAILABLE_UNTESTED
        return STATUS_UNAVAILABLE

    def describe(self) -> str:
        return f"{'ODA File Converter' if self.kind == 'oda' else 'LibreDWG dwg2dxf'} ({self.executable})"

    def command(self, in_dir: Path, out_dir: Path, out_type: str, version: str = "ACAD2010",
                pattern: str = "*.DXF") -> list[str]:
        if out_type not in ("DWG", "DXF"):
            raise ValueError("out_type must be DWG or DXF")
        return [str(self.executable), str(in_dir), str(out_dir), version, out_type, "0", "1", pattern]

    def convert(self, in_dir: Path, out_dir: Path, out_type: str, pattern: str) -> subprocess.CompletedProcess:
        if self.status() == STATUS_UNAVAILABLE:
            raise RuntimeError(
                "DWG conversion unavailable: install ODA File Converter and set M4ADM_ODA_CONVERTER, "
                "or convert in AutoCAD (SAVEAS / DXFOUT)."
            )
        return subprocess.run(self.command(in_dir, out_dir, out_type, pattern=pattern), capture_output=True,
                              text=True, timeout=600, check=False)

    def to_dxf(self, dwg: Path, work_dir: Path) -> Path:
        """Convert one DWG into a DXF inside work_dir. Raises RuntimeError with the converter's output.

        Every failure, including a converter timeout or a converter that cannot be started, is raised as
        RuntimeError so callers can report one rejected file instead of aborting the whole job.
        """
        try:
            return self._to_dxf(dwg, work_dir)
        except subprocess.TimeoutExpired as exc:
            raise RuntimeError(f"{self.describe()} timed out after {int(exc.timeout)} s. "
                               "Save the drawing as DXF in AutoCAD and upload the DXF instead.") from exc
        except OSError as exc:
            raise RuntimeError(f"{self.describe()} could not be run: {exc}") from exc

    def _to_dxf(self, dwg: Path, work_dir: Path) -> Path:
        if self.status() == STATUS_UNAVAILABLE:
            raise RuntimeError("no DWG converter installed (ODA File Converter or LibreDWG dwg2dxf)")
        work_dir = Path(work_dir)
        if self.kind == "libredwg":
            out = work_dir / f"{Path(dwg).stem}.dxf"
            limit = float(os.environ.get("M4ADM_DWG_MEMORY_MB", "0") or 0) or None
            # A hosted server (memory limit set) gives up after 10 minutes; on your own computer a large drawing may
            # legitimately take longer, so the default there is one hour.
            default_timeout = "600" if limit else "3600"
            try:
                res = run_limited([str(self.executable), "-y", "-o", str(out), str(dwg)], rss_limit_mb=limit,
                                  timeout_s=float(os.environ.get("M4ADM_DWG_TIMEOUT_S", default_timeout) or default_timeout),
                                  address_space_mb=(limit + 64) if limit else None)
            except ConverterLimitExceeded as exc:
                advice = ("The drawing is too large to convert here; save it as DXF in AutoCAD or use the desktop tool."
                          if limit else "Save the drawing as DXF in AutoCAD and upload the DXF instead.")
                raise RuntimeError(f"{self.describe()} {exc}. {advice}") from exc
        else:
            in_dir, out_dir = work_dir / "dwg_in", work_dir / "dxf_out"
            in_dir.mkdir(exist_ok=True)
            out_dir.mkdir(exist_ok=True)
            shutil.copyfile(dwg, in_dir / Path(dwg).name)
            res = subprocess.run(self.command(in_dir, out_dir, "DXF", pattern="*.DWG"), capture_output=True,
                                 text=True, timeout=600, check=False)
            out = out_dir / f"{Path(dwg).stem}.dxf"
        if not out.exists() or out.stat().st_size == 0:
            hint = (" It may have run out of the memory this server allows: the drawing is probably too large to "
                    "convert here; use the desktop tool." if os.environ.get("M4ADM_DWG_MEMORY_MB") else "")
            raise RuntimeError(f"{self.describe()} produced no DXF (exit {res.returncode}): "
                               f"{(res.stderr or res.stdout or '').strip()[-300:]}.{hint}{exit_hint(res.returncode)}")
        return out


# --------------------------------------------------------------------------- template
@dataclass
class TemplateComparison:
    status: str
    path: str | None = None
    sha256: str | None = None
    missing_layers: list[str] = field(default_factory=list)
    extra_layers: list[str] = field(default_factory=list)
    layer_property_differences: list[str] = field(default_factory=list)
    block_tag_differences: dict[str, dict[str, list[str]]] = field(default_factory=dict)
    missing_blocks: list[str] = field(default_factory=list)
    notes: list[str] = field(default_factory=list)


class OfficialTemplate:
    """Reads the official ADM template once M4 receives it (converted to DXF if needed)."""

    def __init__(self, path: Path | None):
        self.path = Path(path) if path else None

    def compare(self, manifest: Manifest, category: Category) -> TemplateComparison:
        if not self.path:
            return TemplateComparison(STATUS_PENDING, notes=[
                "Official ADM DWG template not supplied. Layer, block, title-block, dimension-style and "
                "linetype definitions are taken from the PDF tables only; nothing is fabricated."])
        if self.path.suffix.lower() != ".dxf":
            return TemplateComparison(STATUS_PENDING, str(self.path), notes=[
                "Template must be supplied as DXF (convert the DWG with AutoCAD or ODA File Converter)."])
        doc = ezdxf.readfile(str(self.path))
        cmp = TemplateComparison(STATUS_LOADED, str(self.path), sha256_file(self.path))
        spec_layers = {l.name: l for l in manifest.layers_for(category)}
        tpl_layers = {l.dxf.name: l for l in doc.layers}
        tpl_lower = {n.lower(): n for n in tpl_layers}
        for name, spec in spec_layers.items():
            actual = tpl_layers.get(name) or tpl_layers.get(tpl_lower.get(name.lower(), ""))
            if actual is None:
                cmp.missing_layers.append(name)
                continue
            if actual.dxf.name != name:
                cmp.layer_property_differences.append(f"{name}: template spells it '{actual.dxf.name}'")
            if abs(actual.color) != spec.color:
                cmp.layer_property_differences.append(f"{name}: colour {abs(actual.color)} vs spec {spec.color}")
            if actual.dxf.get("linetype", "Continuous").lower() != spec.linetype.lower():
                cmp.layer_property_differences.append(
                    f"{name}: linetype {actual.dxf.get('linetype')} vs spec {spec.linetype}")
            if actual.dxf.get("lineweight", -3) != spec.lineweight_dxf:
                cmp.layer_property_differences.append(
                    f"{name}: lineweight {actual.dxf.get('lineweight')} vs spec {spec.lineweight_dxf}")
        known = {n.lower() for n in spec_layers} | {"0", "defpoints"}
        cmp.extra_layers = sorted(n for n in tpl_layers if n.lower() not in known)
        for name, spec in spec_layers.items():
            if not spec.block:
                continue
            block = doc.blocks.get(spec.block)
            if block is None:
                cmp.missing_blocks.append(spec.block)
                continue
            tpl_tags = {a.dxf.tag.upper() for a in block.query("ATTDEF")}
            spec_tags = {a.tag.upper() for a in manifest.blocks[spec.block].attributes}
            if tpl_tags != spec_tags:
                cmp.block_tag_differences[spec.block] = {
                    "only_in_template": sorted(tpl_tags - spec_tags),
                    "only_in_pdf": sorted(spec_tags - tpl_tags),
                }
        return cmp


# --------------------------------------------------------------------------- official QC
MANUAL_QC_PROCEDURE = [
    "Convert the prepared DXF to DWG (AutoCAD 2012 or earlier format) with AutoCAD or ODA File Converter.",
    "Open the DWG in AutoCAD on a workstation where the official ADM QC tool is installed.",
    "Load the QC tool with APPLOAD (<QC Tool>.fas, version matching specification 1.18.2) and run it as "
    "described in the official QC Tool User Manual.",
    "Save the QC tool's error-message report unchanged.",
    "Attach that report to this job (m4adm attach-qc or the 'Official QC' panel) with the outcome the tool reported.",
]


@dataclass
class OfficialQCResult:
    status: str                 # NOT_PERFORMED | PASSED | FAILED (as reported by the official tool)
    report_file: str | None = None
    report_sha256: str | None = None
    attested_by: str | None = None
    recorded_at: str | None = None


class OfficialQC:
    STATUS_LABEL = {
        "NOT_PERFORMED": "Official QC not yet performed",
        "PASSED": "Official QC passed (official tool output attached)",
        "FAILED": "Official QC failed (official tool output attached)",
    }

    @staticmethod
    def availability() -> str:
        # A .FAS runs only inside AutoCAD. No automated, supported execution path exists here.
        return STATUS_UNAVAILABLE
