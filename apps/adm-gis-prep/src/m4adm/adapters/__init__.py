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
from m4adm.adapters.dwg import DWGConverter, dxf_size_blocker
from m4adm.adapters.official import (
    MANUAL_QC_PROCEDURE,
    OfficialQC,
    OfficialQCResult,
    OfficialTemplate,
    TemplateComparison,
)
from m4adm.adapters.process import ConverterLimitExceeded, exit_hint, run_limited
from m4adm.adapters.status import STATUS_AVAILABLE_UNTESTED, STATUS_LOADED, STATUS_PENDING, STATUS_UNAVAILABLE

__all__ = [
    "MANUAL_QC_PROCEDURE",
    "STATUS_AVAILABLE_UNTESTED",
    "STATUS_LOADED",
    "STATUS_PENDING",
    "STATUS_UNAVAILABLE",
    "ConverterLimitExceeded",
    "DWGConverter",
    "OfficialQC",
    "OfficialQCResult",
    "OfficialTemplate",
    "TemplateComparison",
    "dxf_size_blocker",
    "exit_hint",
    "run_limited",
]
