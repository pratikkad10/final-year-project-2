"""Deterministic timeline extraction from dated statements in legal judgments."""

from __future__ import annotations

import re

from app.extraction.metadata import parse_date_with_precision

_MONTH_NAMES = (
    r"January|February|March|April|May|June|July|August|September|October|November|December|"
    r"Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept|Sep|Oct|Nov|Dec"
)

DATE_IN_TEXT = re.compile(
    rf"\b("
    rf"\d{{1,2}}(?:st|nd|rd|th)?\s+day\s+of\s+(?:{_MONTH_NAMES})\.?,?\s+(?:19|20)\d{{2}}"
    rf"|\d{{1,2}}(?:st|nd|rd|th)?\s+(?:{_MONTH_NAMES})\.?,?\s+(?:19|20)\d{{2}}"
    rf"|(?:{_MONTH_NAMES})\.?\s+\d{{1,2}}(?:st|nd|rd|th)?,?\s+(?:19|20)\d{{2}}"
    rf"|(?:19|20)\d{{2}}-\d{{1,2}}-\d{{1,2}}"
    rf"|\d{{1,2}}[./\-]\d{{1,2}}[./\-](?:19|20)\d{{2}}"
    rf"|(?:{_MONTH_NAMES})\.?,?\s+(?:of\s+)?(?:19|20)\d{{2}}"
    rf")\b",
    re.IGNORECASE,
)

# Running headers, footers, and testing sample boilerplate stripped cleanly before extraction.
_NOISE_PATTERNS = [
    re.compile(r"^FICTIONAL SAMPLE DOCUMENT\s*-\s*NOT A REAL COURT RECORD\s*$", re.I),
    re.compile(r"^\*{2,}\s*END OF FICTIONAL SAMPLE JUDGMENT\s*\*{2,}\s*$", re.I),
    re.compile(r"^Fictional sample for software testing\s*\??\s*page\s+\d+\s+of\s+\d+\s*$", re.I),
    re.compile(r"^(?:[A-Za-z0-9./\-() ]{2,60}\|\s*)?Page\s+\d+(?:\s+of\s+\d+)?(?:\s+(?=\d+\.\s|[A-Z]))?", re.I),
    re.compile(r"^IMPORTANT FICTIONALITY NOTICE:.*$", re.I),
    re.compile(
        r"FICTIONAL SAMPLE\.\s*This judgment was written for software testing\.[^.]*\.[^.]*\.[^.]*\.",
        re.I,
    ),
]
_TRAILING_TABLE_HEADER_RE = re.compile(
    r"(?::\s*Issue\s+No\.?\s+Issue\s+Finding.*|[:\s]+(?:Issue\s+No\.?\s+Issue\s+Finding|Exhibit\s+Document\s+Date\s*/\s*Particulars(?:\s+Evidentiary\s+purpose|\s+Party\s+relying.*?)?))\s*$",
    re.I,
)

_ABBR_DOT_TOKEN = "\u0000DOT\u0000"
_PROTECTED_ABBR_RE = re.compile(
    r"\b(No|Nos|Rs|Sr|Ex|Exh|Reg|Sec|Art|Cl|Sub|Para|Pvt|Ltd|Co|Inc|Smt|Shri|Mr|Mrs|Ms|Dr|Adv|"
    r"Hon['’]?ble|St|Dt|Vol|Pt|Ch|Fig|vs?|Jan|Feb|Mar|Apr|Aug|Sep|Sept|Oct|Nov|Dec|[A-Z])\.",
    re.IGNORECASE,
)
_ABBR_CASE_INSENSITIVE_WORDS = {
    "no", "nos", "rs", "sr", "ex", "exh", "reg", "sec", "art", "cl", "sub", "para",
    "pvt", "ltd", "co", "inc", "smt", "shri", "mr", "mrs", "ms", "dr", "adv",
    "st", "dt", "vol", "pt", "ch", "fig", "v", "vs",
    "jan", "feb", "mar", "apr", "aug", "sep", "sept", "oct", "nov", "dec",
}

_HEADER_BREAK_RE = re.compile(
    r"^(?:DECIDED\s+ON|DATE\s+OF\s+(?:JUDGMENT|ORDER|DECISION)|JUDGMENT\s+DATED|DATED|PRONOUNCED\s+ON)\s*[:\-]",
    re.I,
)
_EXHIBIT_TABLE_HEADER_RE = re.compile(r"^Exhibit\s+Document\s+Date\s*/\s*Particulars", re.I)
_BOILERPLATE_LINE_RE = re.compile(
    r"(?:FICTIONAL SAMPLE|written for software testing|not a reportable decision|must not be cited as authority)",
    re.I,
)

_NARRATIVE_VERBS_RE = re.compile(
    r"\b(purchased|died|predeceased|devolved|executed|registered|certified|filed|instituted|served|"
    r"issued|presented|returned|dishonoured|delivered|pronounced|decreed|dismissed|rejected|"
    r"allowed|framed|resigned|collected|recovered|recorded|entered|obtained|learnt|learned|"
    r"prepared|commenced|expired|ended|disposed|ordered|transferred|conveyed|admitted|examined|"
    r"witnessed|settled|demanded|refused|objected|paid|sent|ceased|obstructed|threatened)\b",
    re.I,
)
_META_DISCUSSION_RE = re.compile(
    r"\b(is admissible|proved by|in cross-examination|cross-examination|testimony|argument|"
    r"counsel argues|submits|contends|he contends|she contends|reiterates|denies executing|"
    r"limited weight|as noted above|prays|prayer for|his evidence is|the fact that a mutation|"
    r"version is supported by|public document|principal evidence|relevant to establish|"
    r"within three years|beyond the period|barred by limitation|applying article|"
    r"did not seek|not examined any contemporaneous|contains no recital)\b",
    re.I,
)
_PRONOUNCEMENT_RE = re.compile(r"\b(?:delivered on|decided on|pronounced (?:in open court)?)\b", re.I)

_STOPWORDS = {
    "the", "a", "an", "and", "or", "of", "to", "in", "on", "at", "by", "for", "with", "from",
    "that", "this", "which", "was", "were", "is", "are", "be", "been", "being", "it", "its",
    "his", "her", "their", "as", "not", "only", "no", "dated", "date", "said", "suit", "property",
    "plaintiff", "defendant", "defendants", "appellant", "respondent", "petitioner", "court",
    "document", "exhibit", "share", "one", "two", "also", "upon", "under", "after", "before",
    "into", "beyond", "further", "pleads", "pleaded", "states", "stated", "matter", "case",
}

_SYNONYMS = {
    "instituted": "filed",
    "conveyance": "sale",
    "settlement": "arrangement",
    "notice": "notice",
    "delivered": "delivered",
    "pronounced": "delivered",
    "decided": "delivered",
}


def _strip_running_noise(text: str) -> str:
    cleaned_lines: list[str] = []
    for raw_line in text.replace("\r\n", "\n").splitlines():
        line = raw_line.strip()
        if not line:
            cleaned_lines.append("")
            continue
        for pat in _NOISE_PATTERNS:
            line = pat.sub("", line).strip()
        if not line or _BOILERPLATE_LINE_RE.search(line):
            continue
        # Separate inline exhibit header ("... Exhibit 89. Exhibit") cleanly onto next line.
        inline_exh = re.match(r"^(.*\.)\s+(Exhibit)\s*$", line, re.I)
        if inline_exh:
            cleaned_lines.append(inline_exh.group(1).strip())
            cleaned_lines.append("Exhibit")
            continue
        cleaned_lines.append(line)
    return "\n".join(cleaned_lines)


def _merge_page_chunks(chunks: list[dict]) -> list[tuple[str, list[tuple[int, int, str]]]]:
    """Reconstruct ordered page text while mapping every character range to its chunk ID."""
    by_page: dict[int, list[dict]] = {}
    page_order: list[int] = []
    for chunk in chunks:
        pg = chunk.get("pageNumber")
        page_num = int(pg) if isinstance(pg, int) else 0
        if page_num not in by_page:
            by_page[page_num] = []
            page_order.append(page_num)
        by_page[page_num].append(chunk)

    reconstructed: list[tuple[str, list[tuple[int, int, str]]]] = []
    for page_num in page_order:
        page_chunks = by_page[page_num]
        combined = ""
        spans: list[tuple[int, int, str]] = []
        for chunk in page_chunks:
            chunk_id = str(chunk.get("id") or "")
            raw_text = _strip_running_noise(chunk.get("text") or "").strip()
            if not raw_text:
                continue
            if not combined:
                combined = raw_text
                spans.append((0, len(combined), chunk_id))
                continue

            tail = combined[-280:]
            overlap_len = 0
            max_check = min(len(tail), len(raw_text))
            for k in range(max_check, 19, -1):
                if tail.endswith(raw_text[:k]):
                    overlap_len = k
                    break

            addition = raw_text[overlap_len:] if overlap_len else raw_text
            if not addition.strip():
                continue

            if not overlap_len:
                needs_newline = combined.endswith((".", ":", "?", "!")) or addition.lstrip()[:1].isdigit()
                sep = "\n" if needs_newline else " "
                combined += sep
            start = len(combined)
            combined += addition
            spans.append((start, len(combined), chunk_id))

        if combined:
            reconstructed.append((combined, spans))
    return reconstructed


def _chunk_id_for_offset(spans: list[tuple[int, int, str]], offset: int) -> str | None:
    for start, end, chunk_id in spans:
        if start <= offset < end:
            return chunk_id or None
    return spans[-1][2] if spans and spans[-1][2] else None


def _split_blocks(page_text: str) -> list[tuple[str, int]]:
    """Split a reconstructed page into coherent paragraphs / exhibit rows with offsets."""
    raw_lines = page_text.splitlines()
    # Expand inline trailing row numbers inside exhibit tables (`...Gat No. 214. 78` -> split before `78`).
    lines: list[str] = []
    for ln in raw_lines:
        stripped = ln.strip()
        m_inline_row = re.match(r"^(.*?\.)\s+(\d{1,3})$", stripped)
        if m_inline_row and not re.search(r"\b(?:No|Exh|Exhibit|Section|Page)\.\s*$", m_inline_row.group(1), re.I):
            lines.append(m_inline_row.group(1))
            lines.append(m_inline_row.group(2))
        else:
            lines.append(ln)

    blocks: list[tuple[str, int]] = []
    buf: list[str] = []
    buf_start = 0
    cursor = 0
    in_exhibit_table = False

    def flush() -> None:
        nonlocal buf
        if not buf:
            return
        text = " ".join(part.strip() for part in buf if part.strip())
        text = re.sub(r"\s+", " ", text).strip()
        text = _TRAILING_TABLE_HEADER_RE.sub(".", text).strip()
        if text:
            blocks.append((text, buf_start))
        buf = []

    for idx, line in enumerate(lines):
        line_len = len(line) + 1
        stripped = line.strip()

        if not stripped:
            flush()
            in_exhibit_table = False
            cursor += line_len
            continue

        if _HEADER_BREAK_RE.match(stripped) or re.match(r"^\(Delivered\s+on\b", stripped, re.I):
            flush()
            buf_start = cursor
            buf.append(stripped)
            flush()
            cursor += line_len
            continue

        if re.match(r"^(?:Exhibit|Sr\.?\s*No\.?)\s*$", stripped, re.I):
            flush()
            in_exhibit_table = True
            cursor += line_len
            continue
        if in_exhibit_table and re.match(
            r"^(?:Document|Particulars|Date\s*/\s*Particulars|Evidentiary\s+purpose|Party\s+relying(?:\s*/\s*stated)?|purpose)$",
            stripped,
            re.I,
        ):
            cursor += line_len
            continue

        prev_stripped = lines[idx - 1].strip() if idx > 0 else ""
        next_stripped = lines[idx + 1].strip() if idx + 1 < len(lines) else ""
        prev_ends_abbr = bool(re.search(r"\b(?:No|Nos|Gat\s+No|Survey\s+No|Section|Article|Exhibit|Page)\.?$", prev_stripped, re.I))
        looks_like_exhibit_row_start = bool(
            in_exhibit_table
            or (
                (not prev_stripped or prev_stripped.endswith("."))
                and len(next_stripped) < 55
                and any(DATE_IN_TEXT.search(lines[k]) for k in range(idx + 1, min(idx + 6, len(lines))))
            )
        )
        is_row_num = bool(
            re.fullmatch(r"\d{1,3}", stripped)
            and not prev_ends_abbr
            and next_stripped
            and (next_stripped[0].isupper() or next_stripped[:1].isdigit())
            and looks_like_exhibit_row_start
        )
        if is_row_num:
            flush()
            in_exhibit_table = True
            buf_start = cursor
            buf.append(f"Exhibit {stripped}:")
            cursor += line_len
            continue

        if re.match(r"^\d{1,3}\.\s+(?:[A-Z]|\()", stripped) and buf:
            flush()
            buf_start = cursor
        elif not buf:
            buf_start = cursor

        buf.append(stripped)
        cursor += line_len

    flush()
    return blocks


def _split_legal_sentences(block: str) -> list[tuple[str, int]]:
    """Split block into sentences without breaking after Indian legal abbreviations or initials."""
    if _EXHIBIT_TABLE_HEADER_RE.match(block):
        return []
    if block.startswith("Exhibit ") and ":" in block[:16]:
        return [(block, 0)]

    def _protect(match: re.Match[str]) -> str:
        word = match.group(1)
        clean = word.replace("’", "'")
        if (
            clean.lower() in _ABBR_CASE_INSENSITIVE_WORDS
            or (len(word) == 1 and word.isupper())
            or word.lower().startswith("hon")
        ):
            return f"{word}{_ABBR_DOT_TOKEN}"
        return match.group(0)

    masked = _PROTECTED_ABBR_RE.sub(_protect, block)
    # Protect paragraph/list ordinals at start of block ONLY (never `No. 1.` / `Exhibit 1.`).
    masked = re.sub(r"^(\d{1,3})\.(?=\s+[A-Z(])", rf"\1{_ABBR_DOT_TOKEN}", masked)
    masked = re.sub(r"([A-Za-z])\.([A-Za-z])\.", rf"\1{_ABBR_DOT_TOKEN}\2{_ABBR_DOT_TOKEN}", masked)

    parts: list[tuple[str, int]] = []
    start = 0
    for split_match in re.finditer(r"(?<=[.?!])\s+(?=[A-Z0-9(\"])", masked):
        end = split_match.start()
        segment = masked[start:end].replace(_ABBR_DOT_TOKEN, ".").strip()
        if segment:
            parts.append((segment, start))
        start = split_match.end()
    tail = masked[start:].replace(_ABBR_DOT_TOKEN, ".").strip()
    if tail:
        parts.append((tail, start))
    return parts


def _clean_description(sentence: str, date_match: re.Match[str]) -> str:
    """Normalize sentence text and isolate specific clauses cleanly in multi-date sentences."""
    text = re.sub(r"\s+", " ", sentence).strip()
    text = re.sub(r"^\d{1,3}\.\s+(?=[A-Z(])", "", text)
    if text.startswith("(") and text.endswith(")") and text.count("(") == 1 and text.count(")") == 1:
        text = text[1:-1].strip()
    if _HEADER_BREAK_RE.match(text):
        key, _, val = text.partition(":")
        if not val.strip():
            key, _, val = text.partition("-")
        clean_key = key.strip().capitalize()
        clean_val = val.strip()
        if clean_val.isupper():
            clean_val = clean_val.title()
        text = f"{clean_key}: {clean_val}" if clean_val else clean_key

    # Split compound multi-date sentences only on full-clause boundaries preserving explicit subjects.
    date_matches = list(DATE_IN_TEXT.finditer(text))
    if len(date_matches) > 1:
        pos = text.find(date_match.group(1))
        if pos != -1:
            clauses = re.split(
                r"(?:\s*;\s*|\s+(?=and\s+that\s+)|,\s+(?=and\s+that\s+|and\s+(?:his|her|the|a|repayments)\s+|wherein\s+))",
                text,
            )
            if len(clauses) > 1:
                offset = 0
                for clause in clauses:
                    idx = text.find(clause, offset)
                    if idx != -1 and idx <= pos < idx + len(clause):
                        candidate = re.sub(
                            r"^(?:and\s+that|and|that|whereas)\s+",
                            "",
                            clause.strip(" ,;"),
                            flags=re.I,
                        )
                        if (
                            len(candidate) >= 32
                            and not re.match(r"^(?:was|were|is|are|has|had|been|which|who|whom)\b", candidate, re.I)
                            and _NARRATIVE_VERBS_RE.search(candidate)
                        ):
                            out = candidate[0].upper() + candidate[1:]
                            if not out.endswith((".", "?", "!")):
                                out += "."
                            return out[:420]
                    if idx != -1:
                        offset = idx + len(clause)

    if len(text) <= 420:
        return text
    return text[:420].rstrip(" ,;:") + "..."


def _content_tokens(text: str) -> set[str]:
    clean = DATE_IN_TEXT.sub(" ", text.lower())
    clean = re.sub(r"[^a-z0-9\s]", " ", clean)
    tokens: set[str] = set()
    for tok in clean.split():
        if len(tok) <= 2 or tok in _STOPWORDS:
            continue
        tokens.add(_SYNONYMS.get(tok, tok))
    return tokens


def _overlap_metrics(a: set[str], b: set[str]) -> tuple[float, float]:
    """Return (jaccard, containment) over normalized content tokens."""
    if not a or not b:
        return 0.0, 0.0
    inter = len(a & b)
    jaccard = inter / len(a | b)
    containment = inter / min(len(a), len(b))
    return jaccard, containment


def _score_candidate(desc: str, *, is_exhibit: bool) -> float:
    score = 0.0
    if _NARRATIVE_VERBS_RE.search(desc):
        score += 40.0
    if _PRONOUNCEMENT_RE.search(desc):
        score += 25.0
    if re.search(r"\bpronounced\s+in\s+open\s+court\b", desc, re.I):
        score += 12.0
    if not is_exhibit:
        score += 18.0
    else:
        score -= 12.0
    if desc.endswith("?") or re.match(r"^(?:whether|issue\s+no)\b", desc, re.I):
        score -= 25.0
    if _META_DISCUSSION_RE.search(desc):
        score -= 22.0
    if 40 <= len(desc) <= 360:
        score += 10.0
    elif len(desc) > 380:
        score -= 6.0
    if re.match(r"^(?:was|were|is|are|has|had|been)\b", desc, re.I) or desc[:1].islower() or desc[:1].isdigit():
        score -= 25.0
    return score


def extract_timeline(chunks: list[dict], limit: int = 150) -> list[dict]:
    """Extract, deduplicate, and chronologically sort explicit dated events from judgment chunks."""
    if not chunks:
        return []

    chunk_lookup = {str(c.get("id") or ""): c for c in chunks}
    pages = _merge_page_chunks(chunks)

    candidates: list[dict] = []
    seen_exact: set[tuple[str, str]] = set()
    seq = 0

    for page_text, spans in pages:
        for block, block_offset in _split_blocks(page_text):
            for sentence, sent_rel_offset in _split_legal_sentences(block):
                clean_sentence = re.sub(r"\s+", " ", sentence).strip()
                if not clean_sentence or len(clean_sentence) < 16:
                    continue
                if re.match(r"^(?:JUDGMENT|ORDER)\s*$", clean_sentence, re.I):
                    continue
                if _BOILERPLATE_LINE_RE.search(clean_sentence):
                    continue

                is_exhibit = clean_sentence.startswith("Exhibit ") and ":" in clean_sentence[:16]
                sent_matches = list(DATE_IN_TEXT.finditer(clean_sentence))
                if not sent_matches:
                    continue

                for match in sent_matches:
                    date_text = re.sub(r"\s+", " ", match.group(1)).strip(" ,;.")
                    event_date, precision = parse_date_with_precision(date_text, allow_month_only=True)
                    if not event_date:
                        continue

                    description = _clean_description(clean_sentence, match)
                    if len(description) < 16:
                        continue

                    abs_offset = block_offset + sent_rel_offset + match.start()
                    chunk_id = _chunk_id_for_offset(spans, abs_offset)
                    source_chunk = chunk_lookup.get(chunk_id or "")
                    page_number = source_chunk.get("pageNumber") if source_chunk else None

                    exact_key = (event_date, description.lower()[:120])
                    if exact_key in seen_exact:
                        continue
                    seen_exact.add(exact_key)

                    score = _score_candidate(description, is_exhibit=is_exhibit) - (seq * 0.01)
                    seq += 1
                    candidates.append(
                        {
                            "dateText": date_text,
                            "eventDate": event_date,
                            "datePrecision": precision,
                            "description": description[:600],
                            "pageNumber": page_number,
                            "chunkId": chunk_id,
                            "_dateKey": event_date,
                            "_tokens": _content_tokens(description),
                            "_score": score,
                            "_isExhibit": is_exhibit,
                            "_isQuestion": description.endswith("?") or bool(re.match(r"^whether\b", description, re.I)),
                            "_isMeta": bool(_META_DISCUSSION_RE.search(description)),
                            "_isPronouncement": bool(_PRONOUNCEMENT_RE.search(description)),
                        }
                    )

    # Deduplicate within each date bucket using Jaccard & containment similarity.
    by_date: dict[str, list[dict]] = {}
    for item in candidates:
        by_date.setdefault(item["_dateKey"], []).append(item)

    exact_day_by_month: dict[str, list[dict]] = {}
    consolidated: list[dict] = []

    # Process exact-day events first so imprecise month-year backward-references can be filtered cleanly.
    ordered_keys = sorted(by_date.keys())
    for date_key in ordered_keys:
        bucket = sorted(by_date[date_key], key=lambda item: item["_score"], reverse=True)
        day_items = [c for c in bucket if c["datePrecision"] == "day"]
        if not day_items:
            continue

        kept: list[dict] = []
        has_narrative = any(not c["_isExhibit"] and not c["_isQuestion"] for c in day_items)
        for item in day_items:
            if has_narrative and item["_isQuestion"]:
                continue
            if has_narrative and item["_isMeta"] and kept:
                continue
            if has_narrative and item["_isExhibit"] and kept:
                if any(_overlap_metrics(item["_tokens"], k["_tokens"])[1] >= 0.25 for k in kept):
                    continue
            merged = False
            for k in kept:
                if item["_isPronouncement"] and k["_isPronouncement"]:
                    merged = True
                    break
                jacc, cont = _overlap_metrics(item["_tokens"], k["_tokens"])
                if jacc >= 0.30 or cont >= 0.50:
                    merged = True
                    break
            if merged or any(item["description"] == k["description"] for k in kept):
                continue
            kept.append(item)
            if len(kept) >= 2:
                break

        consolidated.extend(kept)
        exact_day_by_month.setdefault(date_key[:7], []).extend(kept)

    # Now evaluate month-precision events, dropping redundant commentary about known exact-day events.
    for date_key in ordered_keys:
        month_items = [c for c in sorted(by_date[date_key], key=lambda item: item["_score"], reverse=True) if c["datePrecision"] == "month"]
        if not month_items:
            continue

        same_month_days = exact_day_by_month.get(date_key[:7], [])
        kept_month: list[dict] = []
        for item in month_items:
            if item["_isQuestion"] or item["_isMeta"]:
                continue
            if same_month_days:
                overlaps_day_event = any(
                    _overlap_metrics(item["_tokens"], d["_tokens"])[1] >= 0.24
                    or _overlap_metrics(item["_tokens"], d["_tokens"])[0] >= 0.14
                    for d in same_month_days
                )
                if overlaps_day_event:
                    continue
            if any(
                _overlap_metrics(item["_tokens"], k["_tokens"])[0] >= 0.30
                or _overlap_metrics(item["_tokens"], k["_tokens"])[1] >= 0.50
                for k in kept_month
            ):
                continue
            kept_month.append(item)
            if len(kept_month) >= 2:
                break
        consolidated.extend(kept_month)

    consolidated.sort(
        key=lambda item: (
            item["eventDate"] or "9999-99-99",
            0 if item["datePrecision"] == "day" else 1,
            item["pageNumber"] if item["pageNumber"] is not None else 999999,
        )
    )

    return [
        {
            "dateText": item["dateText"],
            "eventDate": item["eventDate"],
            "description": item["description"],
            "pageNumber": item["pageNumber"],
            "chunkId": item["chunkId"],
        }
        for item in consolidated[:limit]
    ]
