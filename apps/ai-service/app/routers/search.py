import asyncio
import logging

from fastapi import APIRouter
from pydantic import BaseModel, Field

from app.knowledge.embeddings import aembed
from app.knowledge.vector_store import COLLECTIONS, CollectionName, search_vectors

logger = logging.getLogger(__name__)
router = APIRouter()

class SearchRequest(BaseModel):
    query: str
    company_id: str
    project_id: str | None = None
    collections: list[CollectionName] | None = None
    limit: int = Field(default=10, ge=1, le=50)

@router.post("/")
async def search(req: SearchRequest):
    if not req.query.strip():
        return {"query": req.query, "total": 0, "results": []}
    qv = await aembed(req.query)
    cols = req.collections or COLLECTIONS
    raw = await asyncio.gather(*[
        search_vectors(c, qv, req.company_id, req.project_id, req.limit)
        for c in cols
    ], return_exceptions=True)
    all_results = []
    for col, res in zip(cols, raw):
        if isinstance(res, BaseException):
            logger.warning("Search failed for %s: %s", col, res)
            continue
        for r in res:
            all_results.append({
                "resource_type": r["payload"].get("resource_type", col),
                "resource_id":   r["payload"].get("resource_id", r["id"]),
                "score":         round(r["score"], 4),
                "text_preview":  r["payload"].get("text_preview"),
                "payload":       r["payload"],
            })
    seen, deduped = set(), []
    for r in sorted(all_results, key=lambda x: x["score"], reverse=True):
        k = f"{r['resource_type']}:{r['resource_id']}"
        if k not in seen:
            seen.add(k)
            deduped.append(r)
    return {"query": req.query, "total": len(deduped), "results": deduped[:req.limit]}
