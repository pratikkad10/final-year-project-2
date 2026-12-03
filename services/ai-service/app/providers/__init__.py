from __future__ import annotations

from app.core.config import Settings
from app.core.errors import ProviderNotConfigured
from app.providers.base import EmbeddingProvider, LLMProvider
from app.providers.mock import MockEmbeddings, MockLLM
from app.providers.openai_compat import HostedEmbeddings, HostedLLM


def build_llm(settings: Settings) -> LLMProvider:
    if settings.llm_provider == "mock":
        if settings.is_production and not settings.allow_dev_providers:
            raise ProviderNotConfigured("The mock LLM provider is disabled in production")
        return MockLLM()
    if settings.llm_provider in ("openrouter", "openai-compatible"):
        return HostedLLM(settings)
    raise ProviderNotConfigured(
        "No language model provider is configured. Set LLM_PROVIDER=openrouter and provide "
        "OPENROUTER_API_KEY and LLM_MODEL (or use an OpenAI-compatible provider)."
    )


def build_embeddings(settings: Settings) -> EmbeddingProvider:
    if settings.embedding_provider == "mock":
        if settings.is_production and not settings.allow_dev_providers:
            raise ProviderNotConfigured("The mock embedding provider is disabled in production")
        return MockEmbeddings()
    if settings.embedding_provider == "openai-compatible":
        return HostedEmbeddings(settings)
    raise ProviderNotConfigured(
        "No embedding provider is configured. Set EMBEDDING_PROVIDER=openai-compatible with "
        "EMBEDDING_BASE_URL, EMBEDDING_API_KEY and EMBEDDING_MODEL, and EMBEDDING_DIMENSIONS=1536."
    )


def provider_status(settings: Settings) -> dict:
    notes: list[str] = []
    llm_configured = False
    if settings.llm_provider == "mock":
        llm_configured = not (settings.is_production and not settings.allow_dev_providers)
    elif settings.llm_provider == "openrouter":
        llm_configured = bool(settings.openrouter_api_key and settings.llm_model)
    elif settings.llm_provider == "openai-compatible":
        llm_configured = bool(
            settings.openai_compatible_llm_base_url
            and settings.openai_compatible_llm_api_key
            and settings.llm_model
        )

    embedding_configured = False
    if settings.embedding_provider == "mock":
        embedding_configured = not (settings.is_production and not settings.allow_dev_providers)
    elif settings.embedding_provider == "openai-compatible":
        embedding_configured = bool(
            settings.embedding_base_url and settings.embedding_api_key and settings.embedding_model
        )

    if settings.llm_provider == "mock":
        notes.append(
            "Development LLM provider is active: answers are extractive summaries of retrieved passages, not generated reasoning."
        )
    if settings.embedding_provider == "mock":
        notes.append(
            "Development embedding provider is active: vectors are deterministic hashes without semantic quality. "
            "Re-embed documents after configuring a real embedding model."
        )
    if settings.llm_provider == "none":
        notes.append("No LLM provider configured; AI answers, summaries and comparisons will return a clear configuration error.")
    if settings.embedding_provider == "none":
        notes.append("No embedding provider configured; semantic retrieval and document processing are blocked.")

    return {
        "llm": {
            "provider": settings.llm_provider,
            "model": settings.llm_model or None,
            "configured": llm_configured,
            "devProvider": settings.llm_provider == "mock",
        },
        "embedding": {
            "provider": settings.embedding_provider,
            "model": settings.embedding_model or ("deterministic-dev-1536" if settings.embedding_provider == "mock" else None),
            "configured": embedding_configured,
            "dimensions": settings.embedding_dimensions,
            "devProvider": settings.embedding_provider == "mock",
        },
        "reranker": {
            "provider": settings.reranker_provider,
            "configured": settings.reranker_provider != "none",
        },
        "notes": notes + settings.validate_providers(),
    }
