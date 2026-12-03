from app.chunking.paragraph import chunk_pages


def test_chunks_never_cross_page_boundaries():
    pages = [
        {"pageNumber": 1, "text": "ALPHA. " + "The first page contains material facts. " * 40},
        {"pageNumber": 2, "text": "BETA. " + "The second page contains the court's reasoning. " * 40},
    ]

    chunks = chunk_pages(pages, chunk_size=400, overlap=120)

    assert chunks, "expected chunks"
    for chunk in chunks:
        assert chunk.page_number in (1, 2)
        if chunk.page_number == 1:
            assert "BETA" not in chunk.text
        else:
            assert "ALPHA" not in chunk.text


def test_chunks_start_on_sentence_boundaries():
    paragraph = (
        "The appellant has cooperated with the investigation. "
        "The investigating officer recorded four appearances. "
        "No allegation of witness intimidation was made. "
        "The documentary evidence is already with the agency. "
        "The appellant surrendered his passport voluntarily. "
    ) * 4
    chunks = chunk_pages([{"pageNumber": 1, "text": paragraph}], chunk_size=320, overlap=140)

    assert len(chunks) > 1
    for chunk in chunks:
        first = chunk.text.lstrip()[0]
        assert first.isupper() or first.isdigit(), f"chunk starts mid-sentence: {chunk.text[:60]!r}"


def test_chunk_offsets_are_contiguous_and_bounded():
    text = " ".join(f"Sentence {index} records a finding of the court." for index in range(60))
    chunks = chunk_pages([{"pageNumber": 1, "text": text}], chunk_size=500, overlap=100)

    assert len(chunks) >= 2
    assert all(chunk.char_count <= 500 for chunk in chunks)
    assert [chunk.chunk_index for chunk in chunks] == list(range(len(chunks)))
    assert all(chunk.text.strip() for chunk in chunks)


def test_empty_pages_are_ignored():
    chunks = chunk_pages([{"pageNumber": 1, "text": "   \n\n  "}, {"pageNumber": 2, "text": "A real paragraph."}])
    assert len(chunks) == 1
    assert chunks[0].page_number == 2
