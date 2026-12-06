import asyncio
import json

import pytest

from app.core.config import Settings
from app.core.errors import ProviderRequestFailed
from app.providers.base import LLMResponse, Usage
from app.providers.openai_compat import HostedLLM
from app.rag.answer import finalize_answer_payload, rewrite_query, stream_answer_events
from app.rag.compare import generate_comparison, stream_comparison_events
from app.rag.structured_output import (
    ComparisonOutputSchema,
    SummaryOutputSchema,
    parse_partial_json,
    parse_structured_output,
)
from app.rag.summary import generate_summary, stream_summary_events

CHUNK_1 = "11111111-1111-4111-8111-111111111111"
CHUNK_2 = "22222222-2222-4222-8222-222222222222"


def _docs():
    return [
        {
            "id": "doc-a",
            "title": "Aarav Mehta v. State",
            "chunks": [
                {
                    "id": CHUNK_1,
                    "documentId": "doc-a",
                    "documentTitle": "Aarav Mehta v. State",
                    "pageNumber": 2,
                    "paragraphNumber": 4,
                    "text": "Anticipatory bail was granted subject to cooperation with the investigation.",
                }
            ],
        },
        {
            "id": "doc-b",
            "title": "Priya Nair v. Union",
            "chunks": [
                {
                    "id": CHUNK_2,
                    "documentId": "doc-b",
                    "documentTitle": "Priya Nair v. Union",
                    "pageNumber": 5,
                    "paragraphNumber": 1,
                    "text": "The High Court declined relief because custodial interrogation was warranted.",
                }
            ],
        },
    ]


def test_parse_structured_output_handles_think_tags_wrappers_and_repairs():
    raw = """<think>Analyzing both judgments carefully {ignoring pseudo-json inside thinking}.</think>
Here is the comparison you requested:
```json
{
  "comparison": {
    "cases": [
      {
        "document_id": "doc-a",
        "title": "Aarav Mehta v. State",
        "facts": "Facts line 1
Facts line 2",
        "legal_issues": "- Bail\n- Cooperation",
        "arguments": "Counsel argued parity.",
        "reasoning": "Documentary case already seized.",
        "provisions": ["Section 438 CrPC",],
        "decision": "Allowed",
      },
      {
        "document_id": "doc-b",
        "title": "Priya Nair v. Union",
        "facts": "Economic offence allegation.",
        "legal_issues": ["Custodial interrogation"],
        "arguments": "State opposed bail.",
        "reasoning": "Pending recovery.",
        "provisions": ["Section 420 IPC"],
        "decision": "Dismissed",
      }
    ],
    "similarities": ["Both involve financial disputes"],
    "differences": ["Cooperation achieved in first case only"],
    "conflicts": [],
    "conclusion": "Relief turned on stage of investigation."
  }
}
```
Note: All claims strictly grounded."""

    parsed = parse_structured_output(raw, ComparisonOutputSchema, context_label="comparison")
    assert len(parsed.cases) == 2
    assert parsed.cases[0].documentId == "doc-a"
    assert "Facts line 1\nFacts line 2" == parsed.cases[0].facts
    assert parsed.cases[0].legalIssues == ["Bail", "Cooperation"]
    assert parsed.conclusion == "Relief turned on stage of investigation."


def test_parse_structured_output_parses_python_style_literals_and_summary_aliases():
    raw = """{'summary': {'case_overview': 'Bail appeal', 'parties': 'A v. B', 'facts': 'FIR lodged in 2023', 'legal_issues': ['Bail'], 'arguments': 'Accused cooperated', 'provisions': ['S. 438'], 'reasoning': 'No flight risk', 'decision': 'Allowed', 'observations': None}}"""
    parsed = parse_structured_output(raw, SummaryOutputSchema, context_label="summary")
    assert parsed.caseOverview == "Bail appeal"
    assert parsed.observations == []


def test_parse_partial_json_ignores_think_prefix():
    raw = '<think>Reasoning first...</think>\n```json\n{"caseOverview": "Cheque dishonour appeal", "facts": "Issued cheque'
    partial = parse_partial_json(raw)
    assert partial is not None
    assert partial["caseOverview"] == "Cheque dishonour appeal"


def test_complete_structured_downgrades_on_400_and_runs_repair_retry(monkeypatch):
    settings = Settings(
        llm_provider="openrouter",
        openrouter_api_key="test-key",
        llm_model="test/reasoning-model",
        embedding_provider="none",
    )
    llm = HostedLLM(settings)
    calls: list[dict] = []

    async def fake_post(path, payload):
        calls.append(payload)
        fmt_type = (payload.get("response_format") or {}).get("type")
        if fmt_type == "json_schema":
            # Simulate OpenRouter upstream rejecting strict json_schema cleanly -> 400
            raise __import__("app.core.errors", fromlist=["UnsupportedResponseFormat"]).UnsupportedResponseFormat(
                "json_schema is not supported by this provider"
            )
        if len(calls) == 2:
            # json_object returned prose instead of valid JSON -> trigger targeted self-repair retry
            return {
                "model": "test/reasoning-model",
                "choices": [
                    {
                        "message": {"content": "The two judgments differ primarily on custodial need."},
                        "finish_reason": "stop",
                    }
                ],
                "usage": {"prompt_tokens": 30, "completion_tokens": 10, "total_tokens": 40},
            }
        # Self-repair retry emits valid schema JSON
        valid_json = json.dumps(
            {
                "cases": [
                    {
                        "documentId": "doc-a",
                        "title": "Aarav Mehta v. State",
                        "facts": f"Cooperation noted [[chunk:{CHUNK_1}]].",
                        "legalIssues": ["Anticipatory bail"],
                        "arguments": "Defense sought bail.",
                        "reasoning": "No recovery pending.",
                        "provisions": ["Section 438 CrPC"],
                        "decision": "Allowed",
                    },
                    {
                        "documentId": "doc-b",
                        "title": "Priya Nair v. Union",
                        "facts": f"Custodial plea [[chunk:{CHUNK_2}]].",
                        "legalIssues": ["Economic offence"],
                        "arguments": "Prosecution sought custody.",
                        "reasoning": "Active trail.",
                        "provisions": ["Section 420 IPC"],
                        "decision": "Dismissed",
                    },
                ],
                "similarities": ["Both address pre-arrest bail."],
                "differences": ["First allowed; second dismissed."],
                "conflicts": [],
                "conclusion": "Outcome depended on investigation stage.",
            }
        )
        return {
            "model": "test/reasoning-model",
            "choices": [{"message": {"content": valid_json}, "finish_reason": "stop"}],
            "usage": {"prompt_tokens": 20, "completion_tokens": 40, "total_tokens": 60},
        }

    monkeypatch.setattr(llm._client, "_post", fake_post)
    monkeypatch.setattr("app.rag.compare.build_llm", lambda _s: llm)

    result = asyncio.run(generate_comparison(_docs(), "bail", settings))
    assert len(calls) == 3
    assert len(result["comparison"]["cases"]) == 2
    assert result["usage"]["totalTokens"] == 100
    assert CHUNK_1 in result["citedChunkIds"]


def test_stream_comparison_recovers_when_stream_returns_non_json(monkeypatch):
    settings = Settings(
        llm_provider="openrouter",
        openrouter_api_key="test-key",
        llm_model="test/model",
        embedding_provider="none",
    )
    llm = HostedLLM(settings)

    async def fake_stream_post(path, payload):
        # Stream returns plain prose (bug scenario: model did not return json!)
        yield {"model": "test/model", "choices": [{"delta": {"content": "Sorry, here is prose without braces."}}]}

    async def fake_post(path, payload):
        return {
            "model": "test/model",
            "choices": [
                {
                    "message": {
                        "content": json.dumps(
                            {
                                "cases": [
                                    {
                                        "documentId": "doc-a",
                                        "title": "Aarav Mehta v. State",
                                        "facts": f"Bail facts [[chunk:{CHUNK_1}]].",
                                        "legalIssues": ["Bail"],
                                        "arguments": "Arg A",
                                        "reasoning": "Reason A",
                                        "provisions": ["Sec 438"],
                                        "decision": "Allowed",
                                    },
                                    {
                                        "documentId": "doc-b",
                                        "title": "Priya Nair v. Union",
                                        "facts": f"Bail facts [[chunk:{CHUNK_2}]].",
                                        "legalIssues": ["Bail"],
                                        "arguments": "Arg B",
                                        "reasoning": "Reason B",
                                        "provisions": ["Sec 420"],
                                        "decision": "Dismissed",
                                    },
                                ],
                                "similarities": ["Both bail petitions"],
                                "differences": ["Different custody need"],
                                "conflicts": [],
                                "conclusion": "Recovered via structured completion.",
                            }
                        )
                    },
                    "finish_reason": "stop",
                }
            ],
            "usage": {"prompt_tokens": 50, "completion_tokens": 80, "total_tokens": 130},
        }

    monkeypatch.setattr(llm._client, "_stream_post", fake_stream_post)
    monkeypatch.setattr(llm._client, "_post", fake_post)
    monkeypatch.setattr("app.rag.compare.build_llm", lambda _s: llm)

    async def collect():
        events = []
        async for ev_name, ev_data in stream_comparison_events(_docs(), None, settings):
            events.append((ev_name, ev_data))
        return events

    events = asyncio.run(collect())
    assert events[-1][0] == "done"
    assert events[-1][1]["comparison"]["conclusion"] == "Recovered via structured completion."


def test_stream_summary_and_rewrite_query_strip_thinking_and_parse_json(monkeypatch):
    settings = Settings(
        llm_provider="openrouter",
        openrouter_api_key="test-key",
        llm_model="test/model",
        embedding_provider="none",
    )
    llm = HostedLLM(settings)

    async def fake_post(path, payload):
        return {
            "model": "test/model",
            "choices": [
                {
                    "message": {
                        "content": [
                            {"type": "text", "text": '<think>Resolving pronoun.</think> {"rewrittenQuery": "bail conditions in Aarav Mehta"}'}
                        ]
                    },
                    "finish_reason": "stop",
                }
            ],
            "usage": {"prompt_tokens": 10, "completion_tokens": 10, "total_tokens": 20},
        }

    monkeypatch.setattr(llm._client, "_post", fake_post)
    monkeypatch.setattr("app.rag.answer.build_llm", lambda _s: llm)
    rewritten = asyncio.run(
        rewrite_query("what about bail conditions?", [{"role": "user", "content": "Tell me about Aarav Mehta"}], settings)
    )
    assert rewritten == "bail conditions in Aarav Mehta"

    async def fake_answer_stream(path, payload):
        for piece in ["<think>hidden ", "reasoning</think>", f"## Direct answer\nBail granted [[chunk:{CHUNK_1}]]."]:
            yield {"model": "test/model", "choices": [{"delta": {"content": piece}}]}

    monkeypatch.setattr(llm._client, "_stream_post", fake_answer_stream)

    async def collect_answer():
        toks = []
        done = None
        async for name, data in stream_answer_events(
            "What happened to bail?",
            _docs()[0]["chunks"],
            [],
            settings,
        ):
            if name == "token":
                toks.append(data["text"])
            elif name == "done":
                done = data
        return "".join(toks), done

    text, done_payload = asyncio.run(collect_answer())
    assert "hidden reasoning" not in text
    assert "hidden reasoning" not in done_payload["answer"]
    assert "Bail granted" in text


def test_empty_json_object_raises_clear_provider_error():
    with pytest.raises(ProviderRequestFailed):
        parse_structured_output("{}", SummaryOutputSchema, context_label="summary")
