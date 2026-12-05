from __future__ import annotations

from collections.abc import AsyncIterator
import json

from app.citations.verify import attribute_supporting_chunks, cited_chunk_ids, strip_preview_markers
from app.core.config import Settings
from app.core.errors import ProviderRequestFailed
from app.providers import build_llm
from app.providers.base import Usage
from app.rag.extractive import extractive_comparison
from app.rag.prompts import COMPARE_SYSTEM, build_compare_prompt
from app.rag.summary import parse_json_object, parse_partial_json
from app.retrieval.context import format_context, select_context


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
    raw_text: str,
    all_chunks: list[dict],
    *,
    provider: str,
    model: str,
    usage: Usage,
) -> dict:
    data = parse_json_object(raw_text)
    comparison = _coerce_comparison(data)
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
    response = await llm.complete(
        COMPARE_SYSTEM,
        build_compare_prompt(prepared, focus),
        max_tokens=3200,
        temperature=0.05,
        json_mode=True,
    )
    return _finalize_comparison_payload(
        response.text,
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
    yield ("stage", {"stage": "generating", "message": "Comparing holdings, issues, and outcomes..."})
    # Emit the initial side-by-side table skeleton immediately so the user sees the layout right away.
    yield ("partial", {"comparison": _coerce_comparison({}, prepared, clean_preview=True)})

    buf = ""
    last_emit_len = 0
    final_response = None
    async for item in llm.stream_complete(
        COMPARE_SYSTEM,
        build_compare_prompt(prepared, focus),
        max_tokens=3200,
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

    if final_response is None:
        raise ProviderRequestFailed("The language model did not complete the comparison")

    yield (
        "done",
        _finalize_comparison_payload(
            final_response.text,
            all_chunks,
            provider=final_response.provider,
            model=final_response.model,
            usage=final_response.usage,
        ),
    )
