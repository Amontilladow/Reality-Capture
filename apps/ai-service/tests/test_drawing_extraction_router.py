"""End-to-end tests for POST /drawings/extract-structured against the committed fixture PDFs."""
import pathlib

import httpx
import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.routers import drawing_extraction

FIXTURES = pathlib.Path(__file__).parent / "fixtures"
SECRET = "test-secret"


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setattr("app.main.settings.internal_service_secret", SECRET)
    return TestClient(app)


def serve(monkeypatch, status: int, body: bytes):
    """Make the router's PDF fetch return the given response instead of hitting the network."""
    transport = httpx.MockTransport(lambda req: httpx.Response(status, content=body))
    real = httpx.AsyncClient
    monkeypatch.setattr(drawing_extraction.httpx, "AsyncClient", lambda **kw: real(transport=transport, **kw))


def post(client, page: int = 1):
    return client.post(
        "/drawings/extract-structured",
        json={"company_id": "c", "project_id": "p", "pdf_url": "https://storage.test/x.pdf", "page": page},
        headers={"X-Internal-Service-Secret": SECRET},
    )


def test_native_text_title_block_is_extracted_without_ocr(client, monkeypatch):
    serve(monkeypatch, 200, (FIXTURES / "native_bottom_right.pdf").read_bytes())
    res = post(client)
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["page_count"] == 1
    assert body["whole_page_native_text"].strip()
    assert body["deep_ocr_used"] is False
    assert any(run["method"] == "native" for region in body["regions"] for run in region["runs"])


def test_a_page_beyond_the_document_is_rejected(client, monkeypatch):
    serve(monkeypatch, 200, (FIXTURES / "native_bottom_right.pdf").read_bytes())
    res = post(client, page=5)
    assert res.status_code == 422
    assert "page 5 does not exist" in res.json()["detail"]


def test_a_non_pdf_is_rejected(client, monkeypatch):
    serve(monkeypatch, 200, b"not a pdf")
    assert post(client).status_code == 422


def test_an_unreachable_pdf_url_is_a_502(client, monkeypatch):
    serve(monkeypatch, 404, b"")
    assert post(client).status_code == 502
