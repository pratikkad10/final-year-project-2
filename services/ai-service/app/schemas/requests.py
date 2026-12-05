from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field


class ChunkPage(BaseModel):
    pageNumber: int = Field(ge=1)
    text: str


class ChunkRequest(BaseModel):
    pages: list[ChunkPage]
    chunk_size: int = Field(default=1200, ge=300, le=4000)
    overlap: int = Field(default=150, ge=0, le=1000)


class EmbedRequest(BaseModel):
    texts: list[str] = Field(min_length=1, max_length=256)
    purpose: Literal["document", "query"] = "document"


class ConversationTurn(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(max_length=8000)


class AnswerRequest(BaseModel):
    question: str = Field(min_length=3, max_length=4000)
    chunks: list[dict] = Field(min_length=1)
    conversation: list[ConversationTurn] = []
    mode: Literal["document", "multi", "library"] = "library"


class RewriteQueryRequest(BaseModel):
    question: str = Field(min_length=2, max_length=2000)
    conversation: list[ConversationTurn] = []


class SummaryRequest(BaseModel):
    document_title: str = Field(min_length=1, max_length=500)
    chunks: list[dict] = Field(min_length=1)


class CompareDocument(BaseModel):
    id: str
    title: str
    chunks: list[dict]


class CompareRequest(BaseModel):
    documents: list[CompareDocument] = Field(min_length=2, max_length=4)
    focus: str | None = Field(default=None, max_length=500)


class ChunksRequest(BaseModel):
    chunks: list[dict] = Field(min_length=1, max_length=500)


class MetadataRequest(BaseModel):
    text: str = Field(min_length=1, max_length=120000)


class ProviderTestRequest(BaseModel):
    kind: Literal["llm", "embedding"]
