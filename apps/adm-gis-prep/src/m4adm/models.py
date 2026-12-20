"""Shared data models: findings, mapping decisions, fix proposals, job settings."""
from __future__ import annotations

from enum import Enum, StrEnum
from collections.abc import Mapping
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator


class JobInputError(ValueError):
    """A problem with the job's own input (drawing, profile, categories) that the engineer can fix.

    Raised deliberately at input checks; package.build_package reports only these as a rejected input,
    so an unexpected ValueError from deep inside the pipeline still surfaces as a failed run.
    """


class Severity(str, Enum):
    ERROR = "ERROR"      # definite violation of a rule
    WARNING = "WARNING"  # possible issue, needs engineer review
    INFO = "INFO"        # information only


class Evidence(str, Enum):
    VERIFIED_SPEC = "VERIFIED_SPEC"
    ENGINEERING_CHECK = "ENGINEERING_CHECK"
    PENDING_OFFICIAL_CONFIRMATION = "PENDING_OFFICIAL_CONFIRMATION"
    USER_DECISION_REQUIRED = "USER_DECISION_REQUIRED"


class Finding(BaseModel):
    """One traceable QC result. `handle` is the source drawing handle when applicable."""

    rule_id: str
    severity: Severity
    evidence: Evidence
    message: str
    action: str = Field(description="What the engineer should do next")
    handle: str | None = None
    layer: str | None = None
    entity_type: str | None = None
    location: tuple[float, float] | None = None
    category: str | None = None
    blocking: bool = False
    ref: str | None = None
    details: dict[str, Any] = Field(default_factory=dict)


class Category(StrEnum):
    plot = "plot"
    roads = "roads"
    services = "services"
    building = "building"     # BDMS: one building floor per file


class Tolerances(BaseModel):
    coincidence: float = 0.001
    snap_search: float = 0.05
    zero_length: float = 0.001
    overlap_area: float = 0.0001
    arc_sagitta: float = 0.01
    attribute_vertex: float = 0.001
    opening_contact: float = 0.015  # a door/window this close to a space / floor outline counts as adjacent to it

    @field_validator("*")
    @classmethod
    def _positive(cls, v: float) -> float:
        if v <= 0:
            raise ValueError("tolerances must be positive")
        return v

    def with_overrides(self, overrides: Mapping[str, float]) -> Tolerances:
        """A copy with the engineer's overrides applied; an unknown name is an error, not silently ignored."""
        unknown = sorted(set(overrides) - set(type(self).model_fields))
        if unknown:
            raise ValueError(f"unknown tolerance {', '.join(unknown)}; known: {', '.join(type(self).model_fields)}")
        return type(self).model_validate({**self.model_dump(), **overrides})


class Metadata(BaseModel):
    """Project / submission metadata entered by the engineer. Surrounding spaces are dropped, whichever front end
    collected the value."""

    model_config = ConfigDict(str_strip_whitespace=True)

    project_id: str = ""
    submission_date: str = ""          # YYYYMMDD
    drawing_type: str = ""             # AP | MP
    spec_type: str = "ADM"             # ADM | DOT
    consultant_name: str = ""
    contractor_name: str = ""
    prepared_by: str = ""
    notes: str = ""
    # BDMS (building) file-name parts: <ZoneName>-<SectorNumber>-<PlotNumber>-<BuildingNumber>-<FloorID>
    zone_name: str = ""
    sector_number: str = ""
    plot_number: str = ""
    building_number: str = ""
    floor_id: str = ""


class CRSSettings(BaseModel):
    source_crs: str | None = None      # e.g. "EPSG:32640"; None = unknown
    source_confirmed: bool = False
    target_crs: str = "EPSG:32640"
    # Explicit transformation request. Only honoured with confirm_transformation.
    transform_pipeline: str | None = None
    confirm_transformation: bool = False
    # Control-point georeferencing: pairs of (source x, y) -> (target x, y), e.g. building corners read
    # from the affection/site plan. A 2D similarity (scale, rotation, translation) is fitted by least squares.
    control_points: list[tuple[tuple[float, float], tuple[float, float]]] = Field(default_factory=list)
    max_georef_rms: float = 0.05     # metres; a worse fit blocks the transformation


class JobSettings(BaseModel):
    profile: str = "sdd_planning"
    # Zero-tolerance automation: any ERROR *or* WARNING (and any unresolved decision) blocks the job.
    strict: bool = True
    categories: list[Category]
    metadata: Metadata = Field(default_factory=Metadata)
    crs: CRSSettings = Field(default_factory=CRSSettings)
    units_confirmed_metres: bool = False
    tolerances: Tolerances | None = None   # None = manifest defaults
    # Layer mapping accepted by the engineer: source layer name -> ADM layer name.
    layer_mapping: dict[str, str] = Field(default_factory=dict)
    # Per-entity override: source handle -> ADM layer name (or "__exclude__").
    handle_mapping: dict[str, str] = Field(default_factory=dict)
    # Accepted fix proposal ids, or "all:<KIND>" to accept every proposal of a kind.
    accepted_fixes: list[str] = Field(default_factory=list)
    write_additional_file: bool = True
    purge_unused_blocks: bool = True
    template_path: str | None = None
    parent_job: str | None = None

    @field_validator("categories")
    @classmethod
    def _non_empty(cls, v: list[Category]) -> list[Category]:
        if not v:
            raise ValueError("select at least one category (plot, roads, services)")
        return list(dict.fromkeys(v))


FixKind = Literal["CLOSE_FLAG", "TO_LWPOLYLINE", "DENSIFY_BULGES", "BYLAYER"]


class FixProposal(BaseModel):
    id: str
    kind: FixKind
    handle: str
    layer: str | None
    description: str
    lossless: bool
    rule_id: str
    details: dict[str, Any] = Field(default_factory=dict)


class MappingDecision(BaseModel):
    source_layer: str
    target_layer: str | None
    category: str | None
    status: Literal["VERIFIED_NAME", "ALIAS", "CASE_VARIANT", "USER_ACCEPTED", "UNRESOLVED", "OUT_OF_SCOPE"]
    entity_count: int
    suggestions: list[str] = Field(default_factory=list)
    note: str = ""
