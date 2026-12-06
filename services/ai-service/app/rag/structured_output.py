"""Centralized Pydantic structured output schemas, JSON repair parser, and fallback retries."""

from __future__ import annotations

import ast
import json
import logging
import re
from typing import Any, TypeVar

from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator, model_validator

from app.citations.verify import strip_preview_markers
from app.core.errors import ProviderQuotaExhausted, ProviderRequestFailed, UnsupportedResponseFormat
from app.providers.base import LLMProvider, LLMResponse, Usage

logger = logging.getLogger(__name__)

TModel = TypeVar("TModel", bound=BaseModel)

_THINK_BLOCK_RE = re.compile(
    r"<(?:think|thinking|reasoning)\b[^>]*>.*?</(?:think|thinking|reasoning)>",
    re.IGNORECASE | re.DOTALL,
)
_UNCLOSED_THINK_RE = re.compile(r"<(?:think|thinking|reasoning)\b[^>]*>.*$", re.IGNORECASE | re.DOTALL)
_CODE_FENCE_BLOCK_RE = re.compile(r"```(?:json|JSON)?\s*([\s\S]*?)\s*```")
_LEADING_FENCE_RE = re.compile(r"^```(?:json|JSON)?\s*", re.IGNORECASE)
_TRAILING_FENCE_RE = re.compile(r"\s*```$")
_PYTHON_LITERAL_RE = re.compile(r'\b(True|False|None)\b')


def _coerce_str_value(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, str):
        return value.strip()
    if isinstance(value, (int, float, bool)):
        return str(value)
    if isinstance(value, list):
        parts = [_coerce_str_value(item) for item in value]
        return "\n".join(p for p in parts if p)
    if isinstance(value, dict):
        lines = [f"{k}: {_coerce_str_value(v)}" for k, v in value.items() if _coerce_str_value(v)]
        return "; ".join(lines)
    return str(value).strip()


def _coerce_str_list(value: Any, *, max_items: int = 25) -> list[str]:
    if value is None:
        return []
    if isinstance(value, list):
        items: list[str] = []
        for entry in value:
            text = _coerce_str_value(entry)
            if text:
                items.append(text)
            if len(items) >= max_items:
                break
        return items
    if isinstance(value, str):
        stripped = value.strip()
        if not stripped:
            return []
        lines = [re.sub(r"^[-*•\d.)\s]+", "", line).strip() for line in stripped.splitlines()]
        non_empty = [line for line in lines if line]
        if len(non_empty) > 1:
            return non_empty[:max_items]
        return [stripped]
    text = _coerce_str_value(value)
    return [text] if text else []


def _normalize_aliases(raw: Any, alias_map: dict[str, tuple[str, ...]]) -> Any:
    if not isinstance(raw, dict):
        return raw
    normalized = dict(raw)
    for target_key, aliases in alias_map.items():
        if target_key in normalized and normalized[target_key] not in (None, "", []):
            continue
        for alias in aliases:
            if alias in normalized and normalized[alias] not in (None, "", []):
                normalized[target_key] = normalized[alias]
                break
    return normalized


class SummaryOutputSchema(BaseModel):
    model_config = ConfigDict(extra="ignore")

    caseOverview: str = ""
    parties: str = ""
    facts: str = ""
    legalIssues: list[str] = Field(default_factory=list)
    arguments: str = ""
    provisions: list[str] = Field(default_factory=list)
    reasoning: str = ""
    decision: str = ""
    observations: list[str] = Field(default_factory=list)

    @model_validator(mode="before")
    @classmethod
    def _aliases(cls, data: Any) -> Any:
        return _normalize_aliases(
            data,
            {
                "caseOverview": ("case_overview", "overview", "summary"),
                "parties": ("party_names", "litigants"),
                "facts": ("material_facts", "background", "case_facts"),
                "legalIssues": ("legal_issues", "issues", "questions_of_law"),
                "arguments": ("submissions", "contentions", "counsel_arguments"),
                "provisions": ("statutory_provisions", "statutes", "sections", "acts"),
                "reasoning": ("judicial_reasoning", "analysis", "holdings"),
                "decision": ("final_decision", "holding", "order", "disposition", "outcome"),
                "observations": ("important_observations", "key_observations", "remarks"),
            },
        )

    @field_validator("caseOverview", "parties", "facts", "arguments", "reasoning", "decision", mode="before")
    @classmethod
    def _coerce_text(cls, value: Any) -> str:
        return _coerce_str_value(value)

    @field_validator("legalIssues", "provisions", "observations", mode="before")
    @classmethod
    def _coerce_list(cls, value: Any) -> list[str]:
        return _coerce_str_list(value, max_items=20)

    @model_validator(mode="after")
    def _require_substantive_content(self) -> "SummaryOutputSchema":
        substantive = [self.caseOverview, self.facts, self.arguments, self.reasoning, self.decision]
        if not any(substantive) and not self.legalIssues:
            raise ValueError("Summary JSON contained no substantive judgment fields")
        return self

    def to_payload_dict(
        self,
        *,
        fallback: str = "Not established in the available passages.",
        clean_preview: bool = False,
    ) -> dict[str, Any]:
        clean = strip_preview_markers if clean_preview else (lambda s: s)
        return {
            "caseOverview": clean(self.caseOverview) if self.caseOverview else fallback,
            "parties": clean(self.parties) if self.parties else fallback,
            "facts": clean(self.facts) if self.facts else fallback,
            "legalIssues": [clean(item) for item in self.legalIssues if clean(item)],
            "arguments": clean(self.arguments) if self.arguments else fallback,
            "provisions": [clean(item) for item in self.provisions if clean(item)],
            "reasoning": clean(self.reasoning) if self.reasoning else fallback,
            "decision": clean(self.decision) if self.decision else fallback,
            "observations": [clean(item) for item in self.observations if clean(item)],
        }


class ComparisonCaseOutputSchema(BaseModel):
    model_config = ConfigDict(extra="ignore")

    documentId: str = ""
    title: str = ""
    facts: str = ""
    legalIssues: list[str] = Field(default_factory=list)
    arguments: str = ""
    reasoning: str = ""
    provisions: list[str] = Field(default_factory=list)
    decision: str = ""

    @model_validator(mode="before")
    @classmethod
    def _aliases(cls, data: Any) -> Any:
        return _normalize_aliases(
            data,
            {
                "documentId": ("document_id", "id", "caseId", "case_id"),
                "title": ("caseTitle", "case_title", "caseName", "case_name"),
                "facts": ("material_facts", "background"),
                "legalIssues": ("legal_issues", "issues"),
                "arguments": ("submissions", "contentions"),
                "reasoning": ("judicial_reasoning", "analysis", "holding"),
                "provisions": ("statutory_provisions", "statutes", "sections"),
                "decision": ("outcome", "order", "final_decision", "disposition"),
            },
        )

    @field_validator("documentId", "title", "facts", "arguments", "reasoning", "decision", mode="before")
    @classmethod
    def _coerce_text(cls, value: Any) -> str:
        return _coerce_str_value(value)

    @field_validator("legalIssues", "provisions", mode="before")
    @classmethod
    def _coerce_list(cls, value: Any) -> list[str]:
        return _coerce_str_list(value, max_items=20)


class ComparisonOutputSchema(BaseModel):
    model_config = ConfigDict(extra="ignore")

    cases: list[ComparisonCaseOutputSchema] = Field(default_factory=list)
    similarities: list[str] = Field(default_factory=list)
    differences: list[str] = Field(default_factory=list)
    conflicts: list[str] = Field(default_factory=list)
    conclusion: str = ""

    @model_validator(mode="before")
    @classmethod
    def _aliases(cls, data: Any) -> Any:
        return _normalize_aliases(
            data,
            {
                "cases": ("judgments", "comparedCases", "compared_cases"),
                "similarities": ("common_points", "commonGround"),
                "differences": ("distinctions", "key_differences"),
                "conflicts": ("contradictions", "divergences"),
                "conclusion": ("summary", "synthesis", "overall_conclusion"),
            },
        )

    @field_validator("similarities", "differences", "conflicts", mode="before")
    @classmethod
    def _coerce_list(cls, value: Any) -> list[str]:
        return _coerce_str_list(value, max_items=25)

    @field_validator("conclusion", mode="before")
    @classmethod
    def _coerce_conclusion(cls, value: Any) -> str:
        return _coerce_str_value(value)

    @model_validator(mode="after")
    def _require_substantive_content(self) -> "ComparisonOutputSchema":
        has_case_detail = any(
            c.facts or c.arguments or c.reasoning or c.decision or c.legalIssues for c in self.cases
        )
        if not has_case_detail and not (self.similarities or self.differences or self.conflicts or self.conclusion):
            raise ValueError("Comparison JSON contained no case comparison data")
        return self

    def to_payload_dict(
        self,
        prepared: list[dict[str, Any]] | None = None,
        *,
        clean_preview: bool = False,
    ) -> dict[str, Any]:
        clean = strip_preview_markers if clean_preview else (lambda s: s)
        raw_cases = self.cases
        if prepared:
            aligned_cases: list[dict[str, Any]] = []
            used_indexes: set[int] = set()
            for idx, doc in enumerate(prepared):
                doc_id = str(doc.get("id") or "")
                doc_title = str(doc.get("title") or "Untitled judgment")
                match_idx: int | None = None
                for i, candidate in enumerate(raw_cases):
                    if candidate.documentId and candidate.documentId.lower() == doc_id.lower():
                        match_idx = i
                        break
                if match_idx is None:
                    title_lower = doc_title.lower().strip()
                    for i, candidate in enumerate(raw_cases):
                        if i in used_indexes:
                            continue
                        cand_title = candidate.title.lower().strip()
                        if cand_title and (cand_title == title_lower or cand_title in title_lower or title_lower in cand_title):
                            match_idx = i
                            break
                if match_idx is None and idx < len(raw_cases) and idx not in used_indexes:
                    match_idx = idx
                matched = raw_cases[match_idx] if match_idx is not None else ComparisonCaseOutputSchema()
                if match_idx is not None:
                    used_indexes.add(match_idx)

                aligned_cases.append(
                    {
                        "documentId": doc_id,
                        "title": clean(matched.title) or doc_title,
                        "facts": clean(matched.facts),
                        "legalIssues": [clean(item) for item in matched.legalIssues if clean(item)],
                        "arguments": clean(matched.arguments),
                        "reasoning": clean(matched.reasoning),
                        "provisions": [clean(item) for item in matched.provisions if clean(item)],
                        "decision": clean(matched.decision),
                    }
                )
        else:
            aligned_cases = [
                {
                    "documentId": case.documentId,
                    "title": clean(case.title),
                    "facts": clean(case.facts),
                    "legalIssues": [clean(item) for item in case.legalIssues if clean(item)],
                    "arguments": clean(case.arguments),
                    "reasoning": clean(case.reasoning),
                    "provisions": [clean(item) for item in case.provisions if clean(item)],
                    "decision": clean(case.decision),
                }
                for case in raw_cases
            ]

        return {
            "cases": aligned_cases,
            "similarities": [clean(item) for item in self.similarities if clean(item)],
            "differences": [clean(item) for item in self.differences if clean(item)],
            "conflicts": [clean(item) for item in self.conflicts if clean(item)],
            "conclusion": clean(self.conclusion),
        }


class QueryRewriteOutputSchema(BaseModel):
    model_config = ConfigDict(extra="ignore")

    rewrittenQuery: str

    @model_validator(mode="before")
    @classmethod
    def _aliases(cls, data: Any) -> Any:
        return _normalize_aliases(data, {"rewrittenQuery": ("rewritten_query", "query", "standalone_query")})

    @field_validator("rewrittenQuery", mode="before")
    @classmethod
    def _coerce_query(cls, value: Any) -> str:
        cleaned = _coerce_str_value(value).splitlines()[0].strip(" \"'") if value is not None else ""
        if len(cleaned) < 2:
            raise ValueError("Rewritten query must contain at least 2 characters")
        return cleaned[:400]


def strip_reasoning_tags(text: str, *, strip_unclosed: bool = False) -> str:
    """Remove model thinking/reasoning XML blocks without altering JSON or markdown prose."""
    cleaned = _THINK_BLOCK_RE.sub("", text or "")
    if strip_unclosed:
        cleaned = _UNCLOSED_THINK_RE.sub("", cleaned)
    return cleaned.strip()


def close_json_fragment(fragment: str) -> str:
    """Close any open string, array, or object in a truncated JSON prefix."""
    in_string = False
    escape = False
    stack: list[str] = []
    for ch in fragment:
        if escape:
            escape = False
            continue
        if in_string:
            if ch == "\\":
                escape = True
            elif ch == '"':
                in_string = False
            continue
        if ch == '"':
            in_string = True
        elif ch in "{[":
            stack.append("}" if ch == "{" else "]")
        elif ch in "}]" and stack:
            stack.pop()

    out = fragment.rstrip()
    if escape and out.endswith("\\"):
        out = out[:-1]
    if in_string:
        out += '"'
    out = out.rstrip().rstrip(",")
    if out.endswith(":"):
        out += "null"
    out += "".join(reversed(stack))
    return out


def parse_partial_json(text: str) -> dict[str, Any] | None:
    """Best-effort incremental JSON object parser for streaming structured previews."""
    cleaned = strip_reasoning_tags(text, strip_unclosed=True)
    cleaned = _LEADING_FENCE_RE.sub("", cleaned).strip()
    start = cleaned.find("{")
    if start == -1:
        return None
    fragment = cleaned[start:]

    for _ in range(10):
        candidate = close_json_fragment(fragment)
        try:
            parsed = json.loads(candidate)
            if isinstance(parsed, dict):
                return _unwrap_dict(parsed)
        except json.JSONDecodeError:
            pass
        last_sep = max(fragment.rfind(","), fragment.rfind("{"), fragment.rfind("["))
        if last_sep <= 0:
            break
        fragment = fragment[:last_sep]
    return None


def _strip_comments_and_fix_strings(raw: str) -> str:
    """Escape raw newlines/tabs inside JSON strings, remove JS comments and trailing commas."""
    out: list[str] = []
    in_string = False
    escape = False
    i = 0
    n = len(raw)

    while i < n:
        ch = raw[i]
        if in_string:
            if escape:
                out.append(ch)
                escape = False
                i += 1
                continue
            if ch == "\\":
                out.append(ch)
                escape = True
                i += 1
                continue
            if ch == '"':
                out.append(ch)
                in_string = False
                i += 1
                continue
            if ch == "\n":
                out.append("\\n")
                i += 1
                continue
            if ch == "\r":
                i += 1
                continue
            if ch == "\t":
                out.append("\\t")
                i += 1
                continue
            out.append(ch)
            i += 1
            continue

        # Outside strings: strip // line comments and /* block */ comments
        if ch == "/" and i + 1 < n and raw[i + 1] == "/":
            nl = raw.find("\n", i + 2)
            i = n if nl == -1 else nl
            continue
        if ch == "/" and i + 1 < n and raw[i + 1] == "*":
            end_comment = raw.find("*/", i + 2)
            i = n if end_comment == -1 else end_comment + 2
            continue
        if ch == '"':
            in_string = True
        out.append(ch)
        i += 1

    text = "".join(out)
    # Remove trailing commas before closing object/array outside or after repair.
    return re.sub(r",(\s*[}\]])", r"\1", text)


def _replace_python_literals_outside_strings(raw: str) -> str:
    """Replace bare True/False/None tokens outside quoted strings."""
    parts = re.split(r'("(?:\\.|[^"\\])*")', raw)
    mapping = {"True": "true", "False": "false", "None": "null"}
    for idx in range(0, len(parts), 2):
        parts[idx] = _PYTHON_LITERAL_RE.sub(lambda m: mapping[m.group(1)], parts[idx])
    return "".join(parts)


def _extract_balanced_objects(text: str) -> list[str]:
    """Scan balanced top-level `{ ... }` substrings with string-escape tracking."""
    objects: list[str] = []
    in_string = False
    escape = False
    depth = 0
    start_idx = -1

    for idx, ch in enumerate(text):
        if in_string:
            if escape:
                escape = False
            elif ch == "\\":
                escape = True
            elif ch == '"':
                in_string = False
            continue

        if ch == '"':
            in_string = True
        elif ch == "{":
            if depth == 0:
                start_idx = idx
            depth += 1
        elif ch == "}":
            if depth > 0:
                depth -= 1
                if depth == 0 and start_idx != -1:
                    objects.append(text[start_idx : idx + 1])
                    start_idx = -1

    # Also capture any unclosed trailing object in case output truncated near EOF.
    if depth > 0 and start_idx != -1:
        objects.append(text[start_idx:])
    return objects


_WRAPPER_KEYS = ("comparison", "summary", "data", "result", "output", "response", "payload")


def _unwrap_dict(data: dict[str, Any], wrapper_keys: tuple[str, ...] = _WRAPPER_KEYS) -> dict[str, Any]:
    for key in wrapper_keys:
        if len(data) == 1 and isinstance(data.get(key), dict):
            return data[key]
        if key in data and isinstance(data[key], dict) and not any(
            k in data for k in ("cases", "caseOverview", "rewrittenQuery", "similarities", "facts", "decision")
        ):
            return data[key]
    return data


def _try_parse_json_candidate(candidate: str, *, allow_truncated: bool) -> dict[str, Any] | None:
    attempts = [candidate]
    cleaned = _strip_comments_and_fix_strings(candidate)
    if cleaned != candidate:
        attempts.append(cleaned)
    normalized_literals = _replace_python_literals_outside_strings(cleaned)
    if normalized_literals != cleaned:
        attempts.append(normalized_literals)
    if allow_truncated:
        for base in (candidate, cleaned, normalized_literals):
            attempts.append(close_json_fragment(base))

    for attempt in attempts:
        try:
            parsed = json.loads(attempt)
            if isinstance(parsed, str):
                parsed = json.loads(parsed)
            if isinstance(parsed, dict):
                return parsed
        except (json.JSONDecodeError, TypeError, ValueError):
            pass

    # Safe fallback for single-quoted Python-style dicts (`{'cases': [...]}`)
    for attempt in (candidate, candidate.strip()):
        try:
            evaluated = ast.literal_eval(attempt)
            if isinstance(evaluated, dict):
                return evaluated
        except (SyntaxError, ValueError):
            pass
    return None


def parse_structured_output(
    raw_text: str,
    schema_cls: type[TModel],
    *,
    wrapper_keys: tuple[str, ...] = _WRAPPER_KEYS,
    allow_truncated: bool = False,
    context_label: str = "response",
) -> TModel:
    """Extract, repair, unwrap, and validate structured JSON output against a Pydantic schema."""
    text = strip_reasoning_tags(raw_text, strip_unclosed=True)
    if not text:
        raise ProviderRequestFailed(f"The language model returned an empty {context_label}")

    # Collect candidates in priority order: whole cleaned text, code fence blocks, and balanced `{...}` spans.
    candidates: list[str] = []
    fenced_blocks = _CODE_FENCE_BLOCK_RE.findall(text)
    for block in reversed(fenced_blocks):
        if block.strip():
            candidates.append(block.strip())

    stripped_fences = _TRAILING_FENCE_RE.sub("", _LEADING_FENCE_RE.sub("", text)).strip()
    if stripped_fences:
        candidates.append(stripped_fences)

    balanced = _extract_balanced_objects(stripped_fences)
    for obj in sorted(balanced, key=len, reverse=True):
        if obj not in candidates:
            candidates.append(obj)

    if not candidates:
        raise ProviderRequestFailed(f"The language model did not return JSON for the {context_label}")

    last_validation_error: Exception | None = None
    saw_dict = False

    for candidate in candidates:
        parsed_dict = _try_parse_json_candidate(candidate, allow_truncated=allow_truncated)
        if not isinstance(parsed_dict, dict):
            continue
        saw_dict = True
        unwrapped = _unwrap_dict(parsed_dict, wrapper_keys)
        for to_validate in (unwrapped, parsed_dict):
            try:
                return schema_cls.model_validate(to_validate)
            except ValidationError as exc:
                last_validation_error = exc

    if last_validation_error is not None:
        raise ProviderRequestFailed(
            f"The language model returned JSON with an unexpected {context_label} structure: {last_validation_error}"
        ) from last_validation_error
    if saw_dict:
        raise ProviderRequestFailed(f"The language model returned an unexpected {context_label} shape")
    raise ProviderRequestFailed(f"The language model did not return valid JSON for the {context_label}")


def _resolve_refs(node: Any, defs: dict[str, Any]) -> Any:
    """Inline Pydantic `$defs` references and add `additionalProperties: false` for strict `json_schema`."""
    if isinstance(node, list):
        return [_resolve_refs(item, defs) for item in node]
    if not isinstance(node, dict):
        return node

    if "$ref" in node:
        ref = str(node["$ref"])
        name = ref.split("/")[-1]
        resolved = _resolve_refs(defs.get(name, {}), defs)
        extra = {k: v for k, v in node.items() if k != "$ref"}
        return {**resolved, **_resolve_refs(extra, defs)} if extra else resolved

    out: dict[str, Any] = {}
    for k, v in node.items():
        if k in ("$defs", "title", "default"):
            continue
        out[k] = _resolve_refs(v, defs)

    if out.get("type") == "object" and "properties" in out:
        out["additionalProperties"] = False
        out["required"] = list(out["properties"].keys())
    return out


def build_strict_json_schema(schema_cls: type[BaseModel]) -> dict[str, Any]:
    raw_schema = schema_cls.model_json_schema()
    defs = raw_schema.get("$defs") or {}
    return _resolve_refs(raw_schema, defs)


def _merge_usage(acc: Usage, delta: Usage) -> Usage:
    return Usage(
        prompt_tokens=acc.prompt_tokens + delta.prompt_tokens,
        completion_tokens=acc.completion_tokens + delta.completion_tokens,
        total_tokens=acc.total_tokens + delta.total_tokens,
    )


async def _attempt_self_repair(
    llm: LLMProvider,
    *,
    broken_text: str,
    error_reason: str,
    schema_cls: type[TModel],
    schema_name: str,
    schema_dict: dict[str, Any],
    wrapper_keys: tuple[str, ...],
    max_tokens: int,
    context_label: str,
) -> tuple[TModel, LLMResponse] | None:
    """Ask the LLM once to convert/complete malformed or prose output into strict schema-valid JSON."""
    repair_system = (
        "You are a strict JSON output formatter. "
        "Convert the draft response into a single valid JSON object matching the target JSON Schema. "
        "Preserve all grounded facts and [[chunk:...]] citation markers. "
        "Output ONLY valid JSON with no markdown fences, thinking tags, or extra prose."
    )
    repair_user = (
        f"TARGET SCHEMA ({schema_name}):\n{json.dumps(schema_dict)}\n\n"
        f"VALIDATION OR PARSE ERROR:\n{error_reason}\n\n"
        f"PREVIOUS MODEL OUTPUT:\n{broken_text[:18000]}\n\n"
        "Return the corrected, complete JSON object now."
    )
    for fmt in ({"type": "json_object"}, None):
        try:
            repaired = await llm.complete(
                repair_system,
                repair_user,
                max_tokens=max_tokens,
                temperature=0.0,
                json_mode=fmt is not None,
                response_format=fmt,
            )
            parsed = parse_structured_output(
                repaired.text,
                schema_cls,
                wrapper_keys=wrapper_keys,
                allow_truncated=repaired.finish_reason == "length",
                context_label=context_label,
            )
            return parsed, repaired
        except UnsupportedResponseFormat:
            continue
        except (ProviderRequestFailed, ProviderQuotaExhausted):
            return None
    return None


async def complete_structured(
    llm: LLMProvider,
    *,
    system: str,
    user: str,
    schema_cls: type[TModel],
    schema_name: str,
    description: str,
    wrapper_keys: tuple[str, ...] = _WRAPPER_KEYS,
    max_tokens: int = 4096,
    temperature: float = 0.05,
    context_label: str = "response",
) -> tuple[TModel, LLMResponse]:
    """Execute an LLM request with tiered structured decoding, JSON repair, and schema validation."""
    strict_schema = build_strict_json_schema(schema_cls)
    accumulated_usage = Usage()
    last_error: Exception | None = None
    last_response: LLMResponse | None = None

    strategies: list[dict[str, Any]] = [
        {
            "name": "json_schema",
            "response_format": {
                "type": "json_schema",
                "json_schema": {
                    "name": schema_name,
                    "strict": True,
                    "schema": strict_schema,
                },
            },
            "tools": None,
            "tool_choice": None,
            "json_mode": True,
        },
        {
            "name": "json_object",
            "response_format": {"type": "json_object"},
            "tools": None,
            "tool_choice": None,
            "json_mode": True,
        },
        {
            "name": "tool_call",
            "response_format": None,
            "tools": [
                {
                    "type": "function",
                    "function": {
                        "name": schema_name,
                        "description": description,
                        "parameters": strict_schema,
                    },
                }
            ],
            "tool_choice": {"type": "function", "function": {"name": schema_name}},
            "json_mode": False,
        },
        {
            "name": "plain_json",
            "response_format": None,
            "tools": None,
            "tool_choice": None,
            "json_mode": False,
        },
    ]

    repair_attempted = False

    for strategy in strategies:
        try:
            response = await llm.complete(
                system,
                user,
                max_tokens=max_tokens,
                temperature=temperature,
                json_mode=strategy["json_mode"],
                response_format=strategy["response_format"],
                tools=strategy["tools"],
                tool_choice=strategy["tool_choice"],
            )
            accumulated_usage = _merge_usage(accumulated_usage, response.usage)
            last_response = response
        except UnsupportedResponseFormat as exc:
            last_error = exc
            logger.info("Structured strategy '%s' unsupported, trying next fallback", strategy["name"])
            continue
        except ProviderQuotaExhausted:
            raise
        except ProviderRequestFailed as exc:
            last_error = exc
            logger.warning("Structured strategy '%s' failed: %s", strategy["name"], exc)
            continue

        was_truncated = response.finish_reason == "length"
        try:
            parsed = parse_structured_output(
                response.text,
                schema_cls,
                wrapper_keys=wrapper_keys,
                allow_truncated=False,
                context_label=context_label,
            )
            return parsed, LLMResponse(
                text=response.text,
                provider=response.provider,
                model=response.model,
                usage=accumulated_usage,
                raw=response.raw,
                finish_reason=response.finish_reason,
            )
        except ProviderRequestFailed as exc:
            last_error = exc
            logger.warning(
                "Strategy '%s' returned invalid structured %s (truncated=%s): %s",
                strategy["name"],
                context_label,
                was_truncated,
                exc,
            )
            if not repair_attempted:
                repair_attempted = True
                repaired = await _attempt_self_repair(
                    llm,
                    broken_text=response.text,
                    error_reason=str(exc),
                    schema_cls=schema_cls,
                    schema_name=schema_name,
                    schema_dict=strict_schema,
                    wrapper_keys=wrapper_keys,
                    max_tokens=max_tokens,
                    context_label=context_label,
                )
                if repaired is not None:
                    parsed_repaired, repaired_resp = repaired
                    accumulated_usage = _merge_usage(accumulated_usage, repaired_resp.usage)
                    return parsed_repaired, LLMResponse(
                        text=repaired_resp.text,
                        provider=repaired_resp.provider,
                        model=repaired_resp.model,
                        usage=accumulated_usage,
                        raw=repaired_resp.raw,
                        finish_reason=repaired_resp.finish_reason,
                    )

    # Last-ditch truncated salvage if the final model response actually contained enough structure.
    if last_response is not None:
        try:
            parsed = parse_structured_output(
                last_response.text,
                schema_cls,
                wrapper_keys=wrapper_keys,
                allow_truncated=True,
                context_label=context_label,
            )
            return parsed, LLMResponse(
                text=last_response.text,
                provider=last_response.provider,
                model=last_response.model,
                usage=accumulated_usage,
                raw=last_response.raw,
                finish_reason=last_response.finish_reason,
            )
        except ProviderRequestFailed:
            pass

    if isinstance(last_error, ProviderRequestFailed):
        raise last_error
    raise ProviderRequestFailed(f"The language model could not produce valid structured JSON for the {context_label}")


async def finalize_or_recover_streamed_output(
    llm: LLMProvider,
    *,
    streamed_response: LLMResponse | None,
    system: str,
    user: str,
    schema_cls: type[TModel],
    schema_name: str,
    description: str,
    wrapper_keys: tuple[str, ...] = _WRAPPER_KEYS,
    max_tokens: int = 4096,
    temperature: float = 0.05,
    context_label: str = "response",
) -> tuple[TModel, LLMResponse]:
    """Validate completed streamed text, transparently repairing or retrying structured completion on failure."""
    accumulated_usage = streamed_response.usage if streamed_response else Usage()

    if streamed_response is not None:
        try:
            parsed = parse_structured_output(
                streamed_response.text,
                schema_cls,
                wrapper_keys=wrapper_keys,
                allow_truncated=False,
                context_label=context_label,
            )
            return parsed, streamed_response
        except ProviderRequestFailed as exc:
            logger.warning("Streamed %s failed schema validation, running recovery: %s", context_label, exc)
            strict_schema = build_strict_json_schema(schema_cls)
            repaired = await _attempt_self_repair(
                llm,
                broken_text=streamed_response.text,
                error_reason=str(exc),
                schema_cls=schema_cls,
                schema_name=schema_name,
                schema_dict=strict_schema,
                wrapper_keys=wrapper_keys,
                max_tokens=max_tokens,
                context_label=context_label,
            )
            if repaired is not None:
                parsed_repaired, repaired_resp = repaired
                return parsed_repaired, LLMResponse(
                    text=repaired_resp.text,
                    provider=repaired_resp.provider,
                    model=repaired_resp.model,
                    usage=_merge_usage(accumulated_usage, repaired_resp.usage),
                    raw=repaired_resp.raw,
                    finish_reason=repaired_resp.finish_reason,
                )

    parsed_fallback, completed_resp = await complete_structured(
        llm,
        system=system,
        user=user,
        schema_cls=schema_cls,
        schema_name=schema_name,
        description=description,
        wrapper_keys=wrapper_keys,
        max_tokens=max_tokens,
        temperature=temperature,
        context_label=context_label,
    )
    return parsed_fallback, LLMResponse(
        text=completed_resp.text,
        provider=completed_resp.provider,
        model=completed_resp.model,
        usage=_merge_usage(accumulated_usage, completed_resp.usage),
        raw=completed_resp.raw,
        finish_reason=completed_resp.finish_reason,
    )
