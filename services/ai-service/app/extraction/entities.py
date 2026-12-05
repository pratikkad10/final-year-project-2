"""Deterministic legal entity extraction grounded in retrieved passages.

Every entity keeps the chunk it was found in so the backend can attach a
verified page and paragraph reference. No entity is invented.
"""

from __future__ import annotations

import re

from app.extraction.metadata import (
    ACRONYM_COURTS_RE,
    ACT_RE,
    ADVOCATE_RE,
    COURT_PATTERNS,
    JUSTICE_RE,
    SECTION_RE,
    TRIAL_JUDGE_RE,
    clean_act_name,
    clean_court_name,
    extract_caption_parties,
)

DATE_RE = re.compile(
    r"\b(\d{1,2}(?:st|nd|rd|th)?\s+(?:day\s+of\s+)?"
    r"(?:January|February|March|April|May|June|July|August|September|October|November|December|"
    r"Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)"
    r"\.?,?\s+\d{4}|\d{1,2}[./\-]\d{1,2}[./\-]\d{4})\b",
    re.IGNORECASE,
)

CASE_REFERENCE_RE = re.compile(
    r"\b([A-Z][A-Za-z&.'\-]{1,35}(?:\s+[A-Za-z&.'\-]{1,30}){0,6})\s+(?:v\.|vs\.)\s+"
    r"([A-Z][A-Za-z&.'\-]{1,35}(?:\s+[A-Za-z&.'\-]{1,30}){0,6})"
    r"(?:\s*(?:,?\s*\(\d{4}\)\s+\d+\s+[A-Za-z]+\s+\d+|,?\s*AIR\s+\d{4}\s+[A-Za-z]+\s+\d+))?"
)

REPORTER_CITATION_RE = re.compile(
    r"(?:\(\d{4}\)\s+\d{1,2}\s+(?:SCC|SCR|Cri\s*LJ|Bom\s*CR|Mad\s*LJ|DLT)\s+\d+"
    r"|\bAIR\s+\d{4}\s+(?:SC|Bom|Del|Kar|Ker|Mad|Cal|All|Guj|P&H)\s+\d+"
    r"|\b\d{4}\s+(?:SCC\s+OnLine\s+(?:SC|[A-Z][A-Za-z]{1,12})|INSC)\s+\d+)\b"
)

PARTY_RE = re.compile(
    r"\b(Petitioner|Appellant|Applicant|Respondent|Plaintiff|Defendant|Complainant)s?\s*[:\-]\s*"
    r"([A-Z][A-Za-z0-9&.,'()\- ]{2,75}?)(?=\r?\n|[.;]|$)",
)

COURT_RE = re.compile("|".join(f"(?:{pattern})" for pattern in COURT_PATTERNS), re.IGNORECASE)

LEGAL_CONCEPTS = [
    ("anticipatory bail", "Anticipatory bail"),
    ("permanent injunction", "Permanent injunction"),
    ("temporary injunction", "Temporary injunction"),
    ("specific performance", "Specific performance"),
    ("condonation of delay", "Condonation of delay"),
    ("circumstantial evidence", "Circumstantial evidence"),
    ("burden of proof", "Burden of proof"),
    ("res judicata", "Res judicata"),
    ("natural justice", "Principles of natural justice"),
    ("quashing", "Quashing of proceedings"),
    ("dishonour", "Cheque dishonour"),
    ("intangible", "Intangible property"),
    ("declaratory relief", "Declaratory relief"),
    ("limitation", "Law of limitation"),
    ("co-owner", "Co-ownership and partition"),
]

_ACT_NOISE_PREFIXES = ("under ", "schedule to ", "proviso to ", "explanation to ", "read with ")


def _clean(value: str) -> str:
    return re.sub(r"\s+", " ", value).strip(" ,.;:-\n")


def _normalize(value: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9 ]+", " ", value.lower())).strip()


def extract_entities(chunks: list[dict]) -> list[dict]:
    found: dict[tuple[str, str], dict] = {}

    def add(entity_type: str, value: str, chunk: dict, confidence: float) -> None:
        cleaned = _clean(value)
        if len(cleaned) < 2 or len(cleaned) > 300:
            return
        norm = _normalize(cleaned)
        if not norm:
            return
        key = (entity_type, norm)
        if key in found:
            return
        found[key] = {
            "type": entity_type,
            "value": cleaned,
            "normalizedValue": norm,
            "chunkId": chunk.get("id"),
            "pageNumber": chunk.get("pageNumber"),
            "paragraphNumber": chunk.get("paragraphNumber"),
            "confidence": confidence,
        }

    for chunk in chunks:
        raw_text = chunk.get("text") or ""
        if not raw_text.strip():
            continue

        # Preserve line structure for cause titles, flatten line wraps inside paragraphs for statutes/citations.
        prose = re.sub(r"(?<!\n)\r?\n(?!\n)", " ", raw_text)
        prose = re.sub(r"[ \t]+", " ", prose)
        lowered = prose.lower()

        for match in COURT_RE.finditer(raw_text):
            cleaned_court = clean_court_name(match.group(0))
            if cleaned_court:
                add("COURT", cleaned_court, chunk, 0.92)

        for match in ACRONYM_COURTS_RE.finditer(raw_text):
            add("COURT", match.group(0), chunk, 0.88)

        for match in JUSTICE_RE.finditer(raw_text):
            name = re.split(r"\b(?:JUDGE|J\.|AND|CORAM)\b", _clean(match.group(1)))[0]
            cleaned = _clean(name)
            if len(cleaned) > 2:
                add("JUDGE", cleaned.title(), chunk, 0.9)

        for match in TRIAL_JUDGE_RE.finditer(raw_text):
            add("JUDGE", match.group(1), chunk, 0.88)

        # Extract caption parties from single-line and multi-line cause titles.
        p_left, p_right = extract_caption_parties(raw_text)
        for party in [*p_left, *p_right]:
            add("PARTY", party, chunk, 0.86)

        for match in PARTY_RE.finditer(raw_text):
            _, name = match.groups()
            candidate = _clean(name)
            if candidate and not candidate.lower().startswith(("the ", "and ", "this ", "suit ", "application ")):
                add("PARTY", candidate, chunk, 0.78)

        for match in ACT_RE.finditer(prose):
            act_val = clean_act_name(match.group(1))
            if not act_val:
                continue
            if act_val.lower().startswith(_ACT_NOISE_PREFIXES):
                continue
            add("ACT", act_val, chunk, 0.86)

        for match in SECTION_RE.finditer(prose):
            label, number, act = match.groups()
            label_clean = _clean(label)
            if label_clean.lower().startswith("sec"):
                label_clean = "Sections" if "sections" in label_clean.lower() else "Section"
            elif label_clean.lower().startswith("art"):
                label_clean = "Articles" if "articles" in label_clean.lower() else "Article"
            else:
                label_clean = label_clean.title()
            number_clean = _clean(number)
            value = f"{label_clean} {number_clean}"
            if act:
                act_cleaned = clean_act_name(act) or _clean(act)
                value = f"{value} of the {act_cleaned}"
            add("SECTION", value, chunk, 0.85)

        for match in ADVOCATE_RE.finditer(prose):
            adv_name = match.group(1) or match.group(2)
            if adv_name:
                cleaned_adv = _clean(adv_name)
                if len(cleaned_adv) > 2:
                    label = cleaned_adv if cleaned_adv.lower().startswith(("adv", "mr.", "ms.", "mrs.", "dr.")) else f"Adv. {cleaned_adv}"
                    add("OTHER", label, chunk, 0.82)

        for line in raw_text.splitlines():
            line_clean = _clean(line)
            if not line_clean or re.search(r"\b(?:appellant|respondent|plaintiff|defendant|petitioner)\b", line_clean, re.I):
                continue
            for match in CASE_REFERENCE_RE.finditer(line_clean):
                value = _clean(match.group(0))
                low = value.lower()
                if "supreme court" in low or "high court" in low or len(value) > 120:
                    continue
                add("CASE_REFERENCE", value, chunk, 0.82)
            for match in REPORTER_CITATION_RE.finditer(line_clean):
                add("CASE_REFERENCE", match.group(0), chunk, 0.8)

        for match in DATE_RE.finditer(prose):
            date_str = re.sub(r"\s+day\s+of\s+", " ", _clean(match.group(1)), flags=re.I)
            date_str = re.sub(r"\b(\d{1,2})(?:st|nd|rd|th)\b", r"\1", date_str, flags=re.I)
            date_str = re.sub(r",\s*(\d{4})$", r" \1", date_str)
            words = date_str.split(" ")
            if len(words) == 3 and words[1].isupper():
                date_str = f"{words[0]} {words[1].title()} {words[2]}"
            add("DATE", date_str, chunk, 0.82)

        for phrase, label in LEGAL_CONCEPTS:
            if phrase in lowered:
                add("LEGAL_PROVISION", label, chunk, 0.72)

    # Prune subset bare Courts/Acts/Sections when the full titled version already exists.
    act_norms_with_year = {
        re.sub(r"\s+\d{4}$", "", k[1])
        for k in found
        if k[0] == "ACT" and re.search(r"\b\d{4}$", k[1])
    }
    act_norms_all = {k[1] for k in found if k[0] == "ACT"}
    court_norms_all = {k[1] for k in found if k[0] == "COURT"}
    section_norms_all = {k[1] for k in found if k[0] == "SECTION"}
    filtered: list[dict] = []
    for key, entry in found.items():
        if key[0] == "COURT":
            norm = key[1]
            if any(other != norm and other.endswith(f" {norm}") for other in court_norms_all):
                continue
        if key[0] == "ACT":
            norm = key[1]
            if norm in act_norms_with_year:
                continue
            if any(other != norm and other.endswith(f" {norm}") for other in act_norms_all | act_norms_with_year):
                continue
        if key[0] == "SECTION":
            norm = key[1]
            if " of the " not in norm and any(other.startswith(f"{norm} of the ") for other in section_norms_all):
                continue
        filtered.append(entry)

    return filtered[:400]
