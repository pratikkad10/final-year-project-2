from __future__ import annotations

import re
import unicodedata

_LIGATURES = {
    "\ufb00": "ff",
    "\ufb01": "fi",
    "\ufb02": "fl",
    "\ufb03": "ffi",
    "\ufb04": "ffl",
    "\u00a0": " ",
    "\u200b": "",
    "\u2018": "'",
    "\u2019": "'",
    "\u201c": '"',
    "\u201d": '"',
    "\u2013": "-",
    "\u2014": "-",
}


def clean_text(raw: str) -> str:
    """Conservative cleanup that preserves wording, page boundaries and numbering."""
    if not raw:
        return ""
    text = unicodedata.normalize("NFKC", raw)
    for source, target in _LIGATURES.items():
        text = text.replace(source, target)
    # Rejoin words split across line breaks (common in PDFs).
    text = re.sub(r"(\w)-\s*\n\s*(\w)", r"\1\2", text)
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r" *\n *", "\n", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    text = "".join(ch for ch in text if ch == "\n" or ch == "\t" or unicodedata.category(ch)[0] != "C")
    return text.strip()


def split_paragraphs(text: str) -> list[str]:
    """Split a page into paragraphs, keeping numbered legal paragraphs intact."""
    if not text.strip():
        return []
    numbered = re.sub(r"\n(?=\s*\d{1,3}[\.\)]\s)", "\n\n", text)
    parts = re.split(r"\n\s*\n+", numbered)
    paragraphs: list[str] = []
    for part in parts:
        cleaned = part.strip()
        if not cleaned:
            continue
        if paragraphs and len(cleaned) < 40:
            paragraphs[-1] = f"{paragraphs[-1]} {cleaned}".strip()
        else:
            paragraphs.append(cleaned)
    return paragraphs
