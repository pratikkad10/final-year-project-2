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


def select_context(chunks: list[dict], *, max_chunks: int = 12, max_chars: int = MAX_CONTEXT_CHARS) -> list[dict]:
    selected: list[dict] = []
    seen: set[str] = set()
    total = 0

    for chunk in chunks:
        text = (chunk.get("text") or "").strip()
        if not text:
            continue
        key = _dedupe_key(text)
        if key in seen:
            continue
        if len(selected) >= max_chunks:
            break
        if total + len(text) > max_chars:
            remaining = max_chars - total
            if remaining < 400:
                break
            text = text[:remaining]
        seen.add(key)
        selected.append({**chunk, "text": text})
        total += len(text)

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
