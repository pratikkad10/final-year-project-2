from __future__ import annotations

from collections.abc import AsyncIterator
import json
import re

from app.citations.verify import attribute_supporting_chunks, cited_chunk_ids, strip_preview_markers
from app.core.config import Settings
from app.core.errors import ProviderRequestFailed
from app.providers import build_llm
from app.providers.base import Usage
from app.rag.extractive import extractive_summary
from app.rag.prompts import SUMMARY_SYSTEM, build_summary_prompt
from app.retrieval.context import format_context, select_context

REQUIRED_STRING_FIELDS = ["caseOverview", "parties", "facts", "arguments", "reasoning", "decision"]
REQUIRED_LIST_FIELDS = ["legalIssues", "provisions", "observations"]


def _close_json_fragment(fragment: str) -> str:
    """Close any open string, array, or object in a streamed JSON prefix."""
    in_string = False
    escape = False
    stack: list[str] = []
    for ch in fragment:
        if escape:
            escape = False
            continue
        if in_string:
            if ch == "\\":
                escape = True
            elif ch == '"':
                in_string = False
            continue
        if ch == '"':
            in_string = True
        elif ch in "{[":
            stack.append("}" if ch == "{" else "]")
        elif ch in "}]" and stack:
            stack.pop()

    out = fragment.rstrip()
    if escape and out.endswith("\\"):
        out = out[:-1]
    if in_string:
        out += '"'
    out = out.rstrip().rstrip(",")
    if out.endswith(":"):
        out += "null"
    out += "".join(reversed(stack))
    return out


def parse_partial_json(text: str) -> dict | None:
    """Best-effort incremental JSON object parser for streaming structured responses."""
    cleaned = text.strip()
    cleaned = re.sub(r"^```(?:json)?", "", cleaned).strip()
    start = cleaned.find("{")
    if start == -1:
        return None
    fragment = cleaned[start:]

    # Try closing at the current cursor, then trim back to earlier structural boundaries on failure.
    for _ in range(8):
        candidate = _close_json_fragment(fragment)
        try:
            parsed = json.loads(candidate)
            if isinstance(parsed, dict):
                return parsed
        except json.JSONDecodeError:
            pass
        last_sep = max(fragment.rfind(","), fragment.rfind("{"), fragment.rfind("["))
        if last_sep <= 0:
            break
        fragment = fragment[:last_sep]
    return None


def parse_json_object(text: str) -> dict:
    cleaned = text.strip()
    cleaned = re.sub(r"^```(?:json)?", "", cleaned).strip()
    cleaned = re.sub(r"```$", "", cleaned).strip()
    start = cleaned.find("{")
    end = cleaned.rfind("}")
    if start == -1 or end == -1 or end <= start:
        raise ProviderRequestFailed("The language model did not return JSON for the summary")
    try:
        data = json.loads(cleaned[start : end + 1])
    except json.JSONDecodeError as exc:
        raise ProviderRequestFailed(f"The language model returned malformed JSON: {exc}") from exc
    if not isinstance(data, dict):
        raise ProviderRequestFailed("The language model returned an unexpected summary shape")
    return data


def _coerce_summary(data: dict, *, fallback: str = "Not established in the available passages.", clean_preview: bool = False) -> dict:
    summary: dict = {}
    clean = strip_preview_markers if clean_preview else (lambda s: s)
    for field in REQUIRED_STRING_FIELDS:
        value = data.get(field)
        summary[field] = clean(value.strip()) if isinstance(value, str) and value.strip() else fallback
    for field in REQUIRED_LIST_FIELDS:
        value = data.get(field)
        if isinstance(value, list):
            summary[field] = [clean(str(item).strip()) for item in value if str(item).strip()][:20]
        elif isinstance(value, str) and value.strip():
            summary[field] = [clean(value.strip())]
        else:
            summary[field] = []
    return summary


def _finalize_summary_payload(
    raw_text: str,
    selected: list[dict],
    *,
    provider: str,
    model: str,
    usage: Usage,
) -> dict:
    data = parse_json_object(raw_text)
    summary = _coerce_summary(data)
    allowed = {str(chunk.get("id")) for chunk in selected if chunk.get("id")}
    serialized = json.dumps(summary)
    citations = cited_chunk_ids(serialized, allowed) or attribute_supporting_chunks(
        serialized, selected, max_citations=6
    )

    return {
        "summary": summary,
        "citedChunkIds": citations,
        "provider": provider,
        "model": model,
        "usage": usage.as_dict(),
    }


async def generate_summary(title: str, chunks: list[dict], settings: Settings) -> dict:
    selected = select_context(chunks, max_chunks=40, max_chars=32000)
    if not selected:
        raise ProviderRequestFailed("No passages were available to summarise")

    if settings.llm_provider == "mock":
        result = extractive_summary(title, selected)
        result.pop("title", None)
        return result

    llm = build_llm(settings)
    response = await llm.complete(
        SUMMARY_SYSTEM,
        build_summary_prompt(title, format_context(selected)),
        max_tokens=3000,
        temperature=0.05,
        json_mode=True,
    )
    return _finalize_summary_payload(
        response.text,
        selected,
        provider=response.provider,
        model=response.model,
        usage=response.usage,
    )


async def stream_summary_events(
    title: str,
    chunks: list[dict],
    settings: Settings,
) -> AsyncIterator[tuple[str, dict]]:
    yield ("stage", {"stage": "preparing", "message": "Preparing judgment passages for summary..."})
    selected = select_context(chunks, max_chunks=40, max_chars=32000)
    if not selected:
        raise ProviderRequestFailed("No passages were available to summarise")

    if settings.llm_provider == "mock":
        result = extractive_summary(title, selected)
        result.pop("title", None)
        yield ("done", result)
        return

    llm = build_llm(settings)
    yield ("stage", {"stage": "generating", "message": "Streaming structured judgment summary..."})

    buf = ""
    last_emit_len = 0
    final_response = None
    async for item in llm.stream_complete(
        SUMMARY_SYSTEM,
        build_summary_prompt(title, format_context(selected)),
        max_tokens=3000,
        temperature=0.05,
        json_mode=True,
    ):
        if item["type"] == "token":
            buf += str(item["text"])
            if len(buf) - last_emit_len >= 100:
                partial = parse_partial_json(buf)
                if partial:
                    last_emit_len = len(buf)
                    yield ("partial", {"summary": _coerce_summary(partial, fallback="", clean_preview=True)})
        elif item["type"] == "done":
            final_response = item["response"]

    if final_response is None:
        raise ProviderRequestFailed("The language model did not complete the summary")

    yield (
        "done",
        _finalize_summary_payload(
            final_response.text,
            selected,
            provider=final_response.provider,
            model=final_response.model,
            usage=final_response.usage,
        ),
    )
