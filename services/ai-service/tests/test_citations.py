from app.citations.verify import (
    attribute_supporting_chunks,
    cited_chunk_ids,
    strip_preview_markers,
    strip_unknown_markers,
)
from app.rag.extractive import extractive_answer

VALID = "11111111-1111-4111-8111-111111111111"
FOREIGN = "22222222-2222-4222-8222-222222222222"


def chunks():
    return [
        {
            "id": VALID,
            "documentTitle": "Aarav Mehta v. State of Maharashtra",
            "pageNumber": 3,
            "paragraphNumber": 1,
            "text": "The appellant shall be released on bail on furnishing a personal bond.",
        }
    ]


def test_cited_ids_only_returns_ids_present_in_the_context():
    text = f"Bail was granted [[chunk:{VALID}]]. A fabricated source [[chunk:{FOREIGN}]]."

    assert cited_chunk_ids(text, {VALID}) == [VALID]


def test_unknown_markers_are_removed_but_valid_markers_are_kept():
    text = f"Valid [[chunk:{VALID}]] and invalid [[chunk:{FOREIGN}]]"

    cleaned = strip_unknown_markers(text, {VALID})

    assert f"[[chunk:{VALID}]]" in cleaned
    assert FOREIGN not in cleaned


def test_malformed_markers_are_removed():
    cleaned = strip_unknown_markers(f"Answer [[chunk:not-a-real-id]] [[chunk:{VALID}]]", {VALID})

    assert "not-a-real-id" not in cleaned
    assert f"[[chunk:{VALID}]]" in cleaned


def test_extractive_answers_only_cite_provided_chunks():
    result = extractive_answer("What did the court hold about bail?", chunks())

    assert result["citedChunkIds"] == [VALID]
    assert result["provider"] == "mock"
    assert result["evidenceQuality"] == "weak"
    assert f"[[chunk:{VALID}]]" in result["answer"]


def test_extractive_answer_marks_itself_as_non_generative():
    result = extractive_answer("question", chunks())
    assert "No generative language model is configured" in result["answer"]


def test_cited_ids_captures_double_bracket_and_bare_valid_uuids():
    text = f"Held partly decreed [[{VALID}]]. Also see {FOREIGN}."
    assert cited_chunk_ids(text, {VALID}) == [VALID]


def test_strip_preview_markers_removes_raw_markers_and_uuids():
    cleaned = strip_preview_markers(f"Held [[chunk:{VALID}]] and [[{FOREIGN}]].")
    assert VALID not in cleaned
    assert FOREIGN not in cleaned
    assert cleaned == "Held and."


def test_attribute_supporting_chunks_matches_pages_and_overlapping_facts():
    sample_chunks = [
        {
            "id": FOREIGN,
            "pageNumber": 4,
            "text": "Preliminary procedural history regarding service of summons.",
        },
        {
            "id": VALID,
            "pageNumber": 22,
            "text": "The suit is partly decreed declaring Rajendra Madhukar Patil owns a half share in Gat No. 214.",
        },
    ]
    answer = "## Direct answer\nOn page 22, the suit was partly decreed in favour of Rajendra Madhukar Patil for Gat No. 214."
    assert attribute_supporting_chunks(answer, sample_chunks) == [VALID]
