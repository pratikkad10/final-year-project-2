"""Timeline extraction from dated sentences in judgments."""

from __future__ import annotations

import re

from app.extraction.metadata import parse_date

SENTENCE_SPLIT = re.compile(r"(?<=[.;])\s+(?=[A-Z0-9])")
DATE_IN_TEXT = re.compile(
    r"\b(\d{1,2}(?:st|nd|rd|th)?\s+(?:January|February|March|April|May|June|July|August|September|October|November|December)"
    r",?\s+\d{4}|\d{1,2}[/\-]\d{1,2}[/\-]\d{4})\b",
    re.IGNORECASE,
)


def extract_timeline(chunks: list[dict], limit: int = 80) -> list[dict]:
    events: list[dict] = []
    seen_descriptions: set[str] = set()

    for chunk in chunks:
        text = chunk.get("text") or ""
        for sentence in SENTENCE_SPLIT.split(text):
            sentence = re.sub(r"\s+", " ", sentence).strip()
            if not sentence or len(sentence) < 20:
                continue
            match = DATE_IN_TEXT.search(sentence)
            if not match:
                continue
            date_text = match.group(1)
            description = sentence[:600]
            key = description.lower()[:160]
            if key in seen_descriptions:
                continue
            seen_descriptions.add(key)
            events.append(
                {
                    "dateText": date_text,
                    "eventDate": parse_date(date_text),
                    "description": description,
                    "pageNumber": chunk.get("pageNumber"),
                    "chunkId": chunk.get("id"),
                }
            )
            if len(events) >= limit:
                return events
    return events
