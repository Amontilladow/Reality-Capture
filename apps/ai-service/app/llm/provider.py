import logging
from collections.abc import Awaitable, Callable

from app.config import settings

logger = logging.getLogger(__name__)

DEFAULT_SYSTEM = "You are a helpful construction AI assistant."

Complete = Callable[[str, str, int], Awaitable[str]]


class LLMProviderError(Exception):
    """Every configured LLM provider failed. Carries the CONFIGURED
    provider's own error (e.g. Anthropic's "credit balance is too low")
    rather than the last local fallback's connection error, so apps/api can
    tell people why AI is paused (user test 19 Dec 2026)."""


async def llm_complete(prompt: str, system: str = DEFAULT_SYSTEM, max_tokens: int = 1024, provider: str | None = None) -> str:
    """Complete with the chosen provider, then the local fallbacks in order.

    Each failure is logged with its traceback and the next provider is tried;
    if every provider fails, LLMProviderError is raised with the first
    (configured) provider's error (never an empty answer).
    """
    first_error: Exception | None = None
    for name, complete in _chain(provider or settings.default_llm_provider):
        try:
            return await complete(prompt, system, max_tokens)
        except Exception as e:  # any provider failure moves on to the next one
            logger.warning("LLM provider %r failed; trying the next one", name, exc_info=True)
            first_error = first_error or e
    logger.error("All LLM providers failed")
    if first_error is None:
        raise LLMProviderError("No LLM provider is available.")
    raise LLMProviderError(str(first_error)) from first_error


def _chain(preferred: str) -> list[tuple[str, Complete]]:
    hosted: dict[str, tuple[bool, Complete]] = {
        "anthropic": (bool(settings.anthropic_api_key), _anthropic),
        "openai": (bool(settings.openai_api_key), _openai),
        "custom_openai_compatible": (bool(settings.custom_openai_compatible_api_key), _custom_openai_compatible),
    }
    chain: list[tuple[str, Complete]] = []
    if preferred in hosted and hosted[preferred][0]:
        chain.append((preferred, hosted[preferred][1]))
    chain += [("omniroute", _omniroute), ("ollama", _ollama)]
    return chain


async def _anthropic(prompt: str, system: str, max_tokens: int) -> str:
    import anthropic
    client = anthropic.AsyncAnthropic(api_key=settings.anthropic_api_key)
    msg = await client.messages.create(
        model="claude-sonnet-4-6", max_tokens=max_tokens,
        system=system, messages=[{"role": "user", "content": prompt}],
    )
    return "".join(block.text for block in msg.content if block.type == "text")


async def _openai_compatible(prompt: str, system: str, max_tokens: int, *, api_key: str, model: str, base_url: str | None = None) -> str:
    from openai import AsyncOpenAI
    client = AsyncOpenAI(api_key=api_key, base_url=base_url)
    resp = await client.chat.completions.create(
        model=model, max_tokens=max_tokens,
        messages=[{"role": "system", "content": system}, {"role": "user", "content": prompt}],
    )
    return resp.choices[0].message.content or ""


async def _openai(prompt: str, system: str, max_tokens: int) -> str:
    return await _openai_compatible(prompt, system, max_tokens, api_key=settings.openai_api_key, model="gpt-4o")


async def _custom_openai_compatible(prompt: str, system: str, max_tokens: int) -> str:
    return await _openai_compatible(
        prompt, system, max_tokens,
        api_key=settings.custom_openai_compatible_api_key,
        base_url=settings.custom_openai_compatible_base_url or None,
        model=settings.custom_openai_compatible_model or "gpt-4o",
    )


async def _omniroute(prompt: str, system: str, max_tokens: int) -> str:
    # Local dev-only free-tier AI gateway (OpenAI-compatible), not auto-started
    # and not available outside this machine; see .env.example. The OpenAI
    # SDK requires a non-empty api_key even though OmniRoute doesn't check it.
    return await _openai_compatible(
        prompt, system, max_tokens,
        api_key="omniroute-local", base_url=settings.omniroute_base_url, model=settings.omniroute_model,
    )


async def _ollama(prompt: str, system: str, max_tokens: int) -> str:
    import httpx
    async with httpx.AsyncClient() as client:
        resp = await client.post(
            f"{settings.ollama_url}/api/generate",
            json={"model": "llama3", "prompt": f"{system}\n\n{prompt}", "stream": False},
            timeout=120,
        )
    resp.raise_for_status()
    body = resp.json()
    if "error" in body or "response" not in body:
        raise RuntimeError(f"Ollama returned no completion: {body.get('error', 'missing response field')}")
    return body["response"]
