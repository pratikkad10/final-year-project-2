"""Deterministic, extractive helpers used by the explicit development provider.

Nothing here generates legal analysis: passages are quoted from the judgment
and identified by their chunk ID so the backend can verify every citation.
"""

from __future__ import annotations

import re

from app.extraction.metadata import extract_metadata
from app.ingestion.cleaning import split_paragraphs

CUES = {
    "facts": [r"\bfacts\b", r"\bbackground\b", r"\bprosecution case\b", r"\bcomplaint\b"],
    "arguments": [r"\bsubmitted\b", r"\bcontended\b", r"\bargued\b", r"\blearned counsel\b", r"\bsubmission\b"],
    "reasoning": [r"\bwe are of the view\b", r"\bheld\b", r"\bobserved\b", r"\breasoning\b", r"\bin our opinion\b"],
    "decision": [r"\bdismissed\b", r"\ballowed\b", r"\bset aside\b", r"\bconviction\b", r"\bacquitted\b", r"\bordered\b"],
    "observations": [r"\bwe observe\b", r"\bit is trite\b", r"\bimportant to note\b", r"\bwe may note\b"],
}

ISSUE_RE = re.compile(r"[^.]*\bwhether\b[^.]*\.", re.IGNORECASE)


def _blocks(chunks: list[dict]) -> list[dict]:
    blocks: list[dict] = []
    for chunk in chunks:
        for paragraph in split_paragraphs(chunk.get("text") or ""):
            if len(paragraph) < 30:
                continue
            blocks.append(
                {
                    "chunk_id": chunk.get("id"),
                    "page": chunk.get("pageNumber"),
                    "paragraph": chunk.get("paragraphNumber"),
                    "title": chunk.get("documentTitle") or "Untitled judgment",
                    "text": paragraph,
                }
            )
    return blocks


def _marker(block: dict) -> str:
    return f" [[chunk:{block['chunk_id']}]]"


def _pick(blocks: list[dict], cues: list[str], limit: int = 2) -> list[dict]:
    patterns = [re.compile(cue, re.IGNORECASE) for cue in cues]
    selected: list[dict] = []
    for block in blocks:
        if any(pattern.search(block["text"]) for pattern in patterns):
            selected.append(block)
            if len(selected) >= limit:
                break
    return selected


def _render(blocks: list[dict], fallback: str) -> str:
    if not blocks:
        return fallback
    return "\n".join(f"> {block['text'][:900]}{_marker(block)}" for block in blocks)


def _unique_ids(blocks: list[dict]) -> list[str]:
    ids: list[str] = []
    for block in blocks:
        identifier = block.get("chunk_id")
        if identifier and identifier not in ids:
            ids.append(identifier)
    return ids


def extractive_answer(question: str, chunks: list[dict]) -> dict:
    top = chunks[:5]
    allowed = {str(c.get("id")) for c in chunks if c.get("id")}
    lines = [
        "## Direct answer",
        "No generative language model is configured on this deployment. This answer reproduces the most "
        "relevant retrieved passages instead of reasoning about them, so it should be read as evidence for "
        "your own analysis.",
        "",
        "## Retrieved evidence",
    ]
    for index, chunk in enumerate(top, start=1):
        page = chunk.get("pageNumber")
        title = chunk.get("documentTitle") or "Untitled judgment"
        quote = re.sub(r"\s+", " ", chunk.get("text") or "")[:900]
        lines.append(f"**{index}. {title} — page {page}**\n> {quote}\n\n[[chunk:{chunk.get('id')}]]")
    lines.extend(["", "## Sources"])
    for chunk in top:
        paragraph = chunk.get("paragraphNumber")
        suffix = f", paragraph {paragraph}" if paragraph else ""
        lines.append(
            f"- {chunk.get('documentTitle') or 'Untitled judgment'}, page {chunk.get('pageNumber')}{suffix}"
        )
    return {
        "answer": "\n".join(lines),
        "citedChunkIds": [c.get("id") for c in top if c.get("id") in allowed],
        "insufficientEvidence": False,
        "evidenceQuality": "weak",
        "provider": "mock",
        "model": "mock-extractive-v1",
        "usage": {"promptTokens": max(1, len(question) // 4), "completionTokens": 0, "totalTokens": max(1, len(question) // 4)},
    }


def extractive_summary(title: str, chunks: list[dict]) -> dict:
    blocks = _blocks(chunks)
    combined = "\n\n".join(block["text"] for block in blocks)
    metadata = extract_metadata(combined) if combined else {}

    overview_blocks = blocks[:2]
    facts = _pick(blocks, CUES["facts"], 2)
    arguments = _pick(blocks, CUES["arguments"], 2)
    reasoning = _pick(blocks, CUES["reasoning"], 2)
    decision = _pick(blocks, CUES["decision"], 2)
    observations = _pick(blocks, CUES["observations"], 2)

    issues: list[str] = []
    for match in ISSUE_RE.finditer(combined):
        sentence = re.sub(r"\s+", " ", match.group(0)).strip()
        if 20 < len(sentence) < 400 and sentence not in issues:
            issues.append(sentence)
        if len(issues) >= 5:
            break

    provisions = (metadata.get("sections") or [])[:10] + (metadata.get("acts") or [])[:10]
    petitioners = metadata.get("petitioners") or []
    respondents = metadata.get("respondents") or []
    parties = (
        f"{', '.join(petitioners)} v. {', '.join(respondents)}"
        if petitioners and respondents
        else metadata.get("title") or "Not established in the available passages."
    )

    cited_blocks = overview_blocks + facts + arguments + reasoning + decision + observations
    cited_ids = _unique_ids(cited_blocks)

    summary = {
        "caseOverview": _render(overview_blocks, "Not established in the available passages."),
        "parties": parties,
        "facts": _render(facts, "Not established in the available passages."),
        "legalIssues": issues or ["Not established in the available passages."],
        "arguments": _render(arguments, "Not established in the available passages."),
        "provisions": provisions or [],
        "reasoning": _render(reasoning, "Not established in the available passages."),
        "decision": _render(decision, "Not established in the available passages."),
        "observations": [_render(observations, "Not established in the available passages.")]
        if observations
        else ["Not established in the available passages."],
    }
    return {
        "summary": summary,
        "citedChunkIds": cited_ids,
        "provider": "mock",
        "model": "mock-extractive-v1",
        "usage": {"promptTokens": max(1, len(combined) // 4), "completionTokens": 0, "totalTokens": max(1, len(combined) // 4)},
        "title": title,
    }


def extractive_comparison(documents: list[dict]) -> dict:
    cases: list[dict] = []
    cited: list[str] = []

    for document in documents:
        chunks = document.get("chunks") or []
        summary = extractive_summary(document.get("title") or "Untitled", chunks)["summary"]
        cases.append(
            {
                "documentId": document.get("id"),
                "title": document.get("title") or "Untitled judgment",
                "facts": summary["facts"],
                "legalIssues": summary["legalIssues"],
                "arguments": summary["arguments"],
                "reasoning": summary["reasoning"],
                "provisions": summary["provisions"],
                "decision": summary["decision"],
            }
        )
        for chunk in chunks:
            if chunk.get("id") and chunk["id"] not in cited:
                cited.append(chunk["id"])
        cited = cited[:40]

    return {
        "comparison": {
            "cases": cases,
            "similarities": [],
            "differences": [
                "No language model is configured, so automated similarity and conflict analysis is unavailable. "
                "The extracted case details above are quoted from the judgments; compare them manually."
            ],
            "conflicts": [],
            "conclusion": (
                "This comparison reports only passages extracted from the selected judgments. It makes no claim "
                "about which decision is binding or whether one judgment overrules another."
            ),
        },
        "citedChunkIds": cited,
        "provider": "mock",
        "model": "mock-extractive-v1",
        "usage": {"promptTokens": 0, "completionTokens": 0, "totalTokens": 0},
    }
