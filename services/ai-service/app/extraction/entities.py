"""Deterministic legal entity extraction grounded in retrieved passages.

Every entity keeps the chunk it was found in so the backend can attach a
verified page and paragraph reference. No entity is invented.
"""

from __future__ import annotations

import re

from app.extraction.metadata import ACT_RE, COURT_PATTERNS, JUSTICE_RE, SECTION_RE, parse_date

DATE_RE = re.compile(
    r"\b(\d{1,2}(?:st|nd|rd|th)?\s+(?:January|February|March|April|May|June|July|August|September|October|November|December)"
    r",?\s+\d{4}|\d{1,2}[/\-]\d{1,2}[/\-]\d{4})\b",
    re.IGNORECASE,
)

CASE_REFERENCE_RE = re.compile(
    r"([A-Z][A-Za-z&.,'()\- ]{2,70}?)\s+(?:v\.|vs\.|versus)\s+([A-Z][A-Za-z&.,'()\- ]{2,70}?)"
    r"(?=\s*(?:[,.;]|\(\d{4}\)|\[\d{4}\]|\d{4}|$))"
)

PARTY_RE = re.compile(
    r"(Petitioner|Appellant|Applicant|Respondent|Plaintiff|Defendant)s?\s*[:\-]\s*([A-Z][A-Za-z&.,'()\- ]{2,80})",
    re.IGNORECASE,
)

COURT_RE = re.compile("|".join(f"(?:{pattern})" for pattern in COURT_PATTERNS), re.IGNORECASE)


def _clean(value: str) -> str:
    return re.sub(r"\s+", " ", value).strip(" ,.;:-\n")


def _normalize(value: str) -> str:
    return re.sub(r"[^a-z0-9 ]+", " ", value.lower()).strip()


def extract_entities(chunks: list[dict]) -> list[dict]:
    found: dict[tuple[str, str], dict] = {}

    def add(entity_type: str, value: str, chunk: dict, confidence: float) -> None:
        cleaned = _clean(value)
        if len(cleaned) < 2 or len(cleaned) > 300:
            return
        key = (entity_type, _normalize(cleaned))
        if key in found:
            return
        found[key] = {
            "type": entity_type,
            "value": cleaned,
            "normalizedValue": _normalize(cleaned),
            "chunkId": chunk.get("id"),
            "pageNumber": chunk.get("pageNumber"),
            "paragraphNumber": chunk.get("paragraphNumber"),
            "confidence": confidence,
        }

    for chunk in chunks:
        text = chunk.get("text") or ""
        if not text.strip():
            continue
        lowered = text.lower()

        for match in COURT_RE.finditer(text):
            add("COURT", match.group(0), chunk, 0.92)

        for match in JUSTICE_RE.finditer(text):
            name = re.split(r"\b(?:JUDGE|J\.|AND|CORAM)\b", _clean(match.group(1)))[0]
            add("JUDGE", name.title(), chunk, 0.88)

        for match in ACT_RE.finditer(text):
            add("ACT", match.group(1), chunk, 0.82)

        for match in SECTION_RE.finditer(text):
            label, number, act = match.groups()
            value = f"{label.title()} {number}"
            if act:
                value = f"{value} of the {_clean(act)}"
            add("SECTION", value, chunk, 0.85)

        for match in CASE_REFERENCE_RE.finditer(text):
            value = _clean(match.group(0))
            if "supreme court" in value.lower() or "high court" in value.lower():
                continue
            add("CASE_REFERENCE", value, chunk, 0.78)

        for match in DATE_RE.finditer(text):
            add("DATE", match.group(1), chunk, 0.8)

        for match in PARTY_RE.finditer(text):
            role, name = match.groups()
            candidate = _clean(name)
            if candidate.lower().startswith(("the ", "and ")):
                continue
            add("PARTY", candidate, chunk, 0.7)

        if "anticipatory bail" in lowered:
            add("LEGAL_PROVISION", "Anticipatory bail", chunk, 0.6)

    return list(found.values())[:400]
