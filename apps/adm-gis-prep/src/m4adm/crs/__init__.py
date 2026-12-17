"""Coordinate reference system handling.

Principles (spec §4.4 and M4 safety rules):
  * Assigning / declaring a CRS is not a transformation and never moves geometry.
  * Coordinates are never translated, rotated, scaled or reprojected because of their
    appearance, extents or presumed location.
  * An unknown or unconfirmed source CRS blocks any transformation and is a blocking error.
  * A transformation only runs with an explicit source CRS, explicit target CRS (or PROJ
    pipeline) AND an explicit confirmation flag; it is logged with before/after extents.
"""
from __future__ import annotations

import math
from dataclasses import dataclass

from pyproj import CRS, Transformer
from pyproj.exceptions import CRSError, ProjError

from m4adm.models import CRSSettings

Extents = tuple[float, float, float, float]  # minx, miny, maxx, maxy


def extents_of(points: list[tuple[float, float]]) -> Extents | None:
    if not points:
        return None
    xs = [p[0] for p in points]
    ys = [p[1] for p in points]
    return (min(xs), min(ys), max(xs), max(ys))


def parse_crs(value: str) -> CRS:
    return CRS.from_user_input(value)


def plausibility_window(window: dict, target: CRS) -> Extents:
    """Project the geographic plausibility window into the target CRS (densified edges)."""
    tr = Transformer.from_crs("EPSG:4326", target, always_xy=True)
    xs, ys = [], []
    n = 20
    for i in range(n + 1):
        lon = window["min_lon"] + (window["max_lon"] - window["min_lon"]) * i / n
        for lat in (window["min_lat"], window["max_lat"]):
            x, y = tr.transform(lon, lat)
            xs.append(x)
            ys.append(y)
        lat = window["min_lat"] + (window["max_lat"] - window["min_lat"]) * i / n
        for lon in (window["min_lon"], window["max_lon"]):
            x, y = tr.transform(lon, lat)
            xs.append(x)
            ys.append(y)
    return (min(xs), min(ys), max(xs), max(ys))


@dataclass
class TransformLog:
    pipeline: str
    before: Extents | None
    after: Extents | None
    entities: int


TRANSFORMABLE = {"LWPOLYLINE", "POINT", "INSERT"}


def transform_entities(entities, settings: CRSSettings) -> TransformLog:
    """Apply an explicitly confirmed transformation to supported entities.

    Raises ValueError (operation blocked) if any entity cannot be transformed exactly:
    curves, bulges, non-standard OCS, rotated blocks and other types are refused because
    their shape or orientation would need more than a point-wise transformation.
    """
    if not (settings.confirm_transformation and settings.source_confirmed and settings.transform_pipeline):
        raise ValueError("transformation not confirmed")
    try:
        if settings.transform_pipeline.strip().startswith(("+proj=pipeline", "proj=pipeline")):
            tr = Transformer.from_pipeline(settings.transform_pipeline)
        else:
            tr = Transformer.from_crs(settings.source_crs, settings.transform_pipeline, always_xy=True)
    except (CRSError, ProjError) as exc:
        raise ValueError(f"invalid transformation definition: {exc}") from exc

    refused = []
    for e in entities:
        t = e.dxftype()
        ext = e.dxf.get("extrusion", (0, 0, 1)) if e.dxf.is_supported("extrusion") else (0, 0, 1)
        if t not in TRANSFORMABLE or tuple(ext) != (0, 0, 1):
            refused.append(f"{t}#{e.dxf.handle}")
        elif t == "LWPOLYLINE" and any(abs(b) > 1e-12 for *_, b in e.get_points("xyb")):
            refused.append(f"{t}#{e.dxf.handle} (arc segments)")
        elif t == "INSERT" and abs(e.dxf.get("rotation", 0.0)) > 1e-12:
            refused.append(f"{t}#{e.dxf.handle} (rotated block)")
    if refused:
        raise ValueError("transformation blocked; unsupported entities: " + ", ".join(refused[:20]))

    before_pts, after_pts = [], []

    def tx(x: float, y: float) -> tuple[float, float]:
        nx, ny = tr.transform(x, y)
        if nx == float("inf") or ny == float("inf"):
            raise ValueError(f"transformation failed for point ({x}, {y})")
        before_pts.append((x, y))
        after_pts.append((nx, ny))
        return nx, ny

    count = 0
    for e in entities:
        t = e.dxftype()
        if t == "LWPOLYLINE":
            pts = list(e.get_points("xyseb"))
            e.set_points([(*tx(x, y), s, en, b) for x, y, s, en, b in pts], format="xyseb")
        elif t == "POINT":
            x, y, z = e.dxf.location
            e.dxf.location = (*tx(x, y), z)
        elif t == "INSERT":
            x, y, z = e.dxf.insert
            nx, ny = tx(x, y)
            dx, dy = nx - x, ny - y
            e.dxf.insert = (nx, ny, z)
            for a in e.attribs:
                ax, ay, az = a.dxf.insert
                a.dxf.insert = (ax + dx, ay + dy, az)
                if a.dxf.hasattr("align_point"):
                    px, py, pz = a.dxf.align_point
                    a.dxf.align_point = (px + dx, py + dy, pz)
        count += 1
    return TransformLog(settings.transform_pipeline, extents_of(before_pts), extents_of(after_pts), count)


# --------------------------------------------------------------------------- control-point georeferencing
@dataclass
class Similarity:
    """x' = s*(cos t*x - sin t*y) + tx ;  y' = s*(sin t*x + cos t*y) + ty"""

    scale: float
    rotation_deg: float
    tx: float
    ty: float
    residuals: list[float]
    rms: float

    def affine_params(self) -> list[float]:
        """The transform as shapely.affinity.affine_transform's [a, b, d, e, xoff, yoff]."""
        t = math.radians(self.rotation_deg)
        c, s = math.cos(t) * self.scale, math.sin(t) * self.scale
        return [c, -s, s, c, self.tx, self.ty]

    def apply(self, x: float, y: float) -> tuple[float, float]:
        a, b, d, e, xoff, yoff = self.affine_params()
        return (a * x + b * y + xoff, d * x + e * y + yoff)

    def as_dict(self) -> dict:
        return {"scale": self.scale, "rotation_deg": self.rotation_deg, "tx": self.tx, "ty": self.ty,
                "residuals_m": self.residuals, "rms_m": self.rms}


def fit_similarity(pairs: list[tuple[tuple[float, float], tuple[float, float]]]) -> Similarity:
    """Least-squares 2D similarity (Helmert) from >= 2 control point pairs."""
    if len(pairs) < 2:
        raise ValueError("at least two control point pairs are required")
    n = len(pairs)
    sx = sum(p[0][0] for p in pairs) / n
    sy = sum(p[0][1] for p in pairs) / n
    dx = sum(p[1][0] for p in pairs) / n
    dy = sum(p[1][1] for p in pairs) / n
    a_num = b_num = den = 0.0
    for (x, y), (X, Y) in pairs:
        x, y, X, Y = x - sx, y - sy, X - dx, Y - dy
        a_num += x * X + y * Y
        b_num += x * Y - y * X
        den += x * x + y * y
    if den == 0:
        raise ValueError("control points coincide; cannot fit a transformation")
    a, b = a_num / den, b_num / den
    scale = math.hypot(a, b)
    rot = math.degrees(math.atan2(b, a))
    tx = dx - (a * sx - b * sy)
    ty = dy - (b * sx + a * sy)
    sim = Similarity(scale, rot, tx, ty, [], 0.0)
    res = [math.dist(sim.apply(*src), dst) for src, dst in pairs]
    sim.residuals = res
    sim.rms = math.sqrt(sum(r * r for r in res) / n)
    return sim


GEOREF_TYPES = {"LWPOLYLINE", "INSERT", "POINT"}


def georeference_entities(entities, sim: Similarity) -> TransformLog:
    """Apply a fitted similarity exactly. Refuses (ValueError) anything it cannot transform exactly."""
    refused = []
    for e in entities:
        t = e.dxftype()
        ext = tuple(e.dxf.get("extrusion", (0, 0, 1))) if e.dxf.is_supported("extrusion") else (0, 0, 1)
        if t not in GEOREF_TYPES or ext != (0, 0, 1):
            refused.append(f"{t}#{e.dxf.handle}")
    if refused:
        raise ValueError("georeferencing blocked; unsupported entities in scope: " + ", ".join(refused[:20]))
    before, after = [], []

    def tx(x: float, y: float) -> tuple[float, float]:
        nx, ny = sim.apply(x, y)
        before.append((x, y))
        after.append((nx, ny))
        return nx, ny

    for e in entities:
        t = e.dxftype()
        if t == "LWPOLYLINE":
            pts = list(e.get_points("xyseb"))
            # A similarity keeps arcs circular, so bulge values are unchanged; widths scale.
            e.set_points([(*tx(x, y), s0 * sim.scale, s1 * sim.scale, b) for x, y, s0, s1, b in pts], format="xyseb")
            if e.dxf.hasattr("const_width"):
                e.dxf.const_width = e.dxf.const_width * sim.scale
        elif t == "POINT":
            x, y, z = e.dxf.location
            e.dxf.location = (*tx(x, y), z)
        elif t == "INSERT":
            x, y, z = e.dxf.insert
            e.dxf.insert = (*tx(x, y), z)
            e.dxf.rotation = (e.dxf.get("rotation", 0.0) + sim.rotation_deg) % 360
            for key in ("xscale", "yscale", "zscale"):
                e.dxf.set(key, e.dxf.get(key, 1.0) * sim.scale)
            for a in e.attribs:
                ax, ay, az = a.dxf.insert
                a.dxf.insert = (*sim.apply(ax, ay), az)
                if a.dxf.hasattr("align_point"):
                    px, py, pz = a.dxf.align_point
                    a.dxf.align_point = (*sim.apply(px, py), pz)
                a.dxf.height = a.dxf.get("height", 1.0) * sim.scale
                a.dxf.rotation = (a.dxf.get("rotation", 0.0) + sim.rotation_deg) % 360
    return TransformLog(f"similarity {sim.as_dict()}", extents_of(before), extents_of(after), len(entities))
