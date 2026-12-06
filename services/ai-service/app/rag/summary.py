from __future__ import annotations

from collections.abc import AsyncIterator
import json
import logging

from app.citations.verify import attribute_supporting_chunks, cited_chunk_ids
from app.core.config import Settings
from app.core.errors import ProviderNotConfigured, ProviderQuotaExhausted, ProviderRequestFailed
from app.providers import build_llm
from app.providers.base import LLMResponse, Usage
from app.rag.extractive import extractive_summary
from app.rag.prompts import SUMMARY_SYSTEM, build_summary_prompt
from app.rag.structured_output import (
    SummaryOutputSchema,
    complete_structured,
    finalize_or_recover_streamed_output,
    parse_partial_json,
    parse_structured_output,
)
from app.retrieval.context import format_context, select_context

logger = logging.getLogger(__name__)

REQUIRED_STRING_FIELDS = ["caseOverview", "parties", "facts", "arguments", "reasoning", "decision"]
REQUIRED_LIST_FIELDS = ["legalIssues", "provisions", "observations"]


def parse_json_object(text: str) -> dict:
    """Backward-compatible helper delegating to the hardened structured output parser."""
    parsed = parse_structured_output(text, SummaryOutputSchema, context_label="summary")
    return parsed.model_dump()


def _coerce_summary(data: dict, *, fallback: str = "Not established in the available passages.", clean_preview: bool = False) -> dict:
    try:
        validated = SummaryOutputSchema.model_validate(data)
        return validated.to_payload_dict(fallback=fallback, clean_preview=clean_preview)
    except Exception:  # noqa: BLE001 - partial previews may not have substantive fields yet
        fallback_schema = SummaryOutputSchema.model_construct(**{k: v for k, v in data.items() if k in (*REQUIRED_STRING_FIELDS, *REQUIRED_LIST_FIELDS)})
        out: dict = {}
        for field in REQUIRED_STRING_FIELDS:
            val = getattr(fallback_schema, field, None)
            out[field] = val.strip() if isinstance(val, str) and val.strip() else fallback
        for field in REQUIRED_LIST_FIELDS:
            val = getattr(fallback_schema, field, None)
            out[field] = [str(item).strip() for item in val if str(item).strip()][:20] if isinstance(val, list) else []
        return out


def _finalize_summary_payload(
    summary_model: SummaryOutputSchema,
    selected: list[dict],
    *,
    provider: str,
    model: str,
    usage: Usage,
) -> dict:
    summary = summary_model.to_payload_dict()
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
    user_prompt = build_summary_prompt(title, format_context(selected))
    summary_model, response = await complete_structured(
        llm,
        system=SUMMARY_SYSTEM,
        user=user_prompt,
        schema_cls=SummaryOutputSchema,
        schema_name="judgment_summary",
        description="Structured summary of an Indian court judgment grounded in cited passages.",
        wrapper_keys=("summary", "data", "result", "output"),
        max_tokens=4096,
        temperature=0.05,
        context_label="summary",
    )
    return _finalize_summary_payload(
        summary_model,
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
    user_prompt = build_summary_prompt(title, format_context(selected))
    yield ("stage", {"stage": "generating", "message": "Streaming structured judgment summary..."})

    buf = ""
    last_emit_len = 0
    final_response: LLMResponse | None = None
    try:
        async for item in llm.stream_complete(
            SUMMARY_SYSTEM,
            user_prompt,
            max_tokens=4096,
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
    except (ProviderQuotaExhausted, ProviderNotConfigured):
        raise
    except ProviderRequestFailed as exc:
        logger.warning("Streaming summary interrupted, falling back to structured completion: %s", exc)
        yield ("stage", {"stage": "validating", "message": "Finalizing structured summary..."})

    summary_model, resolved_response = await finalize_or_recover_streamed_output(
        llm,
        streamed_response=final_response,
        system=SUMMARY_SYSTEM,
        user=user_prompt,
        schema_cls=SummaryOutputSchema,
        schema_name="judgment_summary",
        description="Structured summary of an Indian court judgment grounded in cited passages.",
        wrapper_keys=("summary", "data", "result", "output"),
        max_tokens=4096,
        temperature=0.05,
        context_label="summary",
    )

    yield (
        "done",
        _finalize_summary_payload(
            summary_model,
            selected,
            provider=resolved_response.provider,
            model=resolved_response.model,
            usage=resolved_response.usage,
        ),
    )
