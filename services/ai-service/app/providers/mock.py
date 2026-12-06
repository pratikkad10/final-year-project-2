"""Explicitly-configured development providers.

These exist so the full pipeline can be exercised without paid inference.
They are never selected implicitly, never used because a real provider failed,
and every response reports provider="mock" so the UI can label it.
"""

from __future__ import annotations

import hashlib
import math
import re

from app.providers.base import EmbeddingBatch, LLMResponse, Usage


class MockLLM:
    name = "mock"
    model = "mock-extractive-v1"

    async def complete(
        self,
        system: str,
        user: str,
        *,
        max_tokens: int = 1600,
        temperature: float = 0.1,
        json_mode: bool = False,
        response_format: dict | None = None,
        tools: list[dict] | None = None,
        tool_choice: object | None = None,
    ) -> LLMResponse:
        # The RAG layer uses deterministic extractive helpers when the mock
        # provider is active; this method documents the absence of generation.
        text = (
            "No generative language model is configured. This deployment uses the explicit "
            "development provider, which only returns text extracted from supplied passages."
        )
        return LLMResponse(
            text=text,
            provider=self.name,
            model=self.model,
            usage=Usage(
                prompt_tokens=max(1, len(system + user) // 4),
                completion_tokens=max(1, len(text) // 4),
                total_tokens=max(1, (len(system + user) + len(text)) // 4),
            ),
        )


class MockEmbeddings:
    """Deterministic hashed bag-of-words vectors for development and tests.

    These vectors are stable but carry no semantic model quality. The chunk
    records store `deterministic-dev-1536` as the embedding model so they can
    never be silently mixed with real provider embeddings.
    """

    name = "mock"
    model = "deterministic-dev-1536"
    dimensions = 1536

    async def embed(self, texts: list[str]) -> EmbeddingBatch:
        vectors = [self._vector(text) for text in texts]
        estimated = sum(max(1, len(t) // 4) for t in texts)
        return EmbeddingBatch(
            vectors=vectors,
            provider=self.name,
            model=self.model,
            dimensions=self.dimensions,
            usage=Usage(prompt_tokens=estimated, completion_tokens=0, total_tokens=estimated),
        )

    def _vector(self, text: str) -> list[float]:
        vector = [0.0] * self.dimensions
        tokens = re.findall(r"[a-z0-9]{2,}", text.lower())
        if not tokens:
            vector[0] = 1.0
            return vector
        for token in tokens:
            digest = hashlib.blake2b(token.encode("utf-8"), digest_size=8).digest()
            index = int.from_bytes(digest[:4], "big") % self.dimensions
            sign = 1.0 if digest[4] % 2 == 0 else -1.0
            vector[index] += sign
        norm = math.sqrt(sum(v * v for v in vector))
        if norm == 0:
            vector[0] = 1.0
            return vector
        return [v / norm for v in vector]
