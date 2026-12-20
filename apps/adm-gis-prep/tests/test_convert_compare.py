"""compare() measured on synthetic data, so it runs in CI; test_convert_reference.py covers the real DRM sample
when it is present locally."""
from __future__ import annotations

import json
import math
from pathlib import Path

import ezdxf

from m4adm.convert import convert
from m4adm.convert.compare import compare
from m4adm.convert.settings import ConversionSettings
from m4adm.testing.synthetic import arch_floor

META = {"zone_name": "KHALIFA CITY", "sector_number": "SE45_01", "plot_number": "C8", "building_number": "1",
        "floor_id": "F1"}


def _square(x: float, y: float, size: float = 4.0) -> list[tuple[float, float]]:
    return [(x, y), (x + size, y), (x + size, y + size), (x, y + size)]


def _reference_dxf(path: Path, rooms: dict[str, list[tuple[float, float]]]) -> Path:
    doc = ezdxf.new("R2010")
    block = doc.blocks.new("SPACE_TAG")
    block.add_attdef("SPACEUSAGE", (0, 0))
    msp = doc.modelspace()
    for name, pts in rooms.items():
        msp.add_lwpolyline(pts, close=True, dxfattribs={"layer": "Space"})
        cx, cy = sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts)
        msp.add_blockref("SPACE_TAG", (cx, cy), dxfattribs={"layer": "SpaceDetail"}).add_auto_attribs(
            {"SPACEUSAGE": name})
    doc.saveas(str(path))
    return path


def test_conversion_compared_with_its_own_output_matches_and_a_renamed_room_does_not(tmp_path):
    src = tmp_path / "floor.dxf"
    arch_floor().saveas(str(src))
    res = convert(src, ConversionSettings(metadata=META, single_unit_number="1"), tmp_path / "jobs")
    out = next((res.job_dir / "output").glob("*.dxf"))

    same = compare(res.job_dir, out)
    assert same["rooms_matched_by_name"] == same["rooms_generated"] == same["rooms_reference"] == 2
    assert same["unmatched_generated"] == same["unmatched_reference"] == []
    gen, ref = same["feature_counts"]["generated"], same["feature_counts"]["reference"]
    assert all(ref.get(layer) == n for layer, n in gen.items())

    doc = ezdxf.readfile(str(out))
    for ins in doc.modelspace().query("INSERT[layer=='SpaceDetail']"):
        if ins.get_attrib_text("SPACEUSAGE").strip() == "STORE":
            ins.get_attrib("SPACEUSAGE").dxf.text = "ARCHIVE"
    renamed = tmp_path / "renamed.dxf"
    doc.saveas(str(renamed))
    diff = compare(res.job_dir, renamed)
    assert diff["rooms_matched_by_name"] == 1
    assert diff["unmatched_generated"] == ["STORE"] and diff["unmatched_reference"] == ["ARCHIVE"]


def test_rooms_are_aligned_and_scored_when_three_names_match(tmp_path):
    local = {"OFFICE": _square(0, 0), "STORE": _square(10, 0), "PANTRY": _square(0, 10)}
    features = [{"id": f"S{i}", "layer": "Space", "status": "AUTO_GENERATED_HIGH_CONFIDENCE", "vertices": pts,
                 "attributes": {"SPACEUSAGE": {"value": name}}} for i, (name, pts) in enumerate(local.items())]
    job = tmp_path / "job"
    job.mkdir()
    (job / "conversion_report.json").write_text(json.dumps({"features": features}), encoding="utf-8")

    def world(x: float, y: float) -> tuple[float, float]:     # 90 degrees anticlockwise, then moved to the site
        return (-y + 1000.0, x + 2000.0)

    ref = _reference_dxf(tmp_path / "ref.dxf", {n: [world(*p) for p in pts] for n, pts in local.items()})
    result = compare(job, ref)
    assert result["rooms_matched_by_name"] == 3
    assert math.isclose(result["alignment"]["rotation_deg"], 90.0, abs_tol=1e-3)
    assert math.isclose(result["alignment"]["scale"], 1.0, abs_tol=1e-4) and result["alignment"]["rms_m"] < 1e-3
    assert result["mean_iou"] == 1.0

    shifted = dict(local, STORE=_square(12, 0))               # one room drawn 2 m away from where it was generated
    ref = _reference_dxf(tmp_path / "ref2.dxf", {n: [world(*p) for p in pts] for n, pts in shifted.items()})
    assert compare(job, ref)["mean_iou"] < 1.0
