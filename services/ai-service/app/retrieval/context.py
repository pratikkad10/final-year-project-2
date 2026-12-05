"""Context construction for grounded generation.

Chunks have already been authorised and retrieved by the backend. This module
removes duplicates, enforces a character budget and labels every passage with
the identifiers the model is allowed to cite.
"""

from __future__ import annotations

import hashlib
import re

MAX_CONTEXT_CHARS = 26000


def _dedupe_key(text: str) -> str:
    normalized = re.sub(r"\s+", " ", text.lower()).strip()
    return hashlib.sha256(normalized.encode("utf-8")).hexdigest()[:32]


def select_context(
    chunks: list[dict],
    *,
    max_chunks: int = 12,
    max_chars: int = MAX_CONTEXT_CHARS,
    mode: str = "library",
) -> list[dict]:
    deduped: list[dict] = []
    seen: set[str] = set()
    for chunk in chunks:
        text = (chunk.get("text") or "").strip()
        if not text:
            continue
        key = _dedupe_key(text)
        if key in seen:
            continue
        seen.add(key)
        deduped.append({**chunk, "text": text})

    if not deduped:
        return []

    doc_buckets: dict[str, list[dict]] = {}
    for chunk in deduped:
        doc_key = str(chunk.get("documentId") or "unknown")
        doc_buckets.setdefault(doc_key, []).append(chunk)

    if mode == "multi" and len(doc_buckets) > 1:
        # Interleave round-robin so every selected judgment gets fair context budget.
        ordered_candidates: list[dict] = []
        queues = list(doc_buckets.values())
        cursor = 0
        while len(ordered_candidates) < max_chunks and any(cursor < len(q) for q in queues):
            for q in queues:
                if len(ordered_candidates) >= max_chunks:
                    break
                if cursor < len(q):
                    ordered_candidates.append(q[cursor])
            cursor += 1
    else:
        ordered_candidates = deduped

    selected: list[dict] = []
    total = 0
    for chunk in ordered_candidates:
        if len(selected) >= max_chunks:
            break
        text = chunk["text"]
        if total + len(text) > max_chars:
            remaining = max_chars - total
            if remaining < 400:
                break
            text = text[:remaining]
        selected.append({**chunk, "text": text})
        total += len(text)

    if mode == "multi" and len(doc_buckets) > 1:
        # Group by document and order by page/chunkIndex so the LLM reads each judgment coherently.
        doc_order = list(doc_buckets.keys())
        rank_map = {doc_id: idx for idx, doc_id in enumerate(doc_order)}
        selected.sort(
            key=lambda c: (
                rank_map.get(str(c.get("documentId") or "unknown"), 0),
                int(c.get("pageNumber") or 0),
                int(c.get("chunkIndex") or 0),
            )
        )

    return selected


def format_context(chunks: list[dict]) -> str:
    blocks: list[str] = []
    for chunk in chunks:
        meta_parts = [f'Title: "{chunk.get("documentTitle", "Untitled")}"']
        if chunk.get("court"):
            meta_parts.append(f'Court: {chunk["court"]}')
        if chunk.get("caseNumber"):
            meta_parts.append(f'Case: {chunk["caseNumber"]}')
        if chunk.get("decisionDate"):
            meta_parts.append(f'Date: {str(chunk["decisionDate"])[:10]}')
        page = chunk.get("pageNumber")
        if page is not None:
            meta_parts.append(f"Page {page}")
        para = chunk.get("paragraphNumber")
        if para:
            meta_parts.append(f"Paragraph {para}")
        header = f'[CHUNK id="{chunk.get("id")}"] ' + " | ".join(meta_parts)
        blocks.append(f"{header}\n{chunk.get('text', '').strip()}")
    return "\n\n---\n\n".join(blocks)
