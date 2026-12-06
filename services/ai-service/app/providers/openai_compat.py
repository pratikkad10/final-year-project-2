"""OpenAI-compatible hosted inference providers (OpenRouter and generic)."""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
import json
import logging
from typing import Any

import httpx

from app.core.config import Settings
from app.core.errors import (
    ProviderNotConfigured,
    ProviderQuotaExhausted,
    ProviderRateLimited,
    ProviderRequestFailed,
    UnsupportedResponseFormat,
)
from app.providers.base import EmbeddingBatch, LLMResponse, Usage

logger = logging.getLogger(__name__)


def _estimate_tokens(text: str) -> int:
    return max(1, len(text) // 4)


def _extract_error_message(body: Any, status_code: int) -> str:
    if isinstance(body, dict):
        error = body.get("error")
        if isinstance(error, dict) and error.get("message"):
            return str(error["message"])
        if isinstance(error, str):
            return error
    return f"Provider returned HTTP {status_code}"


def _extract_message_text(message: dict[str, Any]) -> str:
    """Normalize text across string content, content-part lists, and tool_calls."""
    tool_calls = message.get("tool_calls")
    if isinstance(tool_calls, list):
        for call in tool_calls:
            if not isinstance(call, dict):
                continue
            fn = call.get("function")
            if isinstance(fn, dict):
                args = fn.get("arguments")
                if isinstance(args, str) and args.strip():
                    return args
                if isinstance(args, dict):
                    return json.dumps(args)

    content = message.get("content")
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts: list[str] = []
        for part in content:
            if isinstance(part, str):
                parts.append(part)
            elif isinstance(part, dict):
                text_val = part.get("text")
                if isinstance(text_val, str):
                    parts.append(text_val)
                elif isinstance(part.get("content"), str):
                    parts.append(str(part["content"]))
        return "".join(parts)
    if isinstance(content, dict):
        return json.dumps(content)
    return ""


def _extract_delta_text(delta: dict[str, Any]) -> str:
    """Extract text or streamed tool-call arguments from an SSE delta object."""
    tool_calls = delta.get("tool_calls")
    if isinstance(tool_calls, list):
        for call in tool_calls:
            if not isinstance(call, dict):
                continue
            fn = call.get("function")
            if isinstance(fn, dict) and isinstance(fn.get("arguments"), str):
                return str(fn["arguments"])

    content = delta.get("content")
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "".join(
            str(part.get("text") or "")
            for part in content
            if isinstance(part, dict) and isinstance(part.get("text"), str)
        )
    return ""


def _is_format_unsupported_error(status_code: int, message: str, had_constraints: bool) -> bool:
    if not had_constraints or status_code not in (400, 404, 422):
        return False
    lowered = message.lower()
    markers = (
        "response_format",
        "json_schema",
        "json_object",
        "structured",
        "tool_choice",
        "function call",
        "tools is not supported",
        "tool use",
        "unsupported",
        "invalid parameter",
        "provider returned error",
    )
    return any(marker in lowered for marker in markers)


class OpenAICompatibleClient:
    def __init__(
        self,
        *,
        base_url: str,
        api_key: str,
        timeout_seconds: float,
        max_retries: int,
        extra_headers: dict[str, str] | None = None,
        provider_label: str,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key
        self.timeout_seconds = timeout_seconds
        self.max_retries = max(0, max_retries)
        self.extra_headers = extra_headers or {}
        self.provider_label = provider_label

    def _headers(self) -> dict[str, str]:
        return {
            "Authorization": f"Bearer {self.api_key}",
            "Content-Type": "application/json",
            **self.extra_headers,
        }

    def _raise_http_error(
        self,
        response: httpx.Response,
        body: Any,
        attempt: int,
        *,
        had_constraints: bool = False,
    ) -> bool:
        """Raise mapped provider errors, or return True when the caller should retry."""
        message = _extract_error_message(body, response.status_code)
        lowered = message.lower()

        if response.status_code == 402 or "insufficient" in lowered or "quota" in lowered:
            raise ProviderQuotaExhausted(
                f"{self.provider_label} quota exhausted: {message}. Configure a free model or retry when the quota resets.",
                detail={"status": response.status_code},
            )
        if response.status_code == 429:
            if attempt < self.max_retries:
                return True
            raise ProviderRateLimited(message)
        if response.status_code in (401, 403):
            raise ProviderNotConfigured(f"{self.provider_label} rejected the API key: {message}")
        if _is_format_unsupported_error(response.status_code, message, had_constraints):
            raise UnsupportedResponseFormat(f"{self.provider_label} rejected structured format: {message}")
        if response.status_code in (500, 502, 503, 504) and attempt < self.max_retries:
            return True
        raise ProviderRequestFailed(f"{self.provider_label} request failed: {message}")

    async def _post(self, path: str, payload: dict[str, Any]) -> dict[str, Any]:
        url = f"{self.base_url}{path}"
        had_constraints = bool(payload.get("response_format") or payload.get("tools"))
        last_error: Exception | None = None
        for attempt in range(self.max_retries + 1):
            try:
                async with httpx.AsyncClient(timeout=self.timeout_seconds) as client:
                    response = await client.post(url, json=payload, headers=self._headers())
                if response.status_code == 200:
                    return response.json()

                try:
                    body = response.json()
                except Exception:  # noqa: BLE001 - provider may return plain text
                    body = {}
                should_retry = self._raise_http_error(
                    response, body, attempt, had_constraints=had_constraints
                )
                if should_retry:
                    if response.status_code == 429:
                        retry_after = response.headers.get("retry-after")
                        delay = float(retry_after) if retry_after and retry_after.isdigit() else 2.0 * (attempt + 1)
                        await asyncio.sleep(min(delay, 20))
                        last_error = ProviderRateLimited(_extract_error_message(body, response.status_code))
                    else:
                        await asyncio.sleep(1.5 * (attempt + 1))
                        last_error = ProviderRequestFailed(_extract_error_message(body, response.status_code))
                    continue
            except (httpx.TimeoutException, httpx.TransportError) as exc:
                last_error = exc
                if attempt < self.max_retries:
                    await asyncio.sleep(1.5 * (attempt + 1))
                    continue
                raise ProviderRequestFailed(f"{self.provider_label} is unreachable: {exc}") from exc
        raise ProviderRequestFailed(str(last_error) if last_error else "Provider request failed")

    async def _stream_post(self, path: str, payload: dict[str, Any]) -> AsyncIterator[dict[str, Any]]:
        url = f"{self.base_url}{path}"
        had_constraints = bool(payload.get("response_format") or payload.get("tools"))
        last_error: Exception | None = None
        for attempt in range(self.max_retries + 1):
            emitted_any = False
            try:
                async with httpx.AsyncClient(timeout=self.timeout_seconds) as client:
                    async with client.stream("POST", url, json=payload, headers=self._headers()) as response:
                        if response.status_code != 200:
                            raw = await response.aread()
                            try:
                                body = json.loads(raw.decode("utf-8", errors="ignore"))
                            except Exception:  # noqa: BLE001 - provider may return plain text
                                body = {}
                            should_retry = self._raise_http_error(
                                response, body, attempt, had_constraints=had_constraints
                            )
                            if should_retry:
                                if response.status_code == 429:
                                    retry_after = response.headers.get("retry-after")
                                    delay = (
                                        float(retry_after)
                                        if retry_after and retry_after.isdigit()
                                        else 2.0 * (attempt + 1)
                                    )
                                    await asyncio.sleep(min(delay, 20))
                                    last_error = ProviderRateLimited(_extract_error_message(body, response.status_code))
                                else:
                                    await asyncio.sleep(1.5 * (attempt + 1))
                                    last_error = ProviderRequestFailed(_extract_error_message(body, response.status_code))
                                continue

                        async for line in response.aiter_lines():
                            stripped = line.strip()
                            if not stripped or not stripped.startswith("data:"):
                                continue
                            data_part = stripped[5:].strip()
                            if data_part == "[DONE]":
                                return
                            try:
                                event_obj = json.loads(data_part)
                            except Exception:  # noqa: BLE001 - skip malformed keepalives
                                continue
                            if isinstance(event_obj, dict) and event_obj.get("error"):
                                err_msg = _extract_error_message(event_obj, 502)
                                raise ProviderRequestFailed(f"{self.provider_label} stream error: {err_msg}")
                            emitted_any = True
                            yield event_obj
                        return
            except (httpx.TimeoutException, httpx.TransportError) as exc:
                last_error = exc
                if not emitted_any and attempt < self.max_retries:
                    await asyncio.sleep(1.5 * (attempt + 1))
                    continue
                raise ProviderRequestFailed(f"{self.provider_label} is unreachable: {exc}") from exc
        raise ProviderRequestFailed(str(last_error) if last_error else "Provider stream failed")


class HostedLLM:
    """LLM provider supporting OpenRouter and any OpenAI-compatible endpoint."""

    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.name = settings.llm_provider
        self.model = settings.llm_model
        self.fallback_model = settings.llm_fallback_model

        if settings.llm_provider == "openrouter":
            if not settings.openrouter_api_key or not settings.llm_model:
                raise ProviderNotConfigured(
                    "OpenRouter is not configured. Set OPENROUTER_API_KEY and LLM_MODEL in the environment."
                )
            self._client = OpenAICompatibleClient(
                base_url=settings.openrouter_base_url,
                api_key=settings.openrouter_api_key,
                timeout_seconds=settings.ai_request_timeout_ms / 1000,
                max_retries=settings.ai_max_retries,
                provider_label="OpenRouter",
                extra_headers={
                    "HTTP-Referer": settings.openrouter_site_url,
                    "X-Title": settings.openrouter_app_name,
                },
            )
        elif settings.llm_provider == "openai-compatible":
            if not settings.openai_compatible_llm_base_url or not settings.openai_compatible_llm_api_key:
                raise ProviderNotConfigured(
                    "OpenAI-compatible provider is not configured. Set OPENAI_COMPATIBLE_LLM_BASE_URL, "
                    "OPENAI_COMPATIBLE_LLM_API_KEY and LLM_MODEL."
                )
            if not settings.llm_model:
                raise ProviderNotConfigured("LLM_MODEL is required for the OpenAI-compatible provider.")
            self._client = OpenAICompatibleClient(
                base_url=settings.openai_compatible_llm_base_url,
                api_key=settings.openai_compatible_llm_api_key,
                timeout_seconds=settings.ai_request_timeout_ms / 1000,
                max_retries=settings.ai_max_retries,
                provider_label="LLM provider",
            )
        else:
            raise ProviderNotConfigured(
                f"LLM provider '{settings.llm_provider}' is not available. Configure LLM_PROVIDER=openrouter "
                "(or openai-compatible) with the matching credentials."
            )

    async def complete(
        self,
        system: str,
        user: str,
        *,
        max_tokens: int = 1600,
        temperature: float = 0.1,
        json_mode: bool = False,
        response_format: dict[str, Any] | None = None,
        tools: list[dict[str, Any]] | None = None,
        tool_choice: Any | None = None,
    ) -> LLMResponse:
        models = [self.model] + ([self.fallback_model] if self.fallback_model else [])
        last_error: Exception | None = None
        effective_format = response_format or ({"type": "json_object"} if json_mode else None)

        for model in models:
            payload: dict[str, Any] = {
                "model": model,
                "messages": [
                    {"role": "system", "content": system},
                    {"role": "user", "content": user},
                ],
                "temperature": temperature,
                "max_tokens": max_tokens,
            }
            if effective_format is not None:
                payload["response_format"] = effective_format
            if tools is not None:
                payload["tools"] = tools
            if tool_choice is not None:
                payload["tool_choice"] = tool_choice
            try:
                try:
                    data = await self._client._post("/chat/completions", payload)
                except UnsupportedResponseFormat:
                    # Legacy json_mode=True callers downgrade cleanly; explicit schemas bubble up to caller cascade.
                    if response_format is None and tools is None and json_mode:
                        plain_payload = {k: v for k, v in payload.items() if k != "response_format"}
                        data = await self._client._post("/chat/completions", plain_payload)
                    else:
                        raise

                choice = (data.get("choices") or [{}])[0]
                message = choice.get("message") or {}
                finish_reason = choice.get("finish_reason")
                text = _extract_message_text(message)
                if not text.strip():
                    raise ProviderRequestFailed("The language model returned an empty response")
                raw_usage = data.get("usage") or {}
                usage = Usage(
                    prompt_tokens=int(raw_usage.get("prompt_tokens") or _estimate_tokens(system + user)),
                    completion_tokens=int(raw_usage.get("completion_tokens") or _estimate_tokens(text)),
                    total_tokens=int(raw_usage.get("total_tokens") or 0),
                )
                if usage.total_tokens == 0:
                    usage.total_tokens = usage.prompt_tokens + usage.completion_tokens
                return LLMResponse(
                    text=text,
                    provider=self.name,
                    model=str(data.get("model") or model),
                    usage=usage,
                    raw=data,
                    finish_reason=str(finish_reason) if finish_reason is not None else None,
                )
            except (ProviderQuotaExhausted, UnsupportedResponseFormat) as exc:
                if isinstance(exc, UnsupportedResponseFormat):
                    raise
                last_error = exc
                break
            except (ProviderRateLimited, ProviderRequestFailed, ProviderNotConfigured) as exc:
                last_error = exc
                logger.warning("LLM attempt failed model=%s: %s", model, exc)
                continue

        if last_error:
            raise last_error
        raise ProviderRequestFailed("No language model is available")

    async def stream_complete(
        self,
        system: str,
        user: str,
        *,
        max_tokens: int = 1600,
        temperature: float = 0.1,
        json_mode: bool = False,
        response_format: dict[str, Any] | None = None,
    ) -> AsyncIterator[dict[str, Any]]:
        models = [self.model] + ([self.fallback_model] if self.fallback_model else [])
        last_error: Exception | None = None
        initial_format = response_format or ({"type": "json_object"} if json_mode else None)

        format_candidates: list[dict[str, Any] | None] = [initial_format]
        if initial_format is not None:
            if initial_format.get("type") != "json_object":
                format_candidates.append({"type": "json_object"})
            format_candidates.append(None)

        for model in models:
            for candidate_format in format_candidates:
                payload: dict[str, Any] = {
                    "model": model,
                    "messages": [
                        {"role": "system", "content": system},
                        {"role": "user", "content": user},
                    ],
                    "temperature": temperature,
                    "max_tokens": max_tokens,
                    "stream": True,
                }
                if candidate_format is not None:
                    payload["response_format"] = candidate_format
                chunks: list[str] = []
                resolved_model = model
                raw_usage: dict[str, Any] = {}
                finish_reason: str | None = None
                emitted_text = False
                try:
                    async for event_obj in self._client._stream_post("/chat/completions", payload):
                        if event_obj.get("model"):
                            resolved_model = str(event_obj["model"])
                        if isinstance(event_obj.get("usage"), dict):
                            raw_usage = event_obj["usage"]
                        choice = (event_obj.get("choices") or [{}])[0]
                        if choice.get("finish_reason") is not None:
                            finish_reason = str(choice.get("finish_reason"))
                        delta = choice.get("delta") or {}
                        piece = _extract_delta_text(delta)
                        if piece:
                            emitted_text = True
                            chunks.append(piece)
                            yield {"type": "token", "text": piece}

                    full_text = "".join(chunks)
                    if not full_text.strip():
                        raise ProviderRequestFailed("The language model returned an empty response")
                    usage = Usage(
                        prompt_tokens=int(raw_usage.get("prompt_tokens") or _estimate_tokens(system + user)),
                        completion_tokens=int(raw_usage.get("completion_tokens") or _estimate_tokens(full_text)),
                        total_tokens=int(raw_usage.get("total_tokens") or 0),
                    )
                    if usage.total_tokens == 0:
                        usage.total_tokens = usage.prompt_tokens + usage.completion_tokens
                    yield {
                        "type": "done",
                        "response": LLMResponse(
                            text=full_text,
                            provider=self.name,
                            model=resolved_model,
                            usage=usage,
                            raw=None,
                            finish_reason=finish_reason,
                        ),
                    }
                    return
                except UnsupportedResponseFormat as exc:
                    last_error = exc
                    logger.info("Stream format %s unsupported on model=%s, downgrading", candidate_format, model)
                    if emitted_text:
                        raise exc
                    continue
                except ProviderQuotaExhausted as exc:
                    last_error = exc
                    break
                except (ProviderRateLimited, ProviderRequestFailed, ProviderNotConfigured) as exc:
                    last_error = exc
                    logger.warning("LLM stream attempt failed model=%s: %s", model, exc)
                    if emitted_text:
                        raise exc
                    break
            if isinstance(last_error, ProviderQuotaExhausted):
                break

        if last_error:
            raise last_error
        raise ProviderRequestFailed("No language model is available")


class HostedEmbeddings:
    """OpenAI-compatible embeddings (e.g. Jina, Cohere-compatible gateways, HF inference)."""

    def __init__(self, settings: Settings) -> None:
        if not (
            settings.embedding_base_url and settings.embedding_api_key and settings.embedding_model
        ):
            raise ProviderNotConfigured(
                "Embedding provider is not configured. Set EMBEDDING_BASE_URL, EMBEDDING_API_KEY "
                "and EMBEDDING_MODEL."
            )
        self.name = settings.embedding_provider
        self.model = settings.embedding_model
        self.dimensions = settings.embedding_dimensions
        self.batch_size = max(1, settings.embedding_batch_size)
        self._client = OpenAICompatibleClient(
            base_url=settings.embedding_base_url,
            api_key=settings.embedding_api_key,
            timeout_seconds=max(60, settings.ai_request_timeout_ms / 1000),
            max_retries=settings.ai_max_retries,
            provider_label="Embedding provider",
        )

    async def embed(self, texts: list[str]) -> EmbeddingBatch:
        vectors: list[list[float]] = []
        prompt_tokens = 0
        for start in range(0, len(texts), self.batch_size):
            batch = texts[start : start + self.batch_size]
            payload: dict[str, Any] = {"model": self.model, "input": batch}
            if self.dimensions:
                payload["dimensions"] = self.dimensions
            data = await self._client._post("/embeddings", payload)
            items = data.get("data") or []
            if len(items) != len(batch):
                raise ProviderRequestFailed("Embedding provider returned an unexpected number of vectors")
            ordered = sorted(items, key=lambda item: item.get("index", 0))
            for item in ordered:
                vector = item.get("embedding")
                if not isinstance(vector, list) or not vector:
                    raise ProviderRequestFailed("Embedding provider returned an empty vector")
                if len(vector) != self.dimensions:
                    raise ProviderRequestFailed(
                        f"Embedding model {self.model} returned {len(vector)} dimensions, expected {self.dimensions}"
                    )
                vectors.append([float(v) for v in vector])
            usage = data.get("usage") or {}
            prompt_tokens += int(usage.get("prompt_tokens") or usage.get("total_tokens") or 0)

        return EmbeddingBatch(
            vectors=vectors,
            provider=self.name,
            model=self.model,
            dimensions=self.dimensions,
            usage=Usage(prompt_tokens=prompt_tokens, completion_tokens=0, total_tokens=prompt_tokens),
        )
