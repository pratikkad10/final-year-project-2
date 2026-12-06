from __future__ import annotations

import json
import logging
import time

from fastapi import APIRouter, Depends, File, Form, UploadFile
from fastapi.responses import StreamingResponse

from app.analysis.service import entities_response, metadata_response, timeline_response
from app.chunking.paragraph import chunk_pages
from app.core.config import get_settings
from app.core.errors import ProviderRequestFailed, ServiceError
from app.core.security import require_internal_key
from app.ingestion.pdf import extract_pdf
from app.providers import build_embeddings, provider_status
from app.providers import build_llm
from app.rag.answer import generate_answer, rewrite_query, stream_answer_events
from app.rag.compare import generate_comparison, stream_comparison_events
from app.rag.structured_output import strip_reasoning_tags
from app.rag.summary import generate_summary, stream_summary_events
from app.schemas.requests import (
    AnswerRequest,
    ChunkRequest,
    ChunksRequest,
    CompareRequest,
    EmbedRequest,
    MetadataRequest,
    ProviderTestRequest,
    RewriteQueryRequest,
    SummaryRequest,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/internal", dependencies=[Depends(require_internal_key)])


def _sse(event: str, data: dict) -> str:
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


@router.get("/providers")
async def providers() -> dict:
    return provider_status(get_settings())


@router.post("/providers/test")
async def test_provider(payload: ProviderTestRequest) -> dict:
    settings = get_settings()
    started = time.perf_counter()
    if payload.kind == "llm":
        llm = build_llm(settings)
        if settings.llm_provider == "mock":
            return {
                "ok": True,
                "message": "Development provider is active. No generative model is configured.",
                "latencyMs": int((time.perf_counter() - started) * 1000),
            }
        response = await llm.complete("Reply with the single word OK.", "Connectivity test.", max_tokens=20)
        cleaned_reply = strip_reasoning_tags(response.text, strip_unclosed=True)
        return {
            "ok": bool(cleaned_reply.strip()),
            "message": f"{response.provider} responded using {response.model}",
            "latencyMs": int((time.perf_counter() - started) * 1000),
        }

    embeddings = build_embeddings(settings)
    batch = await embeddings.embed(["legal research connectivity test"])
    if not batch.vectors or len(batch.vectors[0]) != settings.embedding_dimensions:
        raise ProviderRequestFailed("The embedding provider returned an unexpected vector size")
    return {
        "ok": True,
        "message": f"{batch.provider} returned {batch.dimensions}-dimension vectors using {batch.model}",
        "latencyMs": int((time.perf_counter() - started) * 1000),
    }


@router.post("/extract")
async def extract(file: UploadFile = File(...), skip_ocr: bool = Form(default=False)) -> dict:
    data = await file.read()
    outcome = extract_pdf(data, skip_ocr=skip_ocr)
    return {
        "pageCount": outcome.page_count,
        "pages": [
            {
                "pageNumber": page.page_number,
                "text": page.text,
                "charCount": page.char_count,
                "needsOcr": page.needs_ocr,
            }
            for page in outcome.pages
        ],
        "scanned": outcome.scanned,
        "encrypted": outcome.encrypted,
        "provider": outcome.provider,
        "warnings": outcome.warnings,
        "metadataGuesses": outcome.metadata_guesses,
    }


@router.post("/extract/metadata")
async def extract_metadata_endpoint(payload: MetadataRequest) -> dict:
    return metadata_response(payload.text)


@router.post("/extract/entities")
async def extract_entities_endpoint(payload: ChunksRequest) -> dict:
    return entities_response(payload.chunks)


@router.post("/extract/timeline")
async def extract_timeline_endpoint(payload: ChunksRequest) -> dict:
    return timeline_response(payload.chunks)


@router.post("/chunk")
async def chunk(payload: ChunkRequest) -> dict:
    pages = [{"pageNumber": page.pageNumber, "text": page.text} for page in payload.pages]
    chunks = chunk_pages(pages, chunk_size=payload.chunk_size, overlap=payload.overlap)
    return {
        "chunks": [c.as_dict() for c in chunks],
        "strategy": "paragraph-aware, page-bounded, sentence fallback",
    }


@router.post("/embed")
async def embed(payload: EmbedRequest) -> dict:
    settings = get_settings()
    provider = build_embeddings(settings)
    batch = await provider.embed(payload.texts)
    if batch.dimensions != 1536:
        raise ProviderRequestFailed(
            f"Embedding model returned {batch.dimensions} dimensions; the vector index requires 1536"
        )
    return {
        "vectors": batch.vectors,
        "model": batch.model,
        "dimensions": batch.dimensions,
        "usage": batch.usage.as_dict(),
        "provider": batch.provider,
    }


@router.post("/rag/answer")
async def answer(payload: AnswerRequest) -> dict:
    settings = get_settings()
    return await generate_answer(
        payload.question,
        payload.chunks,
        [turn.model_dump() for turn in payload.conversation],
        settings,
        mode=payload.mode,
    )


@router.post("/rag/rewrite-query")
async def rewrite_query_endpoint(payload: RewriteQueryRequest) -> dict:
    settings = get_settings()
    rewritten = await rewrite_query(
        payload.question,
        [turn.model_dump() for turn in payload.conversation],
        settings,
    )
    return {"rewrittenQuery": rewritten}


@router.post("/rag/summary")
async def summary(payload: SummaryRequest) -> dict:
    settings = get_settings()
    return await generate_summary(payload.document_title, payload.chunks, settings)


@router.post("/rag/compare")
async def compare(payload: CompareRequest) -> dict:
    settings = get_settings()
    return await generate_comparison(
        [document.model_dump() for document in payload.documents],
        payload.focus,
        settings,
    )


def _sse_response(events) -> StreamingResponse:
    async def generator():
        try:
            async for event_name, event_data in events:
                yield _sse(event_name, event_data)
        except ServiceError as exc:
            logger.warning("Streaming failed: %s", exc.message)
            yield _sse("error", {"message": exc.message, "code": exc.code})
        except Exception as exc:  # noqa: BLE001 - surface a safe error to the backend
            logger.exception("Unexpected streaming error")
            yield _sse("error", {"message": "The AI service failed while generating the response"})

    return StreamingResponse(
        generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.post("/rag/summary/stream")
async def summary_stream(payload: SummaryRequest) -> StreamingResponse:
    settings = get_settings()
    return _sse_response(stream_summary_events(payload.document_title, payload.chunks, settings))


@router.post("/rag/compare/stream")
async def compare_stream(payload: CompareRequest) -> StreamingResponse:
    settings = get_settings()
    return _sse_response(
        stream_comparison_events(
            [document.model_dump() for document in payload.documents],
            payload.focus,
            settings,
        )
    )


@router.post("/rag/stream")
async def stream(payload: AnswerRequest) -> StreamingResponse:
    settings = get_settings()
    return _sse_response(
        stream_answer_events(
            payload.question,
            payload.chunks,
            [turn.model_dump() for turn in payload.conversation],
            settings,
            mode=payload.mode,
        )
    )
