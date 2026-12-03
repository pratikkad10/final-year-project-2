from __future__ import annotations

from dataclasses import dataclass, field
from typing import Protocol


@dataclass
class Usage:
    prompt_tokens: int = 0
    completion_tokens: int = 0
    total_tokens: int = 0

    def as_dict(self) -> dict[str, int]:
        return {
            "promptTokens": self.prompt_tokens,
            "completionTokens": self.completion_tokens,
            "totalTokens": self.total_tokens,
        }


@dataclass
class LLMResponse:
    text: str
    provider: str
    model: str
    usage: Usage
    raw: dict = field(default_factory=dict)


@dataclass
class EmbeddingBatch:
    vectors: list[list[float]]
    provider: str
    model: str
    dimensions: int
    usage: Usage


class LLMProvider(Protocol):
    name: str
    model: str

    async def complete(
        self,
        system: str,
        user: str,
        *,
        max_tokens: int = 1600,
        temperature: float = 0.1,
        json_mode: bool = False,
    ) -> LLMResponse: ...


class EmbeddingProvider(Protocol):
    name: str
    model: str
    dimensions: int

    async def embed(self, texts: list[str]) -> EmbeddingBatch: ...
