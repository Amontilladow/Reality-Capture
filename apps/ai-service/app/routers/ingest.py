import logging

from fastapi import APIRouter
from pydantic import BaseModel

from app.knowledge.ingestion import delete_resource, ingest_capture, ingest_issue
from app.knowledge.vector_store import CollectionName

logger = logging.getLogger(__name__)
router = APIRouter()

# Every optional field here MUST be `str | None` (or `list | None`), not a
# bare `str = None`: Pydantic v2 validates the declared type even when the
# default is None, so a bare `str` field rejects an explicit null with a 422.
# Confirmed by hand: apps/api's AiClientService always sends these fields as
# `value ?? null` (never omits the key), so this bug fired on essentially
# every real capture/issue that had any optional field left blank; silently,
# since ingestion calls are fire-and-forget and only logged as a warning.
class IngestCaptureReq(BaseModel):
    id: str; company_id: str; project_id: str
    title: str | None = None; description: str | None = None; ai_description: str | None = None
    ai_tags: list[str] = []; capture_type: str | None = None; phase: str | None = None
    captured_at: str | None = None; location_name: str | None = None

class IngestIssueReq(BaseModel):
    id: str; company_id: str; project_id: str; title: str
    issue_number: str | None = None; description: str | None = None; issue_type: str | None = None
    priority: str | None = None; status: str | None = None; discipline: str | None = None
    location_name: str | None = None; element_name: str | None = None

class DeleteReq(BaseModel):
    collection: CollectionName; resource_id: str; company_id: str
    project_id: str | None = None

@router.post("/capture")
async def ingest_capture_ep(req: IngestCaptureReq):
    await ingest_capture(req.model_dump())
    return {"status": "ingested", "resource_type": "capture", "id": req.id}

@router.post("/issue")
async def ingest_issue_ep(req: IngestIssueReq):
    await ingest_issue(req.model_dump())
    return {"status": "ingested", "resource_type": "issue", "id": req.id}

@router.delete("/resource")
async def delete_ep(req: DeleteReq):
    await delete_resource(req.collection, req.resource_id, req.company_id, req.project_id)
    return {"status": "deleted", "collection": req.collection, "resource_id": req.resource_id}
