"""CRS checks: the configured target is allowed, the source is declared and valid, and the
drawing's extents fall inside the specification's plausibility window. Findings go to a Collector;
the transform and fit code itself lives in m4adm.crs."""
from __future__ import annotations

from dataclasses import dataclass

from pyproj import CRS
from pyproj.exceptions import CRSError

from m4adm.crs import Extents, parse_crs, plausibility_window
from m4adm.models import CRSSettings, Severity
from m4adm.validate import Collector


@dataclass
class CRSStatus:
    source: CRS | None
    target: CRS
    same_as_target: bool
    transformation_requested: bool
    transformation_allowed: bool
    summary: str


def check_crs(settings: CRSSettings, extents: Extents | None, col: Collector) -> CRSStatus:
    m = col.manifest
    target = parse_crs(settings.target_crs)
    allowed_epsg = [int(e) for e in m.crs.get("allowed_epsg", [m.crs["target_epsg"]])]
    if not any(target.equals(CRS.from_epsg(e)) for e in allowed_epsg):
        col.add(
            "ADM-CRS-001",
            f"Configured target CRS {settings.target_crs} is not an allowed CRS for this specification "
            f"({', '.join(f'EPSG:{e}' for e in allowed_epsg)}; {m.crs['name']}).",
            f"Set the target CRS to EPSG:{allowed_epsg[0]}" + (" (or the zone of the building)" if len(allowed_epsg) > 1 else "")
            + ".",
            blocking=True,
        )
    source: CRS | None = None
    requested = bool(settings.transform_pipeline)
    if not settings.source_crs:
        col.add(
            "USR-CRS-001",
            "Source coordinate system is unknown. Coordinate checks cannot be confirmed and any "
            "transformation is blocked.",
            "Confirm the drawing's coordinate system (e.g. from the survey/SDD reference data). If it is "
            "already WGS 84 / UTM 40N, select EPSG:32640 and tick 'confirmed'. Do not move the drawing by eye.",
            blocking=True,
        )
        _plausibility(extents, target, col, declared=False)
        return CRSStatus(None, target, False, requested, False, "source CRS unknown - blocked")
    try:
        source = parse_crs(settings.source_crs)
    except CRSError as exc:
        col.add("USR-CRS-001", f"Source CRS '{settings.source_crs}' is not a valid CRS definition: {exc}",
                "Enter an EPSG code (e.g. EPSG:32640) or a valid WKT/PROJ definition.", blocking=True)
        return CRSStatus(None, target, False, requested, False, "source CRS invalid - blocked")

    same = source.equals(target)
    if not settings.source_confirmed:
        col.add(
            "USR-CRS-001",
            f"Source CRS {settings.source_crs} is declared but not confirmed by the engineer.",
            "Review the declared CRS against the project survey data and tick 'source CRS confirmed'.",
            blocking=True,
        )
    if not same:
        col.add(
            "ADM-CRS-001",
            f"Declared source CRS {source.name} is not the ADM CRS {target.name}.",
            "The drawing must be delivered in WGS 84 / UTM Zone 40N. Either re-draft from SDD reference data, "
            "or supply an explicit, verified transformation and confirm it (logged with before/after extents).",
            blocking=True,
        )
    transformation_allowed = False
    if requested:
        if not (settings.confirm_transformation and settings.source_confirmed):
            col.add(
                "M4-SAFE-CRS",
                "A coordinate transformation was requested but not explicitly confirmed; nothing was transformed.",
                "Tick both 'source CRS confirmed' and 'confirm transformation' to run it, after checking the parameters.",
                blocking=True,
            )
        else:
            transformation_allowed = True

    if same:
        _plausibility(extents, target, col, declared=True)
    summary = (
        "declared source equals ADM CRS - no transformation performed (CRS assignment only)"
        if same else f"source {source.to_string()} differs from ADM CRS"
    )
    if same and not settings.source_confirmed:
        summary += " (declaration not confirmed)"
    return CRSStatus(source, target, same, requested, transformation_allowed, summary)


def _plausibility(extents: Extents | None, target: CRS, col: Collector, declared: bool) -> None:
    win = col.manifest.crs.get("plausibility_window_lonlat")
    if not (extents and win):
        return
    wx0, wy0, wx1, wy1 = plausibility_window(win, target)
    x0, y0, x1, y1 = extents
    if x0 >= wx0 and y0 >= wy0 and x1 <= wx1 and y1 <= wy1:
        return
    local = max(abs(x0), abs(x1), abs(y0), abs(y1)) < 100_000
    col.add(
        "ENG-CRS-003",
        f"Drawing extents ({x0:.1f}, {y0:.1f}) - ({x1:.1f}, {y1:.1f}) fall outside the plausible "
        f"UTM 40N window for the Abu Dhabi emirate ({wx0:.0f}, {wy0:.0f}) - ({wx1:.0f}, {wy1:.0f})."
        + (" Coordinates look like a local/arbitrary system." if local else ""),
        "Verify the coordinate system against SDD reference data (Appendix 1). The tool will not shift "
        "the drawing; correct it at source or supply a confirmed transformation.",
        extents=extents, window=(wx0, wy0, wx1, wy1),
    )
    if declared:
        col.add(
            "ADM-CRS-002",
            "Drawing may be in an arbitrary coordinate system (see ENG-CRS-003).",
            "Confirm the drawing was produced on ADM reference data in UTM 40N.",
            severity=Severity.WARNING,
        )
