"""Tenant scoping of the vector store, checked against a real in-memory Qdrant."""
import asyncio

import pytest
from qdrant_client import AsyncQdrantClient
from qdrant_client.models import PointStruct

from app.knowledge import vector_store as vs

VEC = [1.0] + [0.0] * (vs.VECTOR_SIZE - 1)


def point(pid: int, company: str, project: str, resource: str) -> PointStruct:
    return PointStruct(id=pid, vector=VEC, payload={"company_id": company, "project_id": project, "resource_id": resource})


@pytest.fixture
def store(monkeypatch):
    client = AsyncQdrantClient(location=":memory:")
    monkeypatch.setattr(vs, "_client", client)

    async def seed():
        await vs.init_collections()
        await vs.upsert_vectors("issues", [
            point(1, "acme", "p1", "shared-id"),
            point(2, "acme", "p2", "other"),
            point(3, "globex", "p9", "shared-id"),
        ])

    asyncio.run(seed())
    return client


def ids(results):
    return sorted(int(r["id"]) for r in results)


def test_search_only_returns_the_callers_company(store):
    assert ids(asyncio.run(vs.search_vectors("issues", VEC, "acme"))) == [1, 2]
    assert ids(asyncio.run(vs.search_vectors("issues", VEC, "globex"))) == [3]


def test_search_narrows_to_the_project_when_given(store):
    assert ids(asyncio.run(vs.search_vectors("issues", VEC, "acme", project_id="p2"))) == [2]


def test_delete_cannot_reach_another_company_with_the_same_resource_id(store):
    asyncio.run(vs.delete_by_resource("issues", "shared-id", "acme"))
    assert ids(asyncio.run(vs.search_vectors("issues", VEC, "acme"))) == [2]
    assert ids(asyncio.run(vs.search_vectors("issues", VEC, "globex"))) == [3]


def test_init_collections_is_idempotent(store):
    asyncio.run(vs.init_collections())
    assert ids(asyncio.run(vs.search_vectors("issues", VEC, "acme"))) == [1, 2]


def test_search_endpoint_rejects_unknown_collections_and_bad_limits(monkeypatch):
    from fastapi.testclient import TestClient

    from app.main import app

    monkeypatch.setattr("app.main.settings.internal_service_secret", "s")
    client = TestClient(app)
    headers = {"X-Internal-Service-Secret": "s"}
    base = {"query": "rebar", "company_id": "acme"}
    assert client.post("/search/", json={**base, "collections": ["secrets"]}, headers=headers).status_code == 422
    assert client.post("/search/", json={**base, "limit": 0}, headers=headers).status_code == 422
