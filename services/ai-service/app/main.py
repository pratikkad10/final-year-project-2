from __future__ import annotations

import logging

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

from app.api.routes import router
from app.core.config import get_settings
from app.core.errors import ServiceError
from app.providers import provider_status

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s %(message)s",
)

settings = get_settings()

app = FastAPI(
    title="Legal Research Assistant AI Service",
    version="1.0.0",
    description=(
        "Internal document extraction, embedding, retrieval-augmented generation and legal analysis service. "
        "All /internal routes require the shared internal API key."
    ),
    docs_url=None,
    redoc_url=None,
    openapi_url=None,
)


@app.exception_handler(ServiceError)
async def service_error_handler(_request: Request, exc: ServiceError) -> JSONResponse:
    return JSONResponse(
        status_code=exc.status_code,
        content={"detail": exc.message, "code": exc.code, **(exc.detail or {})},
    )


@app.get("/health")
async def health() -> dict:
    status = provider_status(settings)
    return {
        "status": "ok",
        "service": "legal-rag-ai-service",
        "version": "1.0.0",
        "providers": status,
    }


app.include_router(router)


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("app.main:app", host=settings.ai_service_host, port=settings.ai_service_port, reload=False)
