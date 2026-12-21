"""DWG to DXF through a separately installed converter, and the DXF size this installation accepts."""
from __future__ import annotations

import os
import shutil
import subprocess
from dataclasses import dataclass
from pathlib import Path

from m4adm.adapters.process import ConverterLimitExceeded, exit_hint, run_limited
from m4adm.adapters.status import STATUS_AVAILABLE_UNTESTED, STATUS_UNAVAILABLE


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
