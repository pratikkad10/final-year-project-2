"""Deterministic extraction of Indian judgment metadata from document text.

These are heuristic guesses derived from the text itself. Users can correct
every field, and the UI labels them as extracted metadata.
"""

from __future__ import annotations

import re
from datetime import date, datetime

COURT_PATTERNS = [
    r"\bIN\s+THE\s+SUPREME\s+COURT\s+OF\s+INDIA\b",
    r"\bIN\s+THE\s+HIGH\s+COURT\s+OF\s+(?-i:[A-Z])[A-Za-z]+(?:\s+(?:and|of|(?-i:[A-Z])[A-Za-z]+)){0,4}(?:\s+AT\s+(?-i:[A-Z])[A-Za-z]+(?:\s+(?-i:[A-Z])[A-Za-z]+)?)?",
    r"\bIN\s+THE\s+(?-i:[A-Z])[A-Za-z]+(?:\s+(?-i:[A-Z])[A-Za-z]+){0,3}\s+HIGH\s+COURT\b",
    r"\bIN\s+THE\s+COURT\s+OF\s+(?:THE\s+)?[A-Za-z,.\- ]{3,75}(?:,\s*\r?\n\s*AT\s+[A-Za-z,.\- ]{3,65})?",
    r"\bBEFORE\s+THE\s+HON'?BLE\s+(?-i:[A-Z])[A-Za-z,\- ]{3,60}",
    r"\b(?:Supreme\s+Court\s+of\s+India|High\s+Court\s+of\s+(?-i:[A-Z])[A-Za-z]+(?:\s+(?:and|of|(?-i:[A-Z])[A-Za-z]+)){0,3}(?:\s+at\s+(?-i:[A-Z])[A-Za-z]+)?)\b",
    r"\b(?:District(?:\s+and\s+Sessions)?|Sessions|Additional\s+Sessions|Special|Family|Consumer|Commercial|Labour|City\s+Civil|Small\s+Causes|Debt\s+Recovery)\s+(?:Court|Tribunal)\b(?:,\s*(?-i:[A-Z])[A-Za-z]+(?:\s+(?-i:[A-Z])[A-Za-z]+)?)?",
    r"\b(?:Civil\s+Judge\s*,?\s*(?:Senior|Junior)\s+Division|Chief\s+Judicial\s+Magistrate|Metropolitan\s+Magistrate|Judicial\s+Magistrate(?:\s+First\s+Class)?)\b",
]

ACRONYM_COURTS_RE = re.compile(r"\b(?:NCLT|NCLAT|ITAT|CAT|NGT|SAT|CESTAT)\b")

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
    r"Regular(?:\s+Civil)?|Original|Misc(?:ellaneous)?|Execution|Arbitration|Transfer|Revision)[A-Za-z\s]{0,30}"
    r"(?:Appeal|Petition|Case|Application|Reference|Suit|Revision)\s*(?:No\.?|Number)?\s*"
    r"[A-Za-z0-9/\-\.]{1,40}(?:\s*(?:of|/)\s*\d{4})?)",
    re.IGNORECASE,
)

JUSTICE_RE = re.compile(
    r"(?:HON'?BLE\s+)?(?:MR\.?|MS\.?|MRS\.?|SHRI|SMT\.?|DR\.?)?\s*(?:CHIEF\s+JUSTICE|JUSTICE)[ \t]+"
    r"([A-Z][A-Za-z. ]{1,45}?)(?=[ \t]*(?:,|\r?\n|;|\(|AND\b|CORAM\b|JUSTICE\b|$))"
)

TRIAL_JUDGE_RE = re.compile(
    r"(?:Sd/-\s*(?:\r?\n\s*)?)?\(([A-Z](?:\.[A-Z]|\.[ ]+[A-Z]|[a-zA-Z]+)[A-Za-z.\s]{2,45})\)\s*(?:\r?\n\s*)?"
    r"(?:Civil|District|Additional\s+District|Sessions|Additional\s+Sessions|Special|Family|Metropolitan|Chief\s+Judicial|Judicial)\s*"
    r"(?:&\s*Sessions\s+)?(?:Judge|Magistrate)"
)

_NAME_PART = r"(?:(?:Mr|Ms|Mrs|Dr|Shri|Smt)\.?\s+)?(?:[A-Z]\.?\s*){0,4}[A-Z][A-Za-z]{2,30}(?:\s+(?:[A-Z]\.?\s*)*[A-Z][A-Za-z]{1,30}){0,3}"

ADVOCATE_RE = re.compile(
    r"(?:\b(?:Adv\.|Advocate)\s+(" + _NAME_PART + r")\b|"
    r"\b(" + _NAME_PART + r"),?\s+(?:Senior\s+)?Advocate\b(?:\s+for\s+the\s+([A-Za-z]+))?)"
)

STATUTE_SUFFIX = r"(?:Act|Code|Rules|Regulations|Adhiniyam|Sanhita|Ordinance)"
STATUTE_NAME_CORE = (
    r"(?:"
    r"Code\s+of\s+(?:Criminal|Civil)\s+Procedure"
    r"|Constitution\s+of\s+India"
    r"|Bharatiya\s+(?:Nyaya|Nagarik\s+Suraksha|Sakshya)\s+(?:Sanhita|Adhiniyam)"
    r"|[A-Z][A-Za-z&'\-]+(?:\s+(?:of|for|and|in|to|on|[A-Z][A-Za-z&'\-]+)){0,6}\s+" + STATUTE_SUFFIX +
    r")(?:,\s*\d{4})?"
)

ACT_RE = re.compile(r"\b(" + STATUTE_NAME_CORE + r")\b")

SECTION_RE = re.compile(
    r"\b(Sections?|Sec\.|Articles?|Order\s+[IVXLC0-9]+(?:\s+Rules?)?|Rules?)\s+"
    r"([0-9IVXLC]+[A-Za-z]?(?:\s*\([0-9a-zA-Z]+\))*"
    r"(?:\s*(?:,|to|and|&|\-)\s*[0-9IVXLC]+[A-Za-z]?(?:\s*\([0-9a-zA-Z]+\))*)*)"
    r"(?:\s+(?:of|r/w|read\s+with)\s+(?:the\s+)?(" + STATUTE_NAME_CORE + r"|IPC|CrPC|Cr\.P\.C\.|CPC|C\.P\.C\.|NI\s+Act|BNSS|BNS|BSA))?"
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


_NOISE_TAIL_RE = re.compile(r"\s*\(\s*(?:illustrative|fictional|sample|not\s+for\s+citation)\s*\)\s*$", re.I)


def clean_court_name(raw: str) -> str | None:
    cleaned = _NOISE_TAIL_RE.sub("", _clean(raw))
    cleaned = re.sub(r"^(?:in\s+the\s+|before\s+the\s+hon'?ble\s+)", "", cleaned, flags=re.I)
    cleaned = _clean(cleaned)
    if len(cleaned) < 3 or len(cleaned) > 120:
        return None
    if cleaned.isupper():
        words = cleaned.title().split(" ")
        lower_words = {"of", "the", "at", "and", "for", "in"}
        cleaned = " ".join(w.lower() if i > 0 and w.lower() in lower_words else w for i, w in enumerate(words))
    return cleaned


def clean_act_name(raw: str) -> str | None:
    cleaned = re.sub(r"^the\s+", "", _clean(raw), flags=re.I)
    cleaned = _clean(cleaned)
    if len(cleaned) < 3 or len(cleaned) > 100:
        return None
    return cleaned


_INLINE_ROLE_RE = re.compile(
    r"^(?:\d+\.\s*)?([A-Z0-9][A-Za-z0-9.,&'()/\- ]{1,75}?)\s*(?:\.{2,}|\u2026|\s{2,})\s*"
    r"(Appellant|Respondent|Petitioner|Applicant|Plaintiff|Defendant|Complainant|Accused)s?\b",
    re.I,
)
_ROLE_ONLY_RE = re.compile(
    r"^\s*(?:\.{2,}|\u2026)?\s*(Appellant|Respondent|Petitioner|Applicant|Plaintiff|Defendant|Complainant|Accused)s?\s*$",
    re.I,
)
_ADDRESS_META_RE = re.compile(
    r"^(?:Age|Occupation|Residing|At\s|R/o|S/o|D/o|W/o|C/o|Taluka|District|Village|House\s+No|Flat\s+No|Pin|Email|Phone|Page\s+\d|Versus|VS\.?|V\.|JUDGMENT|ORDER|FICTIONAL|IMPORTANT|IN\s+THE|REGULAR|CIVIL|CRIMINAL|WRIT|SPECIAL|SUIT|APPEAL|\d{2,}\s*,)",
    re.I,
)


def _format_party(raw: str) -> str:
    cleaned = re.sub(r"^\d+\.\s*", "", _clean(raw))
    cleaned = _clean(cleaned)
    if cleaned.isupper():
        words = cleaned.title().split(" ")
        lower_words = {"of", "the", "and", "for"}
        cleaned = " ".join(w.lower() if i > 0 and w.lower() in lower_words else w for i, w in enumerate(words))
    return cleaned


def _is_party_line(line: str, prev_line: str, next_line: str) -> bool:
    if not line or len(line) < 3 or len(line) > 85:
        return False
    if _ADDRESS_META_RE.match(line) or _ROLE_ONLY_RE.match(line):
        return False
    if not re.match(r"^(?:\d+\.\s*)?[A-Z][A-Za-z0-9.,&'()\- ]+$", line):
        return False
    if re.match(r"^\d+\.\s+[A-Z]", line):
        return True
    if next_line and re.match(r"^(?:Age|Occupation|S/o|D/o|W/o|C/o|Residing|R/o|\.{2,}\s*(?:Plaintiff|Defendant|Appellant|Respondent|Petitioner|Applicant))", next_line, re.I):
        return True
    if prev_line and (re.fullmatch(r"(?:VS\.?|VERSUS|V\.)", prev_line, re.I) or CASE_NUMBER_RE.search(prev_line)):
        return True
    return False


def extract_caption_parties(text: str) -> tuple[list[str], list[str]]:
    left: list[str] = []
    right: list[str] = []
    lines = [re.sub(r"\s+", " ", ln).strip() for ln in text.splitlines()]
    seen_versus = any(re.fullmatch(r"(?:VS\.?|VERSUS|V\.)", ln, re.I) for ln in lines)
    has_caption_marker = seen_versus or any(
        _INLINE_ROLE_RE.match(ln) or _ROLE_ONLY_RE.match(ln) for ln in lines
    )
    if not has_caption_marker:
        return left, right

    def add_party(target: list[str], raw_name: str) -> None:
        name = _format_party(raw_name)
        if len(name) >= 3 and name.lower() not in {p.lower() for p in target}:
            if not _ADDRESS_META_RE.match(name):
                target.append(name)

    side = "left"
    for idx, line in enumerate(lines):
        if not line:
            continue
        if re.fullmatch(r"(?:VS\.?|VERSUS|V\.)", line, re.I):
            side = "right"
            continue

        m = _INLINE_ROLE_RE.match(line)
        if m:
            role = m.group(2).lower()
            target = right if role in {"respondent", "defendant", "accused"} else left
            add_party(target, m.group(1))
            if role in {"appellant", "petitioner", "applicant", "plaintiff", "complainant"}:
                side = "right"
            continue

        role_only = _ROLE_ONLY_RE.match(line)
        if role_only:
            role = role_only.group(1).lower()
            side = "right" if role in {"appellant", "petitioner", "applicant", "plaintiff", "complainant"} else side
            continue

        # Stop inspecting multi-line caption parties once judgment body or numbered section headings start.
        if idx > 0 and re.match(r"^(?:JUDGMENT|ORDER|\(Delivered|\d+\.\s+(?:[A-Z\s]{6,}|[A-Z][a-z]+.*\.$))", line):
            break

        prev_ln = lines[idx - 1] if idx > 0 else ""
        next_ln = next((lines[j] for j in range(idx + 1, min(idx + 3, len(lines))) if lines[j]), "")
        has_bio_next = bool(
            next_ln
            and re.match(
                r"^(?:Age|Occupation|S/o|D/o|W/o|C/o|Residing|R/o|\.{2,}\s*(?:Plaintiff|Defendant|Appellant|Respondent|Petitioner|Applicant))",
                next_ln,
                re.I,
            )
        )
        preceded_by_header = bool(
            prev_ln and (re.fullmatch(r"(?:VS\.?|VERSUS|V\.)", prev_ln, re.I) or CASE_NUMBER_RE.search(prev_ln))
        )
        if _is_party_line(line, prev_ln, next_ln) and (has_bio_next or preceded_by_header):
            lookahead_roles = [
                _ROLE_ONLY_RE.match(lines[k]).group(1).lower()
                for k in range(idx + 1, min(idx + 12, len(lines)))
                if _ROLE_ONLY_RE.match(lines[k])
            ]
            if not seen_versus and lookahead_roles and lookahead_roles[0] in {"respondent", "defendant", "accused"}:
                add_party(right, line)
            else:
                add_party(right if side == "right" else left, line)

    return left, right


def parse_date_with_precision(text: str, *, allow_month_only: bool = False) -> tuple[str | None, str]:
    """Parse a date string into (ISO YYYY-MM-DD, precision 'day'|'month'|'none')."""
    candidate = _clean(text)
    if not candidate:
        return None, "none"
    candidate = re.sub(r"\s+day\s+of\s+", " ", candidate, flags=re.I)
    candidate = re.sub(r"\b(\d{1,2})(?:st|nd|rd|th)\b", r"\1", candidate, flags=re.I)

    match = re.search(r"\b(\d{4})-(\d{1,2})-(\d{1,2})\b", candidate)
    if match:
        year, month, day = (int(g) for g in match.groups())
        if 1800 <= year <= 2100:
            try:
                return date(year, month, day).isoformat(), "day"
            except ValueError:
                return None, "none"

    match = re.search(r"\b(\d{1,2})[./\-](\d{1,2})[./\-](\d{4})\b", candidate)
    if match:
        first, second, year = (int(g) for g in match.groups())
        if 1800 <= year <= 2100:
            try:
                return date(year, second, first).isoformat(), "day"
            except ValueError:
                if second > 12 and 1 <= first <= 12:
                    try:
                        return date(year, first, second).isoformat(), "day"
                    except ValueError:
                        return None, "none"
                return None, "none"

    match = re.search(r"\b(\d{1,2})\s+([A-Za-z]{3,9})\.?,?\s+(\d{4})\b", candidate)
    if match:
        day = int(match.group(1))
        month = MONTHS.get(match.group(2).lower())
        year = int(match.group(3))
        if month and 1800 <= year <= 2100:
            try:
                return date(year, month, day).isoformat(), "day"
            except ValueError:
                return None, "none"

    match = re.search(r"\b([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})\b", candidate)
    if match:
        month = MONTHS.get(match.group(1).lower())
        day = int(match.group(2))
        year = int(match.group(3))
        if month and 1800 <= year <= 2100:
            try:
                return date(year, month, day).isoformat(), "day"
            except ValueError:
                return None, "none"

    if allow_month_only:
        match = re.search(r"\b([A-Za-z]{3,9})\.?,?\s+(?:of\s+)?((?:19|20)\d{2})\b", candidate)
        if match:
            raw_month = match.group(1)
            month = MONTHS.get(raw_month.lower())
            year = int(match.group(2))
            if month and 1800 <= year <= 2100:
                if raw_month.lower() in {"may", "mar"} and raw_month == raw_month.lower():
                    return None, "none"
                return date(year, month, 1).isoformat(), "month"

    return None, "none"


def parse_date(text: str, *, allow_month_only: bool = False) -> str | None:
    iso, _precision = parse_date_with_precision(text, allow_month_only=allow_month_only)
    return iso


def _extract_title(text: str) -> str | None:
    head = text[:6000]
    p_left, p_right = extract_caption_parties(head)
    if p_left and p_right:
        return _clean(f"{p_left[0]} v. {p_right[0]}")[:300]

    lines = [re.sub(r"\s+", " ", line).strip() for line in head.splitlines()]
    for line in lines:
        if re.search(r"\b(?:v\.?|vs\.?|versus)\b", line, re.IGNORECASE) and len(line) > 10:
            cleaned = re.sub(r"^(?:IN\s+THE\s+[A-Z\s]+\n?)", "", line, flags=re.IGNORECASE)
            cleaned = re.sub(r"\s{2,}.*$", "", cleaned)
            return _clean(cleaned)[:300]
    for index, line in enumerate(lines):
        if re.fullmatch(r"(?:VS\.?|VERSUS|V\.)", line, re.IGNORECASE) and index > 0 and index + 1 < len(lines):
            petitioner = _format_party(lines[index - 1])
            respondent = _format_party(lines[index + 1])
            if petitioner and respondent and not _ROLE_ONLY_RE.match(lines[index - 1]):
                return _clean(f"{petitioner} v. {respondent}")[:300]
    for line in lines[:20]:
        if re.search(r"(?:petitioner|appellant|applicant|plaintiff|defendant)\s*(?:\(s\))?\s*$", line, re.IGNORECASE):
            continue
        if 15 < len(line) < 250 and not re.search(r"^(IN THE|BEFORE|CORAM|DATE|CITATION|FICTIONAL|IMPORTANT)", line, re.IGNORECASE):
            if re.search(r"[A-Za-z]{4,}", line):
                return _clean(line)[:300]
    return None


def _split_parties(title: str | None) -> tuple[list[str], list[str]]:
    if not title:
        return [], []
    match = re.split(r"\s+(?:v\.?|vs\.?|versus)\s+", title, maxsplit=1, flags=re.IGNORECASE)
    if len(match) == 2:
        left = _format_party(match[0])
        right = _format_party(match[1])
        return ([left] if left else []), ([right] if right else [])
    return [], []


def _decision_date(text: str) -> str | None:
    patterns = [
        r"(?:Delivered\s+on|Date\s+of\s+(?:Judgment|Decision|Order)|Judgment\s+dated|Decided\s+on|Pronounced\s+(?:in\s+open\s+Court[^0-9\n]{0,40})?on(?:\s+this)?|Dated)\s*[:\-]?\s*([^\n]{6,45})",
        r"(?:DATE\s+OF\s+JUDGMENT)\s*\n\s*([^\n]{6,40})",
    ]
    for pattern in patterns:
        match = re.search(pattern, text, re.IGNORECASE)
        if match:
            parsed = parse_date(match.group(1))
            if parsed:
                return parsed
    for match in re.finditer(r"\b(\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]{3,9},?\s+\d{4})\b", text):
        parsed = parse_date(match.group(1))
        if parsed:
            return parsed
    return None


def extract_metadata(text: str) -> dict:
    normalized = re.sub(r"[ \t]+", " ", text)
    prose = re.sub(r"(?<!\n)\r?\n(?!\n)", " ", normalized)

    court = None
    for pattern in COURT_PATTERNS:
        match = re.search(pattern, normalized, re.IGNORECASE)
        if match:
            court = clean_court_name(match.group(0))
            if court:
                break

    case_match = CASE_NUMBER_RE.search(normalized)
    case_number = _clean(case_match.group(1)) if case_match else None

    judges: list[str] = []
    for match in JUSTICE_RE.finditer(normalized):
        name = _clean(match.group(1))
        name = re.split(r"\b(?:JUDGE|J\.|AND|CORAM)\b", name)[0].strip()
        if 2 < len(name) <= 60 and name.lower() not in {j.lower() for j in judges}:
            judges.append(name.title())
    for match in TRIAL_JUDGE_RE.finditer(normalized):
        name = _clean(match.group(1))
        if 2 < len(name) <= 60 and name.lower() not in {j.lower() for j in judges}:
            judges.append(name)
    judges = judges[:12]

    title = _extract_title(text)
    p_left, p_right = extract_caption_parties(text[:6000])
    if p_left or p_right:
        petitioners, respondents = p_left, p_right
    else:
        petitioners, respondents = _split_parties(title)

    advocates: list[str] = []
    for match in ADVOCATE_RE.finditer(prose):
        adv_raw = match.group(1) or match.group(2)
        name = _clean(adv_raw) if adv_raw else ""
        if name and len(name) < 80 and name.lower() not in {a.lower() for a in advocates}:
            advocates.append(name)
    advocates = advocates[:20]

    acts: list[str] = []
    for match in ACT_RE.finditer(prose):
        value = clean_act_name(match.group(1))
        if value and value.lower() not in {a.lower() for a in acts}:
            acts.append(value)
    acts = acts[:20]

    sections: list[str] = []
    for match in SECTION_RE.finditer(prose):
        label, number, act = match.groups()
        label_clean = _clean(label)
        if label_clean.lower().startswith("sec"):
            label_clean = "Sections" if "sections" in label_clean.lower() else "Section"
        elif label_clean.lower().startswith("art"):
            label_clean = "Articles" if "articles" in label_clean.lower() else "Article"
        else:
            label_clean = label_clean.title()
        value = f"{label_clean} {_clean(number)}"
        if act:
            act_cleaned = clean_act_name(act) or _clean(act)
            value = f"{value} of the {act_cleaned}"
        value = _clean(value)
        if value.lower() not in {s.lower() for s in sections}:
            sections.append(value)
    sections = sections[:40]

    lower = prose.lower()
    keywords = [keyword for keyword in KEYWORDS if keyword in lower][:20]

    return {
        "title": title,
        "court": court,
        "case_number": case_number,
        "decision_date": _decision_date(prose),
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
