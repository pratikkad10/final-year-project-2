"""Paragraph-aware chunking that never crosses PDF page boundaries.

Keeping chunks inside a single page guarantees every citation's page number
is accurate, which is a core product requirement.
"""

from __future__ import annotations

import re
from dataclasses import dataclass

from app.ingestion.cleaning import clean_text, split_paragraphs

SENTENCE_SPLIT = re.compile(r"(?<=[.;!?])\s+")


@dataclass
class Chunk:
    chunk_index: int
    page_number: int
    paragraph_index: int | None
    text: str
    char_count: int
    token_count: int

    def as_dict(self) -> dict:
        return {
            "chunkIndex": self.chunk_index,
            "pageNumber": self.page_number,
            "paragraphIndex": self.paragraph_index,
            "text": self.text,
            "charCount": self.char_count,
            "tokenCount": self.token_count,
        }


def _overlap_tail(text: str, overlap: int) -> str:
    """Return an overlap window that starts on a sentence or word boundary.

    A raw character slice can begin mid-word, which produces citations whose
    excerpt starts in the middle of a sentence. Snap forward to the first
    sentence boundary in the window when one is available.
    """
    if overlap <= 0 or not text:
        return ""
    tail = text[-overlap:]
    sentence = re.search(r"(?<=[.;!?])\s+", tail)
    if sentence and sentence.end() < len(tail) - 40:
        return tail[sentence.end() :].lstrip()
    # Without a sentence boundary the overlap would begin mid-sentence. A
    # clean paragraph boundary is more useful for citations than raw overlap.
    return ""


def _split_long(text: str, size: int, overlap: int) -> list[str]:
    sentences = [s.strip() for s in SENTENCE_SPLIT.split(text) if s.strip()]
    if not sentences:
        return [text[i : i + size] for i in range(0, len(text), max(1, size - overlap))]
    parts: list[str] = []
    current = ""
    for sentence in sentences:
        if len(sentence) > size:
            if current:
                parts.append(current.strip())
                current = ""
            for i in range(0, len(sentence), max(1, size - overlap)):
                parts.append(sentence[i : i + size].strip())
            continue
        if not current:
            current = sentence
        elif len(current) + 1 + len(sentence) <= size:
            current = f"{current} {sentence}"
        else:
            parts.append(current.strip())
            tail = _overlap_tail(current, overlap)
            current = f"{tail} {sentence}".strip() if tail else sentence
    if current.strip():
        parts.append(current.strip())
    return [p for p in parts if p]


def chunk_pages(pages: list[dict], chunk_size: int = 1200, overlap: int = 150) -> list[Chunk]:
    size = max(300, min(chunk_size, 4000))
    ov = max(0, min(overlap, size // 2))
    chunks: list[Chunk] = []
    chunk_index = 0

    for page in pages:
        page_number = int(page.get("pageNumber") or page.get("page_number") or 0)
        text = clean_text(str(page.get("text") or ""))
        if not text.strip():
            continue

        paragraphs = split_paragraphs(text)
        if not paragraphs:
            continue

        current = ""
        start_paragraph: int | None = None

        def emit(content: str, paragraph: int | None) -> None:
            nonlocal chunk_index
            stripped = content.strip()
            if not stripped:
                return
            chunks.append(
                Chunk(
                    chunk_index=chunk_index,
                    page_number=page_number,
                    paragraph_index=paragraph,
                    text=stripped,
                    char_count=len(stripped),
                    token_count=max(1, len(stripped) // 4),
                )
            )
            chunk_index += 1

        for index, paragraph in enumerate(paragraphs, start=1):
            if len(paragraph) > size:
                if current:
                    emit(current, start_paragraph)
                    current = _overlap_tail(current, ov)
                    start_paragraph = index
                for part in _split_long(paragraph, size, ov):
                    if len(part) <= size:
                        emit(part, index)
                current = ""
                start_paragraph = None
                continue

            if not current:
                current = paragraph
                start_paragraph = index
            elif len(current) + 2 + len(paragraph) <= size:
                current = f"{current}\n\n{paragraph}"
            else:
                emit(current, start_paragraph)
                tail = _overlap_tail(current, ov)
                current = f"{tail}\n\n{paragraph}".strip() if tail else paragraph
                start_paragraph = index

        if current.strip():
            emit(current, start_paragraph)

    return chunks
