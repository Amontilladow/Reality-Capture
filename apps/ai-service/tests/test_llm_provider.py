import asyncio
import logging

import httpx
import pytest

from app.llm import provider


def run(coro):
    return asyncio.run(coro)


@pytest.fixture
def no_hosted_keys(monkeypatch):
    for key in ("anthropic_api_key", "openai_api_key", "custom_openai_compatible_api_key"):
        monkeypatch.setattr(provider.settings, key, "")


def test_preferred_provider_first_then_local_fallbacks(monkeypatch):
    monkeypatch.setattr(provider.settings, "anthropic_api_key", "k")
    names = [n for n, _ in provider._chain("anthropic")]
    assert names == ["anthropic", "omniroute", "ollama"]


def test_unconfigured_preferred_provider_is_skipped(no_hosted_keys):
    assert [n for n, _ in provider._chain("openai")] == ["omniroute", "ollama"]


def test_falls_back_and_logs_with_traceback(monkeypatch, no_hosted_keys, caplog):
    async def boom(*_):
        raise ConnectionError("omniroute down")

    async def ok(*_):
        return "answer"

    monkeypatch.setattr(provider, "_omniroute", boom)
    monkeypatch.setattr(provider, "_ollama", ok)
    with caplog.at_level(logging.WARNING):
        assert run(provider.llm_complete("q")) == "answer"
    record = next(r for r in caplog.records if "omniroute" in r.getMessage())
    assert record.exc_info is not None


def test_raises_the_first_providers_error_when_every_provider_fails(monkeypatch, no_hosted_keys):
    async def first(*_):
        raise ConnectionError("credit balance is too low")

    async def boom(*_):
        raise ConnectionError("down")

    monkeypatch.setattr(provider, "_omniroute", first)
    monkeypatch.setattr(provider, "_ollama", boom)
    with pytest.raises(provider.LLMProviderError, match="credit balance is too low") as caught:
        run(provider.llm_complete("q"))
    assert isinstance(caught.value.__cause__, ConnectionError)


@pytest.mark.parametrize(
    ("status", "body"),
    [(500, {"error": "model crashed"}), (200, {"error": "model 'llama3' not found"}), (200, {})],
)
def test_ollama_errors_raise_instead_of_returning_empty_text(monkeypatch, status, body):
    transport = httpx.MockTransport(lambda req: httpx.Response(status, json=body))
    real_client = httpx.AsyncClient
    monkeypatch.setattr(httpx, "AsyncClient", lambda **kw: real_client(transport=transport, **kw))
    with pytest.raises((httpx.HTTPStatusError, RuntimeError)):
        run(provider._ollama("q", "s", 10))


def test_ollama_returns_the_completion(monkeypatch):
    transport = httpx.MockTransport(lambda req: httpx.Response(200, json={"response": "hi"}))
    real_client = httpx.AsyncClient
    monkeypatch.setattr(httpx, "AsyncClient", lambda **kw: real_client(transport=transport, **kw))
    assert run(provider._ollama("q", "s", 10)) == "hi"
