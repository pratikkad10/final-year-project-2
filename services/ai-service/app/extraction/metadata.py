"""Deterministic extraction of Indian judgment metadata from document text.

These are heuristic guesses derived from the text itself. Users can correct
every field, and the UI labels them as extracted metadata.
"""

from __future__ import annotations

import re
from datetime import date, datetime

COURT_PATTERNS = [
    r"IN\s+THE\s+SUPREME\s+COURT\s+OF\s+INDIA",
    r"IN\s+THE\s+HIGH\s+COURT\s+OF\s+[A-Z][A-Za-z\s]+",
    r"IN\s+THE\s+[A-Z][A-Za-z\s]+HIGH\s+COURT",
    r"BEFORE\s+THE\s+HON'?BLE\s+[A-Z][A-Za-z\s]+",
    r"(?:DISTRICT|SESSIONS|FAMILY|CONSUMER|DEBT\s+RECOVERY|NCLT|NCLAT|ITAT|CAT)[\sA-Za-z]+(?:COURT|TRIBUNAL)",
]

MONTHS = {
    "january": 1,
    "february": 2,
    "march": 3,
    "april": 4,
    "may": 5,
    "june": 6,
    "july": 7,
    "august": 8,
    "september": 9,
    "october": 10,
    "november": 11,
    "december": 12,
    "jan": 1,
    "feb": 2,
    "mar": 3,
    "apr": 4,
    "jun": 6,
    "jul": 7,
    "aug": 8,
    "sep": 9,
    "sept": 9,
    "oct": 10,
    "nov": 11,
    "dec": 12,
}

CASE_NUMBER_RE = re.compile(
    r"((?:Civil|Criminal|Writ|Special\s+Leave|Review|Contempt|Tax|Company|First\s+Appeal|Second\s+Appeal|"
    r"Regular|Original|Misc(?:ellaneous)?|Execution|Arbitration|Transfer|Revision)[A-Za-z\s]{0,30}"
    r"(?:Appeal|Petition|Case|Application|Reference|Suit|Revision)\s*(?:No\.?|Number)?\s*"
    r"[A-Za-z0-9/\-\.]{1,40}(?:\s*(?:of|/)\s*\d{4})?)",
    re.IGNORECASE,
)

JUSTICE_RE = re.compile(
    r"(?:HON'?BLE\s+)?(?:MR\.?|MS\.?|MRS\.?|DR\.?)?\s*(?:JUSTICE|CHIEF\s+JUSTICE)\s+"
    r"([A-Z][A-Za-z\.' ]{2,60})"
)
ADVOCATE_RE = re.compile(
    r"((?:Mr\.|Ms\.|Mrs\.|Dr\.)?\s*[A-Z][A-Za-z\.' ]{2,60}),?\s+(?:Senior\s+)?Advocate(?:\s+for\s+the\s+([A-Za-z]+))?",
    re.IGNORECASE,
)
ACT_RE = re.compile(
    r"\b((?:The\s+)?[A-Z][A-Za-z&,'\- ]{2,70}?(?:Act|Code|Rules|Regulations|Constitution)(?:\s+of\s+India)?,?\s*(?:\d{4})?)\b"
)
SECTION_RE = re.compile(
    r"\b(Section|Sec\.|Article|Order|Rule)\s+([0-9IVXLC]+[A-Za-z]?(?:\s*\([0-9a-z]+\))?)"
    r"(?:\s+(?:of|r/w|read\s+with)\s+(?:the\s+)?([A-Z][A-Za-z&,'\- ]{2,70}?(?:Act|Code),?\s*\d{4}))?",
)

KEYWORDS = [
    "anticipatory bail",
    "regular bail",
    "quashing",
    "conviction",
    "acquittal",
    "sentence",
    "jurisdiction",
    "maintainability",
    "limitation",
    "res judicata",
    "circumstantial evidence",
    "hearsay",
    "burden of proof",
    "fundamental rights",
    "article 21",
    "writ petition",
    "arbitration",
    "cheque bounce",
    "negotiable instruments",
    "dowry",
    "cruelty",
    "domestic violence",
    "maintenance",
    "custody",
    "service law",
    "consumer protection",
    "income tax",
    "gst",
    "company law",
    "insolvency",
    "contract",
    "specific performance",
    "land acquisition",
    "compensation",
    "negligence",
    "medical negligence",
    "precedent",
    "ratio decidendi",
    "obiter dicta",
]


def _clean(value: str) -> str:
    return re.sub(r"\s+", " ", value).strip(" ,.;:-")


def parse_date(text: str) -> str | None:
    candidate = _clean(text)
    if not candidate:
        return None

    match = re.search(r"(\d{1,2})[./\-](\d{1,2})[./\-](\d{4})", candidate)
    if match:
        day, month, year = (int(g) for g in match.groups())
        try:
            return date(year, month, day).isoformat()
        except ValueError:
            return None

    match = re.search(r"(\d{1,2})\s+([A-Za-z]{3,9})\.?,?\s+(\d{4})", candidate)
    if match:
        day = int(match.group(1))
        month = MONTHS.get(match.group(2).lower())
        year = int(match.group(3))
        if month:
            try:
                return date(year, month, day).isoformat()
            except ValueError:
                return None

    match = re.search(r"([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})", candidate)
    if match:
        month = MONTHS.get(match.group(1).lower())
        day = int(match.group(2))
        year = int(match.group(3))
        if month:
            try:
                return date(year, month, day).isoformat()
            except ValueError:
                return None
    return None


def _extract_title(text: str) -> str | None:
    head = text[:6000]
    # Remove court heading lines.
    lines = [re.sub(r"\s+", " ", line).strip() for line in head.splitlines()]
    for index, line in enumerate(lines):
        if re.search(r"\b(?:v\.?|vs\.?|versus)\b", line, re.IGNORECASE) and len(line) > 10:
            cleaned = re.sub(r"^(?:IN\s+THE\s+[A-Z\s]+\n?)", "", line, flags=re.IGNORECASE)
            cleaned = re.sub(r"\s{2,}.*$", "", cleaned)
            return _clean(cleaned)[:300]
    # Multi-line party names: look for the line before "VS".
    for index, line in enumerate(lines):
        if re.fullmatch(r"(?:VS\.?|VERSUS|V\.)", line, re.IGNORECASE) and index > 0 and index + 1 < len(lines):
            petitioner = lines[index - 1]
            respondent = lines[index + 1]
            title = f"{petitioner} v. {respondent}"
            return _clean(title)[:300]
    for line in lines[:20]:
        if re.search(r"(?:petitioner|appellant|applicant)\s*(?:\(s\))?\s*$", line, re.IGNORECASE):
            continue
        if 15 < len(line) < 250 and not re.search(r"^(IN THE|BEFORE|CORAM|DATE|CITATION)", line, re.IGNORECASE):
            if re.search(r"[A-Za-z]{4,}", line):
                return _clean(line)[:300]
    return None


def _split_parties(title: str | None) -> tuple[list[str], list[str]]:
    if not title:
        return [], []
    match = re.split(r"\s+(?:v\.?|vs\.?|versus)\s+", title, maxsplit=1, flags=re.IGNORECASE)
    if len(match) == 2:
        left = _clean(match[0]).title()
        right = _clean(match[1]).title()
        return ([left] if left else []), ([right] if right else [])
    return [], []


def _decision_date(text: str) -> str | None:
    patterns = [
        r"(?:Date\s+of\s+(?:Judgment|Decision|Order)|Judgment\s+dated|Decided\s+on|Pronounced\s+on|Dated)\s*[:\-]?\s*([^\n]{6,40})",
        r"(?:DATE\s+OF\s+JUDGMENT)\s*\n\s*([^\n]{6,40})",
    ]
    for pattern in patterns:
        match = re.search(pattern, text, re.IGNORECASE)
        if match:
            parsed = parse_date(match.group(1))
            if parsed:
                return parsed
    for match in re.finditer(r"\b(\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]{3,9},?\s+\d{4})\b", text):
        parsed = parse_date(re.sub(r"(st|nd|rd|th)", "", match.group(1)))
        if parsed:
            return parsed
    return None


def extract_metadata(text: str) -> dict:
    normalized = re.sub(r"[ \t]+", " ", text)
    court = None
    for pattern in COURT_PATTERNS:
        match = re.search(pattern, normalized, re.IGNORECASE)
        if match:
            court = _clean(match.group(0)).title().replace(" Of ", " of ").replace(" The ", " the ")
            break

    case_match = CASE_NUMBER_RE.search(normalized)
    case_number = _clean(case_match.group(1)) if case_match else None

    judges: list[str] = []
    for match in JUSTICE_RE.finditer(normalized):
        name = _clean(match.group(1))
        name = re.split(r"\b(?:JUDGE|J\.|AND|CORAM)\b", name)[0].strip()
        if 2 < len(name) <= 60 and name.lower() not in {j.lower() for j in judges}:
            judges.append(name.title())
    judges = judges[:12]

    title = _extract_title(text)
    petitioners, respondents = _split_parties(title)

    advocates: list[str] = []
    for match in ADVOCATE_RE.finditer(normalized):
        name = _clean(match.group(1))
        if name and len(name) < 80 and name.lower() not in {a.lower() for a in advocates}:
            advocates.append(name)
    advocates = advocates[:20]

    acts: list[str] = []
    for match in ACT_RE.finditer(normalized):
        value = _clean(match.group(1))
        if 6 < len(value) < 90 and value.lower() not in {a.lower() for a in acts}:
            acts.append(value)
    acts = acts[:20]

    sections: list[str] = []
    for match in SECTION_RE.finditer(normalized):
        label, number, act = match.groups()
        value = f"{label.title()} {number}"
        if act:
            value = f"{value} of the {_clean(act)}"
        value = _clean(value)
        if value.lower() not in {s.lower() for s in sections}:
            sections.append(value)
    sections = sections[:40]

    lower = normalized.lower()
    keywords = [keyword for keyword in KEYWORDS if keyword in lower][:20]

    return {
        "title": title,
        "court": court,
        "case_number": case_number,
        "decision_date": _decision_date(normalized),
        "judges": judges,
        "petitioners": petitioners,
        "respondents": respondents,
        "advocates": advocates,
        "acts": acts,
        "sections": sections,
        "keywords": keywords,
        "provider": "regex-legal-metadata",
        "extracted_at": datetime.utcnow().isoformat(),
    }
