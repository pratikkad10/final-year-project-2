"""Defensive citation checks inside the AI service.

The backend performs the authoritative verification against the database.
This module ensures the service never emits an identifier it was not given.
"""

from __future__ import annotations

import re

MARKER_RE = re.compile(r"\[\[(?:chunk|cite):\s*([0-9a-fA-F-]{36})\s*\]\]")
MARKER_LIKE_RE = re.compile(r"\[\[(?:chunk|cite):\s*([^\]]*)\]\]")


def allowed_chunk_ids(chunks: list[dict]) -> set[str]:
    return {str(chunk.get("id")) for chunk in chunks if chunk.get("id")}


def cited_chunk_ids(text: str, allowed: set[str]) -> list[str]:
    ids: list[str] = []
    for match in MARKER_RE.finditer(text or ""):
        identifier = match.group(1).lower()
        if identifier in {a.lower() for a in allowed} and identifier not in ids:
            ids.append(identifier)
    return ids


def strip_unknown_markers(text: str, allowed: set[str]) -> str:
    lowered = {a.lower() for a in allowed}

    def replace(match: re.Match[str]) -> str:
        # This pattern also catches malformed identifiers, which can never be
        # verified and must be removed rather than shown to the reader.
        return match.group(0) if match.group(1).strip().lower() in lowered else ""

    return MARKER_LIKE_RE.sub(replace, text or "")
