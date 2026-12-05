from __future__ import annotations

import json

from app.citations.verify import attribute_supporting_chunks, cited_chunk_ids
from app.core.config import Settings
from app.core.errors import ProviderRequestFailed
from app.providers import build_llm
from app.rag.extractive import extractive_comparison
from app.rag.prompts import COMPARE_SYSTEM, build_compare_prompt
from app.rag.summary import parse_json_object
from app.retrieval.context import format_context, select_context


async def generate_comparison(
    documents: list[dict],
    focus: str | None,
    settings: Settings,
) -> dict:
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
    data = parse_json_object(response.text)
    comparison = {
        "cases": data.get("cases") if isinstance(data.get("cases"), list) else [],
        "similarities": data.get("similarities") if isinstance(data.get("similarities"), list) else [],
        "differences": data.get("differences") if isinstance(data.get("differences"), list) else [],
        "conflicts": data.get("conflicts") if isinstance(data.get("conflicts"), list) else [],
        "conclusion": data.get("conclusion") if isinstance(data.get("conclusion"), str) else "",
    }
    allowed = {str(chunk.get("id")) for chunk in all_chunks if chunk.get("id")}
    serialized = json.dumps(comparison)
    citations = cited_chunk_ids(serialized, allowed) or attribute_supporting_chunks(
        serialized, all_chunks, max_citations=8
    )

    return {
        "comparison": comparison,
        "citedChunkIds": citations,
        "provider": response.provider,
        "model": response.model,
        "usage": response.usage.as_dict(),
    }
