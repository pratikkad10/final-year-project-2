from __future__ import annotations

import re

from app.citations.verify import cited_chunk_ids
from app.core.config import Settings
from app.providers import build_llm
from app.rag.extractive import extractive_answer
from app.rag.prompts import ANSWER_SYSTEM, build_answer_prompt
from app.retrieval.context import format_context, select_context


def _quality(chunk_count: int, citation_count: int) -> str:
    if citation_count == 0:
        return "insufficient"
    if citation_count >= 3 and chunk_count >= 3:
        return "strong"
    if citation_count >= 1:
        return "moderate"
    return "weak"


async def generate_answer(
    question: str,
    chunks: list[dict],
    conversation: list[dict] | None,
    settings: Settings,
) -> dict:
    selected = select_context(chunks, max_chunks=settings.ai_max_context_chunks)
    if not selected:
        return {
            "answer": (
                "I could not find supporting passages in the provided judgments, so I cannot answer this question. "
                "No case details have been invented."
            ),
            "citedChunkIds": [],
            "insufficientEvidence": True,
            "evidenceQuality": "insufficient",
            "provider": "none",
            "model": "none",
            "usage": {"promptTokens": 0, "completionTokens": 0, "totalTokens": 0},
        }

    if settings.llm_provider == "mock":
        return extractive_answer(question, selected)

    llm = build_llm(settings)
    context = format_context(selected)
    response = await llm.complete(
        ANSWER_SYSTEM,
        build_answer_prompt(question, context, conversation),
        max_tokens=2000,
        temperature=0.1,
    )

    text = response.text.strip()
    allowed = {str(chunk.get("id")) for chunk in selected if chunk.get("id")}
    citations = cited_chunk_ids(text, allowed)
    insufficient = bool(re.match(r"^\s*INSUFFICIENT_EVIDENCE", text, re.IGNORECASE)) or (
        len(citations) == 0 and "insufficient" in text.lower()
    )
    if insufficient and not citations:
        text = re.sub(r"^\s*INSUFFICIENT_EVIDENCE\s*[:\-]?\s*", "", text, flags=re.IGNORECASE).strip()

    return {
        "answer": text,
        "citedChunkIds": citations,
        "insufficientEvidence": insufficient,
        "evidenceQuality": "insufficient" if insufficient and not citations else _quality(len(selected), len(citations)),
        "provider": response.provider,
        "model": response.model,
        "usage": response.usage.as_dict(),
    }
