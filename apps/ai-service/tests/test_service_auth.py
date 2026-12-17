"""require_service_auth is the ai-service's only boundary: every router is mounted behind it, and
apps/api is the only caller meant to hold INTERNAL_SERVICE_SECRET. These tests drive the real app
from app.main (startup hooks are not run, so no Qdrant is needed) and stop at the auth dependency:
the probed endpoints are never reached with a valid body."""
from __future__ import annotations

import pytest
from app.config import settings
from app.main import app, require_service_auth
from fastapi.routing import APIRoute
from fastapi.testclient import TestClient

GUARDED = sorted((m.lower(), r.path) for r in app.routes if isinstance(r, APIRoute) and r.path != "/health"
                 for m in r.methods)


@pytest.fixture
def client():
    return TestClient(app)  # no context manager: the Qdrant startup hook is not run


@pytest.mark.parametrize(("method", "path"), GUARDED)
def test_guarded_routes_refuse_a_missing_or_wrong_secret(monkeypatch, client, method, path):
    monkeypatch.setattr(settings, "internal_service_secret", "s3cret-value")
    assert client.request(method, path, json={}).status_code == 401
    assert client.request(method, path, json={}, headers={"X-Internal-Service-Secret": "wrong"}).status_code == 401


def test_an_unset_secret_fails_closed_even_for_an_empty_header(monkeypatch, client):
    # Misconfiguration must not open the service: "" == "" would otherwise match.
    monkeypatch.setattr(settings, "internal_service_secret", "")
    path = "/search/"
    assert client.post(path, json={}, headers={"X-Internal-Service-Secret": ""}).status_code == 401


def test_the_right_secret_passes_the_guard(monkeypatch, client):
    monkeypatch.setattr(settings, "internal_service_secret", "s3cret-value")
    path = "/search/"
    # Past the guard the request is validated as usual: an empty body is a 422, not a 401.
    assert client.post(path, json={}, headers={"X-Internal-Service-Secret": "s3cret-value"}).status_code != 401


def test_health_stays_public(client):
    assert client.get("/health").status_code == 200


def test_every_router_is_mounted_behind_the_guard():
    unguarded = [r.path for r in app.routes
                 if isinstance(r, APIRoute) and r.path != "/health"
                 and not any(d.call is require_service_auth for d in r.dependant.dependencies)]
    assert unguarded == []
