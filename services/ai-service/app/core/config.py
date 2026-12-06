from functools import lru_cache
import os
from pathlib import Path

from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

_RESOLVED_PARENTS = Path(__file__).resolve().parents
_ENV_FILES = tuple(
    [
        *(
            [str(_RESOLVED_PARENTS[4] / ".env")]
            if len(_RESOLVED_PARENTS) > 4
            else []
        ),
        ".env",
    ]
)


class Settings(BaseSettings):
    """Runtime configuration. Secrets are only ever read from the environment."""

    model_config = SettingsConfigDict(env_file=_ENV_FILES, extra="ignore", case_sensitive=False)

    node_env: str = "development"
    ai_service_port: int = 8001
    ai_service_host: str = "127.0.0.1"

    internal_api_key: str = "dev-internal-service-key-change-me"

    llm_provider: str = "none"  # openrouter | openai-compatible | mock | none
    llm_model: str = ""
    llm_fallback_model: str = ""
    openrouter_api_key: str = ""
    openrouter_base_url: str = "https://openrouter.ai/api/v1"
    openrouter_app_name: str = "Legal Research Assistant"
    openrouter_site_url: str = "http://localhost:5173"
    openai_compatible_llm_base_url: str = ""
    openai_compatible_llm_api_key: str = ""

    embedding_provider: str = "none"  # openai-compatible | mock | none
    embedding_api_key: str = ""
    embedding_base_url: str = ""
    embedding_model: str = ""
    embedding_dimensions: int = 1536
    embedding_batch_size: int = 32

    reranker_provider: str = "none"
    reranker_api_key: str = ""
    reranker_model: str = ""

    ai_max_question_tokens: int = 1200
    ai_max_context_chunks: int = 12
    ai_request_timeout_ms: int = 120000
    ai_max_retries: int = 2

    ocr_enabled: bool = False
    ocr_provider: str = "none"
    ocr_language: str = "eng"
    ocr_min_chars_per_page: int = 60

    allow_dev_providers: bool = True

    @model_validator(mode="after")
    def _apply_production_defaults(self) -> "Settings":
        if "AI_SERVICE_PORT" not in os.environ and os.environ.get("PORT", "").isdigit():
            self.ai_service_port = int(os.environ["PORT"])
        if self.is_production and "AI_SERVICE_HOST" not in os.environ:
            self.ai_service_host = "0.0.0.0"
        return self

    @property
    def is_production(self) -> bool:
        return self.node_env.lower() == "production"

    def validate_providers(self) -> list[str]:
        """Return human-readable configuration problems (used by /health)."""
        problems: list[str] = []
        if self.is_production and not self.allow_dev_providers and (
            not self.internal_api_key or self.internal_api_key == "dev-internal-service-key-change-me"
        ):
            problems.append("INTERNAL_API_KEY must be replaced with a unique secret in production")
        if self.llm_provider == "mock" and self.is_production and not self.allow_dev_providers:
            problems.append("Mock LLM provider is disabled in production")
        if self.embedding_provider == "mock" and self.is_production and not self.allow_dev_providers:
            problems.append("Mock embedding provider is disabled in production")
        if self.llm_provider == "openrouter" and not (self.openrouter_api_key and self.llm_model):
            problems.append("OpenRouter requires OPENROUTER_API_KEY and LLM_MODEL")
        if self.llm_provider == "openai-compatible" and not (
            self.openai_compatible_llm_base_url and self.openai_compatible_llm_api_key and self.llm_model
        ):
            problems.append("OpenAI-compatible LLM requires base URL, API key and LLM_MODEL")
        if self.embedding_provider == "openai-compatible" and not (
            self.embedding_base_url and self.embedding_api_key and self.embedding_model
        ):
            problems.append("Embeddings require EMBEDDING_BASE_URL, EMBEDDING_API_KEY and EMBEDDING_MODEL")
        if self.embedding_dimensions != 1536:
            problems.append("EMBEDDING_DIMENSIONS must be 1536 to match the vector index")
        return problems


@lru_cache
def get_settings() -> Settings:
    return Settings()
