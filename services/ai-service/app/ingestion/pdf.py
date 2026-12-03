"""PDF validation, text extraction, scanned-page detection and optional OCR."""

from __future__ import annotations

import io
import logging
from dataclasses import dataclass, field

import fitz  # PyMuPDF
import pdfplumber

from app.core.config import get_settings
from app.core.errors import InvalidDocument
from app.extraction.metadata import extract_metadata
from app.ingestion.cleaning import clean_text

logger = logging.getLogger(__name__)


@dataclass
class PageText:
    page_number: int
    text: str
    needs_ocr: bool
    char_count: int = 0


@dataclass
class ExtractionOutcome:
    page_count: int
    pages: list[PageText]
    scanned: bool
    encrypted: bool
    provider: str
    warnings: list[str] = field(default_factory=list)
    metadata_guesses: dict = field(default_factory=dict)


def _ocr_page(page: fitz.Page, language: str) -> str | None:
    """Runs OCR when both the Python package and system binary are available."""
    try:
        import pytesseract  # type: ignore
        from PIL import Image  # type: ignore
    except Exception:  # noqa: BLE001 - optional dependency
        return None
    try:
        pixmap = page.get_pixmap(dpi=200)
        image = Image.open(io.BytesIO(pixmap.tobytes("png")))
        return pytesseract.image_to_string(image, lang=language)
    except Exception as exc:  # noqa: BLE001 - OCR binary may be missing
        logger.warning("OCR failed for page %s: %s", page.number, exc)
        return None


def extract_pdf(data: bytes, *, skip_ocr: bool = False) -> ExtractionOutcome:
    settings = get_settings()

    if not data or len(data) < 100:
        raise InvalidDocument("The uploaded file is empty or truncated")
    if b"%PDF-" not in data[:1024]:
        raise InvalidDocument("The uploaded file is not a PDF (missing %PDF header)")

    try:
        document = fitz.open(stream=data, filetype="pdf")
    except Exception as exc:  # noqa: BLE001 - PyMuPDF raises various exceptions
        raise InvalidDocument(f"The PDF could not be opened and may be corrupt: {exc}") from exc

    warnings: list[str] = []
    try:
        if document.needs_pass:
            return ExtractionOutcome(
                page_count=document.page_count,
                pages=[],
                scanned=False,
                encrypted=True,
                provider="pymupdf",
                warnings=["The PDF is password protected"],
                metadata_guesses={},
            )

        if document.page_count == 0:
            raise InvalidDocument("The PDF contains no pages")

        # pdfplumber is used as a secondary extractor when PyMuPDF returns little text.
        plumber_pages: dict[int, str] = {}
        try:
            with pdfplumber.open(io.BytesIO(data)) as plumber:
                for index, page in enumerate(plumber.pages):
                    text = page.extract_text() or ""
                    if text.strip():
                        plumber_pages[index] = clean_text(text)
        except Exception as exc:  # noqa: BLE001 - secondary extractor is best-effort
            warnings.append(f"Secondary text extraction unavailable: {exc}")
            logger.info("pdfplumber extraction failed: %s", exc)

        pages: list[PageText] = []
        ocr_used = False
        for index in range(document.page_count):
            page = document.load_page(index)
            text = clean_text(page.get_text("text") or "")
            if len(text) < settings.ocr_min_chars_per_page:
                fallback = plumber_pages.get(index, "")
                if len(fallback) > len(text):
                    text = fallback

            needs_ocr = len(text) < settings.ocr_min_chars_per_page
            if needs_ocr and settings.ocr_enabled and not skip_ocr:
                if settings.ocr_provider not in ("tesseract", "none"):
                    warnings.append(f"OCR provider '{settings.ocr_provider}' is not implemented; using tesseract")
                ocr_text = _ocr_page(page, settings.ocr_language)
                if ocr_text:
                    cleaned = clean_text(ocr_text)
                    if len(cleaned) > len(text):
                        text = cleaned
                        needs_ocr = len(cleaned) < settings.ocr_min_chars_per_page
                        ocr_used = True
                else:
                    warnings.append(
                        "OCR was requested but no OCR engine is available on this server (install pytesseract and tesseract)."
                    )

            pages.append(
                PageText(
                    page_number=index + 1,
                    text=text,
                    needs_ocr=needs_ocr,
                    char_count=len(text),
                )
            )

        non_empty = [p for p in pages if p.text.strip()]
        scanned = len(non_empty) == 0 and document.page_count > 0

        sample = "\n\n".join(p.text for p in pages[:3])[:20000]
        guesses = extract_metadata(sample)

        provider = "pymupdf+pdfplumber" + ("+ocr" if ocr_used else "")
        return ExtractionOutcome(
            page_count=document.page_count,
            pages=pages,
            scanned=scanned,
            encrypted=False,
            provider=provider,
            warnings=warnings,
            metadata_guesses={
                "title": guesses.get("title"),
                "court": guesses.get("court"),
                "caseNumber": guesses.get("case_number"),
                "decisionDate": guesses.get("decision_date"),
                "judges": guesses.get("judges", []),
            },
        )
    finally:
        document.close()
