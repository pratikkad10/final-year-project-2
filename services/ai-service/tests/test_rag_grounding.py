import asyncio

from app.core.config import Settings
from app.providers.base import Usage
from app.providers.openai_compat import HostedLLM
from app.rag.answer import finalize_answer_payload, generate_answer, stream_answer_events
from app.rag.compare import stream_comparison_events
from app.rag.summary import parse_partial_json, stream_summary_events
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


def test_parse_partial_json_recovers_incomplete_streaming_objects():
    raw = '```json\n{"cases": [{"documentId": "doc-1", "facts": "The plaintiff filed a suit'
    parsed = parse_partial_json(raw)
    assert parsed is not None
    assert parsed["cases"][0]["documentId"] == "doc-1"
    assert "plaintiff filed" in parsed["cases"][0]["facts"]


def test_stream_comparison_and_summary_emit_stages_partials_and_done(monkeypatch):
    settings = Settings(
        llm_provider="openrouter",
        openrouter_api_key="test-key",
        llm_model="test/model",
        embedding_provider="none",
    )
    llm = HostedLLM(settings)

    async def fake_compare_stream(path, payload):
        assert payload["response_format"] == {"type": "json_object"}
        assert payload["stream"] is True
        json_text = (
            '{"cases":[{"documentId":"doc-1","title":"Case 1","facts":"Facts 1",'
            '"legalIssues":["Issue 1"],"arguments":"Args 1","reasoning":"Reason 1",'
            '"provisions":["Sec 138"],"decision":"Dismissed"},'
            '{"documentId":"doc-2","title":"Case 2","facts":"Facts 2",'
            '"legalIssues":["Issue 2"],"arguments":"Args 2","reasoning":"Reason 2",'
            '"provisions":["Sec 438"],"decision":"Allowed"}],'
            '"similarities":["Both are appeals"],"differences":["Different provisions"],'
            '"conflicts":[],"conclusion":"Distinct outcomes."}'
        )
        for i in range(0, len(json_text), 110):
            yield {"model": "test/model", "choices": [{"delta": {"content": json_text[i : i + 110]}}]}

    monkeypatch.setattr(llm._client, "_stream_post", fake_compare_stream)
    monkeypatch.setattr("app.rag.compare.build_llm", lambda _s: llm)

    async def run_compare():
        events = []
        async for name, data in stream_comparison_events(
            [
                {"id": "doc-1", "title": "Case 1", "chunks": sample_chunks()},
                {"id": "doc-2", "title": "Case 2", "chunks": sample_chunks()},
            ],
            None,
            settings,
        ):
            events.append((name, data))
        return events

    events = asyncio.run(run_compare())
    names = [n for n, _ in events]
    assert "stage" in names
    assert "partial" in names
    assert names[-1] == "done"
    assert events[-1][1]["comparison"]["conclusion"] == "Distinct outcomes."

    async def fake_summary_stream(path, payload):
        json_text = (
            '{"caseOverview":"Overview text.","parties":"A v. B","facts":"Facts.",'
            '"legalIssues":["Issue"],"arguments":"Args","provisions":["Sec 138"],'
            '"reasoning":"Reason","decision":"Allowed","observations":["Obs"]}'
        )
        for i in range(0, len(json_text), 110):
            yield {"model": "test/model", "choices": [{"delta": {"content": json_text[i : i + 110]}}]}

    monkeypatch.setattr(llm._client, "_stream_post", fake_summary_stream)
    monkeypatch.setattr("app.rag.summary.build_llm", lambda _s: llm)

    async def run_summary():
        events = []
        async for name, data in stream_summary_events("Case 1", sample_chunks(), settings):
            events.append((name, data))
        return events

    sum_events = asyncio.run(run_summary())
    sum_names = [n for n, _ in sum_events]
    assert "stage" in sum_names
    assert "partial" in sum_names
    assert sum_names[-1] == "done"
    assert sum_events[-1][1]["summary"]["decision"] == "Allowed"
