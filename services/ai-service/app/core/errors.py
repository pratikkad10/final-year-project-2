class ServiceError(Exception):
    """Base class for errors that map to HTTP responses."""

    status_code = 500
    code = "AI_SERVICE_ERROR"

    def __init__(self, message: str, *, detail: dict | None = None):
        super().__init__(message)
        self.message = message
        self.detail = detail or {}


class ProviderNotConfigured(ServiceError):
    status_code = 503
    code = "PROVIDER_NOT_CONFIGURED"


class ProviderQuotaExhausted(ServiceError):
    status_code = 503
    code = "PROVIDER_QUOTA_EXHAUSTED"


class ProviderRateLimited(ServiceError):
    status_code = 429
    code = "PROVIDER_RATE_LIMITED"


class ProviderRequestFailed(ServiceError):
    status_code = 502
    code = "PROVIDER_REQUEST_FAILED"


class UnsupportedResponseFormat(ProviderRequestFailed):
    code = "UNSUPPORTED_RESPONSE_FORMAT"


class InvalidDocument(ServiceError):
    status_code = 422
    code = "INVALID_DOCUMENT"


class InvalidRequest(ServiceError):
    status_code = 422
    code = "INVALID_REQUEST"
