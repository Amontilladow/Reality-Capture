import logging
from typing import Literal, get_args

from qdrant_client import AsyncQdrantClient
from qdrant_client.models import (
    Distance,
    FieldCondition,
    Filter,
    HnswConfigDiff,
    MatchValue,
    VectorParams,
)

from app.config import settings

logger = logging.getLogger(__name__)
VECTOR_SIZE = 384
CollectionName = Literal["captures", "documents", "issues", "timeline", "bim_elements"]
COLLECTIONS: list[str] = list(get_args(CollectionName))
_client = None

def get_client():
    global _client
    if _client is None:
        _client = AsyncQdrantClient(
            url=settings.qdrant_url,
            api_key=settings.qdrant_api_key or None,
        )
    return _client

async def init_collections():
    client = get_client()
    for name in COLLECTIONS:
        # A connection or auth failure must surface, not be mistaken for "missing".
        if await client.collection_exists(name):
            logger.info("Collection %r exists", name)
        else:
            await client.create_collection(
                collection_name=name,
                vectors_config=VectorParams(size=VECTOR_SIZE, distance=Distance.COSINE),
                hnsw_config=HnswConfigDiff(m=16, ef_construct=200),
            )
            logger.info("Collection %r created", name)

async def upsert_vectors(collection: str, points: list) -> None:
    await get_client().upsert(collection_name=collection, points=points, wait=True)

async def search_vectors(
    collection: str, query_vector: list[float], company_id: str, project_id: str | None = None,
    limit: int = 10, score_threshold: float = 0.35,
) -> list[dict]:
    must = [FieldCondition(key="company_id", match=MatchValue(value=company_id))]
    if project_id:
        must.append(FieldCondition(key="project_id", match=MatchValue(value=project_id)))
    # AsyncQdrantClient.search() was removed in qdrant-client 1.19 in favor of
    # query_points(), which wraps results in a QueryResponse (.points) instead
    # of returning the list directly. Confirmed by hand: the old .search()
    # call raised AttributeError, which a caller's
    # asyncio.gather(..., return_exceptions=True) silently swallowed per
    # collection: surfacing as an empty "no context found" answer instead
    # of a visible error.
    response = await get_client().query_points(
        collection_name=collection,
        query=query_vector,
        query_filter=Filter(must=must),
        limit=limit,
        score_threshold=score_threshold,
        with_payload=True,
    )
    return [{"id": str(r.id), "score": r.score, "payload": r.payload} for r in response.points]

async def delete_by_resource(collection: str, resource_id: str, company_id: str, project_id: str | None = None):
    # Scoped by company_id (and project_id when given), matching search_vectors'
    # tenant scoping: previously this deleted by resource_id alone, so any
    # caller able to reach this service could delete ANY tenant's vector-store
    # entries just by guessing/enumerating a resource_id.
    must = [
        FieldCondition(key="resource_id", match=MatchValue(value=resource_id)),
        FieldCondition(key="company_id", match=MatchValue(value=company_id)),
    ]
    if project_id:
        must.append(FieldCondition(key="project_id", match=MatchValue(value=project_id)))
    await get_client().delete(
        collection_name=collection,
        points_selector=Filter(must=must),
    )
