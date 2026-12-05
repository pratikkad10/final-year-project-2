from __future__ import annotations

import json
import re

from app.citations.verify import attribute_supporting_chunks, cited_chunk_ids
from app.core.config import Settings
from app.core.errors import ProviderRequestFailed
from app.providers import build_llm
from app.rag.extractive import extractive_summary
from app.rag.prompts import SUMMARY_SYSTEM, build_summary_prompt
from app.retrieval.context import format_context, select_context

REQUIRED_STRING_FIELDS = ["caseOverview", "parties", "facts", "arguments", "reasoning", "decision"]
REQUIRED_LIST_FIELDS = ["legalIssues", "provisions", "observations"]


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


def _coerce_summary(data: dict) -> dict:
    summary: dict = {}
    for field in REQUIRED_STRING_FIELDS:
        value = data.get(field)
        summary[field] = value.strip() if isinstance(value, str) else "Not established in the available passages."
    for field in REQUIRED_LIST_FIELDS:
        value = data.get(field)
        if isinstance(value, list):
            summary[field] = [str(item).strip() for item in value if str(item).strip()][:20]
        elif isinstance(value, str) and value.strip():
            summary[field] = [value.strip()]
        else:
            summary[field] = []
    return summary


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
    data = parse_json_object(response.text)
    summary = _coerce_summary(data)
    allowed = {str(chunk.get("id")) for chunk in selected if chunk.get("id")}
    serialized = json.dumps(summary)
    citations = cited_chunk_ids(serialized, allowed) or attribute_supporting_chunks(
        serialized, selected, max_citations=6
    )

    return {
        "summary": summary,
        "citedChunkIds": citations,
        "provider": response.provider,
        "model": response.model,
        "usage": response.usage.as_dict(),
    }
