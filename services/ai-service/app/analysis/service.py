from __future__ import annotations

from app.extraction.entities import extract_entities
from app.extraction.metadata import extract_metadata
from app.extraction.timeline import extract_timeline

ZERO_USAGE = {"promptTokens": 0, "completionTokens": 0, "totalTokens": 0}


def entities_response(chunks: list[dict]) -> dict:
    return {
        "entities": extract_entities(chunks),
        "provider": "regex-legal-entities",
        "model": "rule-based-v1",
        "usage": ZERO_USAGE,
    }


def timeline_response(chunks: list[dict]) -> dict:
    return {
        "events": extract_timeline(chunks),
        "provider": "regex-legal-timeline",
        "model": "rule-based-v1",
        "usage": ZERO_USAGE,
    }


def metadata_response(text: str) -> dict:
    metadata = extract_metadata(text)
    return {
        "title": metadata["title"],
        "court": metadata["court"],
        "caseNumber": metadata["case_number"],
        "decisionDate": metadata["decision_date"],
        "judges": metadata["judges"],
        "petitioners": metadata["petitioners"],
        "respondents": metadata["respondents"],
        "advocates": metadata["advocates"],
        "acts": metadata["acts"],
        "sections": metadata["sections"],
        "keywords": metadata["keywords"],
        "provider": metadata["provider"],
    }
