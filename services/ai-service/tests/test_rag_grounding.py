import asyncio

from app.core.config import Settings
from app.providers.base import Usage
from app.providers.openai_compat import HostedLLM
from app.rag.answer import finalize_answer_payload, generate_answer, stream_answer_events
from app.retrieval.context import format_context, select_context

CHUNK_ID = "11111111-1111-4111-8111-111111111111"


def sample_chunks():
    return [
        {
            "id": CHUNK_ID,
            "documentTitle": "Priya Nair v. Union Trading",
            "court": "Kerala High Court",
            "caseNumber": "CrlA 245/2023",
            "decisionDate": "2023-08-14T00:00:00.000Z",
            "pageNumber": 3,
            "paragraphNumber": 2,
            "text": "The court may take cognizance after the prescribed period if sufficient cause is shown.",
        }
    ]


def test_format_context_includes_clean_judgment_metadata():
    rendered = format_context(sample_chunks())
    assert f'[CHUNK id="{CHUNK_ID}"]' in rendered
    assert 'Title: "Priya Nair v. Union Trading"' in rendered
    assert "Court: Kerala High Court" in rendered
    assert "Case: CrlA 245/2023" in rendered
    assert "Date: 2023-08-14" in rendered
    assert "Page 3" in rendered
    assert "Paragraph 2" in rendered


def test_finalize_answer_marks_insufficient_evidence_and_drops_citations():
    result = finalize_answer_payload(
        "INSUFFICIENT_EVIDENCE\nI cannot answer this because the retrieved judgment passages do not address this question.",
        sample_chunks(),
        provider="openrouter",
        model="test-model",
        usage=Usage(prompt_tokens=20, completion_tokens=15, total_tokens=35),
    )

    assert result["insufficientEvidence"] is True
    assert result["evidenceQuality"] == "insufficient"
    assert result["citedChunkIds"] == []
    assert "INSUFFICIENT_EVIDENCE" not in result["answer"]
    assert "do not address this question" in result["answer"]


def test_finalize_answer_preserves_verified_chunk_citations_when_grounded():
    result = finalize_answer_payload(
        f"## Direct answer\nCognizance may be taken on sufficient cause [[chunk:{CHUNK_ID}]].",
        sample_chunks(),
        provider="openrouter",
        model="test-model",
        usage=Usage(prompt_tokens=20, completion_tokens=15, total_tokens=35),
    )

    assert result["insufficientEvidence"] is False
    assert result["citedChunkIds"] == [CHUNK_ID]
    assert result["evidenceQuality"] == "moderate"


def test_generate_answer_short_circuits_when_no_chunks_supplied():
    settings = Settings(llm_provider="none", embedding_provider="none")
    result = asyncio.run(generate_answer("what is apple?", [], [], settings))

    assert result["insufficientEvidence"] is True
    assert result["citedChunkIds"] == []
    assert result["provider"] == "none"


def test_hosted_llm_stream_complete_and_refusal_streaming(monkeypatch):
    settings = Settings(
        llm_provider="openrouter",
        openrouter_api_key="test-key",
        llm_model="test/model",
        embedding_provider="none",
    )
    llm = HostedLLM(settings)

    async def fake_stream_post(path, payload):
        assert path == "/chat/completions"
        assert payload["stream"] is True
        for piece in ["INSUFFICIENT_", "EVIDENCE\n", "I cannot answer ", "this from your judgments."]:
            yield {"model": "test/model", "choices": [{"delta": {"content": piece}}]}

    monkeypatch.setattr(llm._client, "_stream_post", fake_stream_post)
    monkeypatch.setattr("app.rag.answer.build_llm", lambda _s: llm)

    async def collect():
        tokens = []
        done_payload = None
        async for ev_name, ev_data in stream_answer_events(
            "what is apple?",
            sample_chunks(),
            [],
            settings,
        ):
            if ev_name == "token":
                tokens.append(ev_data["text"])
            elif ev_name == "done":
                done_payload = ev_data
        return "".join(tokens), done_payload

    streamed_text, done = asyncio.run(collect())
    assert "INSUFFICIENT_EVIDENCE" not in streamed_text
    assert "I cannot answer" in streamed_text
    assert done["insufficientEvidence"] is True
    assert done["citedChunkIds"] == []


def test_select_context_balances_and_groups_multi_document_chunks():
    chunks = [
        {"id": f"a-{i}", "documentId": "doc-1", "pageNumber": i + 1, "chunkIndex": i, "text": f"Doc 1 passage {i} with distinct legal facts."}
        for i in range(6)
    ] + [
        {"id": f"b-{i}", "documentId": "doc-2", "pageNumber": i + 1, "chunkIndex": i, "text": f"Doc 2 passage {i} with distinct legal facts."}
        for i in range(6)
    ]

    selected = select_context(chunks, max_chunks=6, mode="multi")
    doc_ids = [c["documentId"] for c in selected]
    assert doc_ids.count("doc-1") == 3
    assert doc_ids.count("doc-2") == 3
    # Grouped cleanly by document order
    assert doc_ids == ["doc-1", "doc-1", "doc-1", "doc-2", "doc-2", "doc-2"]
