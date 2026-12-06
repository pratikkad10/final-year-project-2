from __future__ import annotations

from collections.abc import AsyncIterator
import json
import logging

from app.citations.verify import attribute_supporting_chunks, cited_chunk_ids, strip_preview_markers
from app.core.config import Settings
from app.core.errors import ProviderNotConfigured, ProviderQuotaExhausted, ProviderRequestFailed
from app.providers import build_llm
from app.providers.base import LLMResponse, Usage
from app.rag.extractive import extractive_comparison
from app.rag.prompts import COMPARE_SYSTEM, build_compare_prompt
from app.rag.structured_output import (
    ComparisonOutputSchema,
    complete_structured,
    finalize_or_recover_streamed_output,
    parse_partial_json,
)
from app.retrieval.context import format_context, select_context

logger = logging.getLogger(__name__)


def _prepare_documents(documents: list[dict]) -> tuple[list[dict], list[dict]]:
    prepared = []
    all_chunks: list[dict] = []
    for document in documents:
        selected = select_context(document.get("chunks") or [], max_chunks=24, max_chars=14000)
        prepared.append(
            {
                "id": document.get("id"),
                "title": document.get("title") or "Untitled judgment",
                "chunks": selected,
                "context": format_context(selected),
            }
        )
        all_chunks.extend(selected)
    return prepared, all_chunks


def _coerce_comparison(
    data: dict,
    prepared: list[dict] | None = None,
    *,
    clean_preview: bool = False,
) -> dict:
    clean = strip_preview_markers if clean_preview else (lambda s: s)
    clean_str = lambda v: clean(v.strip()) if isinstance(v, str) else ""
    clean_list = lambda v: [clean(str(item).strip()) for item in v if str(item).strip()] if isinstance(v, list) else []

    raw_cases = data.get("cases") if isinstance(data.get("cases"), list) else []
    if prepared and clean_preview:
        cases = []
        for idx, doc in enumerate(prepared):
            match = next(
                (c for c in raw_cases if isinstance(c, dict) and str(c.get("documentId") or "") == str(doc["id"])),
                raw_cases[idx] if idx < len(raw_cases) and isinstance(raw_cases[idx], dict) else {},
            )
            cases.append(
                {
                    "documentId": str(doc["id"]),
                    "title": clean_str(match.get("title")) or doc["title"],
                    "facts": clean_str(match.get("facts")),
                    "legalIssues": clean_list(match.get("legalIssues")),
                    "arguments": clean_str(match.get("arguments")),
                    "reasoning": clean_str(match.get("reasoning")),
                    "provisions": clean_list(match.get("provisions")),
                    "decision": clean_str(match.get("decision")),
                }
            )
    else:
        cases = raw_cases

    return {
        "cases": cases,
        "similarities": clean_list(data.get("similarities")),
        "differences": clean_list(data.get("differences")),
        "conflicts": clean_list(data.get("conflicts")),
        "conclusion": clean_str(data.get("conclusion")),
    }


def _finalize_comparison_payload(
    comparison_model: ComparisonOutputSchema,
    prepared: list[dict],
    all_chunks: list[dict],
    *,
    provider: str,
    model: str,
    usage: Usage,
) -> dict:
    comparison = comparison_model.to_payload_dict(prepared)
    allowed = {str(chunk.get("id")) for chunk in all_chunks if chunk.get("id")}
    serialized = json.dumps(comparison)
    citations = cited_chunk_ids(serialized, allowed) or attribute_supporting_chunks(
        serialized, all_chunks, max_citations=8
    )

    return {
        "comparison": comparison,
        "citedChunkIds": citations,
        "provider": provider,
        "model": model,
        "usage": usage.as_dict(),
    }


async def generate_comparison(
    documents: list[dict],
    focus: str | None,
    settings: Settings,
) -> dict:
    prepared, all_chunks = _prepare_documents(documents)
    if not all_chunks:
        raise ProviderRequestFailed("No passages were available for comparison")

    if settings.llm_provider == "mock":
        return extractive_comparison(
            [{"id": d["id"], "title": d["title"], "chunks": d["chunks"]} for d in prepared]
        )

    llm = build_llm(settings)
    user_prompt = build_compare_prompt(prepared, focus)
    comparison_model, response = await complete_structured(
        llm,
        system=COMPARE_SYSTEM,
        user=user_prompt,
        schema_cls=ComparisonOutputSchema,
        schema_name="judgment_comparison",
        description="Structured side-by-side comparison of 2 to 4 court judgments.",
        wrapper_keys=("comparison", "data", "result", "output"),
        max_tokens=6000,
        temperature=0.05,
        context_label="comparison",
    )
    return _finalize_comparison_payload(
        comparison_model,
        prepared,
        all_chunks,
        provider=response.provider,
        model=response.model,
        usage=response.usage,
    )


async def stream_comparison_events(
    documents: list[dict],
    focus: str | None,
    settings: Settings,
) -> AsyncIterator[tuple[str, dict]]:
    yield ("stage", {"stage": "preparing", "message": f"Preparing passages across {len(documents)} judgments..."})
    prepared, all_chunks = _prepare_documents(documents)
    if not all_chunks:
        raise ProviderRequestFailed("No passages were available for comparison")

    if settings.llm_provider == "mock":
        yield (
            "done",
            extractive_comparison(
                [{"id": d["id"], "title": d["title"], "chunks": d["chunks"]} for d in prepared]
            ),
        )
        return

    llm = build_llm(settings)
    user_prompt = build_compare_prompt(prepared, focus)
    yield ("stage", {"stage": "generating", "message": "Comparing holdings, issues, and outcomes..."})
    # Emit the initial side-by-side table skeleton immediately so the user sees the layout right away.
    yield ("partial", {"comparison": _coerce_comparison({}, prepared, clean_preview=True)})

    buf = ""
    last_emit_len = 0
    final_response: LLMResponse | None = None
    try:
        async for item in llm.stream_complete(
            COMPARE_SYSTEM,
            user_prompt,
            max_tokens=6000,
            temperature=0.05,
            json_mode=True,
        ):
            if item["type"] == "token":
                buf += str(item["text"])
                if len(buf) - last_emit_len >= 100:
                    partial = parse_partial_json(buf)
                    if partial:
                        last_emit_len = len(buf)
                        yield ("partial", {"comparison": _coerce_comparison(partial, prepared, clean_preview=True)})
            elif item["type"] == "done":
                final_response = item["response"]
    except (ProviderQuotaExhausted, ProviderNotConfigured):
        raise
    except ProviderRequestFailed as exc:
        logger.warning("Streaming comparison interrupted, falling back to structured completion: %s", exc)
        yield ("stage", {"stage": "validating", "message": "Finalizing structured comparison output..."})

    comparison_model, resolved_response = await finalize_or_recover_streamed_output(
        llm,
        streamed_response=final_response,
        system=COMPARE_SYSTEM,
        user=user_prompt,
        schema_cls=ComparisonOutputSchema,
        schema_name="judgment_comparison",
        description="Structured side-by-side comparison of 2 to 4 court judgments.",
        wrapper_keys=("comparison", "data", "result", "output"),
        max_tokens=6000,
        temperature=0.05,
        context_label="comparison",
    )

    yield (
        "done",
        _finalize_comparison_payload(
            comparison_model,
            prepared,
            all_chunks,
            provider=resolved_response.provider,
            model=resolved_response.model,
            usage=resolved_response.usage,
        ),
    )
