import secrets

from fastapi import Header, HTTPException, status

from app.core.config import get_settings


async def require_internal_key(x_internal_api_key: str | None = Header(default=None)) -> None:
    """Every internal endpoint must be called by the backend with the shared key."""
    settings = get_settings()
    expected = settings.internal_api_key or ""
    provided = x_internal_api_key or ""
    if not expected or not provided or not secrets.compare_digest(provided, expected):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid internal service credentials",
        )
