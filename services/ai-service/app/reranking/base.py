"""Reranker abstraction. `none` is the default and is a true no-op."""

from __future__ import annotations

from typing import Protocol

from app.core.config import Settings


class Reranker(Protocol):
    name: str

    async def rerank(self, query: str, documents: list[str]) -> list[float]: ...


class NoopReranker:
    name = "none"

    async def rerank(self, query: str, documents: list[str]) -> list[float]:
        return [0.0 for _ in documents]


def get_reranker(settings: Settings) -> Reranker:
    # The interface is deliberately small so hosted rerankers can be added
    # without touching retrieval or generation code.
    return NoopReranker()
