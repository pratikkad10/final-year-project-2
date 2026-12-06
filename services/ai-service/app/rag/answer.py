from __future__ import annotations

from collections.abc import AsyncIterator
import re

from app.citations.verify import (
    attribute_supporting_chunks,
    cited_chunk_ids,
    strip_preview_markers,
)
from app.core.config import Settings
from app.providers import build_llm
from app.providers.base import Usage
from app.rag.extractive import extractive_answer
from app.rag.prompts import (
    ANSWER_SYSTEM,
    REWRITE_QUERY_SYSTEM,
    build_answer_prompt,
    build_rewrite_prompt,
)
from app.rag.structured_output import (
    QueryRewriteOutputSchema,
    complete_structured,
    strip_reasoning_tags,
)
from app.retrieval.context import format_context, select_context

INSUFFICIENT_PREFIX_RE = re.compile(
    r"^\s*(?:\*{0,2})INSUFFICIENT_EVIDENCE(?:\*{0,2})\s*[:\-]?\s*",
    re.IGNORECASE,
)
DEFAULT_NO_EVIDENCE_MESSAGE = (
    "I cannot answer this because the retrieved judgment passages do not address your question. "
    "I only answer questions grounded in your uploaded legal judgments."
)
NO_CHUNKS_MESSAGE = (
    "I cannot answer this because no relevant passages were found in your uploaded judgments. "
    "This assistant only answers questions grounded in your legal judgment library."
)


def _quality(chunk_count: int, citation_count: int) -> str:
    if citation_count >= 3 and chunk_count >= 3:
        return "strong"
    if citation_count >= 1:
        return "moderate"
    return "weak"


def finalize_answer_payload(
    raw_text: str,
    selected: list[dict],
    *,
    provider: str,
    model: str,
    usage: Usage,
) -> dict:
    raw = strip_reasoning_tags(raw_text or "", strip_unclosed=True).strip()
    is_refusal = bool(INSUFFICIENT_PREFIX_RE.match(raw))
    text = INSUFFICIENT_PREFIX_RE.sub("", raw).strip()

    if is_refusal or not text:
        return {
            "answer": text or DEFAULT_NO_EVIDENCE_MESSAGE,
            "citedChunkIds": [],
            "insufficientEvidence": True,
            "evidenceQuality": "insufficient",
            "provider": provider,
            "model": model,
            "usage": usage.as_dict(),
        }

    allowed = {str(chunk.get("id")) for chunk in selected if chunk.get("id")}
    citations = cited_chunk_ids(text, allowed)
    if not citations and text:
        citations = attribute_supporting_chunks(text, selected, max_citations=5)

    return {
        "answer": text,
        "citedChunkIds": citations,
        "insufficientEvidence": False,
        "evidenceQuality": _quality(len(selected), len(citations)),
        "provider": provider,
        "model": model,
        "usage": usage.as_dict(),
    }


def _empty_evidence_result() -> dict:
    return {
        "answer": NO_CHUNKS_MESSAGE,
        "citedChunkIds": [],
        "insufficientEvidence": True,
        "evidenceQuality": "insufficient",
        "provider": "none",
        "model": "none",
        "usage": {"promptTokens": 0, "completionTokens": 0, "totalTokens": 0},
    }


def _effective_max_chunks(chunks: list[dict], settings: Settings, mode: str) -> int:
    if mode != "multi":
        return settings.ai_max_context_chunks
    doc_ids = {str(c.get("documentId")) for c in chunks if c.get("documentId")}
    return max(settings.ai_max_context_chunks, min(20, max(16, len(doc_ids) * 5)))


async def generate_answer(
    question: str,
    chunks: list[dict],
    conversation: list[dict] | None,
    settings: Settings,
    *,
    mode: str = "library",
) -> dict:
    max_chunks = _effective_max_chunks(chunks, settings, mode)
    selected = select_context(chunks, max_chunks=max_chunks, mode=mode)
    if not selected:
        return _empty_evidence_result()

    if settings.llm_provider == "mock":
        return extractive_answer(question, selected)

    llm = build_llm(settings)
    context = format_context(selected)
    response = await llm.complete(
        ANSWER_SYSTEM,
        build_answer_prompt(question, context, conversation, mode=mode),
        max_tokens=2000,
        temperature=0.1,
    )
    return finalize_answer_payload(
        response.text,
        selected,
        provider=response.provider,
        model=response.model,
        usage=response.usage,
    )


async def stream_answer_events(
    question: str,
    chunks: list[dict],
    conversation: list[dict] | None,
    settings: Settings,
    *,
    mode: str = "library",
) -> AsyncIterator[tuple[str, dict]]:
    max_chunks = _effective_max_chunks(chunks, settings, mode)
    selected = select_context(chunks, max_chunks=max_chunks, mode=mode)
    if not selected:
        yield ("done", _empty_evidence_result())
        return

    if settings.llm_provider == "mock":
        result = extractive_answer(question, selected)
        preview = strip_preview_markers(result.get("answer", ""))
        for idx in range(0, len(preview), 24):
            yield ("token", {"text": preview[idx : idx + 24]})
        yield ("done", result)
        return

    llm = build_llm(settings)
    context = format_context(selected)
    user_prompt = build_answer_prompt(question, context, conversation, mode=mode)

    prefix_resolved = False
    prefix_buf = ""
    marker_buf = ""
    think_buf = ""
    in_think = False
    final_response = None

    def filter_thinking_tokens(chunk_text: str, *, force: bool = False) -> str:
        nonlocal think_buf, in_think
        think_buf += chunk_text
        output_parts: list[str] = []
        while think_buf:
            if in_think:
                end_match = re.search(r"</(?:think|thinking|reasoning)>", think_buf, re.IGNORECASE)
                if not end_match:
                    if not force:
                        think_buf = think_buf[-20:]
                    else:
                        think_buf = ""
                    break
                think_buf = think_buf[end_match.end() :]
                in_think = False
            else:
                start_match = re.search(r"<(?:think|thinking|reasoning)\b[^>]*>", think_buf, re.IGNORECASE)
                if start_match:
                    output_parts.append(think_buf[: start_match.start()])
                    think_buf = think_buf[start_match.end() :]
                    in_think = True
                    continue
                if not force:
                    lt_idx = think_buf.rfind("<")
                    if lt_idx != -1 and len(think_buf) - lt_idx < 24:
                        output_parts.append(think_buf[:lt_idx])
                        think_buf = think_buf[lt_idx:]
                        break
                output_parts.append(think_buf)
                think_buf = ""
                break
        return "".join(output_parts)

    def flush_preview(chunk_text: str, *, force: bool = False) -> str:
        nonlocal marker_buf
        marker_buf += chunk_text
        if not force:
            # Hold back any incomplete [[chunk:...]] or [chunk:...] marker across token chunks.
            open_idx = marker_buf.rfind("[")
            if open_idx != -1 and "]" not in marker_buf[open_idx:] and len(marker_buf) - open_idx <= 80:
                ready = marker_buf[:open_idx]
                marker_buf = marker_buf[open_idx:]
            else:
                ready = marker_buf
                marker_buf = ""
        else:
            ready = marker_buf
            marker_buf = ""
        if not ready:
            return ""
        return strip_preview_markers(ready)

    async for item in llm.stream_complete(
        ANSWER_SYSTEM,
        user_prompt,
        max_tokens=2000,
        temperature=0.1,
    ):
        if item["type"] == "token":
            piece = filter_thinking_tokens(str(item["text"]))
            if not piece:
                continue
            if not prefix_resolved:
                prefix_buf += piece
                if len(prefix_buf.lstrip()) < 26 and "\n" not in prefix_buf:
                    continue
                prefix_resolved = True
                cleaned_prefix = INSUFFICIENT_PREFIX_RE.sub("", prefix_buf)
                preview = flush_preview(cleaned_prefix)
                if preview:
                    yield ("token", {"text": preview})
            else:
                preview = flush_preview(piece)
                if preview:
                    yield ("token", {"text": preview})
        elif item["type"] == "done":
            final_response = item["response"]

    tail_visible = filter_thinking_tokens("", force=True)
    if tail_visible:
        if not prefix_resolved:
            prefix_buf += tail_visible
        else:
            preview = flush_preview(tail_visible)
            if preview:
                yield ("token", {"text": preview})

    if not prefix_resolved and prefix_buf:
        cleaned_prefix = INSUFFICIENT_PREFIX_RE.sub("", prefix_buf)
        if not cleaned_prefix.strip():
            cleaned_prefix = DEFAULT_NO_EVIDENCE_MESSAGE
        preview = flush_preview(cleaned_prefix, force=True)
        if preview:
            yield ("token", {"text": preview})
    elif marker_buf:
        preview = flush_preview("", force=True)
        if preview:
            yield ("token", {"text": preview})

    if final_response is None:
        yield ("done", _empty_evidence_result())
        return

    yield (
        "done",
        finalize_answer_payload(
            final_response.text,
            selected,
            provider=final_response.provider,
            model=final_response.model,
            usage=final_response.usage,
        ),
    )


async def rewrite_query(
    question: str,
    conversation: list[dict] | None,
    settings: Settings,
) -> str:
    clean_question = question.strip()
    if not clean_question or not conversation or settings.llm_provider in ("mock", "none"):
        return clean_question
    try:
        llm = build_llm(settings)
        parsed, _ = await complete_structured(
            llm,
            system=REWRITE_QUERY_SYSTEM,
            user=build_rewrite_prompt(clean_question, conversation),
            schema_cls=QueryRewriteOutputSchema,
            schema_name="query_rewrite",
            description="Standalone search query rewritten from conversational follow-up context.",
            wrapper_keys=("data", "result", "output"),
            max_tokens=160,
            temperature=0.0,
            context_label="query rewrite",
        )
        rewritten = parsed.rewrittenQuery.strip()
        if 2 <= len(rewritten) <= 400:
            return rewritten
    except Exception:  # noqa: BLE001 - query rewrite must never break retrieval
        pass
    return clean_question
