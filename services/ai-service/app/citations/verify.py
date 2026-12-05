"""Defensive citation checks inside the AI service.

The backend performs the authoritative verification against the database.
This module ensures the service never emits an identifier it was not given.
"""

from __future__ import annotations

import re

MARKER_RE = re.compile(
    r"\[\[(?:(?:chunk|cite)\s*:\s*)?([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})\s*\]\]"
    r"|\[(?:chunk|cite)\s*:\s*([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})\s*\]",
    re.IGNORECASE,
)
MARKER_LIKE_RE = re.compile(r"\[\[(?:(?:chunk|cite)\s*:\s*)?([^\]]*)\]\]", re.IGNORECASE)
UUID_RE = re.compile(r"\b([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})\b")
PAGE_REF_RE = re.compile(r"\bpages?\s+(\d{1,4})\b|\bp\.?\s*(\d{1,4})\b", re.IGNORECASE)
TOKEN_RE = re.compile(r"[a-z0-9]{3,}", re.IGNORECASE)

_STOPWORDS = frozenset(
    {
        "the", "and", "for", "with", "that", "this", "from", "were", "been", "have",
        "has", "had", "was", "are", "not", "but", "his", "her", "their", "which",
        "there", "what", "when", "where", "who", "how", "will", "would", "could",
        "should", "into", "onto", "upon", "under", "over", "between", "against",
        "about", "page", "pages", "direct", "answer", "key", "reasoning", "details",
        "sources", "judgment", "judgments", "court", "case", "plaintiff", "defendant",
        "appellant", "respondent", "petitioner", "order", "section", "sections",
        "act", "held", "noted", "stated", "observed", "established", "available",
        "passages", "provided", "facts", "arguments", "decision", "overview",
        "parties", "provisions", "issues", "observations",
    }
)


def _content_tokens(text: str) -> set[str]:
    return {t.lower() for t in TOKEN_RE.findall(text or "") if t.lower() not in _STOPWORDS}


def allowed_chunk_ids(chunks: list[dict]) -> set[str]:
    return {str(chunk.get("id")) for chunk in chunks if chunk.get("id")}


def cited_chunk_ids(text: str, allowed: set[str]) -> list[str]:
    lowered = {a.lower() for a in allowed}
    ids: list[str] = []
    source = text or ""
    for match in MARKER_RE.finditer(source):
        identifier = (match.group(1) or match.group(2) or "").lower()
        if identifier in lowered and identifier not in ids:
            ids.append(identifier)
    for match in UUID_RE.finditer(source):
        identifier = match.group(1).lower()
        if identifier in lowered and identifier not in ids:
            ids.append(identifier)
    return ids


def strip_unknown_markers(text: str, allowed: set[str]) -> str:
    lowered = {a.lower() for a in allowed}

    def replace(match: re.Match[str]) -> str:
        # This pattern also catches malformed identifiers, which can never be
        # verified and must be removed rather than shown to the reader.
        return match.group(0) if match.group(1).strip().lower() in lowered else ""

    return MARKER_LIKE_RE.sub(replace, text or "")


def strip_preview_markers(text: str) -> str:
    """Remove raw citation markers and UUIDs from progressive stream tokens."""
    cleaned = MARKER_LIKE_RE.sub("", text or "")
    cleaned = re.sub(r"\[(?:chunk|cite)\s*:[^\]]*\]", "", cleaned, flags=re.IGNORECASE)
    cleaned = UUID_RE.sub("", cleaned)
    cleaned = re.sub(r"\(\s*\)|\[\s*\]", "", cleaned)
    cleaned = re.sub(r"[ \t]{2,}", " ", cleaned)
    cleaned = re.sub(r"\s+([.,;:!?])", r"\1", cleaned)
    return cleaned


def attribute_supporting_chunks(text: str, chunks: list[dict], max_citations: int = 5) -> list[str]:
    """Match retrieved passages that genuinely support generated text when explicit markers are absent."""
    if not text or not chunks:
        return []

    answer_tokens = _content_tokens(text)
    mentioned_pages: set[int] = set()
    for match in PAGE_REF_RE.finditer(text):
        num = match.group(1) or match.group(2)
        if num:
            mentioned_pages.add(int(num))

    if not answer_tokens and not mentioned_pages:
        return []

    min_overlap = 1 if len(answer_tokens) <= 6 else 2
    scored: list[tuple[float, str]] = []
    total_chunks = len(chunks)

    for index, chunk in enumerate(chunks):
        raw_id = chunk.get("id")
        if not raw_id:
            continue
        chunk_id = str(raw_id).lower()
        chunk_tokens = _content_tokens(str(chunk.get("text") or ""))
        overlap = len(answer_tokens & chunk_tokens)
        page_num = chunk.get("pageNumber")
        page_hit = isinstance(page_num, int) and page_num in mentioned_pages

        if overlap < min_overlap and not (page_hit and (overlap >= 1 or not answer_tokens)):
            continue

        score = float(overlap) + (4.0 if page_hit else 0.0) + max(0.0, (total_chunks - index) * 0.01)
        scored.append((score, chunk_id))

    scored.sort(key=lambda item: item[0], reverse=True)
    selected: list[str] = []
    for _, chunk_id in scored:
        if chunk_id not in selected:
            selected.append(chunk_id)
        if len(selected) >= max_citations:
            break
    return selected
